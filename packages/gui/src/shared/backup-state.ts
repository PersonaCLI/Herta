import type { BackupFailure } from "@herta/app-server";

/**
 * Where a backup or a restore stands (ADR 0097), as main says it and
 * Settings → 备份 shows it. No path is in it: main keeps the file the user
 * picked, and the window only says what to do with it.
 */
export type BackupState =
  | { readonly phase: "idle" }
  /** `progress` runs from 0 to 1. */
  | { readonly phase: "saving"; readonly progress: number }
  | {
      readonly phase: "saved";
      readonly sessions: number;
      readonly bytes: number;
      /** Files that could not be read, and links. */
      readonly leftOut: number;
    }
  /** The picked file is being looked at. */
  | { readonly phase: "reading" }
  /** It is a backup; nothing of it is put back before the user says so. */
  | {
      readonly phase: "chosen";
      readonly createdAt: string;
      readonly sessions: number;
      /** Of them, those already on this machine. */
      readonly present: number;
    }
  | { readonly phase: "restoring"; readonly progress: number }
  | {
      readonly phase: "restored";
      readonly added: number;
      readonly present: number;
      /** Files the backup holds that could not be put back. */
      readonly missing: number;
      readonly dreams: "none" | "restored" | "kept" | "busy";
      /** Settings were taken over, and wait for the next start. */
      readonly settings: boolean;
    }
  | {
      readonly phase: "failed";
      readonly of: "save" | "restore";
      readonly reason: BackupReason;
      /** Sessions a restore had added by then; they stay. */
      readonly added: number;
    };

/** What the window can ask for. */
export type BackupStep =
  /** Ask where to, then make a backup there. */
  | "save"
  /** Ask for a file and look at it. */
  | "choose"
  /** Put the chosen one back. */
  | "restore"
  /** Stop what runs, or let the chosen file go. */
  | "cancel";

export type BackupReason =
  | BackupFailure
  /** A reply or a run is in progress. */
  | "busy";
