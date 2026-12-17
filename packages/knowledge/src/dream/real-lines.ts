import type { PromptLang } from "./distill-prompt.js";

/** Letters and digits only: a critique quotes with its own punctuation, and
 *  often without the line's last mark. */
function bare(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Long enough to say where it is from: four Chinese characters (「满分的谢幕」
 *  is hers and has five), or about two English words. */
function telling(s: string): boolean {
  const han = s.match(/\p{Script=Han}/gu)?.length ?? 0;
  return han * 3 + (s.length - han) >= 12;
}

/** What a note puts in quotation marks, cut where it leaves words out. */
function quotedIn(note: string): string[] {
  const out: string[] = [];
  for (const m of note.matchAll(
    /「([^」]+)」|『([^』]+)』|“([^”]+)”|"([^"]+)"/gu,
  )) {
    const said = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    out.push(...said.split(/…+|\.{3,}/u));
  }
  return out.map(bare).filter(telling);
}

/** The sentences of `text` that `quoted` touches, as she spoke them. */
function sentencesQuoted(text: string, quoted: string): string[] {
  const at = bare(text).indexOf(quoted);
  if (at < 0) return [];
  const out: string[] = [];
  let pos = 0;
  for (const sentence of text.split(/(?<=[。！？!?])|(?<=[.](?=\s))|\n/u)) {
    const from = pos;
    pos += bare(sentence).length;
    if (pos > from && from < at + quoted.length && pos > at)
      out.push(sentence.trim());
  }
  return out;
}

/**
 * The critique's notes, each one that objects to something Herta really said
 * carrying that sentence and what may be done with it.
 *
 * A critique judges the page and is not told which lines are the session's, so
 * it asks for a real judgment of hers to be deleted as readily as for a weak
 * invention. A rule at the head of the rewrite prompt lost to the note beside
 * the line: the sentence the memory was about was cut twice, the second time
 * with the rule in place (2026-12-17, ADR 0008 amendment). Which words are
 * hers is a fact the harness has, so it says so where it counts.
 */
export function markRealLines(
  notes: readonly string[],
  hertaTexts: readonly string[],
  lang: PromptLang = "zh",
): readonly string[] {
  return notes.map((note) => {
    const found = new Set<string>();
    for (const quoted of quotedIn(note))
      for (const text of hertaTexts)
        for (const line of sentencesQuoted(text, quoted)) found.add(line);
    if (found.size === 0) return note;
    const lines = [...found].map((l) => `「${l}」`).join("");
    return lang === "en"
      ? `${note} [HER OWN WORDS: ${lines} She really said this. It may be put another way; what it means must stay on the page.]`
      : `${note}【她的原话：${lines}这是她当时真说过的，可以换个说法，意思必须留在页上。】`;
  });
}
