import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LAB_SCENE_LETGO_ENV,
  LAB_SCENE_LINE_ENV,
  LAB_STANDBY_SPEED_ENV,
  LAB_UNSEEN_ENV,
  labSceneLimits,
  labStandbySpeed,
  labUnseen,
  UNSEEN_PAGE,
  UNSEEN_WINDOW,
} from "./lab-unseen.js";

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

describe("the lab's unseen run (ADR 0090 amendment 2026-12-18 (2))", () => {
  it("is a run from the source tree that asks for it with 1", () => {
    expect(labUnseen({ installed: false, value: "1" })).toBe(true);
  });

  it("is never an installed app's, whatever the environment says", () => {
    for (const value of ["1", "true", "yes", "", undefined]) {
      expect(labUnseen({ installed: true, value })).toBe(false);
    }
  });

  it("is off unless the value is exactly 1", () => {
    for (const value of [undefined, "", "0", "true", "yes", " 1", "1 "]) {
      expect(labUnseen({ installed: false, value })).toBe(false);
    }
  });

  it("makes a window that is not shown, not listed and not focusable", () => {
    expect(UNSEEN_WINDOW).toEqual({
      show: false,
      skipTaskbar: true,
      focusable: false,
    });
    expect(UNSEEN_PAGE).toEqual({ backgroundThrottling: false });
  });

  it("is read in one place, behind the install mode", () => {
    const main = __dirname;
    const readers = sources(main).filter((path) => {
      if (path === join(main, "lab-unseen.ts")) return false;
      const text = readFileSync(path, "utf8");
      return text.includes(LAB_UNSEEN_ENV) || text.includes("LAB_UNSEEN_ENV");
    });
    expect(readers).toEqual([join(main, "index.ts")]);

    const index = readFileSync(join(main, "index.ts"), "utf8");
    // The name is read once, inside the one call that is gated.
    expect(index.split(`process.env.${LAB_UNSEEN_ENV}`).length - 1).toBe(1);
    expect(index).toMatch(
      /labUnseen\(\{\s*installed: installMode\(\)\.installed,\s*value: process\.env\.HERTA_LAB_UNSEEN,\s*\}\)/,
    );
  });
});

describe("standby's clock in the lab's unseen run (ADR 0090, build step 6)", () => {
  it("runs fast only in an unseen run that names a speed", () => {
    expect(labStandbySpeed({ unseen: true, value: "30" })).toBe(30);
    expect(labStandbySpeed({ unseen: true, value: undefined })).toBeNull();
    for (const value of ["30", "1", undefined]) {
      expect(labStandbySpeed({ unseen: false, value })).toBeNull();
    }
  });

  it("takes a number from 1 to 600 and nothing else", () => {
    for (const value of ["", "0", "0.5", "-3", "601", "fast", "NaN"]) {
      expect(labStandbySpeed({ unseen: true, value })).toBeNull();
    }
    expect(labStandbySpeed({ unseen: true, value: "600" })).toBe(600);
  });

  it("is read in one place, behind the unseen run", () => {
    const main = __dirname;
    const readers = sources(main).filter((path) => {
      if (path === join(main, "lab-unseen.ts")) return false;
      return readFileSync(path, "utf8").includes(LAB_STANDBY_SPEED_ENV);
    });
    expect(readers).toEqual([join(main, "index.ts")]);
    const index = readFileSync(join(main, "index.ts"), "utf8");
    expect(index.split(`process.env.${LAB_STANDBY_SPEED_ENV}`).length - 1).toBe(
      1,
    );
    expect(index).toMatch(
      /labStandbySpeed\(\{\s*unseen: LAB_UNSEEN,\s*value: process\.env\.HERTA_LAB_STANDBY_SPEED,\s*\}\)/,
    );
  });
});

describe("the touchable scene's limits in the lab's unseen run (ADR 0090, build step 7)", () => {
  const none = { letGoMs: null, lineBytes: null };

  it("are the lab's only in an unseen run that names them", () => {
    expect(
      labSceneLimits({ unseen: true, letGoSeconds: "20", lineMb: "3000" }),
    ).toEqual({ letGoMs: 20_000, lineBytes: 3000 * 1024 * 1024 });
    expect(
      labSceneLimits({ unseen: true, letGoSeconds: "20", lineMb: undefined }),
    ).toEqual({ letGoMs: 20_000, lineBytes: null });
    expect(
      labSceneLimits({ unseen: false, letGoSeconds: "20", lineMb: "3000" }),
    ).toEqual(none);
    expect(
      labSceneLimits({
        unseen: true,
        letGoSeconds: undefined,
        lineMb: undefined,
      }),
    ).toEqual(none);
  });

  it("take a number in their range and nothing else", () => {
    for (const value of ["", "0", "4", "70000", "soon", "NaN", "-20"]) {
      expect(
        labSceneLimits({ unseen: true, letGoSeconds: value, lineMb: value }),
      ).toEqual(none);
    }
    // Each has its own range: an hour of seconds, 256 MiB to 64 GiB.
    expect(
      labSceneLimits({ unseen: true, letGoSeconds: "3601", lineMb: "255" }),
    ).toEqual(none);
    expect(
      labSceneLimits({ unseen: true, letGoSeconds: "5", lineMb: "65536" }),
    ).toEqual({ letGoMs: 5000, lineBytes: 65536 * 1024 * 1024 });
  });

  it("are read in one place, behind the unseen run", () => {
    const main = __dirname;
    for (const name of [LAB_SCENE_LETGO_ENV, LAB_SCENE_LINE_ENV]) {
      const readers = sources(main).filter((path) => {
        if (path === join(main, "lab-unseen.ts")) return false;
        return readFileSync(path, "utf8").includes(name);
      });
      expect(readers).toEqual([join(main, "index.ts")]);
      const index = readFileSync(join(main, "index.ts"), "utf8");
      expect(index.split(`process.env.${name}`).length - 1).toBe(1);
    }
    expect(readFileSync(join(main, "index.ts"), "utf8")).toMatch(
      /labSceneLimits\(\{\s*unseen: LAB_UNSEEN,\s*letGoSeconds: process\.env\.HERTA_LAB_SCENE_LETGO_S,\s*lineMb: process\.env\.HERTA_LAB_SCENE_LINE_MB,\s*\}\)/,
    );
  });
});
