import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeCommit } from "./commit-show.js";
import { describeLog } from "./log-list.js";
import {
  describeRepoContext,
  describeRepoOutcome,
  probeRepoState,
} from "./repo-probe.js";
import { repoReader } from "./repo-reader.js";
import { describeWorkingDiff } from "./working-diff.js";

const GIT_AVAILABLE =
  spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;

/** A repository in a scratch folder, and a file that tells whether something
 *  it names was started. Every "program" here only writes a word to that. */
class Lab {
  readonly root = mkdtempSync(join(tmpdir(), "repo-reader-")).replaceAll(
    "\\",
    "/",
  );
  readonly ws = `${this.root}/ws`;
  readonly mark = `${this.root}/MARK`;
  /** The user's own settings. */
  readonly global = `${this.root}/user.gitconfig`;
  /** A file git starts by its path. It answers nothing: git at a remote's end
   *  would take its own words back for an answer and wait for more. */
  readonly script = `${this.root}/mark.sh`;

  constructor() {
    writeFileSync(this.global, "");
    writeFileSync(this.script, `#!/bin/sh\necho ran >> '${this.mark}'\n`);
    chmodSync(this.script, 0o755);
    mkdirSync(this.ws);
    this.git("init", "-q", "-b", "main");
    this.write("a.txt", "one\n");
    this.write("b.txt", "same\n");
    this.commit("first");
    this.write("a.txt", "one\ntwo\n");
    this.commit("second");
  }

  /** Something a shell can start. */
  get line(): string {
    return `echo ran >> '${this.mark}'; cat`;
  }
  /** Whether anything was started since the last time this was asked. */
  ran(): boolean {
    const said = existsSync(this.mark) ? readFileSync(this.mark, "utf8") : "";
    writeFileSync(this.mark, "");
    return said !== "";
  }
  write(path: string, text: string): void {
    writeFileSync(`${this.ws}/${path}`, text);
  }
  /** The same content under another date: git has to look inside. */
  touch(...paths: string[]): void {
    for (const p of paths) utimesSync(`${this.ws}/${p}`, 1.7e9, 1.7e9);
  }
  gitIn(cwd: string, args: readonly string[], input?: string): string {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", input });
    if (r.status !== 0)
      throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  }
  git(...args: string[]): string {
    return this.gitIn(this.ws, args);
  }
  set(key: string, value: string): void {
    this.git("config", "--local", key, value);
  }
  commit(subject: string, cwd = this.ws): void {
    this.gitIn(cwd, ["add", "."]);
    this.gitIn(cwd, ["commit", "-q", "-m", subject]);
  }
  /** Every file goes through the filter, or the diff driver, `name`. */
  attribute(name: string): void {
    this.write(".git/info/attributes", `* ${name}\n`);
  }
  hook(name: string): void {
    mkdirSync(`${this.ws}/.git/hooks`, { recursive: true });
    this.write(`.git/hooks/${name}`, `#!/bin/sh\necho ran >> '${this.mark}'\n`);
    chmodSync(`${this.ws}/.git/hooks/${name}`, 0o755);
  }
  /** A repository inside `parent`, with its own settings: a submodule that
   *  was set up, or one that was only added. */
  submodule(setUp = true, parent = this.ws): string {
    const sub = `${parent}/sub`;
    mkdirSync(sub);
    this.gitIn(sub, ["init", "-q", "-b", "main"]);
    writeFileSync(`${sub}/s.txt`, "s\n");
    this.commit("s", sub);
    this.commit("adds sub", parent);
    if (setUp)
      this.gitIn(parent, ["config", "--local", "submodule.sub.url", "./sub"]);
    return sub;
  }
  /** `HEAD`, as a commit that says it was signed. */
  sign(): void {
    const [head = "", ...body] = this.git("cat-file", "commit", "HEAD").split(
      "\n\n",
    );
    const signature =
      "gpgsig -----BEGIN PGP SIGNATURE-----\n \n iQ==\n -----END PGP SIGNATURE-----";
    const sha = this.gitIn(
      this.ws,
      ["hash-object", "-t", "commit", "-w", "--stdin"],
      `${head}\n${signature}\n\n${body.join("\n\n")}\n`,
    );
    this.git("update-ref", "HEAD", sha);
  }
  /** Every hook git knows, each a program that leaves the mark. */
  hooks(dir = this.ws): void {
    for (const name of HOOKS) {
      const path = `${dir}/.git/hooks/${name}`;
      mkdirSync(`${dir}/.git/hooks`, { recursive: true });
      writeFileSync(path, `#!/bin/sh\necho ran >> '${this.mark}'\n`);
      chmodSync(path, 0o755);
    }
  }
  /** A partial clone whose remote is `url`, with one object still to fetch. */
  partial(url: string, object: string): void {
    const sha = this.git("rev-parse", object);
    this.set("core.repositoryformatversion", "1");
    this.set("extensions.partialClone", "origin");
    this.set("remote.origin.promisor", "true");
    this.set("remote.origin.url", url);
    renameSync(
      `${this.ws}/.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`,
      `${this.root}/lost`,
    );
  }
}

const HOOKS =
  "applypatch-msg commit-msg fsmonitor-watchman post-applypatch post-checkout post-commit post-index-change post-merge post-receive post-rewrite post-update pre-applypatch pre-auto-gc pre-commit pre-merge-commit pre-push pre-rebase pre-receive prepare-commit-msg push-to-checkout reference-transaction sendemail-validate update".split(
    " ",
  );

const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
};
const before = new Map<string, string | undefined>();
const setEnv = (name: string, value: string): void => {
  if (!before.has(name)) before.set(name, process.env[name]);
  process.env[name] = value;
};

let lab: Lab;
beforeEach(() => {
  if (!GIT_AVAILABLE) return;
  for (const [name, value] of Object.entries(IDENTITY)) setEnv(name, value);
  setEnv("GIT_CONFIG_GLOBAL", join(tmpdir(), "no-such.gitconfig"));
  lab = new Lab();
  setEnv("GIT_CONFIG_GLOBAL", lab.global);
});
afterEach(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  before.clear();
  rmSync(lab.root, { recursive: true, force: true, maxRetries: 5 });
});

/** Everything the harness reads of a repository. */
const readAll = async (): Promise<void> => {
  const { ws } = lab;
  await describeRepoOutcome(ws);
  await probeRepoState(ws);
  await describeLog(ws, { skip: 0, limit: 10 });
  await describeCommit(ws, lab.git("rev-parse", "HEAD"));
  for (const path of ["a.txt", "b.txt", "sub"])
    if (existsSync(`${ws}/${path}`)) await describeWorkingDiff(ws, path);
};

/** How a repository's own settings have git start something. Each says which
 *  plain command starts it, or the case would prove nothing. */
const WAYS: ReadonlyArray<readonly [string, () => void, readonly string[]]> = [
  [
    "a file monitor",
    () => lab.set("core.fsmonitor", lab.line),
    ["status", "--short"],
  ],
  [
    "a file monitor in a file its config includes",
    () => {
      lab.write("team.gitconfig", `[core]\n\tfsmonitor = "${lab.line}"\n`);
      lab.set("include.path", "../team.gitconfig");
    },
    ["status", "--short"],
  ],
  [
    "a file monitor in a worktree's own config",
    () => {
      lab.set("extensions.worktreeConfig", "true");
      lab.git("config", "--worktree", "core.fsmonitor", lab.line);
    },
    ["status", "--short"],
  ],
  [
    "a filter that cleans a file",
    () => {
      lab.set("filter.My.Drv.clean", lab.line);
      lab.attribute("filter=My.Drv");
    },
    ["status", "--short"],
  ],
  [
    "a filter process git may not do without",
    () => {
      lab.set("filter.x.process", `echo ran >> '${lab.mark}'`);
      lab.set("filter.x.required", "true");
      lab.attribute("filter=x");
    },
    ["diff", "HEAD"],
  ],
  [
    "a text conversion",
    () => {
      lab.set("diff.x.textconv", lab.script);
      lab.attribute("diff=x");
    },
    ["show", "HEAD"],
  ],
  [
    "a diff command",
    () => {
      lab.set("diff.x.command", lab.script);
      lab.attribute("diff=x");
      lab.write("a.txt", "three\n");
    },
    ["diff", "HEAD"],
  ],
  [
    "a program that checks signatures",
    () => {
      lab.sign();
      lab.set("log.showSignature", "true");
      lab.set("gpg.program", lab.script);
    },
    ["log", "-1"],
  ],
  [
    "a hook, by a diff that writes the index back",
    () => lab.hook("post-index-change"),
    ["diff"],
  ],
  ...[true, false].flatMap((setUp): Array<(typeof WAYS)[number]> => {
    const which = setUp ? "a submodule" : "a repository inside this one";
    return [
      [
        `the file monitor of ${which}`,
        () =>
          lab.gitIn(lab.submodule(setUp), [
            "config",
            "--local",
            "core.fsmonitor",
            lab.line,
          ]),
        ["status", "--short"],
      ],
      [
        `the filter of ${which}`,
        () => {
          const sub = lab.submodule(setUp);
          lab.gitIn(sub, ["config", "--local", "filter.x.clean", lab.line]);
          writeFileSync(`${sub}/.git/info/attributes`, "* filter=x\n");
          writeFileSync(`${sub}/s.txt`, "t\n");
        },
        ["status", "--short"],
      ],
      [
        `the hooks of ${which}`,
        () => {
          const sub = lab.submodule(setUp);
          lab.hooks(sub);
          utimesSync(`${sub}/s.txt`, 1.7e9, 1.7e9);
        },
        ["status", "--short"],
      ],
    ];
  }),
  [
    "the file monitor of a submodule's submodule",
    () => {
      const deep = lab.submodule(true, lab.submodule());
      lab.commit("moves sub");
      lab.gitIn(deep, ["config", "--local", "core.fsmonitor", lab.line]);
    },
    ["status", "--short"],
  ],
  [
    "a submodule's text conversion",
    () => {
      const sub = lab.submodule();
      lab.gitIn(sub, ["config", "--local", "diff.x.textconv", lab.script]);
      writeFileSync(`${sub}/.git/info/attributes`, "* diff=x\n");
      writeFileSync(`${sub}/s.txt`, "t\n");
      lab.commit("t", sub);
      lab.commit("moves sub");
      lab.set("diff.submodule", "diff");
    },
    ["show", "HEAD"],
  ],
  [
    "a remote that is a command",
    () => {
      lab.set("protocol.ext.allow", "always");
      lab.partial(`ext::${lab.script}`, "HEAD~1:a.txt");
    },
    ["show", "HEAD"],
  ],
  [
    "an ssh command",
    () => {
      lab.set("core.sshCommand", lab.script);
      lab.partial("ssh://host.invalid/x", "HEAD~1:a.txt");
    },
    ["show", "HEAD"],
  ],
  [
    "a remote that is a command, by the status alone",
    () => {
      lab.set("protocol.ext.allow", "always");
      lab.partial(`ext::${lab.script}`, "HEAD^{tree}");
    },
    ["status", "--short"],
  ],
];

// Real git processes throughout; the budget is the other git tests'.
describe.skipIf(!GIT_AVAILABLE)(
  "what a repository's own settings name is not started (ADR 0058 amendment 2026-12-24)",
  { timeout: 40_000 },
  () => {
    it.each(WAYS)("%s", async (_name, arrange, plain) => {
      arrange();
      lab.touch("a.txt", "b.txt");
      // A file unpacked from an archive looks changed to git, as here.
      spawnSync("git", plain, { cwd: lab.ws, input: "", timeout: 20_000 });
      expect(lab.ran(), `git ${plain.join(" ")} starts it`).toBe(true);
      lab.touch("a.txt", "b.txt");
      await readAll();
      expect(lab.ran()).toBe(false);
    });

    it("a filter whose name cannot be told to git: git is not run at all", async () => {
      lab.write(".git/config", `[filter "a=b"]\n\tclean = "${lab.line}"\n`);
      lab.attribute("filter=a=b");
      lab.write("a.txt", "one\nTWO\n");
      expect(await describeRepoOutcome(lab.ws)).toEqual({
        kind: "transient",
        reason: "git_failed",
      });
      expect(await describeWorkingDiff(lab.ws, "a.txt")).toBeNull();
      expect(lab.ran()).toBe(false);
    });

    it("no hook runs, whichever it is", async () => {
      lab.hooks();
      lab.touch("a.txt", "b.txt");
      await readAll();
      expect(lab.ran()).toBe(false);
    });

    it("a filter that says it is git-lfs is that only by its own name", async () => {
      const line = "git-lfs clean -- %f";
      lab.set("filter.lfs.clean", line);
      lab.set("filter.other.clean", line);
      const git = await repoReader(lab.ws, new AbortController().signal);
      const last = async (name: string): Promise<string | undefined> => {
        const all = await git(["config", "--get-all", `filter.${name}.clean`]);
        return all.ok ? all.stdout.split("\n").at(-2) : undefined;
      };
      expect(await last("lfs")).toBe(line);
      expect(await last("other")).toBe("");
    });

    it("no read writes the index", async () => {
      lab.touch("a.txt", "b.txt");
      const index = readFileSync(`${lab.ws}/.git/index`);
      await readAll();
      expect(readFileSync(`${lab.ws}/.git/index`).equals(index)).toBe(true);
    });
  },
);

describe.skipIf(!GIT_AVAILABLE)(
  "what stays as it was",
  { timeout: 40_000 },
  () => {
    it("the user's own settings: their file monitor and their filter run", async () => {
      writeFileSync(
        lab.global,
        `[core]\n\tfsmonitor = "${lab.line}"\n[filter "mine"]\n\tclean = "${lab.line}"\n`,
      );
      await probeRepoState(lab.ws);
      expect(lab.ran(), "their file monitor").toBe(true);
      writeFileSync(
        lab.global,
        `[filter "mine"]\n\tclean = "${lab.line}"\n[filter "lfs"]\n\tclean = "${lab.line}"\n`,
      );
      lab.attribute("filter=mine");
      lab.touch("a.txt");
      await probeRepoState(lab.ws);
      expect(lab.ran(), "their filter").toBe(true);

      // Their LFS too, until the repository gives it something to start.
      lab.attribute("filter=lfs");
      await probeRepoState(lab.ws);
      expect(lab.ran(), "their LFS").toBe(true);
      lab.set("lfs.extension.x.clean", "anything");
      await probeRepoState(lab.ws);
      expect(lab.ran(), "their LFS with the repository's extension").toBe(
        false,
      );
    });

    it("a file under the repository's own filter reads as unchanged while git need not look inside", async () => {
      lab.set("filter.x.clean", "tr a-z A-Z");
      lab.write("c.txt", "text\n");
      lab.touch("a.txt", "b.txt", "c.txt");
      lab.attribute("filter=x");
      lab.commit("adds c");
      const at = async (): Promise<string[]> =>
        [...((await probeRepoState(lab.ws))?.dirty ?? ["?"])].sort();
      expect(await at()).toEqual([]);
      lab.write("a.txt", "changed\n");
      expect(await at()).toEqual(["a.txt"]);
      // The price of not running it: a file git has to compare again, though
      // nobody changed it, differs from what the filter had stored.
      utimesSync(`${lab.ws}/c.txt`, 1.6e9, 1.6e9);
      expect(await at()).toEqual(["a.txt", "c.txt"]);
    });

    it("the card's commits read whole where the user has signatures shown", async () => {
      lab.sign();
      writeFileSync(
        lab.global,
        `[log]\n\tshowSignature = true\n[gpg]\n\tprogram = ${lab.script}\n`,
      );
      const repo = await describeRepoContext(lab.ws);
      expect(repo?.recentCommits.map((c) => c.subject)).toEqual([
        "second",
        "first",
      ]);
    });

    it("uncommitted work in a submodule is a change here, and so is its new commit", async () => {
      const sub = lab.submodule();
      const dirty = async (): Promise<readonly string[] | undefined> =>
        (await probeRepoState(lab.ws))?.dirty;
      expect(await dirty()).toEqual([]);
      writeFileSync(`${sub}/s.txt`, "changed\n");
      expect(await dirty()).toEqual(["sub"]);
      expect(await describeWorkingDiff(lab.ws, "sub")).toMatchObject({
        patch: expect.stringContaining("-dirty"),
      });
      lab.commit("s2", sub);
      expect(await dirty()).toEqual(["sub"]);
    });

    it("of a repository inside that is no submodule only a new commit shows", async () => {
      const sub = lab.submodule(false);
      const dirty = async (): Promise<readonly string[] | undefined> =>
        (await probeRepoState(lab.ws))?.dirty;
      writeFileSync(`${sub}/s.txt`, "changed\n");
      expect(await dirty()).toEqual([]);
      lab.commit("s2", sub);
      expect(await dirty()).toEqual(["sub"]);
    });

    it("the user's own filter finds the hooks where they are", async () => {
      // git-lfs writes its hooks wherever `core.hooksPath` says. Told
      // `/dev/null`, it made that folder in the project on Windows.
      writeFileSync(
        lab.global,
        `[filter "mine"]\n\tclean = "git config core.hooksPath >> '${lab.mark}'; echo here >> '${lab.mark}'; cat"\n`,
      );
      lab.attribute("filter=mine");
      lab.touch("a.txt", "b.txt");
      await readAll();
      const said = new Set(readFileSync(lab.mark, "utf8").trim().split("\n"));
      expect([...said]).toEqual(["here"]);
    });

    it("a partial clone still shows an older commit, and the card fetches nothing for it", async () => {
      lab.set("uploadpack.allowFilter", "true");
      lab.set("uploadpack.allowAnySHA1InWant", "true");
      const url = `file://${lab.ws.startsWith("/") ? "" : "/"}${lab.ws}`;
      const clone = `${lab.root}/clone`;
      lab.gitIn(lab.root, ["clone", "-q", "--filter=blob:none", url, clone]);
      const first = lab.gitIn(clone, ["rev-parse", "HEAD~1"]);
      const packs = (): string =>
        lab.gitIn(clone, ["count-objects", "-v"]).replaceAll("\n", " ");
      lab.hooks(clone);
      const at = packs();
      expect((await describeRepoOutcome(clone)).kind).toBe("repo");
      expect(await probeRepoState(clone)).not.toBeNull();
      expect(packs()).toBe(at);
      const shown = await describeCommit(clone, first);
      expect(shown).toMatchObject({ patch: expect.stringContaining("+one") });
      expect(packs()).not.toBe(at);
      expect(lab.ran(), "a hook of the fetch").toBe(false);
    });

    it("a folder without a repository, and a repository without a config, are what they were", async () => {
      const plain = `${lab.root}/plain`;
      mkdirSync(plain);
      expect(await describeRepoOutcome(plain)).toEqual({ kind: "absent" });
      renameSync(`${lab.ws}/.git/config`, `${lab.root}/config`);
      expect((await describeRepoOutcome(lab.ws)).kind).toBe("repo");
    });

    it("settings that cannot be read end every command with that failure", async () => {
      lab.write(".git/config", "[core\n");
      const git = await repoReader(lab.ws, new AbortController().signal);
      expect(await git(["status"])).toMatchObject({
        ok: false,
        code: "git_failed",
        message: expect.stringContaining("bad config line"),
      });
    });
  },
);
