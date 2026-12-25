import type { TerminalRecordBlock } from "@herta/core";
import type { Episode } from "./types.js";

/** What the redactor writes in a secret's place. */
const MARKER_RE = /\[REDACTED:[a-z_]+\]/g;

/** A password told in a sentence (`密码是 …`, `password is …`): no format
 *  gives it away, so the words before it do, and a digit in it. */
const TOLD_PASSWORD_RE =
  /((?:密码|口令|\b(?:password|passcode|passphrase))\s*(?:是|为|：|:|\bis\b)\s*["'「“]?)(?=[!-~]{0,128}\d)[!-~]{6,}/giu;

/**
 * The episode with keys and passwords left out of what was said (ADR 0036
 * amendment 2026-12-25). A page may quote his lines word for word, and stays
 * in her prompt for months: one key pasted in the chat would stay with it.
 *
 * Done to the episode, not to the digest, because the gate holds a page's
 * quotations to the same words the model was shown. An ellipsis stands in a
 * secret's place, as in any quotation: the redactor's own marker is the
 * harness's word and has no place on her page. The episode's hash is the
 * record's, so what is ledgered is still found.
 */
export function withoutSecrets(
  ep: Episode,
  redact: (text: string) => string,
  lang: "zh" | "en",
): Episode {
  const ellipsis = lang === "en" ? "…" : "……";
  const told = (text: string): string =>
    redact(text)
      .replace(TOLD_PASSWORD_RE, `$1${ellipsis}`)
      .replace(MARKER_RE, ellipsis);
  return {
    ...ep,
    blocks: ep.blocks.map((b): TerminalRecordBlock => {
      if (b.kind === "user") return { ...b, text: told(b.text) };
      if (b.kind !== "herta") return b;
      return b.surface === "speech" && b.selfCorrection !== undefined
        ? { ...b, text: told(b.text), selfCorrection: told(b.selfCorrection) }
        : { ...b, text: told(b.text) };
    }),
  };
}
