import { describe, expect, it } from "vitest";
import {
  binaryBasename,
  isInterpreted,
  isProjectTest,
  packageExecCommand,
  pinnedScript,
  programScope,
  RUNS_ITS_ARGUMENTS,
  runnerSubcommand,
} from "./program-identity.js";

/** A line's words, cut at blanks. */
const w = (line: string): string[] => line.split(" ");

describe("binaryBasename — the name a set is asked about", () => {
  it("drops the folder, .exe, the case and a version", () => {
    for (const [given, name] of [
      ["C:\\tools\\Python.EXE", "python"],
      ["/usr/bin/node", "node"],
      ["python3.12", "python3"],
      ["pip3.11", "pip3"],
      ["node18", "node"],
      ["perl5.38.2", "perl"],
      ["bash-5.2", "bash"],
      ["C:\\nodejs\\npx.cmd", "npx"],
      ["YARN.PS1", "yarn"],
      // A digit that is part of the name.
      ["sqlite3", "sqlite3"],
      ["tar", "tar"],
    ] as const)
      expect(binaryBasename(given), given).toBe(name);
  });
});

describe("packageExecCommand — the command a tool's subcommand runs", () => {
  it("reads it out from behind the tool's own words", () => {
    for (const [line, command] of [
      ["pnpm exec vitest run", "vitest run"],
      ["pnpm --filter web exec vitest", "vitest"],
      ["pnpm -C pkg exec -- tsc -b", "tsc -b"],
      // No script has that name, so pnpm runs the project's binary.
      ["pnpm eslint .", "eslint ."],
      ["pnpm bash -c x", "bash -c x"],
      ["yarn workspace web exec tsc", "tsc"],
      ["yarn workspaces foreach -j 2 exec tsc", "tsc"],
      ["yarn run tsx -e x", "tsx -e x"],
      ["yarn node -e x", "node -e x"],
      ["cargo +nightly watch -s x", "watch -s x"],
      ["npm exec --yes -- eslint .", "eslint ."],
      ["npm explore left-pad -- ls", "ls"],
      ["bun x eslint", "eslint"],
      ["uv run --with rich python -c x", "python -c x"],
      ["uv --directory sub run pytest", "pytest"],
      ["poetry run -C sub pytest", "pytest"],
      ["hatch run +py=3.12 test", "test"],
      ["conda run -n env python x.py", "python x.py"],
      ["mise exec node@20 -- node x.mjs", "node x.mjs"],
      ["nvm exec 20 node x.mjs", "node x.mjs"],
      ["direnv exec . npm test", "npm test"],
      ["bundle exec rake db:migrate", "rake db:migrate"],
    ] as const)
      expect(packageExecCommand(w(line)), line).toEqual(w(command));
  });

  it("is null for every other line, and for a body that is one text", () => {
    for (const line of [
      "pnpm run build",
      "pnpm test",
      "pnpm install",
      "pnpm why react",
      "npm exec -c x",
      "npm exec --call=x",
      "npm -c x exec",
      "npm test",
      "yarn install",
      "cargo build",
      "uv sync",
      "uv run",
      "git exec x",
      "constructor exec x",
    ])
      expect(packageExecCommand(w(line)), line).toBeNull();
  });
});

describe("runnerSubcommand — a package manager's words from its subcommand on", () => {
  const runnerWords = (argv: readonly string[]) =>
    runnerSubcommand(argv)?.words ?? null;
  it("steps over the options in front, and stops at a command text", () => {
    expect(runnerWords(w("npm --prefix web exec x"))).toEqual(["exec", "x"]);
    expect(runnerWords(w("npm run build -c x"))).toEqual(w("run build -c x"));
    expect(runnerWords(w("npm --silent -c x exec"))).toBeNull();
    expect(runnerWords(w("npm --call=x exec"))).toBeNull();
    expect(runnerWords(w("npm"))).toEqual([]);
    expect(runnerWords(w("constructor x"))).toBeNull();
    expect(runnerWords(w("npm --prefix -- publish"))).toEqual(["publish"]);
    expect(runnerWords(w("yarn workspace web add x"))).toEqual(["add", "x"]);
    expect(runnerWords(w("cargo +nightly --color always fmt"))).toEqual([
      "fmt",
    ]);
  });

  it("says where the first word may be an option's value (2026-12-25)", () => {
    const sure = (line: string) => runnerSubcommand(w(line))?.sure;
    for (const line of [
      "npm publish",
      "npm --prefix web publish",
      "npm --prefix=web --silent publish",
      "npm --silent -- publish",
      "pnpm -r publish",
    ])
      expect(sure(line), line).toBe(true);
    for (const line of [
      "npm --loglevel error publish",
      "npm -p publish",
      "npm -w --tag x publish",
      "npm --yes true publish",
    ])
      expect(sure(line), line).toBe(false);
  });
});

describe("pinnedScript — the file that says what an interpreter runs", () => {
  it("pins it, behind the interpreter's own word too", () => {
    for (const [line, pinned] of [
      ["node scripts/stats.mjs --json", "node scripts/stats.mjs"],
      ["python3.12 build.py", "python3.12 build.py"],
      ["php artisan migrate", "php artisan"],
      ["deno run x.ts", "deno run x.ts"],
      ["bun run x.ts", "bun run x.ts"],
      ["node inspect x.mjs", "node inspect x.mjs"],
      ["py -3.12-64 build.py x", "py -3.12-64 build.py"],
      ["java Tool.java x", "java Tool.java"],
      ["java -jar build/app.jar --port 1", "java -jar build/app.jar"],
      ["electron .", "electron ."],
    ] as const)
      expect(pinnedScript(w(line)), line).toEqual(w(pinned));
  });

  it("pins nothing where the words hold code, or a file from elsewhere", () => {
    for (const line of [
      "node",
      "node -e x",
      "node --require ./x.cjs a.mjs",
      "deno eval x",
      "deno repl",
      "bun x eslint",
      "tsx repl",
      "node ../x.mjs",
      "node a/../../x.mjs",
      "node /etc/x.mjs",
      "node C:x.mjs",
      "node ~/x.mjs",
      "deno run https://example.com/x.ts",
      "deno run npm:cowsay",
      "py -c x",
      "py -3 -c x",
      "pythonw -c x",
      "java -cp build Main",
      "java -jar ../other.jar",
      "erl -eval x",
      "node data:text/javascript,x",
      "npm test",
    ])
      expect(pinnedScript(w(line)), line).toBeNull();
    expect(pinnedScript(["node", 1])).toBeNull();
  });
});

describe("isInterpreted — a file, or a text, is what runs (2026-12-25)", () => {
  it("dotnet runs one, or builds what lies here", () => {
    for (const line of [
      "dotnet out/x.dll",
      "dotnet exec out/x.dll",
      "dotnet fsi x.fsx",
      "dotnet fsi",
      "dotnet app.cs",
      "node a.mjs",
      "java Tool.java",
    ])
      expect(isInterpreted(w(line)), line).toBe(true);
    for (const line of [
      "dotnet run",
      "dotnet test",
      "dotnet build -c Release",
      "dotnet --version",
      "npm test",
      "git status",
    ])
      expect(isInterpreted(w(line)), line).toBe(false);
  });

  it("and is remembered by that file alone", () => {
    for (const [line, pinned] of [
      ["dotnet out/x.dll a", "dotnet out/x.dll"],
      ["dotnet exec out/x.dll", "dotnet exec out/x.dll"],
      ["dotnet fsi x.fsx", "dotnet fsi x.fsx"],
      ["dotnet app.cs", "dotnet app.cs"],
      ["dotnet build", "dotnet"],
    ] as const)
      expect(programScope(w(line)), line).toBe(pinned);
    for (const line of ["dotnet fsi", "dotnet ../x.dll"])
      expect(programScope(w(line)), line).toBeUndefined();
  });
});

describe("programScope — what an approval for this task is remembered by", () => {
  const scope = (line: string): string | undefined => programScope(w(line));

  it("a program whose name says what runs: its name", () => {
    expect(scope("git commit -m x")).toBe("git");
    expect(scope("npm run build")).toBe("npm");
    expect(scope("./build.sh --fast")).toBe("./build.sh");
  });

  it("an interpreter: the script it runs, and nothing without one", () => {
    expect(scope("node scripts/a.mjs --json")).toBe("node scripts/a.mjs");
    expect(scope("php artisan migrate")).toBe("php artisan");
    for (const line of ["php -r x", "deno eval x", "python3.12 -c x", "lua"])
      expect(scope(line), line).toBeUndefined();
  });

  it("a program of the project's environment: that program behind the words before it (2026-12-24)", () => {
    expect(scope("uv run pytest -q")).toBe("uv run pytest");
    expect(scope("uv run python tools/a.py x")).toBe(
      "uv run python tools/a.py",
    );
    expect(scope("pnpm --filter web eslint .")).toBe(
      "pnpm --filter web eslint",
    );
    // The tool's name covered each of these.
    for (const line of [
      "uv run python -c x",
      "uv run bash -c x",
      "poetry run python -m x",
      "pnpm bash -c x",
      "pnpm node -e x",
      "conda run -n env sh -c x",
      "uv run uv run node -e x",
      "yarn tsx -e x",
      "yarn run node -e x",
      "cargo watch -s x",
    ])
      expect(scope(line), line).toBeUndefined();
    expect(scope("yarn build")).toBe("yarn build");
    expect(scope("yarn install")).toBe("yarn");
    expect(scope("cargo +nightly fmt")).toBe("cargo");
    expect(scope("cargo tauri build")).toBe("cargo tauri");
  });

  it("an option nobody knows may hide what runs (2026-12-24)", () => {
    for (const line of [
      "npm -c x exec",
      "npm --call=x exec",
      "npm --loglevel error exec x",
      "npm --loglevel error run build",
      "npm --offline true exec x",
      "pnpm --loglevel error run build",
      "uv run --torch-backend cpu python -c x",
    ])
      expect(scope(line), line).toBeUndefined();
    for (const [line, name] of [
      ["npm --silent run build", "npm"],
      ["npm --loglevel=error run build", "npm"],
      ["npm --prefix web run build", "npm"],
      ["pnpm -r --parallel run build", "pnpm"],
      ["uv run --frozen pytest -q", "uv run --frozen pytest"],
      ["uv run -m pytest", "uv run -m pytest"],
    ] as const)
      expect(scope(line), line).toBe(name);
  });

  it("git: its own words, behind options that only move it (2026-12-24)", () => {
    for (const line of [
      "git add .",
      "git -C sub commit -m x",
      "git --no-pager --git-dir=x.git tag v1",
      "git",
    ])
      expect(scope(line), line).toBe("git");
    for (const line of [
      "git merge-index rm -a",
      "git send-email --smtp-server=./x a.patch",
      "git difftool HEAD",
      "git co main",
      "git -c alias.x=!x x",
      "git --exec-path=./x add .",
    ])
      expect(scope(line), line).toBeUndefined();
  });

  it("variables set in front of it are part of what was approved (2026-12-24)", () => {
    expect(programScope(["PYTHONPATH=src", "pytest", "-q"])).toBe(
      "PYTHONPATH=src pytest",
    );
    expect(programScope(["A=1", "B=x y", "node", "a.mjs", "z"])).toBe(
      "A=1 B='x y' node a.mjs",
    );
    expect(programScope(["A=it's", "pytest"])).toBe("A='it'\\''s' pytest");
    // The words a scope is written in are its own.
    for (const scope of ["PYTHONPATH=src pytest", "B='x y' node a.mjs"])
      expect(programScope([scope])).toBe(scope);
    for (const line of ["A=1", "A=1 node -e x", "A=1 bash x.sh"])
      expect(scope(line), line).toBeUndefined();
  });

  it("a program that holds keys, changes the machine or opens files: never (2026-12-24)", () => {
    for (const line of [
      "gpg --list-keys",
      "certutil -decode a b",
      "security find-generic-password x",
      "reg query x",
      "crontab -l",
      "brew list",
      "dpkg -l",
      "nvm use 20",
      "direnv allow",
      "code .",
      "nix develop",
      "xcrun simctl list",
      // The names the third look found missing (2026-12-25).
      "systemsetup -getremotelogin",
      "scutil --dns",
      "wmic process list",
      "usermod -L x",
      "ssh-add -l",
      "op read x",
      "diskutil list",
    ])
      expect(scope(line), line).toBeUndefined();
    // What a version manager starts for one command is what counts.
    expect(scope("mise exec node@20 npm test")).toBe("mise exec node@20 npm");
  });

  it("the project's tests under deno and bun, wherever they lie in it (2026-12-24)", () => {
    for (const [line, name] of [
      ["deno test", "deno test"],
      ["deno test --allow-all src", "deno test"],
      ["bun test a.test.ts", "bun test"],
    ] as const) {
      expect(isProjectTest(w(line)), line).toBe(true);
      expect(scope(line), line).toBe(name);
    }
    for (const line of [
      "deno test ../x",
      "deno test https://example.com/x.ts",
      "bun test /x",
      "deno test ~/x",
      "deno run x.ts",
      "bun run test",
      "npm test",
      "bun test --preload data:text/javascript,1",
    ])
      expect(isProjectTest(w(line)), line).toBe(false);
    // With one that is none it has no name: `bun test` covered it.
    for (const line of [
      "bun test --preload data:text/javascript,1",
      "bun test --preload https://example.com/x.ts",
      "bun test ../x",
      "deno test ../x",
    ])
      expect(scope(line), line).toBeUndefined();
    expect(scope("bun run test")).toBe("bun run test");
  });

  it("a tool that fetches what it runs, a wrapper, a shell: never", () => {
    for (const line of [
      "pnpm exec vitest",
      "pnpm dlx cowsay",
      "npx cowsay",
      "npm exec eslint",
      "bunx cowsay",
      "yarn dlx cowsay",
      "nvm exec node npm test",
      "direnv exec . npm test",
      "bash build.sh",
      "timeout 5 npm test",
      "make build",
      "npx.cmd cowsay",
      "corepack pnpm run build",
      "tmux new-session x",
      "vim -c x",
      "parallel echo",
      "powershell -File x.ps1",
    ])
      expect(scope(line), line).toBeUndefined();
    expect(programScope([])).toBeUndefined();
    expect(programScope([""])).toBeUndefined();
  });

  it("every name that runs its arguments is refused by any spelling", () => {
    for (const name of RUNS_ITS_ARGUMENTS) {
      expect(programScope([name, "x"]), name).toBeUndefined();
      expect(programScope([`/usr/bin/${name}`, "x"]), name).toBeUndefined();
      expect(programScope([`${name.toUpperCase()}.EXE`, "x"]), name).toBe(
        undefined,
      );
    }
  });
});
