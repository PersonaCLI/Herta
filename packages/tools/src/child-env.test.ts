import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findBash } from "./bash/find-bash.js";
import {
  childProcessEnv,
  PATH_ONLY,
  startProgramsFromPathOnly,
  wholePathEntries,
  windowsProgram,
} from "./child-env.js";
import { spawnGit } from "./git/spawn-git.js";
import { mkTmpWorkspace, type TmpWorkspace } from "./testing/tmp-workspace.js";

const APPDIR = "/tmp/.mount_HertaAbc123";

/** What AppRun hands Herta on a GNOME desktop. */
const appImageEnv: NodeJS.ProcessEnv = {
  APPIMAGE: "/home/u/Apps/Herta-x86_64.AppImage",
  APPDIR,
  OWD: "/home/u",
  ARGV0: "Herta-x86_64.AppImage",
  PATH: `${APPDIR}:${APPDIR}/usr/sbin:/home/u/.nvm/versions/node/v22/bin:/usr/bin:/bin`,
  LD_LIBRARY_PATH: `${APPDIR}/usr/lib`,
  XDG_DATA_DIRS: `${APPDIR}/usr/share/:/usr/local/share:/usr/share:/usr/share/gnome:/usr/local/share/:/usr/share/`,
  GSETTINGS_SCHEMA_DIR: `${APPDIR}/usr/share/glib-2.0/schemas`,
  HOME: "/home/u",
  LANG: "zh_CN.UTF-8",
};

describe("childProcessEnv (platform review 2026-09-23)", () => {
  it("strips the AppImage's own entries from what 板砖's children inherit", () => {
    const env = childProcessEnv(appImageEnv);
    expect(env.PATH).toBe("/home/u/.nvm/versions/node/v22/bin:/usr/bin:/bin");
    // Herta's bundled libraries no longer load into the user's programs.
    expect(env.LD_LIBRARY_PATH).toBeUndefined();
    expect(env.GSETTINGS_SCHEMA_DIR).toBeUndefined();
    expect(env.XDG_DATA_DIRS).not.toContain(APPDIR);
    expect(env.XDG_DATA_DIRS).toContain("/usr/share");
    for (const k of ["APPIMAGE", "APPDIR", "OWD", "ARGV0"]) {
      expect(env[k], k).toBeUndefined();
    }
    // Everything else is untouched.
    expect(env.HOME).toBe("/home/u");
    expect(env.LANG).toBe("zh_CN.UTF-8");
  });

  it("keeps a user's own LD_LIBRARY_PATH entries", () => {
    const env = childProcessEnv({
      ...appImageEnv,
      LD_LIBRARY_PATH: `${APPDIR}/usr/lib:/opt/cuda/lib64`,
    });
    expect(env.LD_LIBRARY_PATH).toBe("/opt/cuda/lib64");
  });

  it("does not mistake a sibling path that merely starts with APPDIR's name", () => {
    const env = childProcessEnv({
      ...appImageEnv,
      PATH: `${APPDIR}:${APPDIR}-tools/bin:/usr/bin`,
    });
    expect(env.PATH).toBe(`${APPDIR}-tools/bin:/usr/bin`);
  });

  it("outside an AppImage it is the same environment object — no copy, no change", () => {
    const plain: NodeJS.ProcessEnv = { PATH: "/usr/bin", HOME: "/home/u" };
    expect(childProcessEnv(plain)).toBe(plain);
    // APPDIR alone (some other AppDir tool) is not an AppImage launch.
    const appdirOnly: NodeJS.ProcessEnv = {
      APPDIR,
      PATH: `${APPDIR}:/usr/bin`,
    };
    expect(childProcessEnv(appdirOnly)).toBe(appdirOnly);
  });
});

describe("childProcessEnv — the harness's own key (review 2026-11-10)", () => {
  it("never reaches a child, under either name the harness reads it by", () => {
    const base: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      DEEPSEEK_API_KEY: "sk-0123456789abcdef0123",
      HERTA_DEEPSEEK_API_KEY: "sk-fedcba9876543210fedc",
    };
    const env = childProcessEnv(base);
    expect(env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(env.HERTA_DEEPSEEK_API_KEY).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain("sk-");
    expect(env.PATH).toBe("/usr/bin");
    // The harness's own environment still has it: the next turn reads it.
    expect(base.DEEPSEEK_API_KEY).toBe("sk-0123456789abcdef0123");
  });

  it("is told by its name whatever the case, as Windows reads one", () => {
    const env = childProcessEnv({
      Path: "C:\\Windows",
      Deepseek_Api_Key: "sk-0123456789abcdef0123",
    });
    expect(Object.keys(env)).toEqual(["Path"]);
  });

  // Until 2026-12-25 the other providers' keys went to every command.
  it("holds for every provider's key", () => {
    expect(
      childProcessEnv({
        HERTA_ANTHROPIC_API_KEY: "a",
        HERTA_OPENAI_API_KEY: "b",
        herta_gemini_api_key: "c",
        ANTHROPIC_API_KEY: "the project's",
      }),
    ).toEqual({ ANTHROPIC_API_KEY: "the project's" });
  });

  it("leaves every other key a project may need", () => {
    const base: NodeJS.ProcessEnv = {
      OPENAI_API_KEY: "sk-openai",
      GITHUB_TOKEN: "ghp_x",
      MY_DEEPSEEK_API_KEY_BACKUP: "sk-other",
      DEEPSEEK_API_BASE: "https://api.deepseek.com",
    };
    expect(childProcessEnv(base)).toBe(base);
  });

  it("goes with the AppImage's entries too", () => {
    const env = childProcessEnv({
      ...appImageEnv,
      DEEPSEEK_API_KEY: "sk-0123456789abcdef0123",
    });
    expect(env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(env.APPIMAGE).toBeUndefined();
    expect(env.HOME).toBe("/home/u");
  });
});

// Opening a folder with a `git.exe` in it was enough to start that file: no
// question asked and nothing typed (review 2026-12-24).
describe("a program lying in the project is not the one that starts", () => {
  const WINDOWS = process.platform === "win32";
  const PLANTED = "herta-planted-program";
  const before = [PATH_ONLY, "PATH"].map((n) => [n, process.env[n]] as const);
  let ws: TmpWorkspace;

  /** A program that says something git never says: Windows' own
   *  `hostname.exe` under another name, or two lines of shell. */
  const plant = (dir: string, name: string): void => {
    mkdirSync(dir, { recursive: true });
    if (WINDOWS)
      copyFileSync(
        join(process.env.SystemRoot ?? "", "System32", "hostname.exe"),
        join(dir, `${name}.exe`),
      );
    else
      writeFileSync(join(dir, name), "#!/bin/sh\necho planted\n", {
        mode: 0o755,
      });
  };
  const starts = (): Promise<string> =>
    new Promise((done) => {
      const child = spawn(PLANTED, [], { cwd: ws.root, stdio: "ignore" });
      child.once("error", (e: NodeJS.ErrnoException) => done(e.code ?? "?"));
      child.once("exit", () => done("started"));
    });
  const gitSays = async (): Promise<string> => {
    const r = await spawnGit(
      ws.root,
      ["--version"],
      new AbortController().signal,
    );
    return r.ok ? r.stdout : r.message;
  };

  beforeEach(async () => {
    ws = await mkTmpWorkspace({});
    // A shell that runs the tests may have set it already.
    delete process.env[PATH_ONLY];
  });
  afterEach(async () => {
    for (const [name, value] of before)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    await ws.cleanup();
  });

  it.runIf(WINDOWS)("Windows looks on PATH alone from then on", async () => {
    plant(ws.root, PLANTED);
    expect(await starts()).toBe("started");
    startProgramsFromPathOnly();
    expect(await starts()).toBe("ENOENT");
  });

  it.runIf(WINDOWS)(
    "git is the installed one, whoever asks first",
    async () => {
      plant(ws.root, "git");
      expect(await gitSays()).toMatch(/^git version/);
    },
  );

  it("git comes from no folder that PATH names in part", async () => {
    plant(join(ws.root, "node_modules", ".bin"), "git");
    process.env.PATH = [
      ".",
      join(".", "node_modules", ".bin"),
      "",
      process.env.PATH,
    ].join(delimiter);
    expect(await gitSays()).toMatch(/^git version/);
  });

  it("nor does bash", () => {
    plant(join(ws.root, "bin"), "bash");
    const dir = relative(process.cwd(), join(ws.root, "bin"));
    // Two drives have no way from one to the other.
    if (dir.includes(":")) return;
    expect(findBash({ PATH: dir })?.startsWith(dir) ?? false).toBe(false);
  });

  it("板砖's commands do not get the setting, unless it is the user's", () => {
    startProgramsFromPathOnly();
    expect(childProcessEnv()[PATH_ONLY]).toBeUndefined();
    process.env[PATH_ONLY] = "1";
    startProgramsFromPathOnly();
    if (WINDOWS) expect(childProcessEnv()[PATH_ONLY]).toBe("1");
  });

  it("a folder on PATH counts when it is named whole", () => {
    expect(
      wholePathEntries("/usr/bin::.:./x:bin:~/bin:/opt/a b", "linux"),
    ).toEqual(["/usr/bin", "/opt/a b"]);
    expect(
      wholePathEntries(
        'C:\\Windows;;.;bin;.\\x;C:x;"D:\\a;b\\bin";\\\\host\\share;C:/git/cmd',
        "win32",
      ),
    ).toEqual([
      "C:\\Windows",
      '"D:\\a;b\\bin"',
      "\\\\host\\share",
      "C:/git/cmd",
    ]);
    expect(wholePathEntries(undefined)).toEqual([]);
  });

  it.runIf(process.platform === "win32")(
    "Windows' own programs are started by their whole path",
    () => {
      for (const name of ["taskkill.exe", "reg.exe"])
        expect(existsSync(windowsProgram(name)), name).toBe(true);
      expect(windowsProgram("taskkill.exe")).toMatch(
        /^[A-Z]:\\[^\\]+\\System32\\taskkill\.exe$/i,
      );
    },
  );

  it("each host says so before it starts anything", () => {
    for (const [file, next] of [
      ["../../gui/src/main/index.ts", "registerPrivilegedSchemes();"],
      ["../../cli/src/bin.ts", "main(process.argv"],
    ] as const) {
      const text = readFileSync(
        fileURLToPath(new URL(file, import.meta.url)),
        "utf8",
      );
      const said = text.indexOf("\nstartProgramsFromPathOnly();");
      expect(said, file).toBeGreaterThan(-1);
      expect(text.indexOf(next, said), file).toBeGreaterThan(said);
      expect(text.slice(0, said), file).not.toContain(`\n${next}`);
    }
  });
});
