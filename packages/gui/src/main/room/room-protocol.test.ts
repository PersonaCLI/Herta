import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ protocol: { handle: () => undefined } }));

import {
  answerRoomRequest,
  isRoomEntryUrl,
  ROOM_ENTRY_PATH,
  ROOM_ENTRY_URL,
  ROOM_ORIGIN,
  ROOM_SCHEME_ENTRY,
  type RoomManifestFile,
  type RoomRequest,
  type RoomSchemeDeps,
  roomCodeIndex,
  roomContentPolicy,
  roomContentType,
  roomManifestPath,
} from "./room-protocol.js";

const sha = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

const PAGE = "<!doctype html><title>room</title>";
const MODULE = "export const a = 1;\n";
const DATA = "not code";

const FILES: RoomManifestFile[] = [
  {
    path: ROOM_ENTRY_PATH,
    bytes: PAGE.length,
    sha256: sha(PAGE),
    kind: "code",
  },
  {
    path: "stage2/engine/gpu/lib.mjs",
    bytes: MODULE.length,
    sha256: sha(MODULE).toUpperCase(),
    kind: "code",
  },
  {
    path: "her_3d/CAMERA_A1.json",
    bytes: DATA.length,
    sha256: sha(DATA),
    kind: "data",
  },
  {
    path: "her_3d/tail_live/x/tool.exe",
    bytes: DATA.length,
    sha256: sha(DATA),
    kind: "code",
  },
];

const POLICY = roomContentPolicy(["herta-app://app"]);

function request(
  url: string,
  over: { method?: string; headers?: Record<string, string> } = {},
): RoomRequest {
  const headers = new Headers(over.headers ?? {});
  return { url, method: over.method ?? "GET", headers };
}

let root = "";
let deps: RoomSchemeDeps;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "herta-room-scheme-"));
  for (const [path, text] of [
    ["door/room.html", PAGE],
    ["app/room.html", "not the door's page"],
    ["stage2/engine/gpu/lib.mjs", MODULE],
    ["her_3d/CAMERA_A1.json", DATA],
    ["her_3d/tail_live/x/tool.exe", DATA],
    ["her_3d/tail_live/unlisted.mjs", MODULE],
  ] as const) {
    const full = join(root, path);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, text, "utf8");
  }
  deps = {
    root,
    doorRoot: join(root, "door"),
    index: roomCodeIndex(FILES),
    policy: POLICY,
  };
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the scheme's entry", () => {
  it("is a standard, secure scheme that fetch can use, and nothing more", () => {
    expect(ROOM_SCHEME_ENTRY).toEqual({
      scheme: "herta-room",
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    });
  });

  it("names the entry page on the room's origin", () => {
    expect(ROOM_ENTRY_URL).toBe(`${ROOM_ORIGIN}/app/room.html`);
    expect(roomManifestPath(ROOM_ENTRY_URL)).toBe(ROOM_ENTRY_PATH);
    expect(isRoomEntryUrl(`${ROOM_ENTRY_URL}?stage=rest`)).toBe(true);
    expect(isRoomEntryUrl(`${ROOM_ORIGIN}/live/other.html`)).toBe(false);
  });
});

describe("roomContentPolicy", () => {
  it("limits code and connections to the room's own origin", () => {
    const parts = POLICY.split("; ");
    expect(parts).toContain("default-src 'self'");
    expect(parts).toContain("script-src 'self'");
    expect(parts).toContain("worker-src 'self'");
    expect(parts).toContain("connect-src 'self'");
    expect(parts).toContain("object-src 'none'");
    expect(parts).toContain("base-uri 'none'");
    expect(parts).toContain("form-action 'none'");
  });

  it("lets no code come from blob:, data: or WebAssembly", () => {
    expect(POLICY).not.toContain("wasm-unsafe-eval");
    expect(POLICY).not.toContain("unsafe");
    for (const part of POLICY.split("; ")) {
      if (part.startsWith("img-src ")) continue;
      expect(part).not.toContain("blob:");
      expect(part).not.toContain("data:");
    }
  });

  it("names no host but its own, the interface's as its only framer", () => {
    expect(POLICY).toContain("frame-ancestors 'self' herta-app://app");
    expect(POLICY.match(/:\/\//g)).toHaveLength(1);
    expect(POLICY).not.toContain("http");
  });

  it("adds the dev server as a framer when it is given", () => {
    const dev = roomContentPolicy(["herta-app://app", "http://localhost:5173"]);
    expect(dev).toContain(
      "frame-ancestors 'self' herta-app://app http://localhost:5173",
    );
    expect(roomContentPolicy(["herta-app://app", ""])).toBe(POLICY);
  });
});

describe("roomManifestPath", () => {
  it("maps the engine's four roots", () => {
    expect(roomManifestPath(`${ROOM_ORIGIN}/live/vd_stage/room.mjs`)).toBe(
      "her_3d/tail_live/vd_stage/room.mjs",
    );
    expect(roomManifestPath(`${ROOM_ORIGIN}/h3/CAMERA_A1.json`)).toBe(
      "her_3d/CAMERA_A1.json",
    );
    expect(roomManifestPath(`${ROOM_ORIGIN}/s2/engine/gpu/lib.mjs`)).toBe(
      "stage2/engine/gpu/lib.mjs",
    );
    expect(roomManifestPath(`${ROOM_ORIGIN}/c1/run/core.mjs`)).toBe(
      "combined1/run/core.mjs",
    );
  });

  it("ignores a query and a fragment", () => {
    expect(roomManifestPath(`${ROOM_ORIGIN}/live/a.mjs?v=1#x`)).toBe(
      "her_3d/tail_live/a.mjs",
    );
  });

  it.each([
    ["another scheme", "herta-app://room/live/a.mjs"],
    ["another host", "herta-room://other/live/a.mjs"],
    ["a port", "herta-room://room:8080/live/a.mjs"],
    ["a user", "herta-room://u@room/live/a.mjs"],
    ["no root", `${ROOM_ORIGIN}/a.mjs`],
    ["an unknown root", `${ROOM_ORIGIN}/etc/a.mjs`],
    ["a root alone", `${ROOM_ORIGIN}/live/`],
    ["the bare origin", `${ROOM_ORIGIN}/`],
    ["an encoded parent", `${ROOM_ORIGIN}/live/%2e%2e/secret.mjs`],
    ["an encoded slash parent", `${ROOM_ORIGIN}/live/a%2f..%2f..%2fb.mjs`],
    ["an empty segment", `${ROOM_ORIGIN}/live/a//b.mjs`],
    ["a backslash", `${ROOM_ORIGIN}/live/a%5cb.mjs`],
    ["a colon", `${ROOM_ORIGIN}/live/c%3a/b.mjs`],
    ["a NUL", `${ROOM_ORIGIN}/live/a%00.mjs`],
    ["a broken escape", `${ROOM_ORIGIN}/live/%E0%A4%A.mjs`],
    ["not a URL", "live/a.mjs"],
  ])("refuses %s", (_what, url) => {
    expect(roomManifestPath(url)).toBeNull();
  });

  it("keeps the case it was given, for an exact lookup", () => {
    expect(roomManifestPath(`${ROOM_ORIGIN}/h3/camera_a1.json`)).toBe(
      "her_3d/camera_a1.json",
    );
  });
});

describe("roomContentType", () => {
  it("knows what the room's code holds and nothing else", () => {
    expect(roomContentType("a/b.mjs")).toBe("text/javascript; charset=utf-8");
    expect(roomContentType("a/b.HTML")).toBe("text/html; charset=utf-8");
    expect(roomContentType("a/b.json")).toBe("application/json");
    expect(roomContentType("a/b.png")).toBe("image/png");
    expect(roomContentType("a/b.js")).toBeNull();
    expect(roomContentType("a/b.wasm")).toBeNull();
    expect(roomContentType("a/b")).toBeNull();
  });
});

describe("answerRoomRequest", () => {
  it("answers a code file with its type, the policy and nosniff", async () => {
    const r = await answerRoomRequest(request(ROOM_ENTRY_URL), deps);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(PAGE);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("content-security-policy")).toBe(POLICY);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-length")).toBe(String(PAGE.length));
  });

  it("sends the policy with a module too: a worker takes it from there", async () => {
    const r = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/s2/engine/gpu/lib.mjs`),
      deps,
    );
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(POLICY);
    expect(r.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
  });

  it("answers HEAD without a body", async () => {
    const r = await answerRoomRequest(
      request(ROOM_ENTRY_URL, { method: "HEAD" }),
      deps,
    );
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("");
  });

  it("refuses a data file as it refuses an unknown one", async () => {
    const data = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/h3/CAMERA_A1.json`),
      deps,
    );
    const unknown = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/h3/nothing.json`),
      deps,
    );
    expect(data.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await data.text()).toBe(await unknown.text());
    expect(data.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("refuses a file that lies in the folder but not on the manifest", async () => {
    const r = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/live/unlisted.mjs`),
      deps,
    );
    expect(r.status).toBe(404);
  });

  it("looks the path up in exact case", async () => {
    const r = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/s2/engine/gpu/LIB.mjs`),
      deps,
    );
    expect(r.status).toBe(404);
  });

  it("refuses a listed file of a type the room's code does not hold", async () => {
    const r = await answerRoomRequest(
      request(`${ROOM_ORIGIN}/live/x/tool.exe`),
      deps,
    );
    expect(r.status).toBe(404);
  });

  it("refuses any request with a Range header, an empty one included", async () => {
    for (const value of ["bytes=0-9", ""]) {
      const r = await answerRoomRequest(
        request(ROOM_ENTRY_URL, { headers: { range: value } }),
        deps,
      );
      expect(r.status).toBe(416);
    }
  });

  it("refuses every method but GET and HEAD", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const r = await answerRoomRequest(
        request(ROOM_ENTRY_URL, { method }),
        deps,
      );
      expect(r.status).toBe(405);
    }
  });

  it("serves nothing when a file's bytes are not the manifest's", async () => {
    const changed = { ...deps, read: async () => Buffer.from(`${PAGE} `) };
    expect(
      (await answerRoomRequest(request(ROOM_ENTRY_URL), changed)).status,
    ).toBe(404);
    // Same length, other bytes.
    const swapped = {
      ...deps,
      read: async () => Buffer.from(PAGE.replace("room", "moor")),
    };
    expect(
      (await answerRoomRequest(request(ROOM_ENTRY_URL), swapped)).status,
    ).toBe(404);
  });

  it("answers 404 when the file cannot be read", async () => {
    const gone = {
      ...deps,
      read: async () => {
        throw new Error("ENOENT");
      },
    };
    expect(
      (await answerRoomRequest(request(ROOM_ENTRY_URL), gone)).status,
    ).toBe(404);
  });
});
