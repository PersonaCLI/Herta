import { describe, expect, it } from "vitest";
import { findBash } from "./find-bash.js";
import {
  type AskBash,
  bashParse,
  mayBeUnfinished,
  unfinishedInput,
} from "./unfinished.js";

// 2026-11-19: an open quote or a heredoc with no terminator held a bash call
// until its timeout and lost the shell. bash's own parser decides; the cheap
// look only says when to ask it.

const BS = "\\";
const BASH = findBash();

describe("mayBeUnfinished — when bash is worth asking", () => {
  it("an open quote or a heredoc with no terminator", () => {
    for (const line of [
      'echo "unterminated',
      "echo 'unterminated",
      "echo $'unterminated",
      "cat <<EOF\nbody",
      "cat <<-'EOF'\n\tbody\n",
    ]) {
      expect(mayBeUnfinished(line), line).toBe(true);
    }
  });

  it("closed quotes, closed heredocs whose bodies hold quotes, comments, escapes", () => {
    for (const line of [
      `echo "it's fine"`,
      `cat > f <<'EOF'\nit's a body with a " quote\nEOF`,
      "cat <<-EOF\n\tbody\n\tEOF",
      "# don't worry\necho ok",
      `echo don${BS}'t`,
      `echo "a ${BS}" b"`,
      "echo $'a\\'b'",
      "cat <<<'here-string'",
    ]) {
      expect(mayBeUnfinished(line), line).toBe(false);
    }
  });
});

describe.skipIf(BASH === null)(
  "unfinishedInput — bash's own parser decides",
  () => {
    it("an open quote and a heredoc with no terminator are unfinished", async () => {
      for (const line of ['echo "x', "echo 'x", "cat <<EOF\nbody"]) {
        expect(
          await unfinishedInput(line, BASH as string),
          line,
        ).not.toBeNull();
      }
    });

    it("text the cheap look doubted but bash reads as whole is not", async () => {
      // `<<` inside quotes looks like a heredoc to the cheap look.
      expect(
        await unfinishedInput('echo "a <<EOF"', BASH as string),
      ).toBeNull();
    });

    it("when bash cannot be asked, nothing is refused", async () => {
      expect(
        await unfinishedInput('echo "x', "/no/such/bash-program"),
      ).toBeNull();
    });

    // 2026-12-19, 0.2.0's first mac-build. The warning for a heredoc that
    // ends with the input came with bash 4.0; macOS's own bash is 3.2 and
    // says nothing. The real bash here parses, and its warning is taken
    // out, which is all that an older one does differently.
    const olderBash: AskBash = async (text, bashPath, timeoutMs) => {
      const said = await bashParse(text, bashPath, timeoutMs);
      return said === null
        ? null
        : said
            .split("\n")
            .filter((l) => !l.includes("delimited by end-of-file"))
            .join("\n");
    };

    it("a heredoc with no terminator is unfinished under a bash that does not warn of it", async () => {
      for (const line of [
        "cat <<EOF\nno terminator",
        "cat <<-'EOF'\n\tbody\n",
        "cat > f <<EOF",
      ]) {
        expect(
          await unfinishedInput(line, BASH as string, 5_000, olderBash),
          line,
        ).toBe("here-document delimited by end-of-file");
      }
      // The stand-in is what makes the difference: asked plainly, this
      // bash names the heredoc itself.
      expect(await unfinishedInput("cat <<EOF\nbody", BASH as string)).toMatch(
        /delimited by end-of-file/,
      );
    });

    it("under that bash too, an open quote is unfinished and whole text is not", async () => {
      expect(
        await unfinishedInput('echo "x', BASH as string, 5_000, olderBash),
      ).toMatch(/unexpected EOF/);
      for (const line of [
        'echo "a <<EOF"',
        `echo "$(echo 'a "b')" # the cheap look loses count of these quotes`,
      ]) {
        expect(
          await unfinishedInput(line, BASH as string, 5_000, olderBash),
          line,
        ).toBeNull();
      }
    });

    it("asks bash a second time only when it had nothing to say", async () => {
      const asked: string[] = [];
      const counting =
        (inner: AskBash): AskBash =>
        async (text, bashPath, timeoutMs) => {
          asked.push(text);
          return inner(text, bashPath, timeoutMs);
        };
      // A bash that warns: one question.
      await unfinishedInput(
        "cat <<EOF\nbody",
        BASH as string,
        5_000,
        counting(bashParse),
      );
      expect(asked).toEqual(["cat <<EOF\nbody"]);
      // Silence: the same text again, with the line after it.
      asked.length = 0;
      await unfinishedInput(
        'echo "a <<EOF"',
        BASH as string,
        5_000,
        counting(bashParse),
      );
      expect(asked).toEqual(['echo "a <<EOF"', 'echo "a <<EOF"\n)']);
      // A second question that cannot be asked refuses nothing.
      let n = 0;
      const once: AskBash = async () => {
        n += 1;
        return n === 1 ? "" : null;
      };
      expect(
        await unfinishedInput("cat <<EOF\nbody", BASH as string, 5_000, once),
      ).toBeNull();
    });
  },
);
