import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isLink,
  isLinkText,
  landingOf,
  listedAs,
  lookingOnce,
  openedAs,
  openedFrom,
  shellLinkIn,
  shellLinkOn,
  shellNameOf,
} from "./links.js";

const onWindows = process.platform === "win32";

let base = "";
const at = (...names: string[]): string => join(base, ...names);
/** A junction on Windows, which needs no privilege there. */
const link = (path: string, target: string): void =>
  symlinkSync(target, at(path), "junction");

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "herta-links-")));
  mkdirSync(at("ws", "src"), { recursive: true });
  mkdirSync(at("outside", "deep"), { recursive: true });
  writeFileSync(at("outside", "deep", "x.txt"), "x\n");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("landingOf — where a path leads (2026-12-24)", () => {
  it("through a link, and with what is not there yet behind it", () => {
    link("ws/lnk", at("outside", "deep"));
    expect(landingOf(at("ws", "lnk", "x.txt"))).toBe(
      at("outside", "deep", "x.txt"),
    );
    expect(landingOf(at("ws", "lnk", "new", "y.txt"))).toBe(
      at("outside", "deep", "new", "y.txt"),
    );
    expect(landingOf(at("ws", "src", "new.txt"))).toBe(
      at("ws", "src", "new.txt"),
    );
  });

  it("through a link whose target is not there: a write makes it there", () => {
    link("ws/gone", at("outside", "nothing"));
    link("ws/again", at("ws", "gone"));
    expect(landingOf(at("ws", "gone"))).toBe(at("outside", "nothing"));
    expect(landingOf(at("ws", "again", "x.txt"))).toBe(
      at("outside", "nothing", "x.txt"),
    );
  });

  it("links in a circle lead nowhere, and end", () => {
    link("ws/one", at("ws", "two"));
    link("ws/two", at("ws", "one"));
    expect(landingOf(at("ws", "one", "x"))).toBe(at("ws", "one", "x"));
  });
});

describe("a `..` behind a link", () => {
  const place = (text: string): string => resolve(at("ws"), text);

  it("is the parent of what the link leads to", () => {
    link("ws/lnk", at("outside", "deep"));
    expect(openedFrom(at("ws", "lnk"), "../secret.txt")).toBe(
      at("outside", "secret.txt"),
    );
    expect(openedAs("lnk/../secret.txt", place)).toBe(
      at("outside", "secret.txt"),
    );
    expect(openedAs("src/../lnk/..", place)).toBe(at("outside"));
  });

  it("and a word without one opens what it spells", () => {
    expect(openedAs("lnk/x.txt", place)).toBeNull();
    expect(openedAs("a..b/x", place)).toBeNull();
  });
});

describe("isLink", () => {
  it("a link of any kind, there or not where it leads", () => {
    link("ws/lnk", at("outside", "deep"));
    link("ws/gone", at("outside", "nothing"));
    expect(isLink(at("ws", "lnk"))).toBe(true);
    expect(isLink(at("ws", "gone"))).toBe(true);
    expect(isLink(at("ws", "src"))).toBe(false);
    expect(isLink(at("ws", "nothing"))).toBe(false);
  });
});

describe("lookingOnce", () => {
  it("each place is looked at once for one line, and again for the next", () => {
    link("ws/lnk", at("outside", "deep"));
    const lands = (): string => landingOf(at("ws", "lnk", "x.txt"));
    lookingOnce(() => {
      expect(lands()).toBe(at("outside", "deep", "x.txt"));
      unlinkSync(at("ws", "lnk"));
      expect(lands()).toBe(at("outside", "deep", "x.txt"));
    });
    expect(lands()).toBe(at("ws", "lnk", "x.txt"));
  });
});

describe.runIf(onWindows)("a link that only Git Bash follows", () => {
  const place = (text: string): string => resolve(at("ws"), text);
  beforeEach(() => {
    // `ln -s` with `winsymlinks:lnk`: a read-only file, listed without its
    // ending.
    writeFileSync(at("ws", "short.lnk"), "L");
    chmodSync(at("ws", "short.lnk"), 0o444);
    writeFileSync(at("ws", "text"), "!<symlink>../outside/deep");
  });

  it("is found on a word's way", () => {
    for (const word of ["short", "short/x.txt", "./src/../short", "text"])
      expect(shellLinkIn(word, place), word).toBe(
        at("ws", word.includes("text") ? "text" : "short"),
      );
    // The kernel opens the folder in front of the `..` first.
    expect(shellLinkIn("short/..", place)).toBe(at("ws", "short"));
  });

  it("behind a link the disk knows, too", () => {
    link("ws/lnk", at("outside", "deep"));
    writeFileSync(at("outside", "deep", "text"), "!<symlink>x");
    expect(shellLinkOn(at("ws", "lnk", "text"))).toBe(at("ws", "lnk", "text"));
  });

  it("and not in a file that only looks a little like one", () => {
    writeFileSync(at("ws", "open.lnk"), "L"); // not read-only
    writeFileSync(at("ws", "said"), "see !<symlink>");
    for (const word of ["open", "open.lnk", "short.lnk", "said", "src", "new"])
      expect(shellLinkIn(word, place), word).toBeNull();
  });

  it("isLinkText tells one of the files", async () => {
    expect(await isLinkText(at("ws", "text"))).toBe(true);
    expect(await isLinkText(at("ws", "short.lnk"))).toBe(false);
    expect(await isLinkText(at("ws", "src"))).toBe(false);
    expect(await isLinkText(at("ws", "nothing"))).toBe(false);
  });

  it("a folder's listing names it both ways", () => {
    expect(listedAs("short.lnk")).toEqual(["short.lnk", "short"]);
    expect(listedAs("a.txt")).toEqual(["a.txt"]);
  });

  it("`tool` is `tool.exe` where only that is there", () => {
    writeFileSync(at("ws", "tool.exe"), "");
    writeFileSync(at("ws", "both"), "");
    writeFileSync(at("ws", "both.exe"), "");
    expect(shellNameOf(at("ws", "tool"))).toBe(at("ws", "tool.exe"));
    expect(shellNameOf(at("ws", "both"))).toBe(at("ws", "both"));
    expect(shellNameOf(at("ws", "new"))).toBe(at("ws", "new"));
  });
});

describe.runIf(!onWindows)("elsewhere such a file is a file", () => {
  it("no kind of it is a link", async () => {
    writeFileSync(at("ws", "short.lnk"), "L", { mode: 0o444 });
    writeFileSync(at("ws", "text"), "!<symlink>x");
    const place = (text: string): string => resolve(at("ws"), text);
    expect(shellLinkIn("short", place)).toBeNull();
    expect(shellLinkIn("text", place)).toBeNull();
    expect(shellLinkOn(at("ws", "text"))).toBeNull();
    expect(await isLinkText(at("ws", "text"))).toBe(false);
    expect(listedAs("short.lnk")).toEqual(["short.lnk"]);
    expect(shellNameOf(at("ws", "tool"))).toBe(at("ws", "tool"));
  });
});
