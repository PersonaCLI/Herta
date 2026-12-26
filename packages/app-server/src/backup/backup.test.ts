import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listSessions, readSessionFile } from "@herta/core";
import { acquireDreamLock } from "@herta/knowledge";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BackupHost, createBackup } from "./create-backup.js";
import { backupErrorOf } from "./errors.js";
import { MANIFEST_NAME } from "./layout.js";
import { readBackup, restoreBackup } from "./restore-backup.js";
import { ZipFile, ZipWriter } from "./zip-file.js";

/**
 * A backup made on one machine and put back on another: two folders of this
 * one, with another root and another home each.
 */

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

let dir = "";
let old: BackupHost;
let fresh: BackupHost;
let zip = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "herta-backup-"));
  old = { root: join(dir, "old", "data"), home: join(dir, "old", "home") };
  fresh = { root: join(dir, "new", "app"), home: join(dir, "new", "me") };
  for (const h of [old, fresh]) {
    await mkdir(h.root, { recursive: true });
    await mkdir(h.home, { recursive: true });
  }
  zip = join(dir, "Herta 备份.zip");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(path: string, text: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return path;
}

const state = (h: BackupHost, ...path: string[]): string =>
  join(h.root, ".herta", ...path);
const workspace = (h: BackupHost, id: string, ...path: string[]): string =>
  join(h.home, ".herta", "workspaces", id, ...path);

async function session(
  h: BackupHost,
  id: string,
  at: string,
  opts: { readonly backend?: string; readonly set?: string } = {},
): Promise<void> {
  const lines = [
    {
      _kind: "session_meta",
      version: 1,
      sessionId: id,
      startedAt: at,
      workspaceRoot: h.root,
      backendWorkspace: opts.backend ?? workspace(h, id),
      lang: "zh",
    },
    { kind: "user", text: `第一句 ${id}`, at },
    ...(opts.set !== undefined
      ? [{ _kind: "workspace_set", path: opts.set, at }]
      : []),
    { kind: "herta", surface: "speech", text: "嗯。", at },
  ];
  const path = await file(
    state(h, "transcript", "v2", `${id}.jsonl`),
    `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
  );
  await utimes(path, new Date(at), new Date(at));
}

const dream = (id: string, name: string) => ({
  id,
  file: name,
  nn: 7,
  state: "live",
  sourceSessionId: A,
  sourceEpisodeHash: `h${id}`,
  sourceEpisodes: [`h${id}`],
  runId: "r",
  model: "m",
  generatedAt: "2026-12-01T00:00:00Z",
  situationTag: "t",
  summary: "s",
  critiqueScores: { voice: 0.9, format: 1, novelty: 1 },
  validateFeianPassed: true,
  reactivationCount: 0,
});

/** The old machine: two sessions, and everything around them. */
async function oldMachine(): Promise<void> {
  await session(old, A, "2026-12-20T10:00:00.000Z", {
    set: join(old.home, "Project", "site"),
  });
  await session(old, B, "2026-11-02T08:00:00.000Z", { backend: "/elsewhere" });
  await file(state(old, "transcript", "v2", `${A}.title.json`), '{"t":1}');
  await file(state(old, "compaction", `${A}.json`), '{"boundaryIndex":1}');
  await file(state(old, "attachments", B, "spec.md"), "# spec");
  await file(state(old, "memory", "project.jsonl"), '{"text":"fact"}\n');
  await file(state(old, "narrative", "### 废案_00：初见.txt"), "seed, old");
  await file(state(old, "narrative", "### 废案_07：雨夜.txt"), "a dream");
  await file(state(old, "narrative", "### 记录：关于开拓者.txt"), "notes");
  await file(
    state(old, "dream", "manifest.json"),
    JSON.stringify({
      version: 1,
      episodes: [
        {
          sessionId: A,
          episodeHash: "h1",
          outcome: "promoted",
          timestamp: "2026-12-01T00:00:00Z",
        },
      ],
      created: [dream("1", "### 废案_07：雨夜.txt")],
      lastRunAt: "2026-12-21T00:00:00Z",
    }),
  );
  await file(state(old, "dream", "archive", "### 废案_03：旧.txt"), "faded");
  await file(state(old, "dream", "pass.lock"), "{}");

  await file(workspace(old, A, "report.md"), "# 报告");
  await file(workspace(old, A, "repo", ".git", "HEAD"), "ref: main");
  await mkdir(workspace(old, A, "repo", ".git", "refs"), { recursive: true });
  await file(workspace(old, A, ".herta", "attachments", A, "a.pdf"), "pdf");
  await file(workspace(old, A, ".herta", "logs", "run.log"), "log");
  await file(workspace(old, A, ".herta", "permissions.json"), "{}");
  await file(workspace(old, A, "web", "node_modules", "x", "i.js"), "x");
  await file(workspace(old, A, "env", "pyvenv.cfg"), "home = x");
  await file(workspace(old, A, "env", "lib", "a.py"), "x");
  // What must never be in one.
  await file(state(old, "transcript", "v2", "journal", `${A}.jsonl`), "{}");
  await file(state(old, "logs", "a.log"), "log");
  await file(state(old, "usage.jsonl"), "{}");
  await file(join(old.root, "deepseek-key.txt"), "sk-secret");
  await file(join(old.home, ".herta", "review-choices.json"), "{}");
}

const make = (h: BackupHost, over = {}) =>
  createBackup({
    ...h,
    file: zip,
    appVersion: "0.2.1",
    settings: { user: { locale: "zh" } },
    now: () => new Date("2026-12-26T06:00:00Z"),
    ...over,
  });

async function names(path: string): Promise<string[]> {
  const z = await ZipFile.open(path);
  await z.close();
  return z.entries.map((e) => e.name).sort();
}

/** An archive with `entries` in it, a manifest first. */
async function crafted(
  entries: Record<string, string>,
  manifest: Record<string, unknown> = {},
): Promise<void> {
  const out = await open(zip, "w");
  const w = new ZipWriter(out);
  const meta = { mtimeMs: Date.now() };
  await w.addBytes(
    MANIFEST_NAME,
    Buffer.from(
      JSON.stringify({
        kind: "herta-backup",
        version: 1,
        createdAt: "2026-12-26T06:00:00Z",
        platform: process.platform,
        root: old.root,
        home: old.home,
        ...manifest,
      }),
    ),
    meta,
  );
  for (const [name, text] of Object.entries(entries)) {
    await w.addBytes(name, Buffer.from(text), meta);
  }
  await w.finish();
  await out.close();
}

/** Every file below `path`, as `a/b.txt`. */
async function tree(path: string): Promise<string[]> {
  const found = await readdir(path, { recursive: true, withFileTypes: true });
  return found
    .filter((e) => !e.isDirectory())
    .map((e) =>
      join(e.parentPath, e.name)
        .slice(path.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();
}

describe("a backup", () => {
  it("holds the user's data, and no key, permission, log or install", async () => {
    await oldMachine();
    symlinkSync(tmpdir(), workspace(old, A, "link"), "junction");
    // A record under a name the app does not give is counted with the link.
    await file(state(old, "transcript", "v2", `${A} (2).jsonl`), "{}");
    const made = await make(old);
    expect(made).toMatchObject({ sessions: 2, leftOut: 2 });
    expect(made.bytes).toBe((await stat(zip)).size);
    expect(await names(zip)).toEqual(
      [
        "herta-backup.json",
        "settings.json",
        `sessions/${A}.jsonl`,
        `sessions/${A}.title.json`,
        `sessions/${A}.recap.json`,
        `sessions/${B}.jsonl`,
        `attachments/${B}/spec.md`,
        "memory/project.jsonl",
        "dreams/zh/pages/### 废案_00：初见.txt",
        "dreams/zh/pages/### 废案_07：雨夜.txt",
        "dreams/zh/pages/### 记录：关于开拓者.txt",
        "dreams/zh/ledger/manifest.json",
        "dreams/zh/ledger/archive/### 废案_03：旧.txt",
        `workspaces/${A}/report.md`,
        `workspaces/${A}/repo/.git/HEAD`,
        `workspaces/${A}/repo/.git/refs/`,
        `workspaces/${A}/.herta/attachments/${A}/a.pdf`,
      ].sort(),
    );
    expect(await readdir(dir)).not.toContain("Herta 备份.zip.partial");
  });

  it("does not take itself in", async () => {
    await oldMachine();
    zip = workspace(old, A, "backup.zip");
    await make(old);
    await make(old);
    expect((await names(zip)).filter((n) => n.includes("backup.zip"))).toEqual(
      [],
    );
  });

  it("cancelled, leaves the one that was there", async () => {
    await oldMachine();
    await writeFile(zip, "an earlier backup");
    const stop = new AbortController();
    await expect(
      make(old, { signal: stop.signal, onProgress: () => stop.abort() }),
    ).rejects.toMatchObject({ reason: "cancelled" });
    expect(await readFile(zip, "utf8")).toBe("an earlier backup");
    expect(await readdir(dir)).not.toContain("Herta 备份.zip.partial");
  });

  it("says when the place takes no file", async () => {
    zip = join(dir, "no such folder", "b.zip");
    await expect(make(old)).rejects.toMatchObject({ reason: "unwritable" });
    // Written, but what has the name does not give way.
    zip = join(dir, "taken.zip");
    await mkdir(zip);
    await expect(make(old)).rejects.toMatchObject({ reason: "unwritable" });
    expect((await readdir(dir)).sort()).toEqual(["new", "old", "taken.zip"]);
  });

  it("names no dream that it does not hold, while a pass is at work", async () => {
    await oldMachine();
    const ledger = state(old, "dream", "manifest.json");
    const page = "### 废案_08：新梦.txt";
    let written = false;
    await make(old, {
      onProgress: () => {
        if (written) return;
        written = true;
        // The end of an episode: the page, then the ledger that names it.
        writeFileSync(state(old, "narrative", page), "a new dream");
        const m = JSON.parse(readFileSync(ledger, "utf8"));
        m.created.push(dream("2", page));
        writeFileSync(ledger, JSON.stringify(m));
      },
    });
    await restoreBackup(zip, fresh);
    const m = JSON.parse(
      await readFile(state(fresh, "dream", "manifest.json"), "utf8"),
    );
    expect(m.created.map((r: { file: string }) => r.file)).toEqual([
      "### 废案_07：雨夜.txt",
    ]);
  });

  it("of a machine with nothing on it is a backup all the same", async () => {
    expect(await make(old)).toMatchObject({ sessions: 0, leftOut: 0 });
    expect(await readBackup(zip, fresh)).toEqual({
      createdAt: "2026-12-26T06:00:00.000Z",
      sessions: 0,
      present: 0,
    });
  });
});

describe("a restore", () => {
  it("puts everything where this machine keeps it", async () => {
    await oldMachine();
    await make(old);
    expect(await readBackup(zip, fresh)).toEqual({
      createdAt: "2026-12-26T06:00:00.000Z",
      sessions: 2,
      present: 0,
    });
    const progress: number[] = [];
    const back = await restoreBackup(zip, {
      ...fresh,
      onProgress: (done, total) => progress.push(done / total),
    });
    expect(back).toEqual({
      added: [A, B],
      present: 0,
      missing: 0,
      dreams: "restored",
      settings: { user: { locale: "zh" } },
    });
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);

    // The list shows them, newest first, as on the old machine.
    const list = listSessions({
      transcriptDir: state(fresh, "transcript", "v2"),
      currentWorkspaceRoot: fresh.root,
    });
    expect(list.map((s) => [s.sessionId, s.mtime.toISOString()])).toEqual([
      [A, "2026-12-20T10:00:00.000Z"],
      [B, "2026-11-02T08:00:00.000Z"],
    ]);
    const a = readSessionFile(state(fresh, "transcript", "v2", `${A}.jsonl`));
    expect(a.meta.backendWorkspace).toBe(workspace(fresh, A));
    expect(a.latestWorkspaceSet).toBe(join(fresh.home, "Project", "site"));
    expect(a.record.map((b) => b.kind)).toEqual(["user", "herta"]);
    const b = readSessionFile(state(fresh, "transcript", "v2", `${B}.jsonl`));
    expect(b.meta.backendWorkspace).toBe("/elsewhere");

    expect(await tree(fresh.root)).toEqual(
      [
        `.herta/attachments/${B}/spec.md`,
        `.herta/compaction/${A}.json`,
        ".herta/dream/archive/### 废案_03：旧.txt",
        ".herta/dream/manifest.json",
        ".herta/memory/project.jsonl",
        ".herta/narrative/### 废案_00：初见.txt",
        ".herta/narrative/### 废案_07：雨夜.txt",
        ".herta/narrative/### 记录：关于开拓者.txt",
        `.herta/transcript/v2/${A}.jsonl`,
        `.herta/transcript/v2/${A}.title.json`,
        `.herta/transcript/v2/${B}.jsonl`,
      ].sort(),
    );
    expect(await tree(fresh.home)).toEqual([
      `.herta/workspaces/${A}/.herta/attachments/${A}/a.pdf`,
      `.herta/workspaces/${A}/repo/.git/HEAD`,
      `.herta/workspaces/${A}/report.md`,
    ]);
    const refs = workspace(fresh, A, "repo", ".git", "refs");
    expect((await stat(refs)).isDirectory()).toBe(true);
    expect(await readFile(workspace(fresh, A, "report.md"), "utf8")).toBe(
      "# 报告",
    );
  });

  it("run a second time adds nothing and changes nothing", async () => {
    await oldMachine();
    await make(old);
    await restoreBackup(zip, fresh);
    const record = state(fresh, "transcript", "v2", `${A}.jsonl`);
    await writeFile(record, `${await readFile(record, "utf8")}{"kind":"x"}\n`);
    const grown = await readFile(record, "utf8");
    await rm(state(fresh, "transcript", "v2", `${B}.jsonl`));
    expect(await readBackup(zip, fresh)).toMatchObject({ present: 1 });
    expect(await restoreBackup(zip, fresh)).toMatchObject({
      added: [B],
      present: 1,
      missing: 0,
      dreams: "none",
    });
    expect(await readFile(record, "utf8")).toBe(grown);
  });

  it("goes on from where a cancelled one stopped", async () => {
    await oldMachine();
    await make(old);
    const stop = new AbortController();
    await expect(
      restoreBackup(zip, {
        ...fresh,
        signal: stop.signal,
        onProgress: (done) => {
          if (done > 0) stop.abort();
        },
      }),
    ).rejects.toMatchObject({ reason: "cancelled" });
    // No session is there in part: none is listed before all of it is here.
    expect(await readBackup(zip, fresh)).toMatchObject({ present: 0 });
    expect(await restoreBackup(zip, fresh)).toMatchObject({
      added: [A, B],
      missing: 0,
    });
    const all = [...(await tree(fresh.root)), ...(await tree(fresh.home))];
    expect(all.filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  describe("and her dreams", () => {
    const manifestOf = async (h: BackupHost) =>
      JSON.parse(await readFile(state(h, "dream", "manifest.json"), "utf8"));

    it("a machine whose Herta has not dreamed takes them, and the pages the app brings stay as they are here", async () => {
      await oldMachine();
      await make(old);
      const seed = await file(
        state(fresh, "narrative", "### 废案_00：初次见面.txt"),
        "seed, new",
      );
      await file(
        state(fresh, "dream", "manifest.json"),
        JSON.stringify({
          version: 1,
          episodes: [
            {
              sessionId: "here",
              episodeHash: "h9",
              outcome: "skipped",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
          created: [],
          lastRunAt: "2026-12-25T00:00:00Z",
        }),
      );
      expect((await restoreBackup(zip, fresh)).dreams).toBe("restored");
      expect(await readFile(seed, "utf8")).toBe("seed, new");
      expect((await readdir(state(fresh, "narrative"))).sort()).toEqual([
        "### 废案_00：初次见面.txt",
        "### 废案_07：雨夜.txt",
        "### 记录：关于开拓者.txt",
      ]);
      const m = await manifestOf(fresh);
      expect(m.created).toHaveLength(1);
      expect(m.episodes.map((e: { episodeHash: string }) => e.episodeHash))
        // Neither machine's history is dreamed twice.
        .toEqual(["h1", "h9"]);
      expect(m.lastRunAt).toBe("2026-12-21T00:00:00Z");
    });

    it("a machine whose Herta has dreamed keeps its own, and says so at once while she dreams", async () => {
      await oldMachine();
      await make(old);
      const mine = JSON.stringify({
        version: 1,
        episodes: [],
        created: [dream("9", "### 废案_07：另一夜.txt")],
      });
      await file(state(fresh, "dream", "manifest.json"), mine);
      const lock = acquireDreamLock(state(fresh, "dream"), Date.now());
      expect((await restoreBackup(zip, fresh)).dreams).toBe("kept");
      lock?.release();
      expect(JSON.stringify(await manifestOf(fresh))).toBe(mine);
      await expect(readdir(state(fresh, "narrative"))).rejects.toThrow();
    });
  });

  it("writes nothing outside its folders, whatever an archive names", async () => {
    const record = JSON.stringify({ _kind: "session_meta", version: 1 });
    const inside = await file(join(dir, "outside", "keep.txt"), "mine");
    await mkdir(join(fresh.home, ".herta", "workspaces", A), {
      recursive: true,
    });
    symlinkSync(dirname(inside), workspace(fresh, A, "out"), "junction");
    await crafted({
      [`sessions/${A}.jsonl`]: `${record}\n`,
      [`workspaces/${A}/ok.txt`]: "fine",
      [`workspaces/${A}/out/keep.txt`]: "theirs",
      [`workspaces/${A}/out/new.txt`]: "theirs",
      [`workspaces/${A}/../../review-choices.json`]: "{}",
      [`workspaces/${A}/.herta/permissions.json`]: "{}",
      "review-choices.json": "{}",
      "keys/deepseek.txt": "sk-theirs",
      "../../evil.txt": "theirs",
    });
    const back = await restoreBackup(zip, fresh);
    expect(back).toMatchObject({ added: [A], missing: 7 });
    expect(await tree(join(dir, "outside"))).toEqual(["keep.txt"]);
    expect(await readFile(inside, "utf8")).toBe("mine");
    expect((await readdir(join(fresh.home, ".herta"))).sort()).toEqual([
      "workspaces",
    ]);
    expect((await readdir(workspace(fresh, A))).sort()).toEqual([
      "ok.txt",
      "out",
    ]);
    expect((await lstat(workspace(fresh, A, "out"))).isSymbolicLink()).toBe(
      true,
    );
  });

  it("counts the files whose names this machine cannot tell apart", async () => {
    const record = JSON.stringify({ _kind: "session_meta", version: 1 });
    await crafted({
      [`sessions/${A}.jsonl`]: `${record}\n`,
      [`workspaces/${A}/repo/Makefile`]: "one",
      [`workspaces/${A}/repo/makefile`]: "two",
      [`workspaces/${A}/Docs/a.md`]: "one",
      [`workspaces/${A}/docs/a.md`]: "two",
    });
    const { missing } = await restoreBackup(zip, fresh);
    const here = await tree(workspace(fresh, A));
    // Two of them on Windows and on a Mac, none on Linux.
    expect(here.length + missing).toBe(4);
    expect(here).toContain("Docs/a.md");
    expect(
      await readFile(workspace(fresh, A, "repo", "Makefile"), "utf8"),
    ).toBe("one");
  });

  it("a damaged file costs that file, not the rest", async () => {
    await oldMachine();
    await make(old);
    const z = await ZipFile.open(zip);
    const hurt = z.entries.find((e) => e.name.endsWith("report.md"));
    await z.close();
    const bytes = await readFile(zip);
    const at = (hurt?.at ?? 0) + 30 + Buffer.byteLength(hurt?.name ?? "") + 9;
    bytes[at + 2] = (bytes[at + 2] ?? 0) ^ 0xff;
    await writeFile(zip, bytes);
    expect(await restoreBackup(zip, fresh)).toMatchObject({
      added: [A, B],
      missing: 1,
    });
    expect(await tree(workspace(fresh, A))).toEqual([
      `.herta/attachments/${A}/a.pdf`,
      "repo/.git/HEAD",
    ]);
  });

  it("says why a file cannot be restored from", async () => {
    await expect(readBackup(zip, fresh)).rejects.toMatchObject({
      reason: "unreadable",
    });
    await writeFile(zip, "not one");
    await expect(readBackup(zip, fresh)).rejects.toMatchObject({
      reason: "not_a_backup",
    });
    await crafted({}, { kind: "something else" });
    await expect(readBackup(zip, fresh)).rejects.toMatchObject({
      reason: "not_a_backup",
    });
    await crafted({}, { createdAt: "yesterday" });
    await expect(readBackup(zip, fresh)).rejects.toMatchObject({
      reason: "not_a_backup",
    });
    await crafted({}, { version: 2 });
    await expect(restoreBackup(zip, fresh)).rejects.toMatchObject({
      reason: "newer_version",
    });
    await oldMachine();
    await make(old);
    await writeFile(zip, (await readFile(zip)).subarray(0, 900));
    await expect(readBackup(zip, fresh)).rejects.toMatchObject({
      reason: "damaged",
    });
  });
});

it("a full drive is told from any other failure", () => {
  const full = Object.assign(new Error("x"), { code: "ENOSPC" });
  expect(backupErrorOf(full, "failed").reason).toBe("disk_full");
  expect(backupErrorOf(new Error("x"), "failed").reason).toBe("failed");
});

it("this machine's own folder is not one of the test's", () => {
  expect(dir.startsWith(join(homedir(), ".herta"))).toBe(false);
});
