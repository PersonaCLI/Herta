import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The interface's style sheet as its source, for the tests that read it
 * (jsdom applies no stylesheet). `styles/index.css` is the one entry
 * (ADR 0089 slice 8): it imports every file in cascade order, each into its
 * layer. These helpers follow its imports, so a test reads the files the
 * app loads, in the order it loads them, without naming one.
 *
 * Read off disk, cwd-relative from either root vitest starts in (repo or
 * package): under jsdom `import.meta.url` is an http URL that readFileSync
 * rejects, and `?raw` hands back Vite's CSS output, not the source.
 */
export const STYLES_DIR = ((): string => {
  for (const base of [".", "packages/gui"]) {
    const p = resolve(process.cwd(), base, "src/renderer/styles");
    if (existsSync(p)) return p;
  }
  throw new Error("src/renderer/styles not found from cwd");
})();

/** Every file `index.css` imports, in its order, as paths relative to
 *  `styles/` (`surfaces/shell.css`). */
export function sheetFiles(): string[] {
  const entry = readFileSync(resolve(STYLES_DIR, "index.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const files = [...entry.matchAll(/@import\s+"\.\/([^"]+)"/g)].map(
    (m) => m[1] ?? "",
  );
  if (files.length === 0) throw new Error("index.css imports nothing");
  return files;
}

/** One file's source, by its path relative to `styles/`. */
export const readSheet = (file: string): string =>
  readFileSync(resolve(STYLES_DIR, file), "utf8");

/** The whole sheet's source: every imported file but the tokens, joined in
 *  the order the app loads them. */
export function sheetSource(): string {
  return sheetFiles()
    .filter((f) => f !== "tokens.css")
    .map(readSheet)
    .join("\n");
}
