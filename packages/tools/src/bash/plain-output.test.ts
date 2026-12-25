import { describe, expect, it } from "vitest";
import { plainOutput } from "./plain-output.js";
import { readShell, type ShellNode } from "./read-line.js";

const output = (line: string) => plainOutput(readShell(line).root as ShellNode);

describe("plainOutput — what a substitution can put into the line (2026-12-24)", () => {
  it("a whole number", () => {
    for (const line of [
      "date +%s",
      "date -u +%Y%m%d",
      "seq 3",
      "seq 1 2 9",
      "nproc",
      "wc -l",
      "ls | wc -l",
      "cat a b | wc --lines",
      "grep -c x a.txt",
      "grep -ic x",
      "git rev-list --count main..HEAD",
    ])
      expect(output(line), line).toBe("number");
  });

  it("a commit", () => {
    for (const line of [
      "git merge-base main HEAD",
      "git rev-parse HEAD",
      "git rev-parse --short=8 HEAD~2",
      "git rev-parse --verify -q 'v1.2^{commit}'",
      "git rev-list -n1 main",
      "git rev-list --max-parents=0 HEAD",
      "git log -1 --format=%H",
      "git log -n1 --pretty=format:%h main",
      "git rev-list -1 HEAD -- src '*.ts'",
      "git log -1 --format=%H -- src",
    ])
      expect(output(line), line).toBe("id");
  });

  it("a commit, or the words themselves where git knows none by them", () => {
    for (const line of [
      "git rev-parse a/b",
      "git rev-parse origin/main",
      "git rev-parse -q a/b",
    ])
      expect(output(line), line).toBe("name");
    expect(output("git rev-parse --verify origin/main")).toBe("id");
    expect(output("git rev-parse --short a/b")).toBe("id");
  });

  it("a date written with figures", () => {
    for (const line of [
      "date +%F",
      "date -u +%Y-%m-%dT%H:%M:%S",
      "date +%Y%m%d_%H%M%S",
    ])
      expect(output(line), line).toBe("id");
    for (const line of [
      "date +%b",
      "date +-%F",
      "date +%F/..",
      "date '+%F %T'",
    ])
      expect(output(line), line).toBeNull();
  });

  it("anything else may be an option, a path, or a name from the repository", () => {
    for (const line of [
      "cat a.txt",
      "date",
      "date +%s -d x",
      "date -f a +%s",
      // With a file, `wc` prints its name.
      "wc -l a.txt",
      "grep -c x a b c",
      "grep -c x *.txt",
      "grep x a",
      // A branch may be called `-O./x.sh`.
      "git branch --show-current",
      "git rev-parse --abbrev-ref HEAD",
      "git rev-parse --show-toplevel",
      "git rev-parse HEAD:a.txt",
      "git rev-parse a..b",
      "git rev-parse -- x",
      "git log -1 --format=%s",
      "git describe",
      "git log --format=%H main..x",
      "X=1 date +%s",
      "date +%s; cat a",
      "date +%s || cat a",
      "date +%s | cat",
      "$x +%s",
    ])
      expect(output(line), line).toBeNull();
  });
});
