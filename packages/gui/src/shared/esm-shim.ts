/**
 * Where the main bundle's CommonJS shim goes (build tooling, read by
 * `electron.vite.config.ts`).
 *
 * The main process is bundled as ESM (the package is `type: module`), and
 * the bundled code still says `__dirname`, `__filename` and `require(`.
 * electron-vite gives a chunk those by appending its shim after the LAST
 * `import … from '…'` its pattern finds in the chunk's TEXT. Since the
 * Anthropic SDK was bundled (ADR 0088), the last match is a usage example
 * inside one of the SDK's doc comments: the shim landed in the comment, and
 * the built app died at its first `__dirname` (found 2026-12-02, introduced
 * the day before). Rollup writes every static import of an ESM chunk at its
 * top, so the shim belongs right after that leading run of imports; a
 * plugin puts it there first, and electron-vite, finding its own shim
 * already in the chunk, adds nothing.
 */

/** electron-vite 5's shim for Electron 30 and later, character for
 *  character: it skips a chunk that already contains this text. */
export const ESM_SHIM = `
// -- CommonJS Shims --
import __cjs_mod__ from 'node:module';
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require = __cjs_mod__.createRequire(import.meta.url);
`;

/** The line every copy of the shim starts with, electron-vite's or ours. */
export const ESM_SHIM_MARK = "// -- CommonJS Shims --";

/** What the shim answers to: a chunk without any of it needs none. */
const CJS_SYNTAX = /__filename|__dirname|require\(|require\.resolve\(/;

/** One static import statement at the very start of what is left:
 *  `import … from "…";` (over several lines too) or `import "…";`. */
const LEADING_IMPORT =
  /^\s*import\s*(?:[^;"']*?\sfrom\s*)?["'][^"'\n]+["']\s*;?/;

/** Where a chunk's leading run of static imports ends: 0 when it has none. */
export function leadingImportsEnd(code: string): number {
  let end = 0;
  for (;;) {
    const m = LEADING_IMPORT.exec(code.slice(end));
    if (m === null) return end;
    end += m[0].length;
  }
}

/** The chunk with the shim after its leading imports, or null when it needs
 *  none or already has one. */
export function placeEsmShim(code: string): string | null {
  if (code.includes(ESM_SHIM_MARK) || !CJS_SYNTAX.test(code)) return null;
  const at = leadingImportsEnd(code);
  return code.slice(0, at) + ESM_SHIM + code.slice(at);
}

const DECLARATION = "const __dirname = import.meta.dirname";

/** What may stand between a chunk's leading imports and its `__dirname`:
 *  the rest of the shim, as written or as the later esbuild pass reprints it
 *  (the marker comment dropped, the module import joined to the imports). */
const SHIM_HEAD =
  /^\s*(?:\/\/ -- CommonJS Shims --\s*)?(?:import __cjs_mod__ from ["']node:module["'];?\s*)?(?:const __filename = import\.meta\.filename;?\s*)?$/;

/** Why a finished chunk's `__dirname` is wrong, or null: declared twice, or
 *  declared anywhere but right after the leading imports — where a doc
 *  comment would swallow it. The marker comment is no help here: the build
 *  strips it from code, and kept it only where it was wrong, in a comment. */
export function misplacedEsmShim(code: string): string | null {
  const at = code.indexOf(DECLARATION);
  if (at === -1) return null;
  if (code.indexOf(DECLARATION, at + 1) !== -1) {
    return "__dirname is declared twice";
  }
  if (!SHIM_HEAD.test(code.slice(leadingImportsEnd(code), at))) {
    return "__dirname is not declared right after the chunk's imports";
  }
  return null;
}
