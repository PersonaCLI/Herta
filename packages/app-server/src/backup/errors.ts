import { ArchiveWriteError, ZipError } from "./zip-file.js";

/** Why a backup was not made, or not put back: a key the Settings pane has a
 *  sentence for, never a raw message. */
export type BackupFailure =
  | "cancelled"
  /** The drive is full. */
  | "disk_full"
  /** The place the user picked takes no file. */
  | "unwritable"
  /** The picked file cannot be opened. */
  | "unreadable"
  | "not_a_backup"
  | "damaged"
  /** Made by a later version of the app than this one. */
  | "newer_version"
  | "failed";

export class BackupError extends Error {
  constructor(
    readonly reason: BackupFailure,
    options?: { readonly cause?: unknown },
  ) {
    super(`backup: ${reason}`, options);
    this.name = "BackupError";
  }
}

/** A drive with no room left; `EFBIG` is one that takes no file this size. */
const FULL: ReadonlySet<string> = new Set(["ENOSPC", "EDQUOT", "EFBIG"]);

export function isDiskFull(err: unknown): boolean {
  return FULL.has((err as { code?: string } | null)?.code ?? "");
}

/** `err` as a `BackupError`, `otherwise` when nothing more is known. */
export function backupErrorOf(
  err: unknown,
  otherwise: BackupFailure,
): BackupError {
  if (err instanceof BackupError) return err;
  if (isDiskFull(err)) return new BackupError("disk_full", { cause: err });
  if (err instanceof ArchiveWriteError) {
    return new BackupError("unwritable", { cause: err });
  }
  if (err instanceof ZipError) {
    return new BackupError(
      err.reason === "not_zip" ? "not_a_backup" : "damaged",
      { cause: err },
    );
  }
  return new BackupError(otherwise, { cause: err });
}
