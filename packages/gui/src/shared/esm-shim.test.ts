import { describe, expect, it } from "vitest";
import {
  ESM_SHIM,
  leadingImportsEnd,
  misplacedEsmShim,
  placeEsmShim,
} from "./esm-shim.js";

const HEAD = `import path__default, { join as join$1, dirname } from "node:path";
import { isatty } from "node:tty";
import {
  protocol,
  net
} from "electron";
import "./side-effect.js";
`;

/** What broke the built app on 2026-12-02: a usage example in a bundled
 *  doc comment, later in the chunk than every real import. */
const BODY = `const here = join$1(__dirname, "x");
/**
 * @example
 * \`\`\`ts
 * import { betaAgentToolset20260401 } from '@anthropic-ai/sdk/tools/agent-toolset/node';
 * \`\`\`
 */
function toolRunner() {}
`;

describe("the main bundle's CommonJS shim (2026-12-02)", () => {
  it("the leading imports end where the code begins, multi-line and bare imports included", () => {
    const code = HEAD + BODY;
    expect(code.slice(leadingImportsEnd(code)).trimStart()).toMatch(
      /^const here/,
    );
    expect(leadingImportsEnd(BODY)).toBe(0);
  });

  it("puts the shim after the real imports, never in a doc comment's example", () => {
    const placed = placeEsmShim(HEAD + BODY);
    if (placed === null) throw new Error("no shim placed");
    expect(placed.indexOf(ESM_SHIM)).toBe(HEAD.length - 1);
    expect(placed.indexOf(ESM_SHIM)).toBeLessThan(placed.indexOf("const here"));
    expect(misplacedEsmShim(placed)).toBeNull();
  });

  it("leaves a chunk alone that has a shim or needs none", () => {
    const placed = placeEsmShim(HEAD + BODY) ?? "";
    expect(placeEsmShim(placed)).toBeNull();
    expect(placeEsmShim(`${HEAD}const x = 1;\n`)).toBeNull();
  });

  it("names a shim that landed anywhere else, or twice", () => {
    const inComment = BODY.replace(
      "from '@anthropic-ai/sdk/tools/agent-toolset/node';",
      `from '@anthropic-ai/sdk/tools/agent-toolset/node';${ESM_SHIM}`,
    );
    expect(misplacedEsmShim(HEAD + inComment)).toMatch(
      /not declared right after/,
    );
    const twice = (placeEsmShim(HEAD + BODY) ?? "") + ESM_SHIM;
    expect(misplacedEsmShim(twice)).toMatch(/twice/);
  });

  it("accepts the shim as the build's last pass reprints it: no marker, the module import among the imports", () => {
    const reprinted = `${HEAD}import __cjs_mod__ from "node:module";
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require2 = __cjs_mod__.createRequire(import.meta.url);
${BODY}`;
    expect(misplacedEsmShim(reprinted)).toBeNull();
    expect(misplacedEsmShim(HEAD + BODY)).toBeNull();
  });
});
