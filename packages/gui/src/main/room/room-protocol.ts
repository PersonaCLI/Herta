import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { isPathInside } from "@herta/core";
import { protocol } from "electron";
import {
  ROOM_DOOR_PREFIX,
  ROOM_ENTRY_URL,
  ROOM_HOST,
  ROOM_SCHEME,
  ROOM_URL_ROOTS,
} from "./room-origin.js";

/**
 * The room's scheme (ADR 0090 §5, as amended 2026-12-14): code only.
 *
 * The room is a frame in the interface, on an origin of its own, so that
 * Chromium gives it a process of its own. This handler is the only thing
 * behind that origin. It answers the room's code files and nothing else:
 *
 * - a path is looked up on the manifest first, in exact case, and only an
 *   entry of kind `code` is answered. A data file, a rebuilt file and a
 *   path the manifest does not list are all refused: every data read goes
 *   over the data worker's port, never through main;
 * - a request with a `Range` header is refused whatever it names, so no
 *   per-frame read can land on main;
 * - the bytes are answered only when their size and SHA-256 are the
 *   manifest's;
 * - every answer carries the room's own content policy and `nosniff`. The
 *   policy is a response header because a `<meta>` tag cannot carry
 *   `frame-ancestors`, and it is on every answer because a worker takes its
 *   policy from its own script's response.
 *
 * Bodies are read whole: the largest code file is the warm-up's shader
 * list, under 400 KB. Nothing is cached.
 */

export {
  ROOM_DOOR_PREFIX,
  ROOM_ENTRY_PATH,
  ROOM_ENTRY_URL,
  ROOM_HOST,
  ROOM_ORIGIN,
  ROOM_SCHEME,
  ROOM_URL_ROOTS,
} from "./room-origin.js";

/**
 * The scheme's privileges, declared with every other scheme's in one call
 * (`schemes.ts`). `standard` gives the frame a real origin, which is what
 * puts it in a process of its own; `secure` makes it a secure context,
 * which WebGPU asks for; `supportFetchAPI` lets the page and its workers
 * fetch their own code. Not `corsEnabled`, and not `stream`: nothing on
 * another origin reads these files, and no answer is a range.
 */
export const ROOM_SCHEME_ENTRY: Electron.CustomScheme = {
  scheme: ROOM_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true },
};

/** What the room's code holds. An extension outside this list is refused
 *  even when the manifest lists the file. */
const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  [".html", "text/html; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
]);

export function roomContentType(path: string): string | null {
  const dot = path.lastIndexOf(".");
  if (dot === -1) return null;
  return CONTENT_TYPES.get(path.slice(dot).toLowerCase()) ?? null;
}

/**
 * The room's own content policy (ADR 0090, "The frame's pins"). This is
 * what "no network" rests on.
 *
 * - default, script, worker and connect sources are the room's origin
 *   alone: no `blob:` or `data:` code, no `wasm-unsafe-eval`, no other host;
 * - pictures may also come from `data:` and `blob:` (ADR 0090, amendment
 *   2026-12-18): the page shows the app's picture, handed over as bytes,
 *   through a `blob:` address, and her desktop's drawing through a `data:`
 *   one. No host is named, so a picture reaches nothing;
 * - the room's own page frames the touchable scene, from the same origin;
 * - only the interface, and the room itself, may frame it.
 *
 * `appOrigins` are the interface's origins: the app's scheme, and the dev
 * server's when running unpackaged.
 */
export function roomContentPolicy(appOrigins: readonly string[]): string {
  const ancestors = ["'self'", ...appOrigins.filter((o) => o.length > 0)];
  return [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self'",
    "connect-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
  ].join("; ");
}

/** One file of the room's manifest, as the study's list writes it. */
export interface RoomManifestFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly kind: string;
}

export interface RoomCodeEntry {
  readonly bytes: number;
  readonly sha256: string;
}

/** The manifest's code files by path. Only these are ever answered. */
export function roomCodeIndex(
  files: readonly RoomManifestFile[],
): ReadonlyMap<string, RoomCodeEntry> {
  const index = new Map<string, RoomCodeEntry>();
  for (const f of files) {
    if (f.kind !== "code") continue;
    index.set(f.path, { bytes: f.bytes, sha256: f.sha256.toLowerCase() });
  }
  return index;
}

/**
 * Map a `herta-room://room/<root>/<rest>` URL to a manifest path, or null
 * when the URL is malformed, names another host, uses no known root, or
 * carries a segment no file name has. Whether the manifest lists the path
 * is the caller's next question.
 *
 * Pure, so the guard unit-tests without electron.
 */
export function roomManifestPath(requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${ROOM_SCHEME}:`) return null;
  if (url.hostname !== ROOM_HOST) return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") {
    return null;
  }
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  // None of these is in a code file's name. A backslash is a separator on
  // Windows only and a colon names a drive or a stream there, so the path
  // check below could read either differently per system.
  if (path.includes("\0") || path.includes("\\") || path.includes(":")) {
    return null;
  }
  const m = /^\/([a-z0-9]+)\/(.+)$/.exec(path);
  if (m === null) return null;
  const root = ROOM_URL_ROOTS[m[1] ?? ""];
  const rest = m[2] ?? "";
  if (root === undefined) return null;
  if (rest.split("/").some((s) => s === "" || s === "." || s === "..")) {
    return null;
  }
  return root + rest;
}

export interface RoomSchemeDeps {
  /** The folder the engine's code lies under, laid out as the manifest. */
  readonly root: string;
  /** The folder of the app's own page and door (manifest paths `app/…`). */
  readonly doorRoot: string;
  readonly index: ReadonlyMap<string, RoomCodeEntry>;
  /** `roomContentPolicy(...)`, sent with every answer. */
  readonly policy: string;
  /** Read seam (tests). */
  readonly read?: (path: string) => Promise<Buffer<ArrayBuffer>>;
}

/** What a request looks like to the handler: `Request`, or a plain object
 *  in a test. */
export interface RoomRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: { has(name: string): boolean };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // The web API hashes off the calling thread; `createHash` would hash on
  // main's.
  const digest = await webcrypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).toString("hex");
}

/**
 * Answer one request. A plain function of the request, so it is tested
 * under Node on plain objects and installed with `protocol.handle` as it
 * is.
 */
export async function answerRoomRequest(
  request: RoomRequest,
  deps: RoomSchemeDeps,
): Promise<Response> {
  const base = {
    "content-security-policy": deps.policy,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
  const refuse = (status: number, text: string): Response =>
    new Response(text, { status, headers: base });

  if (request.method !== "GET" && request.method !== "HEAD") {
    return refuse(405, "method not allowed");
  }
  // Refused whatever its value, an empty one included.
  if (request.headers.has("range")) return refuse(416, "range refused");
  const path = roomManifestPath(request.url);
  if (path === null) return refuse(404, "not found");
  const entry = deps.index.get(path);
  // Data, a rebuilt file, and a path the manifest does not list answer
  // alike: the room learns nothing about what lies beside its code.
  if (entry === undefined) return refuse(404, "not found");
  const contentType = roomContentType(path);
  if (contentType === null) return refuse(404, "not found");
  const door = path.startsWith(ROOM_DOOR_PREFIX);
  const base0 = resolve(door ? deps.doorRoot : deps.root);
  const target = resolve(
    base0,
    door ? path.slice(ROOM_DOOR_PREFIX.length) : path,
  );
  if (!isPathInside(base0, target, { strict: true })) {
    return refuse(404, "not found");
  }
  let bytes: Buffer<ArrayBuffer>;
  try {
    bytes = await (deps.read ?? readFile)(target);
  } catch {
    return refuse(404, "not found");
  }
  if (
    bytes.byteLength !== entry.bytes ||
    (await sha256Hex(bytes)) !== entry.sha256
  ) {
    // The folder is not the manifest's: nothing of it is served as code.
    return refuse(404, "not found");
  }
  return new Response(request.method === "HEAD" ? null : bytes, {
    status: 200,
    headers: {
      ...base,
      "content-type": contentType,
      "content-length": String(bytes.byteLength),
    },
  });
}

/** Register the handler. Call once, after app ready. */
export function registerRoomProtocol(deps: RoomSchemeDeps): void {
  protocol.handle(ROOM_SCHEME, (request) => answerRoomRequest(request, deps));
}

/** True for the room's entry page, whatever query follows: the one address
 *  the room's frame may be at. */
export function isRoomEntryUrl(url: string): boolean {
  return url.split(/[?#]/, 1)[0] === ROOM_ENTRY_URL;
}
