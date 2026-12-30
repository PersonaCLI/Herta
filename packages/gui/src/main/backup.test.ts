import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupState } from "../shared/backup-state.js";
import {
  type BackupServiceDeps,
  backupFileName,
  createBackupService,
} from "./backup.js";

const ID = "aaaaaaaa-0000-4000-8000-000000000001";
const NOW = new Date(2026, 11, 26, 9, 5);

let dir = "";
let zip = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "herta-backup-service-"));
  zip = join(dir, "b.zip");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A machine with the service on it; `sent` is what the window heard. */
async function machine(name: string, over: Partial<BackupServiceDeps> = {}) {
  const root = join(dir, name, "app");
  const home = join(dir, name, "home");
  const transcripts = join(root, ".herta", "transcript", "v2");
  await mkdir(transcripts, { recursive: true });
  await mkdir(home, { recursive: true });
  const sent: BackupState[] = [];
  const added: string[][] = [];
  const restored = vi.fn();
  const offered: string[] = [];
  const log: string[] = [];
  const service = createBackupService({
    root: () => root,
    home,
    userData: root,
    appVersion: "0.2.1",
    locale: () => "zh",
    busy: () => false,
    pickTarget: async (n) => {
      offered.push(n);
      return zip;
    },
    pickSource: async () => zip,
    send: (s) => sent.push(s),
    sessionsAdded: (ids) => added.push([...ids]),
    restored,
    now: () => NOW,
    log: (line) => log.push(line),
    ...over,
  });
  return { root, transcripts, service, sent, added, restored, offered, log };
}

type Machine = Awaited<ReturnType<typeof machine>>;

async function session(m: Machine, id: string, bytes = 0): Promise<void> {
  const meta = {
    _kind: "session_meta",
    version: 1,
    sessionId: id,
    startedAt: "2026-12-20T10:00:00.000Z",
    workspaceRoot: m.root,
  };
  const said = { kind: "user", text: "长".repeat(bytes / 3) };
  await writeFile(
    join(m.transcripts, `${id}.jsonl`),
    `${JSON.stringify(meta)}\n${JSON.stringify(said)}\n`,
  );
}

describe("the backup service", () => {
  it("saves, and another machine takes it over after a look at it", async () => {
    const old = await machine("old");
    await session(old, ID);
    await writeFile(join(old.root, "settings.json"), '{"theme":"dark"}');
    await old.service.step("save");
    expect(old.offered).toEqual(["Herta 备份 2026-12-26.zip"]);
    expect(old.sent[0]).toEqual({ phase: "saving", progress: 0 });
    expect(old.service.state()).toMatchObject({
      phase: "saved",
      sessions: 1,
      leftOut: 0,
    });

    const fresh = await machine("fresh");
    // Nothing chosen, nothing restored.
    await fresh.service.step("restore");
    expect(fresh.sent).toEqual([]);
    await fresh.service.step("choose");
    expect(fresh.sent).toEqual([
      { phase: "reading" },
      {
        phase: "chosen",
        createdAt: NOW.toISOString(),
        sessions: 1,
        present: 0,
      },
    ]);
    expect(await readdir(fresh.transcripts)).toEqual([]);
    await fresh.service.step("restore");
    expect(fresh.service.state()).toEqual({
      phase: "restored",
      added: 1,
      present: 0,
      missing: 0,
      dreams: "none",
      settings: true,
    });
    expect(fresh.added).toEqual([[ID]]);
    expect(await readdir(fresh.transcripts)).toEqual([`${ID}.jsonl`]);
    expect(fresh.restored).toHaveBeenCalledTimes(1);

    // Once more, with no session to add: other files may have come back.
    await fresh.service.step("choose");
    await fresh.service.step("restore");
    expect(fresh.added).toEqual([[ID]]);
    expect(fresh.restored).toHaveBeenCalledTimes(2);
  });

  it("does not save while a turn runs, also one begun behind the dialog", async () => {
    let turn = true;
    const m = await machine("m", {
      busy: () => turn,
      pickTarget: async () => {
        turn = true;
        return zip;
      },
    });
    const busy = { phase: "failed", of: "save", reason: "busy", added: 0 };
    await m.service.step("save");
    expect(m.sent).toEqual([busy]);
    turn = false;
    await m.service.step("save");
    expect(m.sent).toEqual([busy, busy]);
    expect(await readdir(dir)).toEqual(["m"]);
  });

  it("a dialog that was cancelled changes nothing", async () => {
    const m = await machine("m", {
      pickTarget: async () => null,
      pickSource: async () => null,
    });
    await m.service.step("save");
    await m.service.step("choose");
    expect(m.sent).toEqual([]);
  });

  it("one job at a time, and a job can be stopped", async () => {
    const m = await machine("m");
    await session(m, ID, 3_000_000);
    const saving = m.service.step("save");
    await m.service.step("save");
    await m.service.step("choose");
    expect(m.offered).toHaveLength(1);
    while (m.service.state().phase !== "saving") {
      await new Promise((r) => setTimeout(r, 1));
    }
    await m.service.step("cancel");
    await saving;
    expect(m.service.state()).toEqual({ phase: "idle" });
    expect(await readdir(dir)).toEqual(["m"]);
  });

  it("lets the chosen file go", async () => {
    const old = await machine("old");
    await old.service.step("save");
    await old.service.step("choose");
    expect(old.service.state().phase).toBe("chosen");
    await old.service.step("cancel");
    expect(old.service.state()).toEqual({ phase: "idle" });
    await old.service.step("restore");
    expect(old.service.state()).toEqual({ phase: "idle" });
  });

  it("a restore that was stopped says what stays, and the list hears of it", async () => {
    const B = ID.replace(/1$/, "2");
    const old = await machine("old");
    await session(old, ID);
    await session(old, B, 12_000_000);
    await old.service.step("save");
    const fresh = await machine("fresh");
    await fresh.service.step("choose");
    const restoring = fresh.service.step("restore");
    // The first is in the list; the second takes many turns of the loop yet.
    while (!(await readdir(fresh.transcripts)).includes(`${ID}.jsonl`)) {
      await new Promise((r) => setTimeout(r, 1));
    }
    await fresh.service.step("cancel");
    await restoring;
    expect(fresh.service.state()).toEqual({
      phase: "failed",
      of: "restore",
      reason: "cancelled",
      added: 1,
    });
    expect(fresh.added).toEqual([[ID]]);
    expect(fresh.restored).toHaveBeenCalledTimes(1);
    expect(await readdir(fresh.transcripts)).toEqual([`${ID}.jsonl`]);
  });

  it("says why a file is no backup, and never where it is", async () => {
    const m = await machine("m");
    await writeFile(zip, "not one");
    await m.service.step("choose");
    expect(m.service.state()).toEqual({
      phase: "failed",
      of: "restore",
      reason: "not_a_backup",
      added: 0,
    });
    await rm(zip);
    await m.service.step("choose");
    expect(m.service.state()).toMatchObject({ reason: "unreadable" });
    expect(m.log).toEqual([
      "[herta] backup: restore ended as not_a_backup",
      "[herta] backup: restore ended as unreadable (ENOENT)",
    ]);
  });

  it("does only what it knows", async () => {
    const m = await machine("m");
    for (const step of ["erase", "constructor", 5, null, undefined]) {
      await m.service.step(step);
    }
    expect(m.sent).toEqual([]);
  });

  it("disposed, it stops and says no more", async () => {
    const m = await machine("m");
    await session(m, ID, 3_000_000);
    const saving = m.service.step("save");
    while (m.service.state().phase !== "saving") {
      await new Promise((r) => setTimeout(r, 1));
    }
    const heard = m.sent.length;
    await m.service.dispose();
    expect(await readdir(dir)).toEqual(["m"]);
    await saving;
    expect(m.sent).toHaveLength(heard);
    await m.service.step("save");
    expect(m.offered).toHaveLength(1);
  });
});

it("a backup is offered under its day", () => {
  expect(backupFileName("en", new Date(2027, 0, 3))).toBe(
    "Herta backup 2027-01-03.zip",
  );
});
