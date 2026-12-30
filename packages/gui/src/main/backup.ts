import {
  BackupError,
  createBackup,
  readBackup,
  restoreBackup,
} from "@herta/app-server";
import type {
  BackupReason,
  BackupState,
  BackupStep,
} from "../shared/backup-state.js";
import type { Locale } from "./app-global-settings.js";
import { settingsForBackup, takeSettings } from "./backup-settings.js";

/**
 * Settings → 备份 in main (ADR 0097): one job at a time, its state sent to
 * the window as it moves. The files are the user's picks in the system's own
 * dialogs, so nothing the window sends can name a place on disk.
 */

export interface BackupServiceDeps {
  /** The app's own folder, the user's home, and where the settings are. */
  readonly root: () => string;
  readonly home: string;
  readonly userData: string;
  readonly appVersion: string;
  readonly locale: () => Locale;
  /** A reply or a run is in progress: the session's record and its files
   *  are being written. */
  readonly busy: () => boolean;
  /** Where to save, offered under `name`; null when the user cancelled. */
  readonly pickTarget: (name: string) => Promise<string | null>;
  /** The backup to restore from. */
  readonly pickSource: () => Promise<string | null>;
  readonly send: (state: BackupState) => void;
  /** These sessions are on the disk now and were not before. */
  readonly sessionsAdded: (ids: readonly string[]) => void;
  /** A restore has ended, whole or not, with a session added or none. */
  readonly restored: () => void;
  readonly now?: () => Date;
  readonly log?: (line: string) => void;
}

export interface BackupService {
  state(): BackupState;
  /** What the window asked for (a `BackupStep`); resolves at its end. */
  step(step: unknown): Promise<void>;
  /** Stop, and wait until no half-written file is left. */
  dispose(): Promise<void>;
}

/** The window hears of progress five times a second at most. */
const PROGRESS_MS = 200;

const two = (n: number): string => String(n).padStart(2, "0");

/** The name a backup is offered under, with the day it is made. */
export function backupFileName(locale: Locale, at: Date): string {
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `Herta ${locale === "zh" ? "备份" : "backup"} ${day}.zip`;
}

export function createBackupService(deps: BackupServiceDeps): BackupService {
  const { home, userData } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((line: string) => console.log(line));
  let state: BackupState = { phase: "idle" };
  /** The file the user chose, until it is restored or let go. */
  let chosen: string | null = null;
  /** From the first press of a job to its end, its dialog included. */
  let taken = false;
  /** The part of it that reads and writes. */
  let work: { readonly stop: AbortController; done: Promise<void> } | null =
    null;
  let disposed = false;

  const set = (next: BackupState): void => {
    state = next;
    if (!disposed) deps.send(next);
  };

  /** One at a time: a press while a job runs does nothing. */
  const alone = async (job: () => Promise<void>): Promise<void> => {
    if (taken || disposed) return;
    taken = true;
    try {
      await job();
    } catch (err) {
      // Only a dialog can get here: the work reports its own failures.
      log(`[herta] backup: ${(err as Error).name}`);
    } finally {
      taken = false;
    }
  };

  const working = async (
    of: "save" | "restore",
    job: (
      signal: AbortSignal,
      onProgress: (done: number, total: number) => void,
    ) => Promise<BackupState>,
    /** What stays of a job that did not get to its end. */
    added: () => number = () => 0,
  ): Promise<void> => {
    if (disposed) return;
    const stop = new AbortController();
    const phase = of === "save" ? "saving" : "restoring";
    let last = Date.now();
    set({ phase, progress: 0 });
    const run = async (): Promise<void> => {
      try {
        const end = await job(stop.signal, (done, total) => {
          if (Date.now() - last < PROGRESS_MS) return;
          last = Date.now();
          set({ phase, progress: total > 0 ? Math.min(1, done / total) : 0 });
        });
        log(`[herta] backup: ${end.phase}`);
        set(end);
      } catch (err) {
        const reason = reasonOf(err, of, log);
        // A backup that was stopped has left nothing: as if never begun.
        set(
          of === "save" && reason === "cancelled"
            ? { phase: "idle" }
            : { phase: "failed", of, reason, added: added() },
        );
      }
    };
    work = { stop, done: run() };
    await work.done;
    work = null;
  };

  const steps: Readonly<Record<BackupStep, () => Promise<void>>> = {
    save: () =>
      alone(async () => {
        const busy = (): boolean => {
          if (!deps.busy()) return false;
          set({ phase: "failed", of: "save", reason: "busy", added: 0 });
          return true;
        };
        if (busy()) return;
        const at = now();
        const file = await deps.pickTarget(backupFileName(deps.locale(), at));
        // A turn can have begun behind the dialog.
        if (file === null || busy()) return;
        chosen = null;
        const root = deps.root();
        await working("save", async (signal, onProgress) => {
          const made = await createBackup({
            root,
            home,
            file,
            appVersion: deps.appVersion,
            settings: await settingsForBackup(userData, root),
            signal,
            onProgress,
            now,
          });
          return { phase: "saved", ...made };
        });
      }),
    choose: () =>
      alone(async () => {
        const file = await deps.pickSource();
        if (file === null || disposed) return;
        chosen = null;
        set({ phase: "reading" });
        try {
          const found = await readBackup(file, { root: deps.root(), home });
          chosen = file;
          set({ phase: "chosen", ...found });
        } catch (err) {
          const reason = reasonOf(err, "restore", log);
          set({ phase: "failed", of: "restore", reason, added: 0 });
        }
      }),
    restore: () =>
      alone(async () => {
        const file = chosen;
        if (file === null) return;
        chosen = null;
        const added: string[] = [];
        const root = deps.root();
        await working(
          "restore",
          async (signal, onProgress) => {
            const back = await restoreBackup(file, {
              root,
              home,
              signal,
              onProgress,
              onSession: (id) => added.push(id),
            });
            return {
              phase: "restored",
              added: added.length,
              present: back.present,
              missing: back.missing,
              dreams: back.dreams,
              settings: await takeSettings(back.settings, userData, root).catch(
                () => false,
              ),
            };
          },
          () => added.length,
        );
        if (disposed) return;
        if (added.length > 0) deps.sessionsAdded(added);
        deps.restored();
      }),
    cancel: async () => {
      if (work !== null) work.stop.abort();
      else if (state.phase === "chosen") {
        chosen = null;
        set({ phase: "idle" });
      }
    },
  };
  return {
    state: () => state,
    step: async (step) => {
      if (typeof step !== "string" || !Object.hasOwn(steps, step)) return;
      await steps[step as BackupStep]();
    },
    dispose: async () => {
      disposed = true;
      work?.stop.abort();
      await work?.done;
    },
  };
}

/** Why it failed, for the window; the log gets the system's code beside it,
 *  never a path: it can carry the user's name. */
function reasonOf(
  err: unknown,
  of: "save" | "restore",
  log: (line: string) => void,
): BackupReason {
  const reason = err instanceof BackupError ? err.reason : "failed";
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  log(
    `[herta] backup: ${of} ended as ${reason}${
      typeof cause === "string" ? ` (${cause})` : ""
    }`,
  );
  return reason;
}
