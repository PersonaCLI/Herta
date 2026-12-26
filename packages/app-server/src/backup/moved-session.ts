/**
 * A session's file as it reads on another machine (ADR 0097). Its lines name
 * folders in two places: the header (the app's own root, and the workspace
 * the session began in) and each later choice of a workspace. Those paths
 * are put to where the folders are now; every other line, every block of the
 * record among them, goes through byte for byte.
 */

const NEWLINE = 0x0a;
const WORKSPACE_LINE = '{"_kind":"workspace_set"';

type MovePath = (path: string) => string;

/** One line with its paths moved, or the line itself when it names none,
 *  names none that moved, or cannot be read (a damaged line stays as it is,
 *  ADR 0093). */
function movedLine(line: Buffer, first: boolean, move: MovePath): Buffer {
  if (
    !first &&
    line.toString("latin1", 0, WORKSPACE_LINE.length) !== WORKSPACE_LINE
  ) {
    return line;
  }
  let meta: Record<string, unknown> | null;
  try {
    meta = JSON.parse(line.toString("utf8")) as Record<string, unknown> | null;
  } catch {
    return line;
  }
  if (meta === null || typeof meta !== "object") return line;
  const keys =
    meta._kind === "session_meta"
      ? ["workspaceRoot", "backendWorkspace"]
      : meta._kind === "workspace_set"
        ? ["path"]
        : [];
  let changed = false;
  for (const key of keys) {
    const path = meta[key];
    if (typeof path !== "string") continue;
    const moved = move(path);
    if (moved === path) continue;
    meta[key] = moved;
    changed = true;
  }
  return changed ? Buffer.from(JSON.stringify(meta), "utf8") : line;
}

/** The file of `source`, with its paths moved, a chunk per chunk read. */
export async function* movedSession(
  source: AsyncIterable<Buffer>,
  move: MovePath,
): AsyncGenerator<Buffer> {
  let first = true;
  /** A line whose end has not been read yet, in the pieces it came in. */
  let open: Buffer[] = [];
  for await (const chunk of source) {
    const out: Buffer[] = [];
    let at = 0;
    for (;;) {
      const end = chunk.indexOf(NEWLINE, at);
      if (end === -1) break;
      const line = Buffer.concat([...open, chunk.subarray(at, end)]);
      open = [];
      out.push(movedLine(line, first, move), chunk.subarray(end, end + 1));
      first = false;
      at = end + 1;
    }
    if (at < chunk.length) open.push(chunk.subarray(at));
    if (out.length > 0) yield Buffer.concat(out);
  }
  if (open.length > 0) yield movedLine(Buffer.concat(open), first, move);
}
