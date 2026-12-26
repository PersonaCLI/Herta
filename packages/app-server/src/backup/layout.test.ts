import { describe, expect, it } from "vitest";
import { keptInWorkspace, movedPath, nameFits, placeOf } from "./layout.js";

const ID = "0b9f1c1e-1111-4222-8333-444455556666";

describe("placeOf", () => {
  it("knows every name a backup is written under", () => {
    expect(placeOf(`sessions/${ID}.jsonl`, "win32")).toEqual({
      kind: "record",
      id: ID,
    });
    expect(placeOf(`sessions/${ID}.title.json`, "win32")?.kind).toBe("title");
    expect(placeOf(`sessions/${ID}.recap.json`, "win32")?.kind).toBe("recap");
    expect(placeOf(`workspaces/${ID}/src/a.ts`, "win32")).toEqual({
      kind: "workspace",
      id: ID,
      path: ["src", "a.ts"],
    });
    expect(placeOf(`attachments/${ID}/图.png`, "win32")?.kind).toBe(
      "attachment",
    );
    expect(placeOf("memory/project.jsonl", "win32")).toEqual({
      kind: "memory",
      path: ["project.jsonl"],
    });
    expect(placeOf("dreams/en/pages/a.txt", "win32")).toEqual({
      kind: "page",
      lang: "en",
      path: ["a.txt"],
    });
    expect(placeOf("dreams/zh/ledger/archive/b.txt", "win32")).toEqual({
      kind: "ledger",
      lang: "zh",
      path: ["archive", "b.txt"],
    });
  });

  it.each([
    `workspaces/${ID}/../../../evil.txt`,
    `workspaces/../${ID}/a.txt`,
    `workspaces/${ID}//a.txt`,
    `workspaces/${ID}/./a.txt`,
    `workspaces/${ID}/..\\..\\evil.txt`,
    `workspaces/${ID}/C:/Windows/evil.txt`,
    `workspaces/${ID}/notes.txt:hidden`,
    `workspaces/${ID}/NUL.txt`,
    `workspaces/${ID}/trailing./a.txt`,
    `workspaces/${ID}/.herta/permissions.json`,
    `workspaces/${ID}/.HERTA/permissions.json`,
    `workspaces/${ID}/sub/.herta/logs/a.log`,
    `workspaces/${ID}/node_modules/x/index.js`,
    `sessions/../${ID}.jsonl`,
    `sessions/${ID}.jsonl/`,
    `sessions/journal/${ID}.jsonl`,
    `sessions/a b.jsonl`,
    // On Windows and a Mac this is another session's file.
    `sessions/${ID.toUpperCase()}.jsonl`,
    `workspaces/${ID.toUpperCase()}/.git/hooks/pre-commit`,
    "dreams/zh/ledger/pass.lock",
    "dreams/fr/pages/a.txt",
    "dreams/zh/pages",
    "review-choices.json",
    "/etc/passwd",
    "keys/deepseek.txt",
    "",
  ])("gives %j no place", (name) => {
    expect(placeOf(name, "win32")).toBeNull();
  });
});

it("a name Windows cannot hold is one a Mac can", () => {
  expect(nameFits("a:b?.txt", "win32")).toBe(false);
  expect(nameFits("a:b?.txt", "darwin")).toBe(true);
  expect(nameFits("..", "darwin")).toBe(false);
  expect(nameFits("a/b", "darwin")).toBe(false);
  expect(nameFits("..a", "win32")).toBe(true);
});

it("a workspace's own state goes along only as attachments and memory", () => {
  expect(keptInWorkspace([".herta"], true)).toBe(true);
  expect(keptInWorkspace([".herta"], false)).toBe(false);
  expect(keptInWorkspace([".herta", "attachments", "x", "a.pdf"], false)).toBe(
    true,
  );
  expect(keptInWorkspace([".herta", "memory", "project.jsonl"], false)).toBe(
    true,
  );
  expect(keptInWorkspace([".herta", "logs"], true)).toBe(false);
  expect(keptInWorkspace(["web", "node_modules"], true)).toBe(false);
});

describe("movedPath", () => {
  const moves = [
    { from: "C:\\Users\\old\\.herta\\workspaces", to: "/Users/me/.herta/ws" },
    { from: "C:\\Users\\old", to: "/Users/me" },
  ];
  it.each([
    ["C:\\Users\\old\\.herta\\workspaces\\abc", "/Users/me/.herta/ws/abc"],
    ["c:\\users\\OLD\\.herta\\workspaces\\abc", "/Users/me/.herta/ws/abc"],
    ["C:\\Users\\old\\Project\\site", "/Users/me/Project/site"],
    ["C:\\Users\\old", "/Users/me"],
    ["C:\\Users\\older\\Project", "C:\\Users\\older\\Project"],
    ["D:\\work", "D:\\work"],
    ["relative\\path", "relative\\path"],
  ])("Windows to Mac: %s", (path, expected) => {
    expect(movedPath(path, moves, "win32", "darwin")).toBe(expected);
  });

  it("Mac to Windows, where case tells folders apart on the way in", () => {
    const back = [{ from: "/Users/me", to: "D:\\home" }];
    expect(movedPath("/Users/me/a/b", back, "darwin", "win32")).toBe(
      "D:\\home\\a\\b",
    );
    expect(movedPath("/users/ME/a", back, "darwin", "win32")).toBe(
      "/users/ME/a",
    );
  });
});
