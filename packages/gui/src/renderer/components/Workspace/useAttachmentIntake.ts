/**
 * What the composer takes in (ADR 0033, ADR 0048 §4): the file picker, a
 * drop anywhere on the chat, a pasted picture. Pictures stage in the strip
 * for the message they belong to; documents are read at once, one batch at a
 * time. Split out of Composer.tsx (review 2026-11-10, moved 2026-11-27). The
 * hook holds no effect, so where the composer calls it changes nothing in
 * the order its effects run.
 */
import {
  type ClipboardEvent,
  type MutableRefObject,
  type RefObject,
  useRef,
  useState,
} from "react";
import type { useT } from "../../i18n/LocaleProvider.js";
import type { HertaBridge } from "../../ipc/bridge-types.js";
import type { SessionStore } from "../../store/session-store.js";
import { endPendingAttach, startPendingAttach } from "./pending-attach.js";
import type { StagedImagesState } from "./useStagedImages.js";
import type { DropTarget } from "./WorkspaceRefs.js";

/** Filename extension for a pasted image whose File carries no name. The
 *  MIME subtype is the only thing the clipboard tells us. */
function pasteName(mime: string): string {
  const sub = mime.split("/")[1] ?? "png";
  return `image.${sub === "jpeg" ? "jpg" : sub.replace(/[^a-z0-9]/gi, "")}`;
}

/** A line that only says which picture this is: its name, its path, or the
 *  address it was copied from. */
function namesAPicture(line: string, names: ReadonlySet<string>): boolean {
  if (/^(?:https?|file|data):\S*$/iu.test(line)) return true;
  return names.has(line.split(/[\\/]/u).pop() ?? "");
}

/**
 * Whether what was copied is the clipboard's TEXT, and the picture beside it
 * a drawing of that text (ADR 0048 amendment 2026-12-28). A spreadsheet puts
 * its cells there as text, as a table and as a picture; the picture used to
 * win, and the numbers never arrived. A screenshot carries no text. A
 * picture's own text is no more than which picture it is: a file copied in
 * Finder brings its name, one copied on Linux its path, an image copied in
 * Safari its address.
 */
function copiedAsText(data: DataTransfer, pictures: readonly File[]): boolean {
  const text = data.getData("text/plain").trim();
  if (text.length === 0) return false;
  // Cells are text whatever they hold, one address in one cell included.
  if (/<t[dr]\b/iu.test(data.getData("text/html"))) return true;
  const names = new Set(pictures.map((f) => f.name));
  return !text
    .split(/[\r\n]+/u)
    .every((line) => namesAPicture(line.trim(), names));
}

export interface AttachmentIntakeDeps {
  readonly bridge: HertaBridge;
  readonly sessionStore: SessionStore;
  readonly sessionId: string | null;
  readonly t: ReturnType<typeof useT>;
  /** The composer's staged pictures: a batch's pictures go there. */
  readonly images: StagedImagesState;
  /** The refusal about a turn in progress, which goes when the turn does. */
  readonly refuseForTurn: () => void;
  readonly busy: boolean;
  /** The composer is out of the way for an approval: it takes no drop. */
  readonly suppressed: boolean;
  /** The caret goes back to the input after a pick or a drop. */
  readonly taRef: RefObject<HTMLTextAreaElement>;
  readonly setFocusWithin: (engaged: boolean) => void;
}

export interface AttachmentIntake {
  /** The OS file picker is up: the composer's height holds still. */
  readonly pickerOpen: MutableRefObject<boolean>;
  /** A document of this session is being read: a send waits for it. The
   *  function answers for this very moment, the value for this render. */
  readonly isReading: () => boolean;
  readonly readingDoc: boolean;
  readonly showReadingNotice: (text: string) => void;
  /** A file is being dragged over the chat. */
  readonly dragOver: boolean;
  readonly onPickAttachments: () => void;
  readonly onPaste: (e: ClipboardEvent<HTMLFormElement>) => void;
  readonly drop: DropTarget;
}

export function useAttachmentIntake(
  deps: AttachmentIntakeDeps,
): AttachmentIntake {
  const {
    bridge,
    sessionStore,
    sessionId,
    t,
    images,
    refuseForTurn,
    busy,
    suppressed,
    taRef,
    setFocusWithin,
  } = deps;
  /** The window still shows the session this was asked for. */
  const shown = (): boolean =>
    sessionStore.getSnapshot().sessionId === sessionId;
  /** Why files were not taken, in the session they were dropped on: at once,
   *  or when it is opened again. */
  const tell = (text: string): void => {
    if (sessionId !== null) sessionStore.noticeFor(sessionId, text);
  };
  // While the OS file picker is up it steals WINDOW focus, firing
  // focusout/focusin churn that says nothing about the user's intent —
  // freeze the height until the picker resolves (then the caret handoff
  // below decides).
  const pickerOpen = useRef(false);

  // A document's record block arrives only when main has read it — and, for
  // a PDF, transcribed its pictures (2026-09-30): seconds. The read in flight
  // shows as the files' own rows with a hairline (2026-10-01, the owner's
  // pick; pending-attach.ts), which replaced a "reading the file" notice here.
  // While a read is in flight a second batch is refused rather than queued,
  // and the SEND waits: `attachFiles` is idle-only, so a turn started
  // meanwhile makes main refuse the whole attach once it has read it,
  // transcripts already paid for (review on #6). In its own session only: a
  // read goes on when another is opened (ADR 0033 amendment 2026-12-29), and
  // that one's composer used to wait for it too. The refusal notices are
  // remembered like `turnNotice`, so the answer clears its own notice and
  // never a newer one.
  const reading = useRef<ReadonlySet<string>>(new Set());
  const [readingIn, setReadingIn] = useState(reading.current);
  const markReading = (id: string, on: boolean): void => {
    const next = new Set(reading.current);
    if (on) next.add(id);
    else next.delete(id);
    reading.current = next;
    setReadingIn(next);
  };
  const isReading = (): boolean =>
    sessionId !== null && reading.current.has(sessionId);
  const readingNotice = useRef<string | null>(null);
  const showReadingNotice = (text: string): void => {
    readingNotice.current = text;
    sessionStore.setComposerNotice(text);
  };
  const clearReadingNotice = (): void => {
    const shown = readingNotice.current;
    readingNotice.current = null;
    if (shown !== null && sessionStore.getSnapshot().composerNotice === shown) {
      sessionStore.clearComposerNotice();
    }
  };

  // ── Attachments (ADR 0033) ────────────────────────────────────────────────
  const [dragOver, setDragOver] = useState(false);

  /**
   * A picked or dropped batch splits by KIND (ADR 0048 §4): pictures stage in
   * the strip and wait for the message they belong to; documents ingest
   * immediately, as they always have — their extraction takes seconds and the
   * early row is what tells the user the file is ready to ask about.
   *
   * Main decides which is which, by sniffing the bytes: the renderer holds
   * only a path and an extension, and an extension is the user's claim, not
   * the file's content.
   */
  const sendAttachments = (paths: readonly string[]): void => {
    if (paths.length === 0 || sessionId === null) return;
    void images.stagePaths(paths).then(({ notImages }) => {
      if (notImages.length === 0) return;
      // Main begins a read for the session that is open and no other. One
      // opened before the pictures were told from the documents leaves these
      // unread, and that is said.
      if (shown()) ingestDocuments(paths, notImages);
      else tell(t("composer.attach.failed"));
    });
  };

  const ingestDocuments = (
    paths: readonly string[],
    notImages: readonly string[],
  ): void => {
    if (sessionId === null) return;
    // Match back to the ORIGINAL paths: main answers with display names, and
    // attachFiles needs the paths it was given.
    const names = new Set(notImages);
    const docs = paths.filter((p) => names.has(p.split(/[\\/]/).at(-1) ?? p));
    if (docs.length === 0) return;
    if (isReading()) {
      showReadingNotice(t("composer.attach.stillReading"));
      return;
    }
    markReading(sessionId, true);
    // The read shows as the files' own rows, with a hairline (2026-10-01,
    // pending-attach.ts) — placed where the record blocks will land.
    const snap = sessionStore.getSnapshot();
    const pendingId = startPendingAttach({
      sessionId,
      names: docs.map((p) => p.split(/[\\/]/).at(-1) ?? p),
      baseAbs: snap.recordStart + snap.record.length,
    });
    void bridge
      .attachFiles(sessionId, docs)
      .then((r) => {
        // With another session shown there is no row to hand over to: the
        // blocks are in the record when this one is opened again.
        endPendingAttach(pendingId, r.ok && shown());
        if (shown()) clearReadingNotice();
        // Refusals are SHOWN. `attachFiles` is idle-only, and a drop that
        // silently did nothing mid-turn would read as a broken drop target
        // (the same no-op-silently failure the M6 audit found on setWorkspace).
        if (!r.ok) {
          // The session is being deleted: nobody is left to tell.
          if (r.message === "stopped") return;
          if (r.message === "a turn is in progress" && shown()) {
            refuseForTurn();
            return;
          }
          tell(
            r.message === "too many files at once"
              ? t("composer.attach.tooMany")
              : r.message === "workspace missing"
                ? t("composer.attach.noWorkspace")
                : t("composer.attach.failed"),
          );
        }
      })
      // A rejected IPC call (handler threw) must land in the same notice, not
      // as an unhandled rejection with a drop that looked like it worked.
      .catch(() => {
        endPendingAttach(pendingId, false);
        if (shown()) clearReadingNotice();
        tell(t("composer.attach.failed"));
      })
      .finally(() => markReading(sessionId, false));
  };

  /** Pictures that are bytes and no file on disk: pasted, or dragged out of
   *  the viewer. */
  const stageBytesOf = (files: readonly File[]): void => {
    void Promise.all(
      files.map(async (f) => ({
        // A pasted screenshot's File carries a generic name ("image.png")
        // or none; the fallback keeps the record row readable.
        name: f.name.length > 0 ? f.name : `pasted-${pasteName(f.type)}`,
        bytes: new Uint8Array(await f.arrayBuffer()),
      })),
    ).then((items) => images.stageBytes(items));
  };

  const onPickAttachments = (): void => {
    // One picker at a time: a second Ctrl+U before the dialog was up opened
    // another (release review 2026-10-22).
    if (pickerOpen.current) return;
    pickerOpen.current = true;
    void bridge
      .pickAttachments()
      .then((paths) => {
        if (paths !== null) sendAttachments(paths);
      })
      .finally(() => {
        pickerOpen.current = false;
        // Caret handoff: whether the user picked files or cancelled, the
        // next act is typing — put the caret in the field. Any expansion the
        // dialog's close causes is then explained by a visible caret (the
        // owner's report: cancel re-expanded the composer with focus stuck
        // on the attach button and no caret anywhere). Explicit set beside
        // focus(), same rationale as the turn-end refocus.
        taRef.current?.focus({ preventScroll: true });
        setFocusWithin(true);
      });
  };

  const onPaste = (e: ClipboardEvent<HTMLFormElement>): void => {
    // A screenshot is Ctrl+V, not a file picker (ADR 0048 §4) — clipboard
    // bytes with no path at all, which is why staging takes bytes as a
    // first-class input rather than only paths.
    const files = Array.from(e.clipboardData.files).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length === 0) return; // ordinary text paste: leave it alone
    if (copiedAsText(e.clipboardData, files)) return; // so is a table's
    e.preventDefault();
    if (busy) {
      refuseForTurn();
      return;
    }
    stageBytesOf(files);
  };

  /** Files, and a composer to take them: with none on screen (no session, an
   *  approval) the pointer says a drop does nothing. */
  const takes = (data: DataTransfer): boolean =>
    data.types.includes("Files") && sessionId !== null && !suppressed;
  const drop: DropTarget = {
    onDragEnter: (e) => {
      if (takes(e.dataTransfer)) setDragOver(true);
    },
    onDragOver: (e) => {
      // Without preventDefault the browser navigates to the dropped file and
      // the drop handler never runs — the classic silent-nothing-happens.
      if (takes(e.dataTransfer)) e.preventDefault();
    },
    onDragLeave: (e) => {
      // Crossing from one part of the chat into another leaves nothing: only
      // where the pointer goes to counts. Enters and leaves were counted
      // while the composer alone took a drop, and rows that go from under
      // the pointer, as they do in a chat, never leave.
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragOver(false);
    },
    onDrop: (e) => {
      setDragOver(false);
      if (!takes(e.dataTransfer)) return;
      e.preventDefault();
      // Electron 43 removed File.path; only the preload can resolve a real
      // path (webUtils), so the File objects never leave this handler.
      const paths: string[] = [];
      const pathless: File[] = [];
      for (const file of Array.from(e.dataTransfer.files)) {
        const path = bridge.pathForFile(file);
        if (path.length > 0) paths.push(path);
        // The host takes the bytes of pictures alone: anything else would be
        // read whole for nothing. A picture may come without its type.
        else if (file.type === "" || file.type.startsWith("image/")) {
          pathless.push(file);
        }
      }
      sendAttachments(paths);
      if (pathless.length > 0) stageBytesOf(pathless);
      // Same caret handoff as the picker: after a drop you type the
      // message that goes with the files. Busy drops surface a refusal
      // notice instead — a disabled textarea can't take the caret.
      if (!busy) {
        taRef.current?.focus({ preventScroll: true });
        setFocusWithin(true);
      }
    },
  };
  return {
    pickerOpen,
    isReading,
    readingDoc: sessionId !== null && readingIn.has(sessionId),
    showReadingNotice,
    dragOver,
    onPickAttachments,
    onPaste,
    drop,
  };
}
