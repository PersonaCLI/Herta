/**
 * The room's code in the repository (ADR 0090 §4).
 *
 * WHY THIS EXISTS. The room (离屏) is drawn by an engine that is built and
 * checked in a study tree that git ignores. Its code ships inside the app's
 * archive, so it has to be in the repository, in a folder of its own:
 * `packages/gui/room/code/`, laid out as the study's manifest lays it out.
 * Nobody edits that folder by hand. This script copies it in from the
 * study's frozen code root, and a check keeps the folder equal to its list.
 *
 *   node scripts/room-code.mjs --copy --from <code root> --provenance <file>
 *   node scripts/room-code.mjs --door
 *   node scripts/room-code.mjs --check
 *
 * Beside the engine's code lies the app's own: `room/door/`, the page the
 * app frames and the door that joins the engine's host script to the
 * interface. It is written in this repository, and the manifest lists its
 * files under `app/` with their SHA-256 like any other code file.
 *
 * --copy  reads `<code root>/manifest.json` and copies every file of kind
 *         `code`, except what is the study's own: its test files, the
 *         stand-in pictures its provenance calls "not for the app", and a
 *         file of the study's host that no kept file imports. It then writes
 *         `room/manifest.json`: the code files kept, every data file (path,
 *         size, SHA-256 and the forms it serves; the data itself is never in
 *         git), and the recipes of the files rebuilt at load.
 * --door  lists the door's files again in the manifest that is there, after
 *         an edit to one of them. It needs no study.
 * --check reads `room/manifest.json` alone, so it runs where the study is
 *         not (another PC, CI). Every code file must be there with its size
 *         and SHA-256, and nothing else may lie in `room/code/`.
 *
 * Both refuse: a path that leaves the folder, a file type the room's scheme
 * does not answer, a text file that names a path of the PC it came from,
 * and a kept module whose static import names a file that is not kept (the
 * page would not load).
 *
 * The folder is a copy byte for byte: `.gitattributes` marks it `-text`, so
 * git changes no line ending in it and a file's SHA-256 is the study's on
 * every system. Three of the files have CRLF line endings.
 */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const GUI = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOM = join(GUI, "room");
const CODE = join(ROOM, "code");
const DOOR = join(ROOM, "door");
/** The manifest's folder for the app's own page and door. */
const DOOR_PREFIX = "app/";
const ALL_FORMS = ["flat", "rest", "live"];
const MANIFEST = join(ROOM, "manifest.json");

/** What the room's scheme answers (`room-protocol.ts`). */
const TEXT_TYPES = new Set([".html", ".mjs", ".json", ".css", ".svg"]);
const BINARY_TYPES = new Set([".png"]);
/** The engine's URL roots (`room-protocol.ts`, ROOM_URL_ROOTS). */
const URL_ROOTS = {
  live: "her_3d/tail_live/",
  h3: "her_3d/",
  s2: "stage2/",
  c1: "combined1/",
  app: DOOR_PREFIX,
};
/** A path of the PC a file was made on has no business in what ships. */
const LOCAL_PATH = /[A-Za-z]:[\\/]Users[\\/]|\/c\/Users\/|\/home\/[a-z]/;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ext = (path) => {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot).toLowerCase();
};

function fail(message) {
  console.error(`room-code: ${message}`);
  process.exit(1);
}

/** A manifest path: forward slashes, no step out, no drive, no empty part. */
function pathProblem(path) {
  if (typeof path !== "string" || path.length === 0) return "empty";
  if (path.includes("\\") || path.includes(":") || path.includes("\0")) {
    return "a backslash, a colon or a NUL";
  }
  if (path.startsWith("/")) return "absolute";
  if (path.split("/").some((s) => s === "" || s === "." || s === "..")) {
    return "an empty, '.' or '..' part";
  }
  return null;
}

/** Why these bytes may not ship as the code file `path`, or null. */
function bytesProblem(path, bytes) {
  const e = ext(path);
  if (BINARY_TYPES.has(e)) return null;
  if (!TEXT_TYPES.has(e)) return `the type ${e || "(none)"} is not served`;
  const local = LOCAL_PATH.exec(bytes.toString("utf8"));
  if (local !== null) return `a local path (${local[0]})`;
  return null;
}

/**
 * The manifest paths a module's STATIC imports name: `import … from "x"`,
 * `import "x"` and `export … from "x"`, and a page's `<script src>` and
 * `<link href>`. A dynamic `import()` is not followed: the engine loads its
 * test files that way, behind its test switch, and they are not kept.
 */
function staticImports(path, text) {
  const specs = [];
  if (ext(path) === ".mjs") {
    const re =
      /^[ \t]*(?:import|export)\b(?:[^"'`;]*?\bfrom\s*)?\s*["']([^"']+)["']/gm;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      specs.push(m[1]);
    }
  } else if (ext(path) === ".html") {
    const re =
      /<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      specs.push(m[1]);
    }
  }
  const out = [];
  for (const raw of specs) {
    const spec = raw.split(/[?#]/, 1)[0];
    const rooted = /^\/([a-z0-9]+)\/(.+)$/.exec(spec);
    if (rooted !== null && URL_ROOTS[rooted[1]] !== undefined) {
      out.push(URL_ROOTS[rooted[1]] + rooted[2]);
    } else if (spec.startsWith("./") || spec.startsWith("../")) {
      out.push(posix.normalize(posix.join(posix.dirname(path), spec)));
    }
  }
  return out;
}

/** Every file under `dir`, as manifest paths. Refuses a link. */
function listFiles(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const info = lstatSync(full);
    if (info.isSymbolicLink()) fail(`${full} is a link; nothing is done`);
    if (info.isDirectory()) listFiles(full, base, out);
    else
      out.push(
        full
          .slice(base.length + 1)
          .split(sep)
          .join("/"),
      );
  }
  return out;
}

/** Where a code file of the manifest lies in the repository. */
function fileOf(path) {
  return path.startsWith(DOOR_PREFIX)
    ? join(DOOR, path.slice(DOOR_PREFIX.length))
    : join(CODE, path);
}

/** The door's files as manifest entries. They are text, stored with LF. */
function doorEntries() {
  const entries = [];
  for (const name of listFiles(DOOR).sort()) {
    const path = DOOR_PREFIX + name;
    const bytes = readFileSync(join(DOOR, name));
    const bad = bytesProblem(path, bytes);
    if (bad !== null) fail(`${path}: ${bad}`);
    if (bytes.includes(13)) fail(`${path}: a CR byte (the door is LF text)`);
    entries.push({
      path,
      bytes: bytes.length,
      sha256: sha256(bytes),
      tiers: ALL_FORMS,
      kind: "code",
    });
  }
  if (entries.length === 0) fail(`${DOOR} holds no file`);
  return entries;
}

function writeManifest(manifest) {
  mkdirSync(ROOM, { recursive: true });
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`, "utf8");
}

function door() {
  if (!existsSync(MANIFEST)) fail(`${MANIFEST} is missing`);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const others = manifest.files.filter((f) => !f.path.startsWith(DOOR_PREFIX));
  const at = others.findIndex((f) => f.kind !== "code");
  const code = at === -1 ? others : others.slice(0, at);
  const rest = at === -1 ? [] : others.slice(at);
  writeManifest({ ...manifest, files: [...code, ...doorEntries(), ...rest] });
  check();
}

function check() {
  if (!existsSync(MANIFEST)) fail(`${MANIFEST} is missing`);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const problems = [];
  const code = manifest.files.filter((f) => f.kind === "code");
  const codePaths = new Set(code.map((f) => f.path));
  const listed = new Set();
  for (const f of manifest.files) {
    const bad = pathProblem(f.path);
    if (bad !== null) problems.push(`${f.path}: ${bad}`);
    if (listed.has(f.path)) problems.push(`${f.path}: listed twice`);
    listed.add(f.path);
  }
  for (const f of code) {
    if (pathProblem(f.path) !== null) continue;
    const full = fileOf(f.path);
    if (!existsSync(full)) {
      problems.push(`${f.path}: missing`);
      continue;
    }
    const bytes = readFileSync(full);
    if (bytes.length !== f.bytes || sha256(bytes) !== f.sha256) {
      problems.push(`${f.path}: its bytes are not the manifest's`);
    }
    const bad = bytesProblem(f.path, bytes);
    if (bad !== null) problems.push(`${f.path}: ${bad}`);
    for (const target of staticImports(f.path, bytes.toString("utf8"))) {
      if (!codePaths.has(target)) {
        problems.push(`${f.path}: imports ${target}, which is not kept`);
      }
    }
  }
  const present = [
    ...(existsSync(CODE) ? listFiles(CODE) : []),
    ...(existsSync(DOOR) ? listFiles(DOOR).map((n) => DOOR_PREFIX + n) : []),
  ];
  for (const path of present) {
    if (!codePaths.has(path)) problems.push(`${path}: not on the manifest`);
  }
  if (problems.length > 0) {
    for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
    fail(`${problems.length} problem(s); run --copy from the study`);
  }
  const bytes = code.reduce((n, f) => n + f.bytes, 0);
  console.log(
    `room-code: ${code.length} code files (${bytes} bytes) match room/manifest.json; ` +
      `${manifest.files.length - code.length} data files and ${manifest.built.length} rebuilt files are listed`,
  );
}

function copy(from, provenancePath) {
  const source = resolve(from);
  const sourceManifest = join(source, "manifest.json");
  if (!existsSync(sourceManifest)) fail(`${sourceManifest} is missing`);
  const manifestBytes = readFileSync(sourceManifest);
  const study = JSON.parse(manifestBytes.toString("utf8"));
  const provenance = JSON.parse(readFileSync(resolve(provenancePath), "utf8"));
  const notForTheApp = new Set(
    provenance.files
      .filter((e) => JSON.stringify(e).includes("not for the app"))
      .map((e) => e.path),
  );

  // Read and judge every code file before anything is written.
  const all = new Map();
  for (const f of study.files) {
    const bad = pathProblem(f.path);
    if (bad !== null) fail(`the study's manifest lists ${f.path}: ${bad}`);
    if (f.kind !== "code") continue;
    const bytes = readFileSync(join(source, f.path));
    if (bytes.length !== f.bytes || sha256(bytes) !== f.sha256) {
      fail(`${f.path} in the study is not its manifest's; freeze it first`);
    }
    all.set(f.path, { f, bytes });
  }

  const left = new Map();
  const kept = new Map();
  const hostFiles = [];
  for (const [path, { f }] of all) {
    if (f.test) left.set(path, "a test file");
    else if (notForTheApp.has(path)) left.set(path, "not for the app");
    else if (f.host) hostFiles.push(path);
    else kept.set(path, all.get(path));
  }
  // A file of the study's host stays out unless a kept file imports it.
  const imports = (path) =>
    staticImports(path, all.get(path).bytes.toString("utf8"));
  for (let grew = true; grew; ) {
    grew = false;
    for (const path of [...kept.keys()]) {
      for (const target of imports(path)) {
        if (hostFiles.includes(target) && !kept.has(target)) {
          kept.set(target, all.get(target));
          grew = true;
        }
      }
    }
  }
  for (const path of hostFiles) {
    if (!kept.has(path)) left.set(path, "the study's host, not imported");
  }
  for (const [path, { bytes }] of kept) {
    const bad = bytesProblem(path, bytes);
    if (bad !== null) fail(`${path}: ${bad}`);
    for (const target of imports(path)) {
      if (!kept.has(target)) {
        fail(`${path} imports ${target} (${left.get(target) ?? "not listed"})`);
      }
    }
  }

  // Take out what the list no longer holds. Only regular files under
  // room/code are ever removed, and a link anywhere stops the run first.
  const before = existsSync(CODE) ? listFiles(CODE) : [];
  const removed = before.filter((path) => !kept.has(path));
  for (const path of removed) rmSync(join(CODE, path));
  for (const path of kept.keys()) {
    mkdirSync(dirname(join(CODE, path)), { recursive: true });
    copyFileSync(join(source, path), join(CODE, path));
  }

  const entry = (f) => ({
    path: f.path,
    bytes: f.bytes,
    sha256: f.sha256,
    tiers: f.tiers,
    kind: f.kind,
  });
  const code = study.files.filter((f) => kept.has(f.path));
  const data = study.files.filter((f) => f.kind !== "code" && !f.test);
  const manifest = {
    what: "The room's files (ADR 0090): the code in room/code, the data beside the app's archive, and the files rebuilt at load. Written by scripts/room-code.mjs; never edited by hand.",
    from: {
      manifestSha256: sha256(manifestBytes),
      provenanceUnit: provenance.unit ?? null,
    },
    layout: study.layout,
    hostParams: study.hostParams,
    lean: study.lean,
    files: [...code.map(entry), ...doorEntries(), ...data.map(entry)],
    built: study.built,
  };
  writeManifest(manifest);

  console.log(
    `room-code: copied ${kept.size} code files, removed ${removed.length}; ` +
      `${data.length} data files and ${study.built.length} rebuilt files listed`,
  );
  for (const [path, why] of left) console.log(`  left out (${why}): ${path}`);
  check();
}

const args = process.argv.slice(2);
const value = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? null : (args[at + 1] ?? null);
};
if (args.includes("--check")) {
  check();
} else if (args.includes("--door")) {
  door();
} else if (args.includes("--copy")) {
  const from = value("--from");
  const provenance = value("--provenance");
  if (from === null || provenance === null) {
    fail("--copy needs --from <code root> and --provenance <file>");
  }
  copy(from, provenance);
} else {
  fail("say --check, --door, or --copy --from <code root> --provenance <file>");
}
