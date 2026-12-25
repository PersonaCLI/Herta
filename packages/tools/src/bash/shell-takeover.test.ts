import { describe, expect, it } from "vitest";
import { readShell } from "./read-line.js";
import { execTakesOverShell } from "./shell-takeover.js";

// 2026-11-19, measured on the real shell: `exec <program>` replaced it (state
// lost, or the call held until its timeout) and `exec >file` moved its own
// output, the end-of-call line with it.

const found = (line: string) => execTakesOverShell(readShell(line).root);

describe("execTakesOverShell — an exec that would take the persistent shell over", () => {
  it("a program replaces the shell", () => {
    for (const line of [
      "exec bash",
      "exec sleep 30",
      "exec -a name node server.js",
      "exec -l bash",
      "cd sub && exec npm start",
      "command exec bash",
      "if true; then exec bash; fi",
      "start() { exec npm start; }",
      // In this shell once `lastpipe` is on.
      "echo x | exec cat",
    ]) {
      expect(found(line), line).toMatchObject({ replaces: true });
    }
  });

  it("moving descriptor 1 takes the shell's own output", () => {
    for (const line of [
      "exec >out.txt",
      "exec 1>out.txt",
      "exec >>log.txt",
      "exec &>all.txt",
      "exec >&2",
      "exec 1>&-",
    ]) {
      expect(found(line), line).toMatchObject({ replaces: false });
    }
  });

  it("descriptors 0, 2 and others, a named one, and no exec at all are left alone", () => {
    for (const line of [
      "exec 2>err.txt",
      "exec 3>three.txt",
      "exec <in.txt",
      "exec 2>&1",
      "exec {fd}>f.txt",
      "echo exec bash",
      "npm run exec",
      // Quoted text is not a command, beside a real exec or not.
      'echo "exec >log"',
      'echo "x; exec >log"; exec 2>err.txt',
      // In a shell of its own it ends that one.
      "(cd app && exec npm start)",
      "exec npm start &",
      "exec cat f | head",
      "echo $(exec date)",
      "command -v exec",
    ]) {
      expect(found(line), line).toBeNull();
    }
  });
});
