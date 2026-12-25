import { describe, expect, it } from "vitest";
import { findBash } from "./find-bash.js";
import { readShell } from "./read-line.js";
import {
  type AskBash,
  bashParse,
  refusalOf,
  refusedByBash,
} from "./unfinished.js";

// 2026-11-19: an open quote or a heredoc with no terminator held a bash call
// until its timeout and lost the shell. bash's own parser decides; the
// harness's reading only says when to ask it.

const BASH = findBash();
/** bash gives the descriptor's number to an element of a list; the harness's
 *  reader does not follow that. */
const UNREAD_BUT_WHOLE = "true {a['$(x)']}>f";
const refused = (
  line: string,
  bashPath = BASH as string,
  timeoutMs?: number,
  ask?: AskBash,
) => refusedByBash(readShell(line), bashPath, timeoutMs, ask);

describe("refusalOf — how a refusal is told", () => {
  it("names bash's own words and the way out", () => {
    expect(refusalOf({ unfinished: true, said: "open quote" })).toMatchObject({
      code: "bash_unfinished",
      message: expect.stringContaining("open quote"),
    });
    expect(refusalOf({ unfinished: false, said: "near `)'" })).toMatchObject({
      code: "bash_syntax",
      message: expect.stringContaining("near `)'"),
    });
    for (const unfinished of [true, false])
      expect(refusalOf({ unfinished, said: "x" }).suggestion).not.toBe("");
  });
});

describe.skipIf(BASH === null)(
  "refusedByBash — bash's own parser decides",
  () => {
    it("an open quote, an open block and a heredoc with no terminator are unfinished", async () => {
      for (const line of [
        'echo "x',
        "echo 'x",
        "echo $'x",
        "cat <<EOF\nbody",
        "cat <<-'EOF'\n\tbody\n",
        "if true; then echo x",
        "echo $(ls",
      ]) {
        expect(await refused(line), line).toMatchObject({ unfinished: true });
      }
    });

    it("a mistake in the syntax is one, and would end the shell", async () => {
      for (const line of [
        "echo a )",
        "if true; fi",
        "echo a &&& echo b",
        "for do done",
        "{echo a;}",
      ]) {
        expect(await refused(line), line).toMatchObject({ unfinished: false });
      }
    });

    it("bash is not asked about text the harness read to its end", async () => {
      const asked: string[] = [];
      const counting: AskBash = async (text) => {
        asked.push(text);
        return "";
      };
      for (const line of [
        `echo "it's fine"`,
        `cat > f <<'EOF'\nit's a body with a " quote\nEOF`,
        "cat <<-EOF\n\tbody\n\tEOF",
        "# don't worry\necho ok",
        "echo don\\'t",
        'echo "a \\" b"',
        "echo $'a\\'b'",
        "cat <<<'here-string'",
        'echo "a <<EOF"',
      ]) {
        expect(
          await refused(line, undefined, 5_000, counting),
          line,
        ).toBeNull();
      }
      expect(asked).toEqual([]);
    });

    it("text the harness gave up on and bash reads as whole is not refused", async () => {
      expect(readShell(UNREAD_BUT_WHOLE).unread).not.toBeNull();
      expect(await refused(UNREAD_BUT_WHOLE)).toBeNull();
    });

    it("when bash cannot be asked, nothing is refused", async () => {
      expect(await refused('echo "x', "/no/such/bash-program")).toBeNull();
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
        expect(await refused(line, undefined, 5_000, olderBash), line).toEqual({
          unfinished: true,
          said: "here-document delimited by end-of-file",
        });
      }
      // The stand-in is what makes the difference: asked plainly, this
      // bash names the heredoc itself.
      expect((await refused("cat <<EOF\nbody"))?.said).toMatch(
        /delimited by end-of-file/,
      );
    });

    it("under that bash too, an open quote is unfinished and whole text is not", async () => {
      expect(
        (await refused('echo "x', undefined, 5_000, olderBash))?.said,
      ).toMatch(/unexpected EOF/);
      expect(
        await refused(UNREAD_BUT_WHOLE, undefined, 5_000, olderBash),
      ).toBeNull();
    });

    // 2026-12-25: to macOS's own bash 3.2 a newer operator is a mistake in
    // the syntax, and the shell ends with it.
    it("asks bash about syntax that a bash 3.2 does not have", async () => {
      const asked: string[] = [];
      const old: AskBash = async (text) => {
        asked.push(text);
        return "bash: line 1: syntax error near unexpected token `&'\n";
      };
      const on = (line: string, legacy: boolean, ask: AskBash) =>
        refusedByBash(readShell(line, { legacy }), BASH as string, 5_000, ask);
      const refusal = await on("ls |& cat", true, old);
      expect(refusal).toMatchObject({ unfinished: false, newer: true });
      expect(refusalOf(refusal as NonNullable<typeof refusal>)).toMatchObject({
        code: "bash_syntax",
        suggestion: expect.stringContaining("2>&1 |"),
      });
      // Nothing newer in it, or not on a Mac: not asked.
      asked.length = 0;
      expect(await on("ls 2>&1 | cat", true, old)).toBeNull();
      expect(await on("ls |& cat", false, old)).toBeNull();
      expect(asked).toEqual([]);
      // A Mac with a later bash on PATH runs it: that one has nothing to say
      // of the line, nor of what stands behind it.
      const later: AskBash = async (text) =>
        text.endsWith("\n)")
          ? "bash: line 2: syntax error near unexpected token `)'\n"
          : "";
      expect(await on("ls |& cat", true, later)).toBeNull();
    });

    it("asks bash a second time only when it had nothing to say", async () => {
      const asked: string[] = [];
      const counting =
        (inner: AskBash): AskBash =>
        async (text, bashPath, timeoutMs) => {
          asked.push(text);
          return inner(text, bashPath, timeoutMs);
        };
      // A bash that warns: one question. A stand-in, since macOS's does not.
      const warns: AskBash = async () =>
        "bash: warning: here-document at line 1 delimited by end-of-file (wanted `EOF')\n";
      await refused("cat <<EOF\nbody", undefined, 5_000, counting(warns));
      expect(asked).toEqual(["cat <<EOF\nbody"]);
      // Silence: the same text again, with the line after it.
      asked.length = 0;
      await refused(UNREAD_BUT_WHOLE, undefined, 5_000, counting(bashParse));
      expect(asked).toEqual([UNREAD_BUT_WHOLE, `${UNREAD_BUT_WHOLE}\n)`]);
      // A second question that cannot be asked refuses nothing.
      let n = 0;
      const once: AskBash = async () => {
        n += 1;
        return n === 1 ? "" : null;
      };
      expect(
        await refused("cat <<EOF\nbody", undefined, 5_000, once),
      ).toBeNull();
    });
  },
);
