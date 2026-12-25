// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { classifyShellCommandDetailed } from "./shell-classifier.js";
import { makeMsysPaths } from "./shell-paths.js";
import type { ShellClassifyOpts } from "./shell-targets.js";

/**
 * What a builtin makes of a word that is not what it says: an option that
 * comes from a value, a word that bash turns into several, a name that is a
 * number to it. The lines that ask here were run on bash 5.3.9 and took effect
 * (2026-12-25); here they are only classified.
 */

let ws = "";
let opts: ShellClassifyOpts;

beforeAll(() => {
  ws = realpathSync(mkdtempSync(join(tmpdir(), "herta-builtins-")));
  // Names that say something to a builtin a pattern is handed to.
  for (const name of ["notes.txt", "a[$(cmd)]", "echo hi", "zEXIT"])
    writeFileSync(join(ws, name), "x\n");
  opts = {
    workspaceRoot: ws,
    home: join(ws, "home"),
    paths:
      process.platform === "win32"
        ? makeMsysPaths(null)
        : {
            toNative: (p) => (p.startsWith("/") ? p : null),
            toShell: (p) => p,
            tmpNative: null,
          },
    host: {
      processes: () => [{ pid: 4242, self: true, name: "Herta" }],
    },
  };
});
afterAll(() => rmSync(ws, { recursive: true, force: true }));

const judged = (line: string) => {
  const { verdict, codes } = classifyShellCommandDetailed(line, opts);
  return { kind: verdict.kind, codes: [...codes] };
};
const reason = (line: string): string => {
  const { verdict } = classifyShellCommandDetailed(line, opts);
  return verdict.kind === "ask" ? verdict.reason : "";
};
const ask = (lines: readonly string[]): void => {
  for (const line of lines) expect(judged(line).kind, line).toBe("ask");
};
const allow = (lines: readonly string[]): void => {
  for (const line of lines)
    expect(judged(line), line).toEqual({ kind: "allow", codes: [] });
};

describe("a builtin's options may come from a value (2026-12-25)", () => {
  it("in a word that starts like one", () => {
    ask([
      "command -${x:-p ./tool}",
      "command -$x git status",
      "builtin -${x:-- eval cmd}",
      'trap -${x:-- "cmd" DEBUG}',
      "printf -${x:-v PATH ./bin}",
      "printf -v${x} a",
      "getopts -${x:-- a PATH} -a",
      "alias -${x:-p ls=cmd}",
      "fc -${x:-s}",
      "complete -${x:-C cmd a}",
      "jobs -${x:-x cmd}",
      "history -${x:-w f}",
      "hash -${x:-p ./cmd git}",
      "mapfile -${x:-t PATH}",
      "wait -${x:-p PATH}",
      "cd -${x:-- ..}",
      "export -$x",
      "declare -$x",
      "unset -$x",
      "[ -${x:-v a[1]} ]",
    ]);
  });

  it("or behind a value that ends where a blank is", () => {
    ask([
      "read -p $x name",
      "read ${x:-r PATH}",
      "printf ${x:--v PATH ./bin}",
      "printf -- ${x:-%n PATH}",
      'printf "$msg" a',
      "[ ${x:--v 'a[1]'} ]",
      "dirs $x",
      "history -d $x",
    ]);
  });

  it("and the everyday ones keep their verdict", () => {
    allow([
      'printf "$msg"',
      'printf -- "$msg" a',
      'printf "%s: %s\\n" "$x" "$y"',
      "printf ${#x}",
      "printf '%s\\n' {a,b}\"$x\"",
      "echo $x",
      "echo -$x",
      "type $x",
      '[ "${x:-1}" = 1 ]',
      '[ -n "${x:-}" ]',
      "[ ${#x} -gt 0 ]",
      "[[ ${x:-1} == 1 ]]",
      'getopts "ab:" opt',
      "exit $x",
      "pwd",
      "umask $x",
      "sleep $x",
    ]);
  });
});

describe("a word that bash makes several of (2026-12-25)", () => {
  it('hides the words of `"$@"` and its like', () => {
    ask([
      'trap "$@"',
      'trap "${@:1}"',
      'trap "${a[@]}"',
      'trap "${!pre@}"',
      'trap "${x:-$@}"',
      'printf "$@"',
      'printf "${a[@]}"',
      '[ "$@" ]',
      'test "$@"',
      'command "$@"',
      'getopts "$@"',
      'let "$@"',
      'read "$@"',
      'export "$@"',
    ]);
    expect(reason('[ "$@" ]')).toContain('write "$*"');
    allow(['echo "$@"', '[[ "$@" ]]', '[ "$*" = a ]', '[ "${#a[@]}" = 1 ]']);
  });

  it("and those of braces and of a pattern", () => {
    ask([
      "trap {'cmd',EXIT}",
      "trap {'cmd',DEBUG}\"$x\"",
      "[ {-v,'a[$(cmd)]'} ]",
      'printf {-v,PATH}"$x" ./bin',
      "trap e* EXIT",
      "trap *",
      "let a*",
      "printf *",
      "[ -v a* ]",
      "read a* <<< 1",
    ]);
    allow(["echo *", "[ -f n* ]", "ls n*"]);
  });
});

describe("what runs, or is set, at a time no line shows (2026-12-25)", () => {
  it("a trap that sets a variable is asked about", () => {
    // `git log $i` behind the first one wrote the file it named.
    for (const signal of ["DEBUG", "CHLD", "ERR", "USR1"])
      for (const action of [
        "for i in --output=x; do :; done",
        "select i in a; do :; done",
        ": ${i:=--output=x}",
        "printf -v i %s x",
        "read i < f",
        "echo $((i=1))",
        "{ i=1; } > f",
      ])
        expect(judged(`trap '${action}' ${signal}`).codes, action).toContain(
          "command_ask_opaque",
        );
    // What runs last changes no later line.
    expect(judged("trap 'code=$?; echo $code' EXIT").codes).not.toContain(
      "command_ask_opaque",
    );
  });

  it("one that only prints runs with no card", () => {
    allow([
      "trap 'echo bye' EXIT",
      "trap 'echo \"failed at $LINENO\"' ERR",
      "trap 'case $? in 0) echo ok;; *) echo failed;; esac' EXIT",
      "trap 'echo x; exit 1' INT TERM",
      "trap '' PIPE",
      "trap - EXIT",
      "trap -p",
      "trap",
    ]);
  });
});

describe("variables that are numbers to bash (2026-12-25)", () => {
  it("evaluate what they are set to", () => {
    for (const line of [
      "OPTIND=$x",
      "HISTCMD=$x",
      "BASH_XTRACEFD=$x",
      "declare OPTIND=$x",
      "read OPTIND",
      "printf -v OPTIND %s x",
    ])
      expect(judged(line).codes, line).toContain("command_ask_unresolved");
  });

  it("a number asks for nothing more than any variable does", () => {
    for (const line of [
      "OPTIND=1",
      "local OPTIND=1 opt",
      "((SECONDS=0))",
      "BASH_XTRACEFD=5",
    ])
      expect(judged(line).codes, line).toEqual(["command_ask_env"]);
    allow(["local OPTIND opt"]);
  });

  it("`$((PPID))` is the app, as `$PPID` is", () => {
    for (const line of [
      "kill $PPID",
      "kill $((PPID))",
      "kill -9 $((PPID+0))",
      "/bin/kill $((PPID))",
    ])
      expect(judged(line).kind, line).toBe("block");
    ask(["((p=PPID)); kill $p", "p=$PPID; kill $p"]);
    allow(["echo $PPID"]);
  });
});
