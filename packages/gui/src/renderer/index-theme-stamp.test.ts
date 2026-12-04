import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// index.html's early theme stamp, run as the page runs it: before React,
// from what the theme controller left in localStorage (lib/theme.ts).
// Read off disk from the cwd, as the stylesheet tests do (see
// record-left.test.ts for why not `import.meta.url`).
const html = ((): string => {
  const rel = "src/renderer/index.html";
  for (const base of [".", "packages/gui"]) {
    const p = resolve(process.cwd(), base, rel);
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  throw new Error("index.html not found from cwd");
})();
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => m[1] ?? "",
);
const stampSource = scripts.find((s) => s.includes("herta-theme-resolved"));

function runStamp(opts: {
  pref?: string;
  hint?: string;
  osDark: boolean;
}): string | undefined {
  localStorage.clear();
  if (opts.pref !== undefined)
    localStorage.setItem("herta-theme-pref", opts.pref);
  if (opts.hint !== undefined)
    localStorage.setItem("herta-theme-resolved", opts.hint);
  delete document.documentElement.dataset.theme;
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("dark") ? opts.osDark : false,
  })) as unknown as typeof window.matchMedia;
  try {
    new Function(stampSource ?? "")();
  } finally {
    window.matchMedia = original;
  }
  return document.documentElement.dataset.theme;
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("index.html's early theme stamp (ADR 0089 slice 6, the opening)", () => {
  it("is found in the page", () => {
    expect(stampSource).toBeDefined();
  });

  it("resolves a theme that follows the system against the OS at load, not the last resolved hint", () => {
    // The OS turned to day while the app was closed: the hint still says
    // night, and the opening played in a grey wash until it ended.
    expect(runStamp({ pref: "system", hint: "dark", osDark: false })).toBe(
      undefined,
    );
    expect(runStamp({ pref: "system", hint: "light", osDark: true })).toBe(
      "dark",
    );
  });

  it("keeps an explicit choice whatever the OS says", () => {
    expect(runStamp({ pref: "dark", hint: "dark", osDark: false })).toBe(
      "dark",
    );
    expect(runStamp({ pref: "light", hint: "light", osDark: true })).toBe(
      undefined,
    );
  });

  it("reads the old hint where no preference is stored yet, and the OS on a first launch", () => {
    expect(runStamp({ hint: "dark", osDark: false })).toBe("dark");
    expect(runStamp({ hint: "light", osDark: true })).toBe(undefined);
    expect(runStamp({ osDark: true })).toBe("dark");
    expect(runStamp({ osDark: false })).toBe(undefined);
  });
});
