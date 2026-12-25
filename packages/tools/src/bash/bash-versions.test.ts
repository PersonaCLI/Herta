import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { expandBraces } from "./braces.js";
import { findBash } from "./find-bash.js";
import { decodeAnsiC, readShell } from "./read-line.js";

// What the reader holds to be different in macOS's own bash 3.2 came from its
// source (2026-12-25). Here the bash of the machine is asked: a later one on
// Windows and Linux, 3.2 itself in the Mac build, the one place it runs.

const BASH = findBash();
const run = (...args: string[]) =>
  spawnSync(BASH as string, args, { encoding: "utf8" });
const version =
  BASH === null
    ? [0]
    : run("-c", 'printf %s "$BASH_VERSION"').stdout.split(".").map(Number);
const older = (version[0] as number) < 4;

describe.skipIf(BASH === null)(`bash ${version.join(".")} itself`, () => {
  it("makes the words of braces that the harness makes for its version", () => {
    for (const word of [
      "{01..03}",
      "x{1..9..2}",
      "{a,{1..5..2}}",
      "{a,b}{1..c}{d,e}",
      "{1..3}",
      "{3..1}",
      "{-1..1}",
      "-{o..o}",
      "{a}{b,c}",
      "x{{a,b}}",
      "x{y{b,c}",
      "{1..b}",
      "HEAD@{1}",
    ])
      expect(run("-c", `echo ${word}`).stdout.trim(), word).toBe(
        expandBraces(word, older)?.join(" "),
      );
  });

  it("reads the escapes of $'…' that the versions agree on, and no others", () => {
    const said = (body: string) => run("-c", `printf %s $'${body}'`).stdout;
    for (const body of [
      "\\x61",
      "\\x{61}",
      "\\141",
      '\\"',
      "\\?",
      "\\E",
      "\\q",
    ])
      expect(said(body), body).toBe(decodeAnsiC(body, true).text);
    expect(said("\\u0061")).toBe(older ? "\\u0061" : "a");
  });

  it("takes `{name}` in front of a redirection for a word before 4.1", () => {
    const { stdout } = run("-c", "echo x {a}</dev/null");
    expect(stdout.trim()).toBe(older ? "x {a}" : "x");
  });

  it("refuses the newer syntax where it is too old for it", () => {
    for (const line of [
      "ls |& cat",
      "ls &>> log.txt",
      "case a in a) ls ;& b) ls ;; esac",
      "case a in a) ls ;;& b) ls ;; esac",
      "coproc { cat; }",
      "[[ -v x ]] && ls",
      "[[ x == @(a|b) ]] && ls",
    ]) {
      expect(readShell(line, { legacy: true }).newer, line).toBe(true);
      expect(run("-n", "-c", line).status === 0, line).toBe(!older);
    }
  });
});
