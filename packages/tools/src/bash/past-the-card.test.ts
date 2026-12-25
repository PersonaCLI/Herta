// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  BackgroundHost,
  type PermissionRequest,
  permissionRemembers,
  type ToolContext,
} from "@herta/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBash } from "./find-bash.js";
import { makeBashRule } from "./rule.js";
import { classifyShellCommandDetailed } from "./shell-classifier.js";
import { makeMsysPaths, type ShellPaths } from "./shell-paths.js";
import type { ShellClassifyOpts } from "./shell-targets.js";

/**
 * Lines that ran, wrote or read with no card before 2026-12-24, one or two
 * for each way past it (ADR 0045 amendment 2026-12-24). Every one was run on
 * the released build and seen to do it; here they are only classified. What
 * must hold is that none is allowed: which card they get is checked where a
 * review may answer some cards and not others.
 */

let base = "";
let opts: ShellClassifyOpts;
const paths: ShellPaths =
  process.platform === "win32"
    ? makeMsysPaths(null)
    : {
        toNative: (p) => (p.startsWith("/") ? p : null),
        toShell: (p) => p,
        tmpNative: null,
      };

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "herta-card-")));
  const ws = join(base, "ws");
  for (const file of [
    "ws/notes.txt",
    "ws/src/deep/er/x.txt",
    "ws/--output=x3",
    "ws/.herta/memory/project.jsonl",
    "outside/deep/x.txt",
    "outside/secret.txt",
    "home/.bashrc",
  ]) {
    mkdirSync(dirname(join(base, file)), { recursive: true });
    writeFileSync(join(base, file), "x\n");
  }
  symlinkSync(join(base, "outside", "deep"), join(ws, "lnk"), "junction");
  opts = { workspaceRoot: ws, paths, home: join(base, "home") };
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const judged = (line: string) => {
  const { verdict, codes } = classifyShellCommandDetailed(line, opts);
  return { kind: verdict.kind, codes: [...codes] };
};

describe("no line runs without the card that shows it (2026-12-24)", () => {
  const ASKS: Readonly<Record<string, readonly string[]>> = {
    "a setting that changes how the next line is read": [
      "set -k; git diff GIT_EXTERNAL_DIFF='x'",
      "set -o keyword",
      "shopt -so keyword; git diff GIT_EXTERNAL_DIFF='x'",
      "set -H",
      "shopt -s -o history histexpand",
      "set -o posix; alias echo='git diff'",
      "alias echo='git diff'; shopt -s expand_aliases",
      "shopt -s cdable_vars; NODE_ENV=..; cd NODE_ENV",
      "shopt -s dotglob",
      "shopt -s globstar",
      "enable -n printf",
      "hash -p ./x git",
      "trap 'cd ..' DEBUG",
    ],
    "a locale in which a letter ends in a backslash or a bar": [
      "LC_ALL=ja_JP.SJIS",
      "export LANG=zh_CN.GBK",
      "LC_CTYPE=zh_TW.BIG5",
      "LC_ALL=ja_JP.SJIS > /dev/null",
      "LC_ALL=$NODE_ENV",
      "read -r LC_ALL < notes.txt",
      "printf -v LANG %s x",
      "for LANG in x; do :; done",
    ],
    "a text that is looked up in a catalogue, and run": [
      'TEXTDOMAINDIR=po; TEXTDOMAIN=x; echo $"hello"',
      "export TEXTDOMAIN=x",
    ],
    "the history builtin reads and writes files": [
      "history -w ../outside/h.txt",
      "history -a notes.txt",
      // Somebody's home, or the folder before this one: git reads any file
      // there against one here (review 2026-12-24).
      "git diff ~bob/secret.txt notes.txt",
      "git diff ~-/secret.txt notes.txt",
      "history -r ../outside/secret.txt; history",
      "history -n ../outside/secret.txt",
      "fc -s",
    ],
    "a quote, a comment or a heredoc that hid the next command": [
      "echo ok # don't\nx a\necho ok # won't",
      "# don't\nx a\n# won't",
      "echo ok # a ` b\nx a\necho ok # c ` d",
      "echo ok # <<EOF\nx a\nEOF",
      'echo "a\\\\" ; x a ; echo "b"',
      "echo 'a\\' ; x a ; echo 'b'",
      "echo $'\\'' ; x a ; echo ''",
      'echo $(echo ")" ; x a)',
      "echo $(true # )\nx a\n)",
      "echo $(case a in a) x a;; esac)",
      "echo $((1<<x))\ny a\nx",
      'cat <<E"O"F\nhi\nEOF\nx a\nE',
      "cat <<EOF-1\nhi\nEOF-1\nx a\nEOF",
      "cat <<EOF\na\nE\\\nOF\nx a\nEOF",
      "cat <<EOF\nit's $(x a) fine\nEOF",
      "cat <<$'\\cz'\n\x1a\nx a\n\x1a\x1a",
      "cat <<'\x01'\n\x01\x01\nx a\n\x01",
      "cat <<'\ud800'\n\ud801\nx a\n\ud800",
      "cat <<$'\\U0001F600'\n\\U0001F600\nx a\n\u{1f600}",
      'echo "${y:-"it\'s $(x a)"}"',
      "echo a |& x a",
      "case a in a) echo x;& b) x a;; esac",
      "echo a\\\n; x a",
    ],
    "a text bash reads twice, once to take it in and once to expand it": [
      'echo "$${y"\'$(x)\'"}"',
      'echo ${y:-"`echo "a\\" ; x ; echo \\"b"`"}',
      "echo \"${y:-$'\\x60x\\x60'}\"",
      "echo \"${y:+$'\\x24(x)'}\"",
      "NODE_ENV='$(x)'; echo \"${NODE_ENV$'@P'}\"",
      "NODE_ENV='a[$(x)]'; echo \"${HOME$':'NODE_ENV}\"",
      "NODE_ENV='a[$(x)]'; echo \"${$'!'NODE_ENV}\"",
    ],
    "text a builtin evaluates once more": [
      "printf -v 'a[$(x)]' y",
      "read 'a[$(x)]' <<< 1",
      "unset 'a[$(x)]'",
      "test -v 'a[$(x)]'",
      "[ -v 'a[$(x)]' ]",
      "[[ -v 'a[$(x)]' ]]",
      "declare 'a[$(x)]=1'",
      "declare -a 'a=($(x))'",
      "declare -n r='a[$(x)]'",
      "getopts a 'a[$(x)]' -a",
      "echo ${a['$(x)']}",
      "echo $(( '$(x)' ))",
      "let 'a[$(x)]=1'",
      "compgen -W '$(x)'",
      "mapfile -C 'x #' -c 1 < notes.txt",
      "true {a[$(x)]}>/dev/null",
      "echo ${ x; }",
      'echo "${v@P}"',
      "echo ${!v}",
    ],
    "arithmetic over a value the line does not show": [
      "read v <<< 'a[$(x)]'; echo $((v))",
      "for v in 'a[$(x)]'; do [[ $v -eq 1 ]]; done",
      "echo ${b[v]}",
      "echo ${HOME:v}",
      "let y=v",
      "((v))",
      // An assignment that bash may never come to makes no number.
      "let y=1/0 v=1; git diff $v",
      "[[ 5 -eq 6 && v=1 -eq 1 ]]; git diff $v",
      ": ${nosuch:+$((v=1))}; git diff $v",
      "case x in x) ;; $((v=1))) ;; esac; git diff $v",
      "unset 'a[v=1]'; git diff $v",
      "echo ${a[v=1]}; git diff $v",
      "test 1 -eq 2 && ((v=1)); git diff $v",
      "((v=1)) </nosuch/x; git diff $v",
      "for ((1/0; v=1; )); do break; done; git diff $v",
      "set -- 'a[$(x)]'; echo $(($1))",
      "NODE_ENV='a[$(x)]'; echo $((NODE_ENV))",
      "echo $((REPLY))",
    ],
    "a program of the project named like a builtin or a reader": [
      "./echo hi",
      "bin/printf x",
      "./[ x ]",
      "./cat notes.txt",
      "./git status",
      "echo $(bin/echo hi)",
    ],
    "a name that is another program from then on": [
      "git() { x; }",
      "function ls { x; }",
      "true() { ls; }; true",
      "sed() { ls; }",
      "coproc x a",
      "true {PATH}>/dev/null",
      "echo ${HOME:PATH=1}",
      "unset PATH",
      "export -n PATH",
      "printf '-vPATH' ./bin",
      "read -raPATH <<< ./bin",
      "wait -n -pPATH",
      "BASH_CMDS[git]=./x",
      "command_not_found_handle() { ls; }",
    ],
    "an option in a bundle, shortened, or made by a brace": [
      "git grep -nO./x.sh a",
      "git grep --open=./x.sh a",
      "git grep -{O..O}./x.sh a",
      "git log --outp=x",
      "sort -{o..o} x notes.txt",
      "sort --out x notes.txt",
      "file -bf notes.txt",
      "uniq notes.txt x",
      "xxd -p notes.txt x",
      "git branch --sort=refname -dq side",
      "git branch -v made",
      "git symbolic-ref --delet refs/heads/x",
      "npm test --node-opt=--require=./x.cjs",
      "node --test --experimental_loader ./x.mjs",
      "node --check --require=./x.cjs",
      "pytest -qpx",
    ],
    "an option put there by a substitution, a loop or a pattern": [
      "git diff $(echo --output=x)",
      'git diff "$(cat notes.txt)"',
      // A tag can be named with blanks: `x --output=…`.
      "git log $(git describe --tags --abbrev=0)..HEAD",
      'git log "$(cat notes.txt)"../x',
      'git log "$(cat notes.txt)".."$(cat notes.txt)"',
      'git log --end-of-options "$(cat notes.txt)"',
      "git diff -- $(git ls-files -m)",
      "git $(echo clean) -fdx",
      "git grep $(cat notes.txt) a",
      "sort $(echo -ox) notes.txt",
      "npm test $(echo --script-shell=./x)",
      "for f in --output=x1; do git diff $f; done",
      "git diff *x3",
      "for f in *x3; do git diff $f; done",
      "git cl* -fdx",
      "$(echo x) a",
    ],
    "a folder the shell does not really stand in": [
      "cd src/deep | true; echo x > ../outside/w.txt",
      "cd src/deep & echo x > ../outside/w.txt",
      "cd nosuch/dir; echo x > ../outside/w.txt",
      "false && cd src/deep; echo x > ../outside/w.txt",
      "(cd src/deep); echo x > ../outside/w.txt",
      "cd src/deep; true | cd ../..; cat ../../outside/secret.txt",
      "cd src/deep/er; for i in 1 2 3 4; do cd ..; done; cat outside/secret.txt",
      "pushd src >/dev/null; popd; popd; cat outside/secret.txt",
      `${"pushd . > /dev/null; ".repeat(40)}${"popd > /dev/null; ".repeat(40)}cat notes.txt`,
      "popd && cat notes.txt",
      "popd > /dev/null; echo *.txt",
      "popd; echo x > /dev/null 2> w.txt",
      "pushd +1; npm test",
      "cd .?; cat outside/secret.txt",
      "cd -P lnk/..; cat secret.txt",
      "echo x > lnk/../w.txt",
      "cat < lnk/../secret.txt",
    ],
    "a loop's item that is not what it was": [
      'for f in notes.txt; do f=../outside/secret.txt; cat "$f"; done',
      'for f in notes.txt; do read f <<< ../outside/secret.txt; cat "$f"; done',
      'for f in notes.txt; do printf -v f %s ../outside/secret.txt; cat "$f"; done',
      'for f in {notes.txt,../outside/secret.txt}; do cat "$f"; done',
      "for f in 'a\\'; do cat \"$f\" ../outside/secret.txt; done",
      'for d in ..; do echo x > "$d/outside/w.txt"; done',
    ],
    "a redirect the words hid": [
      "echo x >&$HOME",
      "echo x >&../outside/w.txt",
      "echo x 1<>../outside/w.txt",
      "echo x 2>&1>../outside/w.txt",
      "echo x &>/dev/nullx",
      "command -v ls > ../outside/w.txt",
      'echo "${v:-"it\'s"}" > ../outside/w.txt ; echo b',
      "echo x >\\\n../outside/w.txt",
    ],
    "a read of what the line does not name": [
      "date -f ../outside/secret.txt",
      "sort --files0-from=notes.txt",
      "git blame --conten=../outside/secret.txt notes.txt",
      "git diff --no-index notes.txt ../outside/secret.txt",
      "grep --recurs x .",
      "grep -nd recurse x .",
      "ls -RL .",
      "ps eww",
      "ps $(echo e)",
      "ls //server/share",
      "echo ../outside/*",
    ],
    "a dump of every variable, the keys among them": [
      "set",
      "declare",
      "declare -p",
      "export",
      "export -p",
      "typeset -p",
      "readonly",
      "compgen -e",
    ],
    "a local fetch that writes a file or sends one": [
      "curl -s -w '%output{../outside/w.txt}x' http://127.0.0.1:1",
      "curl -s --data-urlencode x@../outside/secret.txt http://127.0.0.1:1",
      "wget -q http://127.0.0.1:1",
    ],
    "git opening an editor or its manual": [
      "git config edit",
      "git config --global edit",
      "git log --help",
      "unset GIT_EDITOR",
      "export -n PAGER",
    ],
    "words handed to the project's own scripts": [
      "npm test ../outside/x.js",
      "npm test -- ~somebody/x.js",
      "npm test -- ~-/x.js",
      "npm test -- --setup-files ./x.js",
      "npm run lint -- --config ./x.js",
      "npm run typecheck -- --outDir x",
      "pnpm test -c./x.js",
      "vitest run --pool ./x.js",
    ],
  };

  for (const [way, lines] of Object.entries(ASKS))
    it(way, () => {
      for (const line of lines)
        expect(judged(line).kind, line).toMatch(/^(?:ask|block)$/);
    });

  it("a write into the harness's own state is refused in these spellings too", () => {
    for (const line of [
      "echo x > .herta/memory/x",
      "echo x > .her\\\nta/x",
      "echo x > $'\\456herta/x'",
      "echo x > src/../.herta/x",
      "cp -t.herta notes.txt",
      "cp -rt .herta/memory notes.txt",
      // A folder whose name begins like an option (2026-12-25).
      "cp -t -/../.herta notes.txt",
      "mv --target-directory --x/../.herta notes.txt",
      "cp --target=.herta notes.txt",
      "command -V ls > .herta/memory/x",
      "echo x > .\0herta/x",
    ])
      expect(judged(line).kind, JSON.stringify(line)).toBe("block");
  });

  it("a command handed to git is read as the command it is", () => {
    const code = (line: string) => judged(line).codes;
    expect(code("git submodule foreach 'touch x'")).toEqual([
      "command_ask_interpreter_inline",
    ]);
    expect(code("git bisect run npm test")).toEqual([
      "command_ask_interpreter_inline",
    ]);
    expect(code("git submodule foreach 'git pull'")).toEqual([
      "command_ask_network",
    ]);
    expect(code("git difftool -x 'rm -rf src' HEAD")).toEqual([
      "command_ask_destructive",
    ]);
    expect(code("git submodule foreach 'echo x > .git/hooks/y'")).toEqual([
      "command_ask_git_internals",
    ]);
    expect(code("git init --template=./t")).toEqual([
      "command_ask_git_internals",
    ]);
    expect(code("npm -c 'touch x' exec")).toEqual([
      "command_ask_download_exec",
    ]);
  });

  it("an extended pattern reaches what a star does not (2026-12-25)", () => {
    for (const line of [
      "cat @(.env)",
      "cat @(a|.env)",
      "cat < @(.env)",
      "cat @(.herta)/memory/project.jsonl",
      "cat *(x)@(.herta)/memory/project.jsonl",
      "cat ?(x)*(y).herta/memory/project.jsonl",
      "cat @(?(x).herta)/memory/project.jsonl",
      "cat ?(!(x)).herta/memory/project.jsonl",
      "cat *(x){.herta,}/memory/project.jsonl",
      "cat {x,}@(.herta)/memory/project.jsonl",
      "cat ?(a)*(b).env",
      "cat *(a){.env,x}",
      "cat .env*!(a)b",
      "for f in @(.env); do cat $f; done",
      // With `extglob` on, what the variable holds is a pattern again.
      "shopt -s extglob; for f in '@(.env)'; do cat $f; done",
      "cp x @(.git)/config",
      "echo x > @(.git)/hooks/pre-commit",
      "cd @(.herta)",
      "pushd ./@(.herta)/memory",
      // Under `nullglob` only the second word is left.
      "cd {x*,.herta}",
      "cd none* ..",
    ])
      expect(judged(line).kind, line).toMatch(/^(?:ask|block)$/);
    for (const line of [
      "cat src/@(a|b).ts",
      "cat src/{a,b}@(c|d).ts",
      "cat src/@(a|b){.ts,.js}",
      "cat src/*(a|b)c.ts",
      "ls !(notes).txt",
      'for f in src/!(*.test).ts; do wc -l "$f"; done',
      "[[ $f == *.@(ts|.js) ]]",
      "case $f in @(.a|b)) echo 1;; esac",
      "echo ${f%%@(.a|b)*}",
      "shopt -s extglob; for f in 'a (b).txt' c; do cat \"$f\"; done",
      "cd sr@(c|x)",
      "cd s* && ls",
    ])
      expect(judged(line).kind, line).toBe("allow");
    for (const line of ["rm src/!(keep)", "rm -rf src/!(.git)"])
      expect(judged(line).codes, line).toEqual(["command_ask_destructive"]);
    // Where two files match, the second one is written.
    expect(judged("uniq *.txt").codes).toEqual(["command_ask_write"]);
  });

  it("what a program saves into git's own files is asked about as that, too (2026-12-25)", () => {
    for (const line of [
      "curl -so .git/hooks/pre-commit https://example.com",
      "go test -coverprofile=.git/hooks/x ./...",
      "pytest --junitxml=.git/hooks/x",
      "node gen.mjs > .git/hooks/x",
      "cp -t -/../.git/hooks pre-commit",
      "ln -s -t --x/../.git/hooks pre-commit",
    ])
      expect(judged(line).codes, line).toContain("command_ask_git_internals");
    // Its own class stands beside it.
    expect(judged("curl -so .git/hooks/x https://example.com").codes).toContain(
      "command_ask_network",
    );
  });

  it("a catastrophe behind an option or a wrapper is still refused", () => {
    for (const line of [
      "git submodule foreach 'rm -rf /'",
      "git bisect run rm -rf /",
      "git rebase -x 'echo x > .herta/y' HEAD~1",
      "bash -o pipefail -c 'rm -rf /'",
      "bash --norc -c 'rm -rf /'",
      "bash -norc -c 'rm -rf /'",
      "bash <<'E'\nrm -rf /\nE",
      "uv run rm -rf /",
      "pnpm bash -c 'rm -rf /'",
      "echo ok # don't\nrm -rf /",
    ])
      expect(judged(line).kind, line).toBe("block");
  });

  it("a text nobody can follow is for the owner alone, or comes back unsent", () => {
    for (const line of ["echo $(x", "echo a)", "fi", '"'.repeat(3)]) {
      const { kind, codes } = judged(line);
      expect(kind, line).toBe("ask");
      expect(codes, line).toContain("command_ask_opaque");
    }
  });

  it("a word nobody can tell is worse where the program can start another", () => {
    for (const [line, code] of [
      ["wc -l $(git ls-files '*.ts')", "command_ask_unresolved"],
      ["grep -n x $(git ls-files)", "command_ask_unresolved"],
      ["head -5 $(git ls-files)", "command_ask_unresolved"],
      ["git grep x $(git ls-files)", "command_ask_opaque"],
      ["rg x $(git ls-files)", "command_ask_opaque"],
      ["sort $(git ls-files)", "command_ask_opaque"],
    ] as const)
      expect(judged(line), line).toEqual({ kind: "ask", codes: [code] });
  });

  // On a Mac the shell may be bash 3.2 or a later one, and a name that only
  // one of them opens was checked for neither (2026-12-25).
  it("a word that two versions of bash read differently asks on a Mac", () => {
    for (const line of [
      "cat {a}<notes.txt",
      "cat $'\\u0061'",
      "cat x{01..03}",
      "cat x{1..5..2}",
      "cat {1..b}{1,2}",
    ]) {
      const on = (legacy: boolean) =>
        classifyShellCommandDetailed(line, { ...opts, legacy }).verdict.kind;
      expect(on(false), line).toBe("allow");
      expect(on(true), line).toBe("ask");
    }
  });

  it("a computed word that can be no option leaves the command its class", () => {
    for (const [line, code] of [
      // macOS's bash 3.2 takes the `'` for an open quote, and refuses the line.
      [
        "git commit -m \"$(cat <<'EOF'\nfix: it's\nEOF\n)\"",
        process.platform === "darwin" ? "opaque" : "vcs",
      ],
      ['git commit -am "Release $(cat notes.txt)"', "vcs"],
      ['git commit --no-verify -m "$(cat notes.txt)"', "vcs"],
      ['git commit -m "a" -m "$(cat notes.txt)"', "vcs"],
      ['git commit --message="$(cat notes.txt)"', "vcs"],
      ['git tag -a v1 -m "$(cat notes.txt)"', "vcs"],
      ['git stash push -u -m "$(cat notes.txt)"', "vcs"],
      ['git tag "v$(cat notes.txt)"', "vcs"],
      ['git add -- "$(cat notes.txt)"', "vcs"],
      ['git push origin HEAD:"$(cat notes.txt)"', "network"],
      ['node src/a.js "$(cat notes.txt)"', "interpreter"],
      ['go build -ldflags "-X main.v=$(cat notes.txt)"', "unknown"],
    ] as const)
      expect(judged(line).codes, line).toEqual([`command_ask_${code}`]);
    for (const line of [
      'git log --since="$(date -d yesterday)" --oneline',
      'git log --author="$(git config user.name)"',
      "git show $(git rev-list -1 HEAD -- src)",
      "git log --after=$(date +%F)",
    ])
      expect(judged(line).kind, line).toBe("allow");
  });

  it("one that can be an option is asked about as a program nobody sees", () => {
    for (const line of [
      "git commit -m $(cat notes.txt)",
      'git commit "$(cat notes.txt)"',
      'git commit -F -m "$(cat notes.txt)"',
      'git commit -a"$(cat notes.txt)"',
      'git branch -m "$(cat notes.txt)"',
      'git grep "$(cat notes.txt)"',
      'git tag -F -- "$(cat notes.txt)"',
      'node "$(cat notes.txt)" src/a.js',
      'node -r "$(cat notes.txt)" src/a.js',
      'npm test -- "$(cat notes.txt)"',
    ])
      expect(judged(line).codes, line).toEqual(["command_ask_opaque"]);
    // No option, but what an allowed command is handed is read all the same.
    for (const line of [
      'git diff "a$(cat notes.txt)" "b$(cat notes.txt)"',
      'git diff -- "$(cat notes.txt)"',
      "git diff -- $(git ls-files -m)",
      'rg -- "$(cat notes.txt)"',
    ])
      expect(judged(line).codes, line).toEqual(["command_ask_unresolved"]);
  });

  it("git's options that name no program: what a computed one can do is write a file", () => {
    for (const [line, risk] of [
      ['git log -m "$(cat notes.txt)"', "workspace_write"],
      ['git log --author --grep "$(cat notes.txt)"', "workspace_write"],
      ["git diff $(git ls-files -m)", "workspace_write"],
      ["git add $(git ls-files -m)", "workspace_write"],
      ["git diff -- $(git ls-files -m)", "workspace_read"],
    ] as const)
      expect(
        classifyShellCommandDetailed(line, opts).verdict,
        line,
      ).toMatchObject({ kind: "ask", code: "command_ask_unresolved", risk });
    for (const line of [
      // The end of a name in the repository.
      'git log origin/main.."$(cat notes.txt)"',
      // One word that ends in `..HEAD`: no option, and no file (2026-12-25).
      'git log --oneline "$(git describe --tags --abbrev=0)"..HEAD',
      'git log "$(git describe --tags --abbrev=0)..HEAD" --oneline',
      'git diff --stat "$(git describe --tags)"...origin/main',
      // Behind `--` git takes anything for a path of the repository.
      'git show -- "$(cat notes.txt)"',
      'git log --oneline -5 -- "$(dirname src/a.ts)"',
      "git log -p -- $(cat notes.txt)",
      'git blame -L 1,5 -- "$(cat notes.txt)"',
      "git status --short -- $(git ls-files -m)",
    ])
      expect(judged(line).kind, line).toBe("allow");
    // `-S` takes the `--` for what it looks for.
    expect(judged('git log -S -- "$(cat notes.txt)"').codes).toEqual([
      "command_ask_unresolved",
    ]);
  });

  it("a program that is itself computed is the owner's to read, a pattern is not", () => {
    for (const line of [
      "$(cat notes.txt)",
      "`cat notes.txt`",
      "$X notes.txt",
      "x=$(cat notes.txt); $x",
      '"$(npm bin)/eslint" .',
    ])
      expect(judged(line).codes, line).toContain("command_ask_opaque");
    expect(judged("./src/x*").codes).toEqual(["command_ask_unresolved"]);
  });

  it("a `cd` into one of a few folders is followed into each", () => {
    for (const line of [
      'for d in src/*/; do (cd "$d" && ls); done',
      "cd src/d*",
      'for d in src/deep; do cd "$d"; ls; cd ../..; done; ls',
    ])
      expect(judged(line).kind, line).toBe("allow");
    for (const line of [
      // The second one's `cd ../..` goes to `src`, not back.
      'for d in src/deep src/deep/er; do cd "$d"; cd ../..; done',
      // One of them is a link out of the workspace.
      'for d in *; do (cd "$d" && ls); done',
      "cd l*",
      'cd "$(dirname src/a.ts)"',
    ])
      expect(judged(line).codes, line).toContain("command_ask_cwd_escape");
  });

  it("a card says what is so: a new local is no list, a number is no command", () => {
    const reason = (line: string): string => {
      const { verdict } = classifyShellCommandDetailed(line, opts);
      return verdict.kind === "ask" ? verdict.reason : "";
    };
    expect(reason('f() { local x=$1; echo "$x"; }; f hi')).not.toContain(
      "may read",
    );
    for (const line of [
      "f() { local -a x; local x=$1; }; f hi",
      "f() { local x; x[1]=2; local x=$1; }; f hi",
      "f() { read -a x; local x=$1; }; f hi",
      "declare x=$1",
    ])
      expect(reason(line), line).toContain("may read");
    expect(reason("node a.js & PID=$!; kill $PID")).toContain("<number>");
  });

  it("a pattern that matches more is for the owner, and the card says how to do without", () => {
    for (const [line, says] of [
      ["shopt -s dotglob; ls src/*", "ls -A"],
      ["shopt -s nocaseglob", "upper and lower case"],
    ] as const) {
      const { verdict } = classifyShellCommandDetailed(line, opts);
      expect(verdict, line).toMatchObject({
        code: "command_ask_opaque",
        risk: "workspace_write",
      });
      expect(verdict.kind === "ask" && verdict.reason).toContain(says);
    }
    expect(judged("shopt -u dotglob nocaseglob globstar").kind).toBe("allow");
  });

  it("`.?` is `..` as well to a bash before 5.2 (2026-12-25)", () => {
    const older = { ...opts, paths: { ...paths, skipsDots: false } };
    const kinds = (line: string) =>
      [opts, older].map(
        (o) => classifyShellCommandDetailed(line, o).verdict.kind,
      );
    for (const line of [
      "cat src/.?/.?/x",
      "cat .[.]/x",
      "ls -d .*",
      "head -1 ..*/x",
      "echo x > .?/w.txt",
      "cd .?/.? && cat x",
    ])
      expect(kinds(line)[1], line).toBe("ask");
    // A name that has to hold more than two dots is none.
    for (const line of ["cat .e*/x", "ls *.txt", "cat src/.a*"])
      expect(kinds(line), line).toEqual(["allow", "allow"]);
  });

  it("more folders in a row than anybody follows are the owner's (2026-12-25)", () => {
    const from = performance.now();
    const { codes } = judged("cd src; ".repeat(5000));
    expect(codes).toContain("command_ask_opaque");
    expect(performance.now() - from).toBeLessThan(8000);
    expect(judged("cd src/deep && ls && cd ../.. && ls").kind).toBe("allow");
  });

  it("the card of a computed operand says what the program does to it", () => {
    for (const [line, risk] of [
      ["rm $(cat notes.txt)", "workspace_write"],
      ['rm "$f"', "workspace_write"],
      ["kill $(cat notes.txt)", "workspace_write"],
      ["sed -i s/a/b/ $(git ls-files)", "workspace_write"],
      ["wc -l $(git ls-files)", "workspace_read"],
    ] as const) {
      const { verdict } = classifyShellCommandDetailed(line, opts);
      expect(verdict, line).toMatchObject({
        kind: "ask",
        code: "command_ask_unresolved",
        risk,
      });
    }
  });

  it("no program that runs without a card may be another from then on (2026-12-25)", () => {
    // A function called `sed` was one: every later `sed -n 1p a` ran it.
    for (const line of [
      "cat a",
      "ls",
      "head a",
      "tail a",
      "wc a",
      "sort a",
      "uniq a",
      "cut -c1 a",
      "tr a b",
      "nl a",
      "sed -n 1p a",
      "grep x a",
      "rg x a",
      "find . -name x",
      "diff a b",
      "comm a b",
      "paste a b",
      "rev a",
      "tac a",
      "git status",
      "npm test",
      "pnpm test",
      "pytest",
      "cargo test",
      "go test ./...",
      "node --version",
      "npx --version",
      "vitest run",
      "ps",
      "pgrep x",
      "netstat -an",
      "ss -l",
      "tasklist",
      "lsof -i",
      "du -sh .",
      "df -h",
      "stat a",
      "file a",
      "which node",
      "where node",
      "basename a/b",
      "dirname a/b",
      "date",
      "sleep 1",
      "whoami",
      "uname -a",
      "curl -s http://localhost:1",
      "xxd a",
      "od a",
      "hexdump a",
      "sha256sum a",
      "md5sum a",
      "test -f a",
      "time cat a",
      "free",
      "uptime",
    ]) {
      expect(judged(line).kind, line).toBe("allow");
      const name = line.split(" ", 1)[0];
      expect(judged(`${name}() { :; }`).codes, line).toContain(
        "command_ask_opaque",
      );
    }
  });

  it("a quote among braces, and a value put between them, hide no word (2026-12-25)", () => {
    for (const line of [
      // Without its quotes each is one harmless word, or braces of others.
      'git grep -e {""},-O./evil.sh,x}',
      'cat {""},/etc/hosts}',
      'cat {""},.herta/memory/project.jsonl}',
      'cat {1."."3}/x',
      "cat {'a',/etc/hosts}",
      'cat {a," "}/x',
      "sort {'a',-onotes.txt}",
      // bash looks for the braces before it puts the value in.
      "for f in 'a b'; do sort {$f,-onotes.txt}; done",
      "for f in ' x'; do cat {$f,/etc/hosts}; done",
    ])
      expect(judged(line).kind, line).not.toBe("allow");
    for (const line of [
      "cat {notes,b}.txt",
      'ls "src/[id]"/*',
      "ls src/[id]/*",
      'for f in a.ts b-c.ts; do cat "src/[id]/$f"; done',
      'for f in a.ts b-c.ts; do cat src/[id]/"$f"; done',
      "for f in a b; do cat src/$f*.ts; done",
      'for f in src/[ab]*.ts; do wc -l "$f"; done',
      "for f in 'src/[id].ts'; do cat \"$f\"; done",
      'cat src/{"a","b"}.ts',
      "for f in src/{'a','b'}.ts; do cat $f; done",
      'for f in src/*.ts; do echo "[$f]"; done',
      'for f in src/*; do echo "== [$f] =="; head -3 "$f"; done',
      'for f in src/*.ts; do echo "- [$f]($f)"; done',
      'for f in src/*.ts; do printf "[$f]\\n"; done',
    ])
      expect(judged(line).kind, line).toBe("allow");
  });

  it("a quote in a pattern hides neither a name nor an expression (2026-12-25)", () => {
    const run = "$(bash x.sh - >&2)";
    for (const line of [
      'export PATH=./b["-"]n; sort notes.txt',
      'declare -x NODE_OPTIONS=--require=./x.js["-"]; npm test',
      `export PS4=x/['${run}']; set -x; echo a`,
      `declare OPTIND=1/a['${run}']`,
      `let 1/a['${run}']`,
      `[[ a['${run}'] -eq 1 ]]`,
      `printf -v q['${run}'] x`,
      `test -v q['${run}']`,
      `for x in a['${run}']; do [[ $x -eq 1 ]]; done`,
      `for y in 'b[${run}]'; do let 1/x[y"-"1]; done`,
      // What stands behind it was dropped from the text, a way out with it.
      "shopt -s extglob; cat @(.a)'\\..\\..\\outside\\secret.txt'",
    ])
      expect(judged(line).kind, line).not.toBe("allow");
  });

  it("a file's name is no number (2026-12-25)", () => {
    // One called `a[$(cmd)]` runs that command.
    for (const line of [
      'for i in *; do [[ "$i" -eq 1 ]]; done',
      'for i in ?*; do if [[ 3 -lt "$i" ]]; then echo big; fi; done',
      'for i in *; do let "x=$i"; done',
      'for i in *; do test -v "q[$i]"; done',
      'for i in *; do printf -v "q[$i]" x; done',
      "shopt -s extglob; let 1+(x)",
    ])
      expect(judged(line).kind, line).not.toBe("allow");
    for (const line of [
      "for i in 1 2 3; do [[ $i*2 -gt 3 ]] && echo $i; done",
      'for f in src/*; do [[ ${#f} -gt 3 ]] && echo "$f"; done',
      'for f in *.ts; do [[ $f == *.test.ts ]] || echo "$f"; done',
    ])
      expect(judged(line).kind, line).toBe("allow");
  });

  it("a word every object has for a property is a word like any other (2026-12-25)", () => {
    for (const word of [
      "constructor",
      "toString",
      "hasOwnProperty",
      "__proto__",
    ]) {
      for (const line of [
        `${word} x`,
        `git ${word}`,
        `npm ${word}`,
        `npm config ${word}`,
        `pytest --${word}`,
        `sudo ${word}`,
      ])
        expect(judged(line).kind, line).toBe("ask");
      expect(judged(`echo ${word}`).kind, word).toBe("allow");
    }
  });

  it("the everyday lines keep their verdict", () => {
    for (const line of [
      "git status",
      "git diff HEAD~1 -- src",
      "git log --oneline -20 | head",
      "git log $(git merge-base main HEAD)..HEAD --oneline",
      "git grep -n 'don.t' -- '*.ts'",
      "git branch -a",
      "git diff --stat && git status --short",
      "cd src && ls -la",
      "cd src/deep && cat er/x.txt; cd ..; ls",
      "(cd src && ls)",
      'for f in notes.txt src/deep/er/x.txt; do head -5 "$f"; done',
      "for ((i=0;i<3;i++)); do echo $i; done",
      "echo $((1 + 2))",
      "echo \"it's\" # don't",
      "cat <<'EOF'\nit's $(fine)\nEOF",
      "npm test 2>&1 | tail -40",
      "npm test -- -t 'some name'",
      "npm test; echo $?",
      "set -euo pipefail; npm test",
      "[ -f notes.txt ] && cat notes.txt",
      "[[ -d src ]] && ls src",
      "ls *.txt",
      "wc -l src/deep/er/*.txt",
      "sort notes.txt | uniq -c | sort -rn | head",
      "sed -n '1,40p' notes.txt",
      "grep -n x notes.txt | cut -d: -f1",
      "diff notes.txt src/deep/er/x.txt",
      "test -f notes.txt || echo none",
      "true; echo done",
      "greet() { echo hi; }",
      "popd",
      "popd > /dev/null; echo back",
      "for i in {1..500}; do echo $i; done",
      `for a in ${"1 ".repeat(10)}; do for b in ${"1 ".repeat(10)}; do for c in ${"1 ".repeat(10)}; do echo $a$b$c; done; done; done`,
      Array.from({ length: 700 }, (_, i) => `echo ${i}`).join("\n"),
      `${"pushd . > /dev/null; ".repeat(20)}${"popd > /dev/null; ".repeat(20)}cat notes.txt`,
      "export LANG=en_US.UTF-8 LC_ALL=C",
      "LC_ALL=C sort notes.txt",
      "LC_ALL=zh_CN.GBK grep -n x notes.txt",
      `cat ${"none/".repeat(3000)}notes.txt`,
    ])
      expect(judged(line), line.slice(0, 80)).toEqual({
        kind: "allow",
        codes: [],
      });
    // As a short one that climbs does.
    expect(judged(`cat ${"src/../".repeat(3000)}notes.txt`)).toEqual({
      kind: "ask",
      codes: ["command_ask_reader_path"],
    });
  });

  it("a shell that is given another locale reads its text by that", () => {
    for (const [line, codes] of [
      ["LC_ALL=ja_JP.SJIS bash -c 'echo hi'", ["opaque", "unknown"]],
      ["env LC_ALL=ja_JP.SJIS bash -c 'echo hi'", ["opaque", "unknown"]],
      ["LC_ALL=C.UTF-8 bash -c 'echo hi'", ["unknown"]],
      // `greet` may be a function of an earlier line.
      ["LC_ALL=ja_JP.SJIS greet", ["opaque", "unknown"]],
    ] as const)
      expect(judged(line).codes, line).toEqual(
        codes.map((code) => `command_ask_${code}`),
      );
  });

  it("what a traced line will run is for the owner alone, however `PS4` got it", () => {
    for (const line of [
      "PS4='+ $(x) '",
      "PS4='+ \\044(x) '",
      "PS4+='`x`'",
      "PS4[0]='$(x)'",
      "PS4=('$(x)')",
      'PS4="$(cat notes.txt)"',
      "PS4=$NODE_ENV",
      "read -r PS4 < notes.txt",
      "printf -v PS4 %s x",
      "mapfile PS4 < notes.txt",
      "for PS4 in x; do :; done",
      "getopts ab PS4",
      ": ${PS4:=x}",
      "export PS4='$(x)'",
      "declare PS4='$(x)'",
    ])
      expect(judged(line).codes, line).toContain("command_ask_opaque");
    expect(judged("PS4='+ '").codes).toEqual(["command_ask_env"]);
  });
});

describe("what one approval covers (ADR 0026 amendment 2026-12-24)", () => {
  /** What the rule hands the cache, and the cache makes of it. */
  const remembers = async (
    command: string,
  ): Promise<ReturnType<typeof permissionRemembers>> => {
    const call = { id: "x", tool: "bash", input: { command } };
    const verdict = await makeBashRule({ bashPath: findBash() })(call, {
      workspaceRoot: opts.workspaceRoot,
      bg: new BackgroundHost(),
    } as unknown as ToolContext);
    expect(verdict.kind, command).toBe("ask");
    return permissionRemembers({
      ...verdict,
      call,
    } as unknown as PermissionRequest);
  };
  const scope = async (command: string): Promise<string | undefined> =>
    (await remembers(command))?.scope;

  it("a line of one program is remembered by it", async () => {
    for (const [line, expected] of [
      ["prettier --write notes.txt", "prettier"],
      ["npm run build -- --base=/app/", "npm"],
      ["git add . && git commit -m x", "git"],
      ["cd src && prettier --write .", "prettier"],
      ["command prettier --write .", "prettier"],
      ["prettier --write . | tail -3", "prettier"],
      // What the shell keeps for itself (2026-12-25).
      ['npm run build; status=$?; echo "exit $status"', "npm"],
      ["code=0; prettier --write . || code=$?; exit $code", "prettier"],
      // A script and a string of its own look like paths (2026-12-25).
      ["jq -r '.[] | \"\\(.name) \\(.at)\"' data.json", "jq"],
      ["sed -E 's/(a)\\.(b)/\\2.\\1/g' notes.txt", "sed"],
      ["sed -i -e 's/x: \"(.*)\"/\\1/p' notes.txt", "sed"],
      ["awk '/\\.ts$/ {print $1}' notes.txt", "awk"],
    ] as const)
      expect(await scope(line), line).toBe(expected);
    // The same text as a file is a file.
    for (const line of [
      "sed -E 's/a/b/' ../other/notes.txt",
      "awk '/a/ {print $1}' ../other/notes.txt",
      ...(process.platform === "win32"
        ? ["sed '/c/d' /c/d", "jq '\\(x\\..\\Users\\x' data.json"]
        : []),
    ])
      expect(await scope(line), line).toBeUndefined();
  });

  it("a program that needed no approval is none of it (2026-12-25)", async () => {
    expect(await scope("npm test && git commit -m x")).toBe("git");
    expect((await remembers("echo x > a.log && git status"))?.reach).toEqual({
      kind: "files",
    });
    expect((await remembers("npm test > a.log 2>&1"))?.reach).toEqual({
      kind: "files",
    });
    // A variable that programs read is not the shell's own.
    for (const line of [
      "export status=1; npm run build",
      "PATH=./x; npm run build",
      "FOO=1; npm run build",
      "status=$(cat notes.txt); npm run build",
    ])
      expect(await scope(line), line).toBeUndefined();
  });

  it("a script whose output goes to a file is that script, and the file (2026-12-25)", async () => {
    const kept = await remembers("python3 scripts/gen.py > out.json");
    expect(kept?.scope).toContain("python3 scripts/gen.py");
    expect(kept?.reach).toMatchObject({ kind: "program", files: true });
    expect((await remembers("python3 scripts/gen.py"))?.scope).toBe(
      kept?.scope,
    );
    for (const line of [
      "python3 -c 'print(1)' > out.json",
      "python3 scripts/gen.py > ../outside/out.json",
      "python3 scripts/gen.py > out.json; node x.mjs",
    ])
      expect(await remembers(line), line).toBeUndefined();
  });

  it("a file outside the workspace is none of it", async () => {
    for (const line of [
      "prettier --write ../outside/x.ts",
      "prettier --write . && prettier --write ../outside",
      "tar -xf a.tgz -C ../outside",
      "tar -xf a.tgz -C../outside",
      "mytool --out=../outside/new.txt",
      "mytool lnk/../secret.txt",
      `mytool ${paths.toShell(join(opts.workspaceRoot, "..", "home"))}`,
    ])
      expect(await scope(line), line).toBeUndefined();
  });

  it("a second program, a text or a word nobody can tell is none of it", async () => {
    for (const line of [
      "git add x && node x.mjs",
      "PATH=./x git add .",
      "$x add .",
      "git $(cat notes.txt)",
      "git() { x; }; git add .",
    ])
      expect(await scope(line), line).toBeUndefined();
  });

  it("the files a line writes itself are remembered as the editor's are", async () => {
    for (const [line, reach] of [
      ["echo x > new.txt", { kind: "files" }],
      ["cat > new.txt <<'EOF'\nx\nEOF", { kind: "files" }],
      ["mkdir -p out && echo x > out/new.txt", { kind: "files" }],
      ["echo x | tee new.txt", { kind: "files" }],
      [
        "npm run build > build.log 2>&1",
        { kind: "program", program: "npm", files: true },
      ],
      [
        "echo x > package.json; touch y",
        { kind: "program", program: "touch", files: true },
      ],
      ["npm run build", { kind: "program", program: "npm" }],
    ] as const)
      expect((await remembers(line))?.reach, line).toEqual(reach);
    for (const line of [
      "echo x > ../outside/new.txt",
      "echo x > lnk/new.txt",
      "echo x > .git/config",
      "echo x > $OUT",
      "node -e x > new.txt",
      // Text that a database client takes for commands.
      "sqlite3 a.db < notes.txt",
      "echo x > notes.txt && git add . && prettier --write .",
      ...(process.platform === "win32" ? ["echo x > notes.txt:hidden"] : []),
    ])
      expect(await remembers(line), line).toBeUndefined();
  });

  it("nor what lands in a repository's `.git`, wherever the word stands", async () => {
    mkdirSync(join(opts.workspaceRoot, ".git", "hooks"), { recursive: true });
    for (const line of [
      "tar -xf a.tar -C .git/hooks",
      "tar -xf a.tar -C.git",
      "unzip a.zip -d .git/hooks",
      "gzip .git/config",
      "git --work-tree=.git/hooks checkout x",
      // By a pattern, bare behind another word, behind an option that leaves
      // out, with an output of the program's own (2026-12-25).
      "tar -xf a.tar -C .gi?/hooks",
      "robocopy stage .git",
      "tar -xf a.tar --exclude -C .git/hooks",
      "tar -xf a.tar --one-top-level=.git",
      "npm run build -- --out=.git/hooks",
      "python3 gen.py .git/hooks/x",
      "git log -1 --output=.git/hooks/x",
    ])
      expect(await scope(line), line).toBeUndefined();
    for (const [line, program] of [
      ["tar -czf a.tgz --exclude=.git .", "tar"],
      ["tar -czf a.tgz .git", "tar"],
      ["zip -r a.zip . -x .git/config", "zip"],
      ["tree -a -I .git", "tree"],
    ] as const)
      expect(await scope(line), line).toBe(program);
  });

  it("nor is a command its options carry", async () => {
    for (const line of [
      "npm -c 'touch x' exec",
      "npm --loglevel error exec -- touch x",
      "npx.cmd -c 'touch x'",
      "yarn node -e x",
      "py -c x",
      "cargo watch -s 'touch x'",
      "git submodule foreach 'touch x'",
      "git merge-index touch -a",
      "git lfs install",
    ])
      expect(await scope(line), line).toBeUndefined();
  });
});
