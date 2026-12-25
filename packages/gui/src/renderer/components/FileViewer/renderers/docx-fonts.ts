/**
 * A Word document's embedded fonts (ADR 0054 amendment 2026-12-25).
 *
 * docx-preview writes one `@font-face` rule for each. Chromium reads none
 * inside a shadow root, where the page is drawn, and one outside it belongs
 * to the whole window: a document whose font calls itself `Segoe UI` drew the
 * app's own words, the approval card's command among them, in letters of its
 * own. So each embedded font goes to the window under a name that nothing
 * else asks for, and the document's own styles are told that name.
 */

let seq = 0;

/** A family's name as it is compared: without quotes, whatever its case. */
const bare = (family: string): string =>
  family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase();

/** `families` with our name in front of each one that is embedded. */
function withOurs(families: string, ours: ReadonlyMap<string, string>): string {
  return (families.match(/"[^"]*"|'[^']*'|[^,"']+/g) ?? [])
    .map((family) => family.trim())
    .filter((family) => family.length > 0)
    .flatMap((family) => {
      const own = ours.get(bare(family));
      return own === undefined ? [family] : [`"${own}"`, family];
    })
    .join(", ");
}

/** Hands the document's embedded fonts to the window. `styles` holds
 *  docx-preview's `<style>` elements and `body` its page. Returns what takes
 *  the fonts back. */
export function adoptEmbeddedFonts(styles: Element, body: Element): () => void {
  const rules = [...styles.querySelectorAll("style")].flatMap((el) => [
    ...(el.sheet?.cssRules ?? []),
  ]) as (CSSRule & { readonly style?: CSSStyleDeclaration })[];
  const ours = new Map<string, string>();
  const faces: FontFace[] = [];
  for (const rule of rules) {
    if (!rule.cssText.startsWith("@font-face") || rule.style === undefined)
      continue;
    const src = rule.style.getPropertyValue("src");
    // What docx-preview writes: the font's own bytes.
    if (!/^url\(["']?data:/.test(src)) continue;
    const family = bare(rule.style.getPropertyValue("font-family"));
    let name = ours.get(family);
    if (name === undefined) {
      seq += 1;
      name = `docx-embedded-${seq}`;
      ours.set(family, name);
    }
    const face = new FontFace(name, src, {
      weight: rule.style.getPropertyValue("font-weight") || "normal",
      style: rule.style.getPropertyValue("font-style") || "normal",
    });
    document.fonts.add(face);
    faces.push(face);
  }
  if (faces.length === 0) return () => {};

  const tell = (style: CSSStyleDeclaration): void => {
    // The theme's fonts are custom properties that the rules refer to.
    for (const property of Array.from(style)) {
      if (property !== "font-family" && !property.startsWith("--docx-"))
        continue;
      const was = style.getPropertyValue(property);
      const now = withOurs(was, ours);
      if (now !== was) style.setProperty(property, now);
    }
  };
  for (const rule of rules)
    if (rule.style !== undefined && !rule.cssText.startsWith("@font-face"))
      tell(rule.style);
  for (const el of body.querySelectorAll<HTMLElement>("[style]"))
    tell(el.style);
  return () => {
    for (const face of faces) document.fonts.delete(face);
  };
}
