import { describe, expect, it } from "vitest";
import { noexecCommand } from "./noexec.js";
import { readShell } from "./read-line.js";

// Review 2026-11-10: `set -n` held a bash call open until its timeout and
// lost the shell. The line is refused before it is sent.

const found = (line: string): string | null =>
  noexecCommand(readShell(line).root);

describe("noexecCommand — the line that would stop the shell running anything", () => {
  it("finds set -n, -o noexec and a cluster with n, wherever the line has it", () => {
    for (const line of [
      "set -n",
      "set -o noexec",
      "set -en",
      "set -eo noexec",
      "echo hi; set -n; echo never",
      "if true; then set -n; fi",
      "cd src && set -n",
      "command set -n",
      "stop() { set -n; }",
      "shopt -so noexec",
      "shopt -os noexec",
      // The last of a pipe runs in this shell once `lastpipe` is on.
      "true | set -n",
      "shopt -s lastpipe; false | { set -n; }",
    ]) {
      expect(found(line), line).not.toBeNull();
    }
  });

  it("leaves every other set, and set -n as text or as another program's option", () => {
    for (const line of [
      "set -euo pipefail",
      "set -e",
      "set +n",
      "set +o noexec",
      "set -o pipefail",
      "set -- -n",
      "set -- a b",
      "echo set -n",
      "bash -n script.sh",
      "grep -n set file.txt",
      "sort -n list.txt",
      // In a shell of its own it stops that one.
      "(set -n; echo never)",
      "bash -c 'set -n; echo never'",
      "shopt -uo noexec",
      "set -n | cat",
      "true | (set -n)",
    ]) {
      expect(found(line), line).toBeNull();
    }
  });
});
