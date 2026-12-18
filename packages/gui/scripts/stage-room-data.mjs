/**
 * Stage the room's data for the Windows installer (ADR 0090 §4, build
 * step 7), and refuse to package a room whose data is not exactly the
 * manifest's.
 *
 *   node scripts/stage-room-data.mjs --from <folder>   # copy in, then check
 *   node scripts/stage-room-data.mjs --check           # check what is staged
 *
 * WHY A STAGING STEP. The room's code and its list (`room/manifest.json`)
 * are in git and go inside the app's archive. Its data (319 files, about
 * 840 MB) is in neither git tree: two files are over what plain git on
 * GitHub accepts, and the pictures are outside the MIT grant (LICENSE's
 * scope note). It ships beside the archive, copied by `extraResources`
 * from the folder this script fills, `packages/gui/room-data/`, to
 * `<install>/resources/room-data/`, where `room-install.ts` looks for it.
 *
 * WHY THE CHECK. `extraResources` copies whatever is in that folder and
 * exits 0 on a folder that is missing: an installer without the data
 * builds, and the app then offers no room and says nothing. A file that is
 * not the manifest's would be worse: the data worker refuses a read whose
 * bytes do not match, and the room fails where it was opened. So the
 * Windows `dist` scripts run `--check` before electron-builder:
 *
 *   - every data file of the manifest is there, with its size and SHA-256;
 *   - nothing else is there (a stray file would ship).
 *
 * `--from` takes a folder that holds the data laid out by the manifest's
 * own paths (the study's lean bundle, or the release asset unpacked). It is
 * only read. A file already staged with the right bytes is not copied
 * again. Nothing is deleted: a stray file is reported, and removing it is
 * the builder's to do.
 *
 * macOS and Linux stage nothing: the room is not offered there yet
 * (`room-form.ts`, PLATFORM_CEILING), so their packages carry no data.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUI_ROOT = resolve(HERE, "..");
export const ROOM_DATA_STAGE = join(GUI_ROOT, "room-data");
const MANIFEST = join(GUI_ROOT, "room", "manifest.json");

/** The manifest's data files: `{ path, bytes, sha256 }` each. */
export function roomDataFiles(manifest) {
  const files = Array.isArray(manifest?.files) ? manifest.files : [];
  return files
    .filter((f) => f && f.kind === "data")
    .map((f) => ({
      path: String(f.path),
      bytes: Number(f.bytes),
      sha256: String(f.sha256),
    }));
}

/** A path of the manifest that stays inside the folder it is joined to. */
export function safeRelative(p) {
  if (typeof p !== "string" || p.length === 0) return false;
  if (p.includes("\\") || p.startsWith("/") || /^[A-Za-z]:/.test(p))
    return false;
  return p
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
}

function sha256Of(file) {
  return new Promise((ok, no) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", no)
      .on("end", () => ok(hash.digest("hex")));
  });
}

/** Whether `file` is exactly what the manifest lists, and why not. */
async function fileState(file, want) {
  let size;
  try {
    const s = await stat(file);
    if (!s.isFile()) return "is not a file";
    size = s.size;
  } catch {
    return "is missing";
  }
  if (size !== want.bytes)
    return `has ${size} bytes, the manifest ${want.bytes}`;
  if ((await sha256Of(file)) !== want.sha256)
    return "does not have the manifest's SHA-256";
  return null;
}

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * Check a staged folder against the manifest's data files. Returns the
 * problems found, each one line; an empty list means the folder is exactly
 * the manifest's data.
 */
export async function checkRoomData(files, dir) {
  const problems = [];
  const listed = new Set();
  for (const f of files) {
    if (!safeRelative(f.path)) {
      problems.push(`${f.path}: not a path inside the data folder`);
      continue;
    }
    listed.add(f.path);
    const why = await fileState(join(dir, ...f.path.split("/")), f);
    if (why !== null) problems.push(`${f.path} ${why}`);
  }
  for (const full of await walk(dir)) {
    const rel = relative(dir, full).split(sep).join("/");
    if (!listed.has(rel)) problems.push(`${rel} is not in the manifest`);
  }
  return problems;
}

/**
 * Copy the manifest's data files from `from` into `dir`. A file already
 * there with the manifest's bytes is left alone. Returns how many were
 * copied, and the problems met at the source.
 */
export async function stageRoomData(files, from, dir) {
  const problems = [];
  let copied = 0;
  for (const f of files) {
    if (!safeRelative(f.path)) {
      problems.push(`${f.path}: not a path inside the data folder`);
      continue;
    }
    const parts = f.path.split("/");
    const dst = join(dir, ...parts);
    if ((await fileState(dst, f)) === null) continue;
    const src = join(from, ...parts);
    const why = await fileState(src, f);
    if (why !== null) {
      problems.push(`the source's ${f.path} ${why}`);
      continue;
    }
    await mkdir(dirname(dst), { recursive: true });
    await copyFile(src, dst);
    copied += 1;
  }
  return { copied, problems };
}

async function main() {
  const argv = process.argv.slice(2);
  const fromIdx = argv.indexOf("--from");
  const from =
    fromIdx >= 0 && argv[fromIdx + 1] !== undefined
      ? resolve(argv[fromIdx + 1])
      : null;
  if (from === null && !argv.includes("--check")) {
    console.error("[stage-room-data] say --from <folder> or --check");
    process.exit(2);
  }
  const files = roomDataFiles(JSON.parse(await readFile(MANIFEST, "utf8")));
  if (files.length === 0) {
    console.error("[stage-room-data] ERROR: the manifest lists no data file");
    process.exit(1);
  }
  const problems = [];
  if (from !== null) {
    const staged = await stageRoomData(files, from, ROOM_DATA_STAGE);
    problems.push(...staged.problems);
    console.log(
      `[stage-room-data] copied ${staged.copied} of ${files.length} files`,
    );
  }
  problems.push(...(await checkRoomData(files, ROOM_DATA_STAGE)));
  if (problems.length > 0) {
    console.error(
      `\n[stage-room-data] ERROR: packages/gui/room-data is not the manifest's data (${problems.length} problems):`,
    );
    for (const p of problems.slice(0, 20)) console.error(`  - ${p}`);
    if (problems.length > 20)
      console.error(`  … and ${problems.length - 20} more`);
    console.error(
      "\nStage it first: node scripts/stage-room-data.mjs --from <the folder that holds the room's data>\n",
    );
    process.exit(1);
  }
  const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
  console.log(
    `[stage-room-data] OK: ${files.length} data files (${(bytes / 1e6).toFixed(1)} MB) match room/manifest.json`,
  );
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await main();
}
