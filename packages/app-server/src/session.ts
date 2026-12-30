/**
 * SessionImpl — real Session composing the v0.2 runtime.
 *
 * Wires the same components that packages/cli/src/app/main.ts assembles,
 * but without TTY sinks (no NarrativeRenderer, no Input, no CliAskResolver).
 * Turns are driven through a V2ActorDriver, giving the desktop session the
 * same mood-routing + supervisor wiring as the CLI. An all-empty meta-think
 * corpus drops the meta-think attachment and an empty supervisor reference
 * disables the supervisor; the two-phase actor rhythm itself is unconditional
 * (the single-phase fallback was removed 2026-09-03).
 *
 * v0.3 Slice 2 Task 5 — uses SessionEventProjector for all subscription channels.
 */
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import {
  type AgentEvent,
  type ApprovalOverlayState,
  abortError,
  type BrowserHost,
  defaultWorkspaceFor,
  dispatchJournalPath,
  type EventBus,
  isAbortError,
  type LastTurnEnd,
  type PickedElement,
  type ProviderAdapter,
  type RepoContextSnapshot,
  readDispatchJournal,
  readUndoIndex,
  restoreUndo,
  resumableRun,
  type ServerHost,
  type SessionTopic,
  type SystemBlock,
  type TerminalRecord,
  type TerminalRecordBlock,
  type UndoMark,
  type UndoSegmentView,
  UndoStore,
  undoSegments,
  undoStoreDir,
  type V2RecordPersister,
  type WorkspacePermissions,
} from "@herta/core";
import {
  type MetaThinkCorpus,
  type OpeningChoice,
  orphanedUserTurn,
  type PromptLang,
  type ServerNote,
  type StaticHertaPrefix,
  sanitizeSystemBlock,
  serverNoteBlock,
  V2ActorDriver,
} from "@herta/herta";
import type { FileMemoryManager } from "@herta/memory";
import {
  type ApiKey,
  deepseekVisionCaptioner,
  providerFaultOf,
} from "@herta/providers";
import {
  DEFAULT_PREDICTION_MODEL,
  type ProviderId,
  providerOf,
} from "@herta/providers/catalog";
import type {
  BranchList,
  CommitDescription,
  GitReadTimeout,
  LogPage,
  LogQuery,
  PictureShrinker,
  RepoContextOutcome,
  WorkingDiff,
} from "@herta/tools";
import type { AttachReads } from "./attach-reads.js";
import { type ImageCaptioner, migrateAttachments } from "./attachments.js";
import {
  AutoReviewer,
  defaultReviewModel,
  reviewModelFrom,
} from "./auto-review.js";
import { BusActorStreamingSink } from "./bus-streaming-sink.js";
import { dropWithdrawnJournal } from "./dispatch-recovery.js";
import {
  offlineChatProvider,
  offlineCompletionProvider,
} from "./offline-providers.js";
import { OverlayAskResolver } from "./overlay-ask-resolver.js";
import { recordTail } from "./record-window.js";
import type { RepoWatcher } from "./repo-watch.js";
import { type LateLanding, SessionAttachments } from "./session-attachments.js";
import { SessionEventProjector } from "./session-event-projector.js";
import {
  SessionRepo,
  type SessionRepoReaders,
  sessionRepoReaders,
} from "./session-repo.js";
import { SessionServers } from "./session-servers.js";
import {
  createTitleProvider,
  loadSessionTitleState,
  SessionTitler,
} from "./session-titler.js";
import { loadSessionVoice, type SessionVoice } from "./session-voice.js";
import {
  type BackendStack,
  backendUnavailableMessage,
  createActorStack,
  createBackendStack,
  defaultDigestModel,
  defaultWebClient,
  digestModelFrom,
  liveActorChat,
  liveBackendProvider,
  prepareBackendStack,
} from "./session-wiring.js";
import type { StagedImage, UnsentPictures } from "./staged-images.js";
import {
  type DeclinedCode,
  notedRoles,
  ProviderStandDown,
  providerFailureOf,
  standDownNote,
} from "./stand-down.js";
import { SteerChannel } from "./steer-channel.js";
import type {
  ApprovalResult,
  AppServerConfig,
  AttachProgress,
  AttachResult,
  AutoReviewState,
  ContinueInterruptedResult,
  OtherProviderKeys,
  OverlayEvent,
  RecordEvent,
  RemoveAttachmentResult,
  RepoEvent,
  ResolveApprovalOpts,
  ResumeEvent,
  RewindResult,
  ServerListing,
  Session,
  SessionAgentEvent,
  SessionModels,
  SpeechControlEvent,
  StageImagesResult,
  StartServerResult,
  SteerTextResult,
  TalkTextResult,
  TitleEvent,
  TurnLifecycleEvent,
  UndoEvent,
  UndoTarget,
  UndoTurnEditsResult,
  VoiceCueEvent,
  WorkspaceEvent,
  WorkspaceMemory,
  WorkspaceSetResult,
} from "./types.js";
import { undoNoteBody } from "./undo-note.js";
import { factKey, readWorkspaceMemory } from "./workspace-memory.js";

/**
 * True when a withdrawn span includes a backend (板砖) done-marker that reports
 * changed files — used to warn that those filesystem edits are NOT reverted by a
 * record-only rewind. The done-marker's `body` carries an "N files" segment and
 * its `evidenceDetail` an "改动文件" list only when `changedFiles > 0`
 * (see `buildDoneMarker` in `@herta/herta`'s backend-bridge). A marker that
 * says its commands' changes were not tracked counts too: the rewind leaves
 * whatever they are.
 */
export function spanEditedFiles(blocks: TerminalRecord): boolean {
  return blocks.some(
    (b) =>
      b.kind === "system" &&
      b.label === "差分协处理器" &&
      (b.markerSummary?.commandsUntracked === true ||
        b.evidenceDetail?.includes("改动文件") === true ||
        /\b\d+ files?\b/.test(b.body)),
  );
}

/**
 * Whether a withdrawn span leaves edits on disk for the rewind notice to
 * name: its file edits, less what the turn's own undo line already took
 * back. After 撤销 then 回到此处 the notice said 改动的文件未撤销 of files
 * that were back as they were (release review 2026-10-13). What that undo
 * left alone, what commands changed, and edits after it still count.
 */
export function spanEditsLeft(blocks: TerminalRecord): boolean {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b?.kind !== "system" || b.digest?.kind !== "undo") continue;
    const d = b.digest;
    const leftByUndo =
      d.files.some(
        (f) =>
          f.result !== "restored" &&
          f.result !== "deleted" &&
          f.result !== "unchanged",
      ) ||
      d.commands.length > 0 ||
      d.commandsUnknown;
    return leftByUndo || spanEditedFiles(blocks.slice(i + 1));
  }
  return spanEditedFiles(blocks);
}

/** What a turn's failure hook adds to its `failed` event: the provider
 *  declined it (stand-down.ts), or its message never reached the record. */
interface FailedTurnNotes {
  readonly declined?: DeclinedCode | undefined;
  readonly unsent?: boolean;
}

// The title machinery — tuning constants, the recent-window input, the
// provider, the sidecar load and the titler itself — lives in
// session-titler.ts (2026-09-03). `buildRecentTitleInput` is re-exported
// for its tests.
export { buildRecentTitleInput } from "./session-titler.js";

/**
 * The `turn.failed` error payload. Carries the provider's HTTP status when
 * the failure has one (ProviderError.status — the official DeepSeek error
 * codes: 401 bad key, 402 insufficient balance, 429 rate limit, 500/503
 * server; 2026-07-12), so the renderer can say what actually went wrong
 * instead of the generic connection-lost line. Duck-typed: any Error
 * carrying a numeric `status` qualifies, so provider wrappers keep working.
 */
export function turnErrorPayload(err: unknown): {
  code: string;
  message: string;
  status?: number;
  providerCode?: string;
  provider?: ProviderId;
} {
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    // `code` stays `err.name` — the renderer keys "AbortError" off it to tell
    // a user interrupt from a failure. The provider's OWN code rides
    // alongside so a certificate/proxy failure (audit S3), which has no HTTP
    // status, can still get its own message instead of "connection lost".
    // Where the provider said what is wrong, that takes its place: the same
    // trouble has a different status on each provider (2026-12-16).
    const providerCode =
      providerFaultOf(err) ?? (err as { code?: unknown }).code;
    const provider = (err as { provider?: ProviderId }).provider;
    return {
      code: err.name,
      message: err.message,
      ...(typeof status === "number" ? { status } : {}),
      ...(typeof providerCode === "string" ? { providerCode } : {}),
      ...(provider !== undefined ? { provider } : {}),
    };
  }
  return { code: "unknown", message: String(err) };
}

// ── Test-only seam ──────────────────────────────────────────────────────────

/**
 * Test-only override seam. NOT exported from the package barrel.
 * Production code always omits this; tests pass stubs via `SessionImpl.create`
 * directly (bypassing `createSessionHost`).
 */
export interface SessionInternalDeps {
  /** Inject stub providers instead of constructing real DeepSeek providers. */
  readonly providerOverrides?: {
    readonly actor?: import("@herta/core").CompletionProviderAdapter;
    readonly backend?: import("@herta/core").ProviderAdapter;
    readonly router?: ProviderAdapter;
    readonly supervisor?: ProviderAdapter;
    readonly title?: ProviderAdapter;
    /** The digest tool's side model (ADR 0043). With `providerOverrides`
     *  present and this absent, the tool mounts `unavailable`. */
    readonly digest?: ProviderAdapter;
    /** The automatic reviewer's model (ADR 0075). With `providerOverrides`
     *  present and this absent, no reviewer is mounted. */
    readonly review?: ProviderAdapter;
  };
  /** Skip the async buildStaticHertaPrefix disk scan. */
  readonly staticPrefixOverride?: StaticHertaPrefix;
  /** Replace the compiled meta-think corpus (M-prompts-1: always fully
   *  populated in production). An all-empty corpus drops the meta-think
   *  attachment from the actor prompts (the rhythm stays two-phase) —
   *  stub-session tests rely on that. */
  readonly metaThinkOverride?: MetaThinkCorpus;
  /** Replace the config-derived supervisor toggle. Empty string disables
   *  the supervisor (stub tests); production defaults ON via
   *  `config.supervisor?.enabled`. */
  readonly supervisorReferenceOverride?: string;
  /** Inject a deterministic opening instead of the real `pickOpening`
   *  (which now draws from the COMPILED corpus and thus always finds
   *  candidates — M-prompts-1). `null` means "no opening" explicitly;
   *  stub-session tests need it because an unpicked corpus no longer
   *  exists. New-session-only — ignored when the caller passes a
   *  non-empty `initialRecord` (resumed sessions already carry block 0). */
  readonly openingOverride?: OpeningChoice | null;
  /** D3: override the opening-stream lead beat (ms held before the seed starts
   *  streaming, so the in-flight hint shows). Defaults to `OPENING_LEAD_MS`;
   *  tests pass 0 to skip the wall-clock wait. */
  readonly openingLeadMs?: number;
  /** Inject the opening clip's duration (ms) instead of reading the clip from
   *  disk (clip-matched cadence tests). Skips `readOpusDurationMs`. */
  readonly openingDurationMs?: number | null;
  /** Random source for picking a particle clip variant. Defaults to
   *  `Math.random`; tests inject a deterministic source. */
  readonly particleRandom?: () => number;
  /** Random source for the veto-reaction roll (case selection + clip pick).
   *  Defaults to `Math.random`; tests inject a deterministic source. */
  readonly vetoRandom?: () => number;
  /** Random source for the easter-egg 50% roll + clip pick. Defaults to
   *  `Math.random`; tests inject a deterministic source. */
  readonly easterEggRandom?: () => number;
  /** The repository probe behind the rail's repository card (ADR 0058).
   *  Defaults to the git probe in `@herta/tools`; tests inject a stub so
   *  no git runs under them. A `transient` answer (§7.6) keeps the last
   *  card and watcher; only `absent` retracts them. */
  readonly repoDescriber?: (
    workspace: string,
    signal?: AbortSignal,
  ) => Promise<RepoContextOutcome>;
  /** The git-dir watcher behind the card's live updates (ADR 0058
   *  amendment). Defaults to `watchGitDir`; tests inject a fake that
   *  records the dir and fires changes on demand. */
  readonly repoWatcher?: RepoWatcher;
  /** Trailing debounce for the watcher's bursts, ms. Defaults to
   *  REPO_WATCH_DEBOUNCE_MS; tests shorten it. */
  readonly repoWatchDebounceMs?: number;
  /** One commit's description for the viewer's commit tab (ADR 0059).
   *  Defaults to the git reader in `@herta/tools`; tests inject a stub. */
  readonly commitDescriber?: (
    workspace: string,
    ref: string,
    signal?: AbortSignal,
  ) => Promise<CommitDescription | null | GitReadTimeout>;
  /** One path's working-tree diff for the viewer's diff tab (ADR 0059
   *  §5). Defaults to the git reader in `@herta/tools`; tests inject a stub. */
  readonly workingDiffDescriber?: (
    workspace: string,
    path: string,
    signal?: AbortSignal,
  ) => Promise<WorkingDiff | null | GitReadTimeout>;
  /** A page of history for the viewer's log tab (ADR 0059 §6). Defaults to
   *  the git reader in `@herta/tools`; tests inject a stub. */
  readonly logDescriber?: (
    workspace: string,
    opts: LogQuery,
    signal?: AbortSignal,
  ) => Promise<LogPage | null | GitReadTimeout>;
  /** The branch list for the history tab's picker (ADR 0059 §6). Defaults
   *  to the git reader in `@herta/tools`; tests inject a stub. */
  readonly branchesDescriber?: (
    workspace: string,
    signal?: AbortSignal,
  ) => Promise<BranchList | null | GitReadTimeout>;
  /** Clock (ms) for the easter-egg per-session hourly throttle. Defaults to
   *  `Date.now`; tests inject a controllable clock. */
  readonly easterEggNow?: () => number;
  /** The clock behind the line of time above a message (ADR 0095). Defaults
   *  to the machine's; a session on stub providers has none unless a test
   *  hands one in. */
  readonly clock?: () => Date;
  /** Test seam (ADR 0067): receives the backend stack the session built,
   *  so a test can watch its tool registry follow the workspace and the
   *  attachments. Production never passes it. */
  readonly backendStackObserver?: (stack: BackendStack) => void;
}

/**
 * How long `close()` waits for an interrupted turn to finish unwinding (the
 * bridge's done-marker, the driver's persist) before it tears down anyway.
 * A host's quit hold must outlast it (ADR 0071 §1.7): the desktop app held
 * 3 s against this 5 s, so a slow unwind lost the turn's ending on a plain
 * quit.
 */
export const CLOSE_SETTLE_CAP_MS = 5_000;

/** `work`, or the stop that ends its turn first. The work itself goes on:
 *  what it was for may be asked for again. */
function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(abortError("Interrupted"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

// ── SessionImpl ─────────────────────────────────────────────────────────────

export class SessionImpl implements Session {
  readonly sessionId: string;
  readonly workspaceRoot: string;

  // The EFFECTIVE backend (板砖) workspace lives in a single mutable holder
  // shared with the runtimeFactory closure (created in `create`) so a future
  // setWorkspace can mutate the value the factory reads on its next dispatch.
  // Distinct from workspaceRoot (the immutable record-store anchor).
  private readonly wsHolder: { current: string };
  private wsIsDefault: boolean;

  // The workspace's repository (ADR 0058, ADR 0059): the rail's card, the
  // watcher that keeps it live, the viewer's git reads (session-repo.ts).
  private readonly repository: SessionRepo;

  // The block persister — owned by the driver for turn blocks, but held here
  // too so setWorkspace/resetWorkspace can append a structured workspace_set
  // line that survives resume.
  private readonly persister: V2RecordPersister;

  private _record: TerminalRecord;
  private _overlay: ApprovalOverlayState | null = null;

  // Generalized event projector — fan-out to all subscribers with bounded
  // queues and dropped-event sentinels (Task 5). Bus subscription is wired
  // via constructor opts so agent events pass through automatically.
  private readonly projector: SessionEventProjector;

  // Overlay resolver — installed in create() and held here so
  // resolveApproval() can call resolveExternal().
  private readonly overlayResolver: OverlayAskResolver;

  // The workspace's permission choices — held for the automatic-review
  // switch; the resolver consults it directly.
  private readonly workspacePermissions: WorkspacePermissions;

  /** What 板砖 keeps of the folder it works in, as that is now. */
  private readonly memory: () => FileMemoryManager;

  // The narrative-completion actor driver — owns the growing TerminalRecord,
  // mood routing, the supervisor, and (via its persister) block persistence.
  // submitText delegates to driver.runTurn and broadcasts the driver's new
  // blocks; the driver appends them to disk itself, so submitText must NOT
  // re-persist (no double-append).
  private readonly driver: V2ActorDriver;

  // The actor streaming sink — held so rewindLastTurn can reset its
  // canonical-diff cursor (emittedCount) to the truncated record length, so the
  // next turn's flushBlocks emits from the new tail rather than the stale count.
  private readonly sink: BusActorStreamingSink;

  /** How this session's last turn ended per the loaded file, or undefined
   *  when it recorded no ending (a true mid-stream crash). Never cleared
   *  in-process — every turn overwrites it on ITS ending, and the mid-turn
   *  window is covered by the `currentTurn` gate in
   *  regenerateLastReplyIfOrphaned. Gates resume-recovery (audit
   *  2026-07-24, 1.6). */
  private lastTurnEnd: LastTurnEnd | undefined;

  /** The session's voice cues — opening clip and cadence, particle, veto
   *  reaction, easter egg — with their catalogs and repeat-avoidance state
   *  (session-voice.ts). */
  private readonly voice: SessionVoice;

  // D3 (streaming opening): a NEW session's opening seed, deferred from the
  // in-memory record so playOpening can stream it in like a reply. null for
  // resumed sessions and new sessions with no opening. Cleared (one-shot) once
  // playOpening commits it.
  private pendingOpening: TerminalRecordBlock | null;

  // ADR 0044: deferred contract-fallback record note (minimal asked for, no
  // bash found) — null when the contract ran as configured or the session is
  // resumed. Flushed one-shot by flushContractNote (see its doc for why it is
  // deferred rather than appended at create).
  private pendingContractNote: string | null;

  // D3: the opening-stream lead beat (ms held before the seed streams, so the
  // in-flight hint shows). undefined → the driver's OPENING_LEAD_MS default;
  // tests pass 0 to skip the wall-clock wait.
  private readonly openingLeadMs: number | undefined;

  // Live DeepSeek key getter (the host's mutable holder). submitText reads it to
  // detect the no-key case; the providers were built with the same getter.
  private readonly deepSeekKey: () => string;
  /** The composer-prediction switch, live (2026-10-10). */
  private readonly composerPredictions: () => boolean;
  /** The prediction in flight after a finished turn, if any — aborted when
   *  the next turn starts or the session closes. */
  private prediction: AbortController | null = null;

  // Per-turn abort tracking. Set at the start of submitText; cleared in
  // finally. interrupt() aborts this controller; close() calls interrupt()
  // before tearing down the projector.
  private currentTurn: {
    readonly turnId: string;
    readonly abortController: AbortController;
    /** Resolves when the turn has fully unwound (its finally ran); never
     *  rejects. close() awaits this so teardown — and deleteSession's rmSync
     *  right after it — can never race a still-unwinding turn's appends
     *  (audit 2026-07-10, finding 14). */
    readonly settled: Promise<void>;
  } | null = null;

  /** The steer channel (ADR 0063): text sent while 板砖 works, drained by
   *  the backend loop at its next head. Created in `create` BEFORE the
   *  backend stack, whose runtime factory closes over its `drain`. */
  private readonly steer: SteerChannel;
  /** The shared bus — `steerText` publishes `user.steer` on it for the
   *  bridge's drain to project and the beat policy to stage. */
  private readonly bus: EventBus<AgentEvent>;
  /** ADR 0067: the toolset follows the environment — the backend stack's
   *  git-tool refresh after a workspace move, and its digest-tool mount
   *  when the first document lands. Both optional (tests build without). */
  private readonly onWorkspaceChanged: (() => void) | undefined;
  /** The session's dev servers from the Trailblazer's side (ADR 0083 §5):
   *  session-servers.ts. */
  private readonly devServers: SessionServers;
  private readonly onDocumentAttached: (() => void) | undefined;
  /** True between the backend's `turn.started` and its `turn.finished` /
   *  `turn.failed` on the bus — the window in which a steer has a sampling
   *  boundary to reach. Tracked from the bus, cleared with the turn. */
  private backendRunning = false;
  private readonly contract: string;
  /** Whether a 继续 is on offer (ADR 0071 §1.4); see `refreshResumable`. */
  private _resumable = false;
  /** Whether the latest turn can be undone (ADR 0074); see
   *  `refreshUndoable`. */
  private _undoable = false;
  /** An undo is running: a second one waits its turn by refusing. */
  private undoing = false;
  /** Settles when the running undo has landed. A send or a 继续 that
   *  arrives meanwhile waits for it, so the undo's `→ 系统` line goes in
   *  before the message, never inside its turn (release review 2026-10-13:
   *  only the undo checked for a turn, not a turn for the undo). */
  private undoSettled: Promise<void> = Promise.resolve();
  /** A rewind is running. From its first await to its last it holds the
   *  record — the driver's cut, the undo marks and the sink's cursor move
   *  in steps — so a send or a 继续 waits for it, and an undo, a note, an
   *  attachment or a workspace switch refuses as it would mid-turn (review
   *  2026-12-09). */
  private rewinding = false;
  /** Settles when the running rewind has landed. */
  private rewindSettled: Promise<void> = Promise.resolve();

  /** The session title and its topic history — generation after a user
   *  turn, the rewind fence, the sidecar (session-titler.ts). */
  private readonly titler: SessionTitler;
  // Interaction language (slice 4) — held for per-turn language-parameterized
  // calls (the session-title prompt; the driver got its own copy at
  // construction). PUBLIC (implements Session.lang): the GUI surfaces it so the
  // renderer can localize the 板砖→Brick display to the conversation's language.
  public readonly lang: PromptLang;

  private readonly transcriptDir: string;
  /** The session's documents and pictures — ingest, take-back, the composer's
   *  staged images, the rewind GC (session-attachments.ts). */
  private readonly attachments: SessionAttachments;
  /** `close()` was called: a document still being read goes through the host
   *  from here on. */
  private closed = false;

  private constructor(opts: {
    sessionId: string;
    workspaceRoot: string;
    wsHolder: { current: string };
    isDefaultWorkspace: boolean;
    repo: SessionRepoReaders;
    persister: V2RecordPersister;
    driver: V2ActorDriver;
    sink: BusActorStreamingSink;
    projector: SessionEventProjector;
    overlayResolver: OverlayAskResolver;
    workspacePermissions: WorkspacePermissions;
    memory: () => FileMemoryManager;
    transcriptDir: string;
    titler: SessionTitler;
    pendingOpening: TerminalRecordBlock | null;
    voice: SessionVoice;
    openingLeadMs: number | undefined;
    deepSeekKey: () => string;
    lang: PromptLang;
    lastTurnEnd?: LastTurnEnd;
    pendingContractNote: string | null;
    captionImage: ImageCaptioner | null;
    shrinkPicture?: PictureShrinker;
    unsentPictures?: UnsentPictures;
    attachReads?: AttachReads;
    /** Puts what was read for this session into it after `close()`. */
    landAttached?: (
      sessionId: string,
      blocks: readonly SystemBlock[],
    ) => Promise<LateLanding>;
    /** The user's PDF-picture transcription switch, live (2026-10-01). */
    transcribePdfPictures: () => boolean;
    /** The composer-prediction switch, live (2026-10-10). */
    composerPredictions: () => boolean;
    steer: SteerChannel;
    bus: EventBus<AgentEvent>;
    /** ADR 0067: the toolset follows the environment. Fired after the
     *  workspace holder moves (setWorkspace / resetWorkspace). */
    onWorkspaceChanged?: () => void;
    servers?: ServerHost | null;
    /** ADR 0067: fired when a readable document is attached. */
    onDocumentAttached?: () => void;
    /** The contract this session's backend runs (ADR 0040): an interrupted
     *  run that started under another cannot be continued here. */
    contract: string;
    /** Refusals and stand-down (ADR 0088 §18, §19), shared with the bus
     *  listener that counts 板砖's. */
    standDown?: ProviderStandDown;
    /** The models as chosen, before a stand-down moves a role off its
     *  provider. */
    chosenModels?: () => SessionModels;
  }) {
    this.contract = opts.contract;
    this.standDown = opts.standDown ?? new ProviderStandDown();
    this.chosenModels = opts.chosenModels ?? null;
    this.steer = opts.steer;
    this.bus = opts.bus;
    this.onWorkspaceChanged = opts.onWorkspaceChanged;
    this.onDocumentAttached = opts.onDocumentAttached;
    this.lastTurnEnd = opts.lastTurnEnd;
    this.sessionId = opts.sessionId;
    this.workspaceRoot = opts.workspaceRoot;
    this.wsHolder = opts.wsHolder;
    this.wsIsDefault = opts.isDefaultWorkspace;
    this.repository = new SessionRepo({
      ...opts.repo,
      wsHolder: this.wsHolder,
      emitRepo: (ev) => this.projector.emitRepo(ev),
    });
    this.devServers = new SessionServers({
      servers: opts.servers ?? null,
      wsHolder: this.wsHolder,
      noteServer: (note) => this.noteServer(note),
    });
    this.persister = opts.persister;
    this.driver = opts.driver;
    this.sink = opts.sink;
    // Initial snapshot reflects the driver's record (empty for now; Task 5
    // seeds an opening block before the session is handed to the caller).
    this._record = opts.driver.getRecord();
    this.projector = opts.projector;
    this.overlayResolver = opts.overlayResolver;
    this.workspacePermissions = opts.workspacePermissions;
    this.memory = opts.memory;
    this.transcriptDir = opts.transcriptDir;
    this.titler = opts.titler;
    this.pendingOpening = opts.pendingOpening;
    this.voice = opts.voice;
    this.openingLeadMs = opts.openingLeadMs;
    this.deepSeekKey = opts.deepSeekKey;
    this.composerPredictions = opts.composerPredictions;
    this.lang = opts.lang;
    this.pendingContractNote = opts.pendingContractNote;
    this.attachments = new SessionAttachments({
      sessionId: opts.sessionId,
      lang: opts.lang,
      wsHolder: this.wsHolder,
      captionImage: opts.captionImage,
      ...(opts.shrinkPicture !== undefined
        ? { shrinkPicture: opts.shrinkPicture }
        : {}),
      transcribePdfPictures: opts.transcribePdfPictures,
      ...(opts.unsentPictures !== undefined
        ? { unsentPictures: opts.unsentPictures }
        : {}),
      ...(opts.attachReads !== undefined ? { reads: opts.attachReads } : {}),
      closed: () => this.closed,
      land: async (blocks) =>
        (await opts.landAttached?.(this.sessionId, blocks)) ?? "gone",
      turnInFlight: () => this.recordHeld,
      driver: this.driver,
      onAppended: () => {
        this._record = this.driver.getRecord();
      },
      onReplaced: () => {
        this._record = this.driver.getRecord();
        // The sink streams by a monotonic cursor and mirrors block
        // REFERENCES, so a mutation behind the cursor is invisible to it —
        // re-seed with the new record (same move rewind makes after
        // truncating), then push the corrected record to the renderer.
        this.sink.seedEmittedCount(this._record.length, this._record);
        this.resyncRecord();
      },
    });
  }

  /**
   * ADR 0044, ADR 0086: flush the deferred no-bash note (no bash on this
   * machine, so no backend) as an out-of-turn `→ 系统` record note — the
   * shared record per D7, so the user learns the remedy where they live and
   * Herta can answer "why can 板砖 not run here" from the record.
   *
   * Deferred rather than appended at create because the record's block order
   * must match the persisted order: a NEW session's opening seed is persisted
   * at create but only committed to the in-memory record when playOpening
   * streams it, so a create-time note would land BEFORE the opening in memory
   * and AFTER it on disk. One-shot; between turns only (appendSystemNote's
   * contract). Called from playOpening (GUI — the note lands right after the
   * opening) and from submitText (a front-end that never plays openings, e.g.
   * the CLI — the note lands before the first user block).
   */
  /** Launcher events waiting for a moment between turns (ADR 0083 §5). */
  private readonly pendingServerNotes: ServerNote[] = [];

  /** Refusals and stand-down (ADR 0088 §18, §19). */
  private readonly standDown: ProviderStandDown;
  private readonly chosenModels: (() => SessionModels) | null;
  /** Their `→ 系统` notes, landing between turns. */
  private readonly pendingProviderNotes: string[] = [];

  /** A refusal or a stand-down to tell, after the turn it happened in. */
  queueProviderNote(body: string): void {
    this.pendingProviderNotes.push(body);
    this.flushProviderNotes();
  }

  private flushProviderNotes(): void {
    if (this.pendingProviderNotes.length === 0 || this.recordHeld) return;
    for (const body of this.pendingProviderNotes.splice(0)) {
      // A notice, so the desktop draws it open: folded, the one line that
      // says why there is no reply sat behind a click (2026-12-16).
      this.driver.appendSystemBlock(
        sanitizeSystemBlock({
          kind: "system",
          label: "系统",
          body,
          notice: "provider_declined",
        }),
      );
    }
    this._record = this.driver.getRecord();
  }

  /**
   * A turn of hers ended: answered (`err` null) or failed. A refusal is a
   * harness event, never her line (ADR 0088 §18): the record says so
   * between turns, and the stand-down counts it (§19). Returns the code the
   * turn's `failed` carries when it was one, since whether sending again
   * can work turns on it: not on the provider that declined, but yes once
   * the conversation stood down to DeepSeek.
   */
  private countHerTurn(
    provider: ProviderId,
    err: unknown,
  ): DeclinedCode | undefined {
    if (provider === "deepseek") return undefined;
    if (err === null) {
      this.standDown.answered("herta", provider);
      return undefined;
    }
    const failure = providerFailureOf(err);
    if (failure === null) return undefined;
    this.queueProviderNote(
      standDownNote(this.lang, { kind: "refused", role: "herta", provider }),
    );
    const roles = notedRoles(this.standDown.failed("herta", provider, failure));
    if (roles.length > 0) {
      this.queueProviderNote(
        standDownNote(this.lang, {
          kind: "stood-down",
          roles,
          provider,
          suspended: failure === "suspended",
        }),
      );
    }
    return this.standDown.isDown("herta", provider) ? "stood-down" : "refusal";
  }

  /** The provider Herta's turn runs on now, as the stand-down leaves it. */
  private actorProviderNow(): ProviderId {
    const chosen = this.chosenModels?.().actorModel;
    return chosen === undefined
      ? "deepseek"
      : providerOf(this.standDown.modelFor("herta", chosen));
  }

  /** The provider 板砖's next dispatch runs on, as the stand-down leaves
   *  it — the one a 继续 would be handed to. */
  private backendProviderNow(): ProviderId {
    const chosen = this.chosenModels?.().backendModel;
    return chosen === undefined
      ? "deepseek"
      : providerOf(this.standDown.modelFor("banzhuan", chosen));
  }

  noteServer(note: ServerNote): void {
    this.pendingServerNotes.push(note);
    this.flushServerNotes();
  }

  /** Between turns only, and after a new session's opening is in the
   *  record — the same ordering the contract note keeps (above). The names
   *  and commands come from herta.launch.json: sanitized at construction,
   *  the one gate on a system block. */
  private flushServerNotes(): void {
    if (
      this.pendingServerNotes.length === 0 ||
      this.recordHeld ||
      this.undoing ||
      this.pendingOpening !== null
    )
      return;
    for (const note of this.pendingServerNotes.splice(0)) {
      this.driver.appendSystemBlock(sanitizeSystemBlock(serverNoteBlock(note)));
    }
    this._record = this.driver.getRecord();
  }

  private flushContractNote(): void {
    const note = this.pendingContractNote;
    if (note === null || this.currentTurn !== null) return;
    this.pendingContractNote = null;
    // Marked as a notice: the desktop folds an out-of-turn system note
    // behind a click, and this one says that nothing runs.
    this.driver.appendSystemBlock({
      kind: "system",
      label: "系统",
      body: note,
      notice: "backend_unavailable",
    });
    this._record = this.driver.getRecord();
  }

  /**
   * The one turn skeleton (2026-09-03). Three entry points run a turn — a
   * user submit, the resume regenerate (D2) and the opening stream (D3) —
   * and each carried its own copy of the same dozen lines: mint a turn id
   * and an abort controller, take the single-turn slot, emit `started`, run,
   * refresh the record snapshot, emit `finished` or `failed`, release the
   * slot in `finally` (resolving `settled` for close()'s wait) only if this
   * turn still owns it. The copies had drifted in what they did on failure;
   * here the skeleton is one function and each path supplies only what
   * differs: `onFinished` runs after the record refresh and before
   * `finished` (the submit path records the turn's ending there); `onFailed`
   * runs before `failed` (reconciliation, the turn-end marker) and may
   * return what `failed` carries besides the error; `rethrow`
   * says whether the caller sees the error — a user submit does, the two
   * fire-and-forget paths swallow (see each). Callers gate on `currentTurn`
   * BEFORE calling: what a busy session means differs per path (throw,
   * no-op, no-op). Everything `body` does — including work before the
   * driver call, such as taking the staged pictures — runs under the
   * try, so a throw anywhere in it releases the slot instead of wedging
   * the session.
   */
  private async runAsTurn(
    body: (signal: AbortSignal) => Promise<unknown>,
    hooks: {
      readonly onFinished?: () => void;
      readonly onFailed?: (err: unknown) => FailedTurnNotes;
      readonly rethrow: boolean;
    },
  ): Promise<string> {
    const turnId = randomUUID();
    const abortController = new AbortController();
    let settleTurn: () => void = () => {};
    const settled = new Promise<void>((resolve) => {
      settleTurn = resolve;
    });
    this.currentTurn = { turnId, abortController, settled };
    this.abortPrediction();
    this.projector.emitTurnLifecycle({ kind: "started", turnId });
    try {
      await body(abortController.signal);
      // Voiced speech (ADR 0042): a beat still sounding must not outlive its
      // turn. Land its text, stop its audio, and release the record events it
      // was gating — BEFORE `finished` is emitted, or the store would see the
      // turn end with the final herta block still queued and clear the
      // streaming bubble out from under it. In the shared runner rather than
      // one caller, so a regenerated reply (D2) settles the same way a
      // submitted one does; the opening is unvoiced and this is a no-op there.
      // A text reveal (a beat, or the whole reply with the supervisor off)
      // finishes at its own pace first: landing it would flash its tail.
      await this.sink.textRevealsDone();
      this.sink.settleVoice();
      this._record = this.driver.getRecord();
      hooks.onFinished?.();
      this.projector.emitTurnLifecycle({ kind: "finished", turnId });
    } catch (err) {
      // Same reason as the success path above, and the same ordering: the
      // blocks a voiced beat gated must reach the renderer before `failed`.
      //
      // Nothing on the way to `failed` may keep it from being emitted: the
      // hook appends the turn-end marker to disk, and a throw there (a full
      // disk, a locked file) used to skip the event — the renderer stayed
      // busy with a Stop that answered nothing until a session switch (UX
      // review 2026-09-22, item 6). A secondary failure is logged; the
      // turn's own error is the one `failed` carries.
      try {
        this.sink.settleVoice();
      } catch (settleErr) {
        console.warn("[herta] settling voice after a failed turn:", settleErr);
      }
      let notes: FailedTurnNotes = {};
      try {
        notes = hooks.onFailed?.(err) ?? {};
      } catch (hookErr) {
        console.warn("[herta] turn-failure bookkeeping failed:", hookErr);
      }
      this.projector.emitTurnLifecycle({
        kind: "failed",
        turnId,
        ...(notes.unsent === true ? { unsent: true as const } : {}),
        error: {
          ...turnErrorPayload(err),
          ...(notes.declined !== undefined
            ? { providerCode: notes.declined }
            : {}),
        },
      });
      if (hooks.rethrow) throw err;
    } finally {
      settleTurn();
      // A veto reaction armed for this turn and not spent is dropped (ADR
      // 0042 §7b): the next turn's supervised reply arms its own, and a
      // veto in a turn that never armed one must not play a filler rolled
      // against another turn's particle.
      this.voice.disarmVetoReaction();
      // A turn may have committed, pushed or dirtied the tree: the
      // repository card learns at the turn's end (ADR 0058).
      void this.refreshRepo();
      // A steer the loop never drained again (an interrupt, a provider
      // failure between two heads) must not leak into the next dispatch as
      // a message from nowhere (ADR 0063).
      this.steer.clear();
      this.backendRunning = false;
      // Clear the per-turn state only if this turn still owns it. (A second
      // entry replacing `currentTurn` mid-turn is what the callers' gates
      // forbid; the check keeps a wrong release impossible regardless.)
      if (this.currentTurn?.turnId === turnId) this.currentTurn = null;
      // A launcher event that came mid-turn lands now (ADR 0083 §5).
      this.flushServerNotes();
      // So does a refusal's note (ADR 0088 §18).
      this.flushProviderNotes();
      // A dispatch, a Stop or a 继续 may have changed what can be continued
      // (ADR 0071 §1.4).
      void this.refreshResumable();
      // And whether its edits can be taken back (ADR 0074).
      void this.refreshUndoable();
    }
    return turnId;
  }

  /** GUI easter egg (SPEC 2026-06-23): called per successful 板砖-card lift
   *  via IPC. The voice module owns the roll and the hourly throttle. */
  maybePlayEasterEgg(): void {
    this.voice.maybePlayEasterEgg();
  }

  // ── Session interface ──────────────────────────────────────────────────────

  get backendWorkspace(): string {
    return this.wsHolder.current;
  }

  get backendWorkspaceIsDefault(): boolean {
    return this.wsIsDefault;
  }

  get record(): TerminalRecord {
    return this._record;
  }

  /** What the chat has been sent, each block with the stamp it went with
   *  (review 2026-11-05, N5). `record` is stale mid-turn, and this sitting's
   *  blocks are stamped only on their way out, so a page of it cost a run its
   *  耗时 and an open 完整记录 tab its run. */
  get shownRecord(): TerminalRecord {
    return this.sink.flushedRecord() ?? this._record;
  }

  /** What a reset snapshot carries (ADR 0085 amendment 2026-12-18): the
   *  record as the chat has been sent it, held-back blocks excluded, so the
   *  events that follow the reset neither repeat nor skip a block. */
  get sentRecord(): TerminalRecord {
    return this.sink.sentRecord() ?? this._record;
  }

  /** Her line so far in the turn in flight, or null (`live-speech.ts`). */
  get liveSpeech(): string | null {
    return this.projector.liveSpeech();
  }

  get overlay(): ApprovalOverlayState | null {
    return this._overlay;
  }

  get title(): string | null {
    return this.titler.title;
  }

  get topics(): readonly SessionTopic[] {
    return this.titler.topics;
  }

  renameTitle(title: string): readonly SessionTopic[] {
    return this.titler.renameCurrentTopic(title);
  }

  get turnInFlight(): boolean {
    return this.currentTurn !== null;
  }

  /** A turn or a rewind holds the record: a write between turns (a note,
   *  an attachment, a workspace switch) is refused or held back meanwhile. */
  private get recordHeld(): boolean {
    return this.currentTurn !== null || this.rewinding;
  }

  /** Stage pictures in the composer (ADR 0048 §4) — see SessionAttachments. */
  stageImages(
    inputs: readonly {
      readonly path?: string;
      readonly bytes?: Uint8Array;
      readonly name?: string;
    }[],
  ): Promise<StageImagesResult> {
    return this.attachments.stageImages(inputs);
  }

  /** Drop a staged image and delete its stored copy. */
  unstageImage(id: string): Promise<boolean> {
    return this.attachments.unstageImage(id);
  }

  /** What is currently waiting in the composer — for a renderer that
   *  reconnects (reload, session switch) and needs to redraw the strip. */
  get stagedImageList(): readonly StagedImage[] {
    return this.attachments.stagedImageList;
  }

  /** 板砖's run is in progress (the hold window, ADR 0063). */
  get backendActive(): boolean {
    return this.backendRunning;
  }

  /** Whether a 继续 is on offer now (ADR 0071 §1.4). */
  get resumable(): boolean {
    return this._resumable;
  }

  subscribeResume(): AsyncIterable<ResumeEvent> {
    return this.projector.subscribeResume();
  }

  /**
   * Work out whether a 继续 is on offer, and say so when it changes. On
   * offer while the session is idle, its latest terminal marker is a 中断
   * one (the app exited, or the user pressed Stop), and the journal still
   * holds that run — ended interrupted, begun before the marker — under
   * this session's contract. A later dispatch, a rewind past the marker or
   * a 继续 takes the offer away; chatting with Herta in between does not.
   */
  async refreshResumable(): Promise<void> {
    this.setResumable(await this.computeResumable());
  }

  private async computeResumable(): Promise<boolean> {
    if (this.currentTurn !== null) return false;
    const record = this.driver.getRecord();
    let marker = -1;
    for (let i = record.length - 1; i >= 0; i -= 1) {
      const b = record[i];
      if (
        b?.kind === "system" &&
        (b.role === "done-marker" || b.role === "noop-marker")
      ) {
        marker = i;
        break;
      }
    }
    const block = record[marker];
    if (
      block?.kind !== "system" ||
      block.role !== "done-marker" ||
      block.markerSummary?.state !== "interrupted"
    ) {
      return false;
    }
    let entries: Awaited<ReturnType<typeof readDispatchJournal>>;
    try {
      entries = await readDispatchJournal(
        dispatchJournalPath(this.transcriptDir, this.sessionId),
      );
    } catch {
      return false;
    }
    const run = entries === null ? null : resumableRun(entries);
    // The same contract AND the same workspace: a run continued after a
    // workspace_set would run in the new one with the old one's paths in
    // its closers and journal (review 2026-09-30). A journal that names no
    // workspace is taken as this one's. And the same provider: the runtime
    // continues a run only on the API it began on (ADR 0088 §6), so after a
    // change in Settings or a stand-down a 继续 offered here only recorded
    // its refusal and cost Herta a turn commenting on it (review
    // 2026-12-09). A journal that names no provider ran on DeepSeek, as the
    // runtime reads it.
    return (
      run !== null &&
      run.recordLength !== undefined &&
      run.recordLength <= marker &&
      run.start.contract === this.contract &&
      (run.start.workspaceRoot ?? this.backendWorkspace) ===
        this.backendWorkspace &&
      (run.start.provider ?? "deepseek") === this.backendProviderNow()
    );
  }

  private setResumable(value: boolean): void {
    if (value === this._resumable) return;
    this._resumable = value;
    this.projector.emitResume({ kind: "offer", resumable: value });
  }

  // ───── Undo (ADR 0074) ─────────────────────────────────────────────────

  /** Whether the record's latest turn can be undone — the 撤销 chip. */
  get undoable(): boolean {
    return this._undoable;
  }

  subscribeUndo(): AsyncIterable<UndoEvent> {
    return this.projector.subscribeUndo();
  }

  /** Work out whether the latest turn can be undone, and say so when it
   *  changes. The user's alone: nothing of it enters the record. */
  async refreshUndoable(): Promise<void> {
    const value =
      this.currentTurn === null &&
      this.latestTurnSegments(await this.undoViews()).some(
        (v) => v.writes.length > 0,
      );
    if (value === this._undoable) return;
    this._undoable = value;
    this.projector.emitUndo({ kind: "offer", undoable: value });
  }

  private get undoDir(): string {
    return undoStoreDir(this.transcriptDir, this.sessionId);
  }

  private async undoViews(): Promise<UndoSegmentView[]> {
    return undoSegments(await readUndoIndex(this.undoDir));
  }

  /** Where the latest turn starts: its user block, never a steer (ADR 0063
   *  §1.10) nor talk during a run (ADR 0085) — the cut a rewind makes. -1
   *  with no turn. */
  private latestTurnStart(): number {
    const record = this.driver.getRecord();
    for (let i = record.length - 1; i >= 0; i -= 1) {
      const b = record[i];
      if (b?.kind === "user" && b.steer !== true && b.duringRun !== true)
        return i;
    }
    return -1;
  }

  /** The latest turn's segments still to be undone: begun after its user
   *  block, and neither withdrawn, undone nor dropped. */
  private latestTurnSegments(
    views: readonly UndoSegmentView[],
  ): UndoSegmentView[] {
    const start = this.latestTurnStart();
    if (start === -1) return [];
    return views.filter(
      (v) => v.at > start && !v.withdrawn && !v.undone && !v.dropped,
    );
  }

  /** Segments ⟲ took out since the last send, not yet undone. */
  private static pendingWithdrawn(
    views: readonly UndoSegmentView[],
  ): UndoSegmentView[] {
    return views.filter((v) => v.withdrawn && !v.undone && !v.dropped);
  }

  private async markUndo(
    kind: UndoMark,
    views: readonly UndoSegmentView[],
  ): Promise<void> {
    if (views.length === 0) return;
    const store = await UndoStore.open(this.undoDir);
    await store.mark(
      kind,
      views.map((v) => v.seg),
    );
    await store.close();
  }

  /** A withdrawn turn's edits stay undoable until the next send (the
   *  rewind notice lasts that long); then they go. Called inside the next
   *  turn, so no undo can race it. */
  private async dropWithdrawnEdits(): Promise<void> {
    await this.markUndo(
      "dropped",
      SessionImpl.pendingWithdrawn(await this.undoViews()),
    );
  }

  /**
   * Take a turn's edits back (ADR 0074 §3–§4): harness code, three ways per
   * file — never overwriting one changed since. `latest`: the record's
   * latest turn, from its card; the turn stays in the record, so a `→ 系统`
   * line says what came back and what is still changed — Herta must not
   * believe edits that are gone. `withdrawn`: what ⟲ took out since the
   * last send, from its notice; that turn is no longer in the record, so
   * nothing is written there. Idle-only.
   */
  async undoLastTurnEdits(target: UndoTarget): Promise<UndoTurnEditsResult> {
    if (this.recordHeld || this.undoing) {
      return { ok: false, reason: "turn_in_progress" };
    }
    this.undoing = true;
    let landed: () => void = () => {};
    this.undoSettled = new Promise((resolve) => {
      landed = resolve;
    });
    try {
      const views = await this.undoViews();
      const segs =
        target === "latest"
          ? this.latestTurnSegments(views)
          : SessionImpl.pendingWithdrawn(views);
      if (!segs.some((v) => v.writes.length > 0)) {
        return { ok: false, reason: "nothing_to_undo" };
      }
      const root = this.backendWorkspace;
      const outcome = await restoreUndo(this.undoDir, segs, root);
      await this.markUndo("undone", segs);
      const result = {
        files: outcome.files.map((f) => ({
          path: relative(root, f.path).replaceAll("\\", "/"),
          result: f.result,
        })),
        commands: outcome.commands.paths,
        commandsUnknown: outcome.commands.unknown,
        incomplete: outcome.incomplete,
      };
      if (target === "latest") {
        // The paths came from 板砖's writes: sanitized at construction, the
        // one gate on a system block (the serializer does not clean bodies).
        this.driver.appendSystemBlock(
          sanitizeSystemBlock({
            kind: "system",
            label: "系统",
            body: undoNoteBody(result, this.lang),
            digest: { kind: "undo", ...result },
          }),
        );
        this._record = this.driver.getRecord();
      }
      return { ok: true, ...result };
    } finally {
      try {
        await this.refreshUndoable();
      } finally {
        this.undoing = false;
        landed();
        this.flushServerNotes();
      }
    }
  }

  /** Wait for an undo or a rewind in flight to land (see `undoSettled`,
   *  `rewindSettled`; each refuses while the other runs). Callers check
   *  `undoing || rewinding` first: with neither running, a turn still takes
   *  its slot in the call's own tick. */
  private async idleOpsLanded(): Promise<void> {
    while (this.undoing || this.rewinding) {
      await (this.undoing ? this.undoSettled : this.rewindSettled);
    }
  }

  /**
   * 继续 (ADR 0071 §1.4): continue the interrupted 板砖 run. The turn's user
   * block is `继续` (`Continue`) marked `resume`; the run continues from its
   * journal before Herta speaks, and she comments after it. Never rejects:
   * no key, a turn already running, or no run to continue each answer as a
   * result the renderer can act on.
   */
  async continueInterrupted(): Promise<ContinueInterruptedResult> {
    if (this.deepSeekKey().trim() === "") return { needsKey: true };
    if (this.undoing || this.rewinding) await this.idleOpsLanded();
    if (this.currentTurn !== null) return { unavailable: true };
    // Checked against the journal now, not trusted from the last answer.
    await this.refreshResumable();
    if (!this._resumable || this.currentTurn !== null) {
      return { unavailable: true };
    }
    this.setResumable(false);
    const text = this.lang === "en" ? "Continue" : "继续";
    const herProvider = this.actorProviderNow();
    const turnId = await this.runAsTurn(
      async (signal) => {
        // A send: a withdrawn turn's edits are past undoing now (ADR 0074).
        await this.dropWithdrawnEdits();
        return this.driver.runTurn(text, signal, true, [], { resume: true });
      },
      {
        onFinished: () => {
          this.countHerTurn(herProvider, null);
          this.recordTurnEnd("completed");
        },
        onFailed: (err) => {
          const declined = this.countHerTurn(herProvider, err);
          this.reconcileRecordAfterFailure();
          this.recordTurnEnd(isAbortError(err) ? "interrupted" : "failed");
          return { declined };
        },
        rethrow: false,
      },
    );
    return { turnId };
  }

  /** A dream pass changed the corpus: the next turn re-derives the prefix
   *  once (ADR 0069 §1b). */
  markPrefixStale(): void {
    this.driver.markPrefixStale();
  }

  async submitText(
    text: string,
    opts: {
      readonly stagedImageIds?: readonly string[];
      readonly mentions?: readonly string[];
      readonly picks?: readonly PickedElement[];
    } = {},
  ): Promise<{ readonly turnId: string } | { readonly needsKey: true }> {
    // No DeepSeek key yet (first run, or it was cleared): don't run the turn —
    // signal the renderer to prompt for one. The opening (no LLM call) already
    // streamed fine; once a key is set, the kept message is re-sent.
    if (this.deepSeekKey().trim() === "") {
      return { needsKey: true };
    }
    // Single-turn invariant: only one turn — user submit, opening stream (D3),
    // or resume regenerate (D2) — runs at a time. The renderer locks the
    // composer during a turn, but enforce it here too: D2/D3 added main-process
    // turn entry points fired on open/create that the renderer lock does NOT
    // gate, so a duplicate IPC / renderer-reload race could otherwise run two
    // turns concurrently on the single-threaded driver and corrupt the shared
    // record + persist cursor.
    if (this.undoing || this.rewinding) await this.idleOpsLanded();
    if (this.currentTurn !== null) {
      throw new Error("a turn is already in progress");
    }
    // ADR 0075: the owner has spoken — the reviewer's brake lifts.
    this.overlayResolver.resetReviewBrake();
    // ADR 0044: a front-end that never calls playOpening (the CLI) still gets
    // the contract-fallback note — between turns, before this turn's user
    // block. One-shot no-op everywhere else.
    this.flushContractNote();
    // The provider her turn runs on (ADR 0088 §19), read before it starts:
    // a refusal is counted against it.
    const herProvider = this.actorProviderNow();
    const blocksBefore = this._record.length;
    const turnId = await this.runAsTurn(
      async (signal) => {
        // A send: a withdrawn turn's edits are past undoing now — the rewind
        // notice that offered them is gone (ADR 0074 §4). Inside the turn,
        // so no undo can race it.
        await this.dropWithdrawnEdits();
        // Take the staged pictures BEFORE the driver runs (ADR 0048 §4):
        // their blocks go in right after the user block, so Herta reads the
        // message and what came with it as one thing. `commit` awaits the
        // captions started at stage time — usually long since resolved under
        // the user's typing. Inside the turn, so a failing commit releases
        // the slot like any other failure instead of leaving it taken. A
        // stop does not wait for one: reading a picture can outlast the
        // close, and the message was then in no record and no composer
        // (ADR 0063 amendment 2026-12-28).
        let userAttachments: readonly SystemBlock[] = [];
        if (
          opts.stagedImageIds !== undefined &&
          opts.stagedImageIds.length > 0
        ) {
          userAttachments = await orStopped(
            this.attachments.commitStaged(opts.stagedImageIds),
            signal,
          );
        }
        // The actor sink (BusActorStreamingSink) streams every appended block
        // to record subscribers in canonical order DURING the turn via
        // flushBlocks (called at each append site in the actor turn + @板砖
        // bridge). So submitText no longer emits records post-turn — it only
        // drives turn lifecycle and refreshes the synchronous .record
        // snapshot. The driver persists each new block to JSONL inside
        // runTurn; nothing to re-persist here. See
        // docs/superpowers/specs/2026-06-01-gui-record-stream-ordering-design.md.
        // Only the paths the text still holds (ADR 0072 amendment
        // 2026-10-20): a stale or forged list names nothing.
        const mentions = (opts.mentions ?? []).filter(
          (p) => typeof p === "string" && p.length > 0 && text.includes(p),
        );
        // The same for picked elements (ADR 0083 §4): only lines the text
        // still holds.
        const picks = (opts.picks ?? []).filter(
          (p) =>
            typeof p?.line === "string" &&
            typeof p.element === "string" &&
            typeof p.route === "string" &&
            p.line.length > 0 &&
            text.includes(p.line),
        );
        await this.driver.runTurn(text, signal, true, userAttachments, {
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(picks.length > 0 ? { picks } : {}),
        });
      },
      {
        onFinished: () => {
          this.countHerTurn(herProvider, null);
          this.recordTurnEnd("completed");
        },
        onFailed: (err) => {
          const declined = this.countHerTurn(herProvider, err);
          this.reconcileRecordAfterFailure();
          // Durably record HOW this turn ended, so reopening can tell a
          // deliberate stop from a crash (audit 2026-07-24, 1.6). An
          // interrupt and a provider failure both leave a trailing user
          // block; only a crash leaves no ending at all.
          this.recordTurnEnd(isAbortError(err) ? "interrupted" : "failed");
          // Nothing of this turn is in the record, so its message could not
          // be written: the composer gets it back, pictures and all.
          const unsent = this._record.length === blocksBefore;
          if (unsent) this.attachments.returnStaged(opts.stagedImageIds ?? []);
          return { declined, unsent };
        },
        rethrow: true,
      },
    );
    // Refresh the session title as the conversation evolves (initial title,
    // re-entry, or periodic on a long session). Fire-and-forget — the user
    // already sees Herta's reply; the title fills/updates after.
    this.titler.afterUserTurn();
    // And the composer's suggestion for what they might say next.
    void this.predictNextMessage(turnId);
    return { turnId };
  }

  /**
   * Composer predictions (owner 2026-10-10): after a submitted turn finishes,
   * the driver guesses the Trailblazer's next message and the composer offers
   * it (`predicted`). Fire-and-forget and best-effort: off unless the user's
   * switch is on, dropped when another turn has started by the time it
   * lands, and silent on any failure. Never touches the record.
   */
  private async predictNextMessage(turnId: string): Promise<void> {
    if (!this.composerPredictions()) return;
    this.abortPrediction();
    const ac = new AbortController();
    this.prediction = ac;
    try {
      const text = await this.driver.predictNextUserMessage(ac.signal);
      if (text === null || ac.signal.aborted || this.currentTurn !== null)
        return;
      this.projector.emitTurnLifecycle({ kind: "predicted", turnId, text });
    } catch {
      // An abort, or a failure the driver did not swallow: no suggestion.
    } finally {
      if (this.prediction === ac) this.prediction = null;
    }
  }

  private abortPrediction(): void {
    this.prediction?.abort();
    this.prediction = null;
  }

  /**
   * D2 (resume recovery): regenerate the reply for an orphaned trailing user
   * block (a reply lost to a mid-stream app-close). Runs as a normal turn so
   * the composer locks via turn status, the reply streams, and it persists —
   * but does NOT append a new user block (the orphaned one stays in place, and
   * the GUI sink's seeded cursor keeps it from being re-streamed/re-persisted).
   * No-op when the session does not end on a user block.
   *
   * Fire-and-forget (the open handler calls it `void`): a failure emits a
   * `failed` lifecycle and is swallowed rather than rethrown — the orphan stays
   * on disk and regenerates again on the next resume.
   */
  /**
   * Persist how a turn ended and remember it in-process. Best-effort: a
   * failure here must never fail an otherwise-good turn — the cost of a
   * missing marker is one spurious regenerate on the next open, which is the
   * pre-fix behaviour, not a regression.
   */
  private recordTurnEnd(outcome: "completed" | "interrupted" | "failed"): void {
    const entry = {
      outcome,
      atBlockCount: this.driver.getRecord().length,
    } as const;
    this.lastTurnEnd = entry;
    try {
      this.persister.appendTurnEnd?.(outcome, new Date().toISOString());
    } catch {
      // Disk trouble: the in-memory value still guards this process.
    }
  }

  async regenerateLastReplyIfOrphaned(): Promise<void> {
    // The last message with nothing after it but the pictures sent with it
    // (the driver's own test, so the two agree on what is popped).
    const orphan = orphanedUserTurn(this.driver.getRecord());
    if (orphan === null) return;
    // Talk during a run is not a message to re-run as a turn (ADR 0085): it
    // fell inside a run whose own ending decides what reopening does.
    if (orphan.block.duringRun === true) return;
    // A trailing user block is NOT proof of a crash (audit 2026-07-24, 1.6).
    // An interrupted turn — and a provider-failed one — leaves a byte-identical
    // file: the user block is flushed at the actor loop's head and persisted
    // before the abort throws. Reading the shape alone meant that opening a
    // session silently RE-RAN a turn the user had deliberately killed: an
    // unrequested API call, and, when the text carried `@板砖`, a coding
    // dispatch that mutates the repo. Regenerate ONLY when the turn left no
    // recorded ending at all — a true mid-stream app-close.
    if (this.lastTurnEnd !== undefined) return;
    // Single-turn invariant (see submitText): a re-entrant CMD.open must not
    // start a second regenerate while one is in flight.
    if (this.currentTurn !== null) return;
    const herProvider = this.actorProviderNow();
    await this.runAsTurn((signal) => this.driver.regenerateLastReply(signal), {
      onFinished: () => {
        this.countHerTurn(herProvider, null);
      },
      // The SAME reconciliation submitText does, not the old unconditional
      // reseed (audit 2026-08-05, S9). regenerateLastReply POPS the orphan
      // user block and `runTurn` re-appends it only in the actor's LOCAL
      // record; on a non-abort provider throw the driver adopts the
      // partial record only for ActorTurnAbortedError, so `this.record`
      // sits at N-1 while disk and the screen hold N. Seeding the cursor
      // to N-1 left that split standing, which cost two things:
      //   - the orphan message the user is looking at was permanently
      //     absent from Herta's context (a D7 divergence), and
      //   - `rewindLastUserTurn` derives its index from the DRIVER record
      //     and truncates positionally, so the next rewind silently
      //     deleted an EXTRA user message — one not reported in
      //     `withdrawn` and not returned as `userText`, i.e. unrecoverable.
      // Reachable via a crash-left orphan plus a non-retryable HTTP
      // failure (a 402, say).
      //
      // `recordTurnEnd` only for a Stop: leaving `lastTurnEnd` undefined is
      // what makes the orphan retry on the next open, the documented intent
      // of this recovery path for a provider failure. A Stop is the user
      // refusing this very call, so it ends the turn as a submitted one's
      // Stop does; unrecorded, every later open ran it again (review
      // 2026-12-09). A provider's refusal ends it too: it is never retried
      // as it was (ADR 0088 §18), and it is counted and told like any other
      // (2026-12-16).
      onFailed: (err) => {
        const declined = this.countHerTurn(herProvider, err);
        this.reconcileRecordAfterFailure();
        if (isAbortError(err)) this.recordTurnEnd("interrupted");
        else if (declined !== undefined) this.recordTurnEnd("failed");
        return { declined };
      },
      // Not rethrown — background recovery must not crash the open handler;
      // the orphan persists and retries on the next resume.
      rethrow: false,
    });
  }

  /**
   * D3 (streaming opening): stream a NEW session's deferred opening seed in via
   * the actor sink so it arrives like a reply (read-along pace) rather than
   * appearing instantly. Runs as a turn (lifecycle started/finished) so the
   * composer locks while it streams — no user turn can race the seed commit. The
   * seed is already on disk (persisted at create); this streams + commits it to
   * the in-memory record and settles the render surface. No-op (one-shot) when
   * there is no deferred seed: resumed sessions, or new sessions with no opening.
   *
   * Fire-and-forget (the create handler calls it `void`): a failure emits a
   * `failed` lifecycle and is swallowed — the seed stays on disk and shows as
   * instant history on the next resume.
   */
  async playOpening(): Promise<void> {
    const block = this.pendingOpening;
    if (block === null) {
      // No seed to stream (resumed session, or a new one without an opening)
      // — but a deferred contract note still wants the record (ADR 0044).
      this.flushContractNote();
      this.flushServerNotes();
      return;
    }
    // Single-turn invariant (see submitText): don't stream the opening over an
    // in-flight turn. In practice currentTurn is null here (playOpening fires on
    // create before any turn), so this is a defensive backstop.
    if (this.currentTurn !== null) return;
    this.pendingOpening = null; // one-shot
    // Interrupt-as-SKIP (audit 2026-07-10; supersedes the deliberate
    // non-interruptibility): the composer shows a STOP button during the
    // opening, and interrupt() reported ok while doing nothing — a dead
    // affordance. The turn's abort signal threads into driver.playOpening,
    // where a stop click cuts the lead beat and flushes the remaining seed
    // text in ONE delta (fast-forward, never truncate — the seed still
    // commits verbatim and stays durable).
    //
    // The voice cue fires via onStreamStart — AFTER the lead beat, the
    // instant the text begins streaming — so the opening's voice and its
    // text reveal land together. No clipId → no cue (opening without a voice
    // file); a skip BEFORE stream start also suppresses the cue.
    //
    // With the real-time voice on (ADR 0042 amendment 2026-09-08) the
    // opening is spoken by the synthesizer like a reply — one voice for
    // everything she says — so no clip is cued and the sink paces the
    // reveal by its audio instead of the clip's cadence. Decided ONCE here
    // and handed to both sides, so the clip and the synthesized line can
    // never both play.
    const voiced = this.sink.voiceAvailable();
    await this.runAsTurn(
      (signal) =>
        this.driver.playOpening(
          block,
          this.openingLeadMs,
          () => this.voice.onOpeningStreamStart(voiced),
          voiced ? undefined : this.voice.openingBaseMs,
          signal,
          voiced,
        ),
      // Not rethrown — fire-and-forget; the seed is durable on disk and shows
      // as instant history on the next resume.
      { rethrow: false },
    );
    // After the opening settles (success, skip, or failure — the seed is
    // durable either way): the contract-fallback note follows it into the
    // record, so the user reads the opening first and the notice second.
    this.flushContractNote();
    this.flushServerNotes();
  }

  async interrupt(opts?: {
    readonly turnId?: string;
  }): Promise<{ readonly ok: boolean }> {
    if (this.currentTurn === null) return { ok: false };
    if (opts?.turnId !== undefined && opts.turnId !== this.currentTurn.turnId) {
      return { ok: false };
    }
    // Silence her AT the stop click, not when the turn finishes unwinding
    // (ADR 0042): the abort reaches the primary controller through the
    // actor's flush arming, but an in-turn beat's audio has no such path,
    // and a voice that keeps talking after "stop" reads as a hang. Mirrors
    // the renderer cutting clip playback on the same click. `interrupt`:
    // the primary's TEXT is the actor's (cancel or flush, on the abort
    // below) — landing it here flashed a held candidate (2026-09-10).
    this.sink.settleVoice({ interrupt: true });
    this.currentTurn.abortController.abort(
      new DOMException("Interrupted by session.interrupt()", "AbortError"),
    );
    return { ok: true };
  }

  /**
   * A message while 板砖 works (ADR 0063). Accepted only while the backend
   * loop is running — the one phase with a sampling boundary to deliver
   * to. Acceptance is two things in one order: the channel holds the text
   * for the loop's next head, and the bus carries `user.steer`, which the
   * bridge projects into the shared record as a user block (Herta sees it,
   * D7) and stages as a beat. Anything else — idle, Herta's own speech,
   * the commentary after the run, a turn already stopped whose loop has not
   * seen it yet — answers `queued`, records nothing, and leaves the caller
   * holding the text for the next turn.
   */
  async steerText(
    text: string,
    picks?: readonly PickedElement[],
  ): Promise<SteerTextResult> {
    const trimmed = text.trim();
    if (
      trimmed.length === 0 ||
      this.currentTurn === null ||
      this.currentTurn.abortController.signal.aborted ||
      !this.backendRunning
    ) {
      return { queued: true };
    }
    this.steer.push(trimmed);
    // Picked elements whose lines the steer still holds (ADR 0083 §4).
    const held = (picks ?? []).filter(
      (p) =>
        typeof p?.line === "string" &&
        typeof p.element === "string" &&
        typeof p.route === "string" &&
        p.line.length > 0 &&
        trimmed.includes(p.line),
    );
    this.bus.publish({
      type: "user.steer",
      layer: "actor",
      id: randomUUID(),
      text: trimmed,
      ...(held.length > 0 ? { picks: held } : {}),
    });
    return { accepted: this.currentTurn.turnId };
  }

  /**
   * A message to Herta while 板砖 works (ADR 0085 step 3). The same window
   * as a steer — a backend run working — and the same route into the record:
   * the bus carries `user.talk`, and the bridge, the record's one writer
   * while a run works, records it as talk and has her answer it. It never
   * reaches 板砖. Outside a run, or once the turn is stopped: `queued`,
   * nothing recorded.
   */
  async talkText(
    text: string,
    opts: {
      readonly mentions?: readonly string[];
      readonly picks?: readonly PickedElement[];
    } = {},
  ): Promise<TalkTextResult> {
    const trimmed = text.trim();
    if (
      trimmed.length === 0 ||
      this.currentTurn === null ||
      this.currentTurn.abortController.signal.aborted ||
      !this.backendRunning
    ) {
      return { queued: true };
    }
    // Only the paths and picked lines the text still holds, as a message's.
    const mentions = (opts.mentions ?? []).filter(
      (p) => typeof p === "string" && p.length > 0 && trimmed.includes(p),
    );
    const picks = (opts.picks ?? []).filter(
      (p) =>
        typeof p?.line === "string" &&
        typeof p.element === "string" &&
        typeof p.route === "string" &&
        p.line.length > 0 &&
        trimmed.includes(p.line),
    );
    this.bus.publish({
      type: "user.talk",
      layer: "actor",
      id: randomUUID(),
      text: trimmed,
      ...(mentions.length > 0 ? { mentions } : {}),
      ...(picks.length > 0 ? { picks } : {}),
    });
    return { accepted: this.currentTurn.turnId };
  }

  /**
   * Rewind the latest 开拓者 turn (record-only, idle-only). Withdraws the last
   * user block and everything after it from the in-memory record + the persisted
   * JSONL (via the driver), resets the sink's canonical-diff cursor so the next
   * turn streams from the new tail, clears a now-stale title if the session
   * emptied, broadcasts a `reset` RecordEvent so subscribers adopt the shorter
   * record, and returns the withdrawn user text (+ whether the span edited files,
   * which are NOT reverted). See the 2026-06-21-rewind-last-turn spec.
   */
  async rewindLastTurn(): Promise<RewindResult> {
    // D-Idle-only: never rewind across an in-flight turn (mirrors submitText's
    // single-turn invariant). The button is also hidden client-side while busy,
    // but enforce it here so an IPC race can't truncate mid-stream.
    if (this.recordHeld || this.undoing) {
      return { ok: false, reason: "turn_in_progress" };
    }
    // Held to the end (see `rewinding`): the guard above was checked once, at
    // entry, and the awaits below let a send, an undo or a note in between —
    // an append after the cut but before the cursor's reseed sat in memory,
    // never saved or shown (review 2026-12-09). The renderer's own lock does
    // not stop an IPC race or a launcher's note.
    this.rewinding = true;
    let landed: () => void = () => {};
    this.rewindSettled = new Promise((resolve) => {
      landed = resolve;
    });
    try {
      return await this.rewindHeld();
    } finally {
      this.rewinding = false;
      landed();
      // What arrived meanwhile lands now, after the cut.
      this.flushServerNotes();
      this.flushProviderNotes();
    }
  }

  /** `rewindLastTurn`'s work, run while the rewind holds the record. */
  private async rewindHeld(): Promise<RewindResult> {
    // The composer's suggestion is for the exchange this withdraws. One in
    // flight is stopped here, before the first await: a rewind is allowed
    // exactly while it runs, and it used to land after the cut (review
    // 2026-11-10, second pass). The renderer drops one already shown.
    this.abortPrediction();
    // The turn's edits, read before the cut moves the turn's start (ADR
    // 0074 §4): they leave the record with it, and stay undoable from the
    // rewind notice until the next send.
    const views = await this.undoViews();
    const turnSegments = this.latestTurnSegments(views);
    const result = this.driver.rewindLastUserTurn();
    if (result === null) {
      return { ok: false, reason: "no_user_turn" };
    }
    await this.markUndo("withdrawn", turnSegments);
    const undoable = [
      ...SessionImpl.pendingWithdrawn(views),
      ...turnSegments,
    ].some((v) => v.writes.length > 0);
    this._record = this.driver.getRecord();
    // Reset the sink's canonical-diff cursor to the new (shorter) length: the
    // record just shrank, so the next turn's flushBlocks must emit from there,
    // not from the pre-rewind count (which would skip the next turn's blocks).
    // Passing the truncated record re-seeds the sink's resync mirror too.
    this.sink.seedEmittedCount(this._record.length, this._record);
    // Title generation fires at turn end and runs while the session is idle
    // — exactly when this method is allowed — so an in-flight generation may
    // be titling the window this rewind is about to withdraw. The titler
    // fences it out, clears a title whose exchange is gone, and prunes the
    // topic anchors beyond the truncation (see SessionTitler.onRewind); the
    // guard on currentTurn above cannot catch any of that.
    this.titler.onRewind(
      this._record.length,
      this._record.some((b) => b.kind === "user"),
    );
    // Broadcast the truncated record so every subscriber replaces its mirror
    // — windowed like every full-record payload (long sessions, 2026-07-12) —
    // and the pruned topic history with it. The topics ride along because this
    // is the only event that shrinks the record, and the renderer cannot work
    // the pruning out for itself: a topic anchored in surviving history but
    // BORN in the withdrawn turn looks alive from there (user 2026-07-30).
    const tail = recordTail(this.shownRecord);
    this.projector.emitRecord({
      kind: "reset",
      record: tail.record,
      start: tail.start,
      topics: this.titler.topics,
    });
    // Stored-attachment GC last: the record is already truncated and
    // broadcast, and a failed unlink must not fail the rewind (best-effort,
    // like the ✕). See the method for the D-Record-only amendment. The
    // withdrawn PICTURES come back as staged entries instead of being
    // deleted (owner 2026-08-27) — they ride the restored draft.
    const images = await this.attachments.cleanUpWithdrawn(
      result.withdrawn,
      this._record,
    );
    // A withdrawn dispatch's journal goes with it, so the run is never
    // sealed or continued (ADR 0071 §1.1). Best effort, like the GC above.
    await dropWithdrawnJournal(
      dispatchJournalPath(this.transcriptDir, this.sessionId),
      this._record.length,
    ).catch(() => undefined);
    // Rewinding past a 中断 marker takes the offer away; rewinding a 继续
    // turn can bring it back.
    await this.refreshResumable();
    // The turn now latest may have edits of its own to offer (ADR 0074).
    await this.refreshUndoable();
    return {
      ok: true,
      userText: result.userText,
      editedFiles: spanEditsLeft(result.withdrawn),
      ...(images.length > 0 ? { images } : {}),
      undoable,
    };
  }

  /**
   * Renderer-requested record heal after a record-channel overflow drop
   * (defense in depth — chat-scale streams never fill the 1000-deep queue).
   * Delegates to the sink, which re-emits its live mirror as a `reset`
   * through the record stream: same channel as block events, so FIFO
   * ordering makes the heal race-free even mid-turn (an out-of-band
   * snapshot could duplicate still-queued blocks, and `_record` is stale
   * mid-turn). Synchronous and side-effect-free beyond the one event.
   */
  resyncRecord(): void {
    this.sink.resyncRecord();
  }

  /**
   * Re-align the THREE copies of the record after a failed turn: the DRIVER's
   * in-memory record, the SINK's flushed mirror (what streamed + what is on
   * disk), and `this._record` (what the snapshot serves).
   *
   * On a PLAIN provider throw the driver keeps its pre-turn record — only
   * aborts adopt the partial one — while the sink's cursor sits at the failed
   * turn's high-water mark. Left split, the next turn's user block lands BELOW
   * the cursor: never streamed, never persisted, visually vanishing when
   * `finished` clears the optimistic echo, while disk keeps the failed turn's
   * text in its place (audit 2026-07-10, finding 10).
   *
   * Worse, `rewindLastTurn` derives its index from the DRIVER's record but
   * truncates the DISK file, so a stale split aims it a whole turn too early —
   * clicking rewind on a failed message withdrew the PREVIOUS exchange and
   * destroyed the failed message with it (audit 2026-07-24, H1).
   *
   * Adopt UP, not down: the flushed record is what the user sees and what disk
   * holds, so it is the authority. Adopting it also restores D7 — otherwise
   * Herta's next prompt could not see the message the user is still looking
   * at. (Resetting the renderer DOWN would hide a message disk keeps, so it
   * would reappear on the next open.)
   *
   * EXTRACTED 2026-08-06 (audit S9): this reconciliation lived inline in
   * `submitText` while `regenerateLastReplyIfOrphaned` still did the original
   * unconditional `seedEmittedCount`. Both run a full turn through the same
   * driver/sink pair and both can fail the same ways, so the divergence was
   * only ever an oversight — see the call site there for what it cost.
   */
  private reconcileRecordAfterFailure(): void {
    const driverRecord = this.driver.getRecord();
    const flushed = this.sink.flushedRecord();
    if (flushed !== null && flushed.length > driverRecord.length) {
      // Cursor and mirror already sit at `flushed.length`, so the invariant
      // holds without a reseed and the next turn's block appends cleanly.
      this.driver.loadRecord(flushed);
      this._record = flushed;
    } else if (flushed !== null && flushed.length < driverRecord.length) {
      // The DRIVER is ahead — the mirror image of the case above, and the one
      // the length-comparison `else` used to swallow (audit 2026-07-24, 1.7).
      // Reachable when an interrupt lands BEFORE the turn's first flush: the
      // router/recap phase runs ~1s at the head of every turn,
      // `classifyIntent` swallows the abort, and the loop head then throws a
      // record-carrying abort BEFORE `flushBlocks` — so the driver adopts a
      // record longer than anything ever streamed. Seeding the cursor to that
      // length declared blocks emitted that never were: the user's message was
      // never written to JSONL, no later flush could persist it, and the
      // renderer dropped its optimistic echo on `failed` with no notice
      // (interrupts set turnFailed:false). The typed message vanished from the
      // screen AND from disk while living on in memory.
      //
      // Flush the missing tail instead: it streams and persists the blocks for
      // real, which is what the cursor was about to claim had happened.
      this.sink.flushBlocks(driverRecord);
      this._record = driverRecord;
    } else {
      // Equal lengths, or the mirror is untrustworthy (`flushedRecord()`
      // refuses to answer when its invariant is broken — a correct
      // conservatism we must not read as "nothing was flushed"). Keep the
      // original cursor reseed (audit 2026-07-10, finding 10) so the next
      // turn's user block cannot land below a stale high-water mark.
      this.sink.seedEmittedCount(driverRecord.length, driverRecord);
      this._record = driverRecord;
    }
  }

  /** Automatic review (ADR 0075) for the CURRENT effective workspace —
   *  read through the resolver's policy so the card and the menu agree. */
  async getAutoReview(): Promise<AutoReviewState> {
    return {
      on: this.overlayResolver.autoReviewOn,
      explicit: this.workspacePermissions.autoReview(),
      isDefaultWorkspace: this.backendWorkspaceIsDefault,
    };
  }

  /** The owner's choice for the CURRENT workspace, in the file no command
   *  may write; null clears it back to the default. */
  async setAutoReview(on: boolean | null): Promise<AutoReviewState> {
    this.workspacePermissions.setAutoReview(on);
    return this.getAutoReview();
  }

  async workspaceMemory(): Promise<WorkspaceMemory> {
    const ownFolder = this.backendWorkspaceIsDefault;
    // A project that cannot be reached (a drive unplugged) is not one with
    // nothing saved. The session's own folder is there from its first run on.
    if (!ownFolder) await stat(this.backendWorkspace);
    return readWorkspaceMemory(this.memory(), {
      sessionId: this.sessionId,
      lang: this.lang,
      ownFolder,
    });
  }

  async forgetWorkspaceFact(key: string): Promise<void> {
    await this.memory().remove((fact) => factKey(fact) === key);
  }

  async resolveApproval(opts: ResolveApprovalOpts): Promise<ApprovalResult> {
    return this.overlayResolver.resolveExternal({
      requestId: opts.requestId,
      decision: opts.decision,
      persistence: opts.persistence,
    });
  }

  /** The launcher's entries with their state (ADR 0083 §5). */
  listServers(): Promise<ServerListing> {
    return this.devServers.listServers();
  }

  /** Start an entry from the new-tab page: classified like 板砖's run,
   *  an ask answered by the Trailblazer's own click (ADR 0083 §5). */
  startServer(
    name: string,
    opts: { readonly confirmed?: string } = {},
  ): Promise<StartServerResult> {
    return this.devServers.startServer(name, opts);
  }

  stopServer(name: string): Promise<{ readonly ok: boolean }> {
    return this.devServers.stopServer(name);
  }

  /**
   * Set the effective backend (板砖) workspace. Mutates the shared wsHolder
   * (so the runtimeFactory picks it up on its next dispatch), persists a
   * `workspace_set` line, and broadcasts a WorkspaceEvent. TRUSTS its caller —
   * validation happens at the GUI/CLI boundary in later tasks.
   *
   * Idle-only (audit 2026-07-10, finding 13): `driver.appendSystemNote`'s
   * contract is "only called between turns" — mid-turn it drops the note and
   * can rewind the sink cursor (duplicate JSONL lines + duplicate bubbles).
   * Mirrors rewindLastTurn's guard; the DeviceCard menu is clickable mid-turn,
   * so enforce it here rather than trusting the renderer.
   */
  async setWorkspace(workspace: string): Promise<WorkspaceSetResult> {
    if (this.recordHeld) {
      return { ok: false, reason: "turn_in_progress" };
    }
    // Attachments follow the session, not the folder (owner 2026-08-10). The
    // record cites workspace-RELATIVE paths, so leaving the files behind would
    // silently break every document already handed over — and would make
    // removeAttachment unlink from a root the file was never in.
    const fromRoot = this.wsHolder.current;
    await migrateAttachments({
      fromRoot,
      toRoot: workspace,
      sessionId: this.sessionId,
    });
    // Guard re-check on the far side of the await (review 2026-08-10): the
    // migration can be a multi-megabyte copy, and a turn starting during it
    // would make the appendSystemNote below a MID-turn write and hand the
    // in-flight dispatch a half-switched holder. Refuse — and move the files
    // BACK first, because a refusal that leaves them under the new root while
    // the holder stays old would break every citation in the record.
    if (this.recordHeld) {
      await migrateAttachments({
        fromRoot: workspace,
        toRoot: fromRoot,
        sessionId: this.sessionId,
      });
      return { ok: false, reason: "turn_in_progress" };
    }
    this.wsHolder.current = workspace;
    this.wsIsDefault = false;
    // The git tools follow the workspace (ADR 0067) — one cache miss, once.
    this.onWorkspaceChanged?.();
    this.persister.appendWorkspaceSet(workspace, new Date().toISOString());
    this.projector.emitWorkspace({
      kind: "workspace",
      workspace,
      isDefault: false,
    });
    void this.refreshRepo();
    // Out-of-turn → 系统 note so the workspace change is visible, persisted,
    // and resumable in the canonical TerminalRecord.
    this.driver.appendSystemNote("系统", `workspace → ${workspace}`);
    this._record = this.driver.getRecord();
    return { ok: true };
  }

  /** Ingest documents the 开拓者 handed over (ADR 0033) — see
   *  SessionAttachments.attachFiles. */
  async attachFiles(
    paths: readonly string[],
    onProgress?: (progress: AttachProgress) => void,
  ): Promise<AttachResult> {
    const result = await this.attachments.attachFiles(paths, onProgress);
    // The first readable document mounts `digest_document` for the next
    // brief (ADR 0067); later ones find it already there.
    if (result.ok && result.files.some((f) => f.unreadable === undefined)) {
      this.onDocumentAttached?.();
    }
    return result;
  }

  /** Blocks of files whose read began before this session was closed and
   *  opened again (ADR 0033 amendment 2026-12-29): the host hands them
   *  over. */
  takeAttached(blocks: readonly SystemBlock[]): LateLanding {
    const landed = this.attachments.append(blocks);
    const readable = blocks.some(
      ({ digest: d }) => d?.kind === "attachment" && d.unreadable === undefined,
    );
    if (landed === "landed" && readable) this.onDocumentAttached?.();
    return landed;
  }

  /** Take back an attached document (ADR 0033, owner 2026-08-10) — see
   *  SessionAttachments.removeAttachment. */
  removeAttachment(path: string): Promise<RemoveAttachmentResult> {
    return this.attachments.removeAttachment(path);
  }

  /**
   * Restore the managed-sandbox default backend workspace
   * (`~/.herta/workspaces/<sessionId>`). Persists it as a `workspace_set`
   * line and broadcasts a WorkspaceEvent flagged `isDefault: true`.
   * Idle-only, same guard and rationale as setWorkspace (finding 13).
   */
  async resetWorkspace(): Promise<WorkspaceSetResult> {
    if (this.recordHeld) {
      return { ok: false, reason: "turn_in_progress" };
    }
    const def = defaultWorkspaceFor(homedir(), this.sessionId);
    // Same reason as setWorkspace: the documents belong to the conversation.
    const resetFrom = this.wsHolder.current;
    await migrateAttachments({
      fromRoot: resetFrom,
      toRoot: def,
      sessionId: this.sessionId,
    });
    // Same far-side re-check as setWorkspace (review 2026-08-10) — and the
    // same move-back on refusal, so the citations keep resolving.
    if (this.recordHeld) {
      await migrateAttachments({
        fromRoot: def,
        toRoot: resetFrom,
        sessionId: this.sessionId,
      });
      return { ok: false, reason: "turn_in_progress" };
    }
    this.wsHolder.current = def;
    this.wsIsDefault = true;
    this.onWorkspaceChanged?.();
    this.persister.appendWorkspaceSet(def, new Date().toISOString());
    this.projector.emitWorkspace({
      kind: "workspace",
      workspace: def,
      isDefault: true,
    });
    void this.refreshRepo();
    // Out-of-turn → 系统 note (mirrors setWorkspace) so the reset is visible,
    // persisted, and resumable in the canonical TerminalRecord.
    this.driver.appendSystemNote("系统", `workspace → ${def}`);
    this._record = this.driver.getRecord();
    return { ok: true };
  }

  subscribeRecord(): AsyncIterable<RecordEvent> {
    return this.projector.subscribeRecord();
  }

  subscribeOverlay(): AsyncIterable<OverlayEvent> {
    return this.projector.subscribeOverlay();
  }

  subscribeAgentEvents(): AsyncIterable<SessionAgentEvent> {
    return this.projector.subscribeAgentEvents();
  }

  subscribeTurnLifecycle(): AsyncIterable<TurnLifecycleEvent> {
    return this.projector.subscribeTurnLifecycle();
  }

  subscribeSpeech(): AsyncIterable<SpeechControlEvent> {
    return this.projector.subscribeSpeech();
  }

  subscribeTitle(): AsyncIterable<TitleEvent> {
    return this.projector.subscribeTitle();
  }

  subscribeWorkspace(): AsyncIterable<WorkspaceEvent> {
    return this.projector.subscribeWorkspace();
  }

  get repo(): RepoContextSnapshot | null {
    return this.repository.repo;
  }

  subscribeRepo(): AsyncIterable<RepoEvent> {
    return this.projector.subscribeRepo();
  }

  /** Probe the workspace's repository and emit the answer (ADR 0058): one
   *  probe at a time (session-repo.ts). */
  refreshRepo(): Promise<void> {
    return this.repository.refreshRepo();
  }

  /** One commit, for the viewer's commit tab (ADR 0059). */
  describeCommit(
    ref: string,
  ): Promise<CommitDescription | null | GitReadTimeout> {
    return this.repository.describeCommit(ref);
  }

  /** One path's working-tree change, for the diff tab (ADR 0059 §5). */
  describeWorkingDiff(
    path: string,
  ): Promise<WorkingDiff | null | GitReadTimeout> {
    return this.repository.describeWorkingDiff(path);
  }

  /** A page of history, for the log tab (ADR 0059 §6). */
  describeLog(opts: LogQuery): Promise<LogPage | null | GitReadTimeout> {
    return this.repository.describeLog(opts);
  }

  /** The branches, for the log tab's picker (ADR 0059 §6). */
  describeBranches(): Promise<BranchList | null | GitReadTimeout> {
    return this.repository.describeBranches();
  }

  subscribeVoice(): AsyncIterable<VoiceCueEvent> {
    return this.projector.subscribeVoice();
  }

  /**
   * Test seam: resolves once the in-flight title generation settles (no-op
   * when none ran). Production never awaits this — title generation is
   * fire-and-forget so it cannot delay a turn.
   */
  async whenTitleSettled(): Promise<void> {
    await this.titler.whenSettled();
  }

  async close(opts: { readonly keepUnsent?: boolean } = {}): Promise<void> {
    this.closed = true;
    // A document being read goes on when another session was opened, and
    // stops with a session closed for good (ADR 0033 amendment 2026-12-29).
    const reads =
      opts.keepUnsent === true ? null : this.attachments.stopReads();
    // The repository watcher first: nothing below should be able to start
    // a probe against a session that is going away.
    this.repository.stopRepoTracking();
    // Capture BEFORE interrupt: the turn's finally clears currentTurn.
    const inFlight = this.currentTurn?.settled ?? null;
    // An undo or a rewind in flight is not a turn, and the wait below missed
    // it (review 2026-12-09): the delete that follows close() then raced its
    // writes — the undo's mark recreated the undo directory, its `→ 系统`
    // line recreated `<id>.jsonl` with no header, its restore wrote files
    // back into the managed workspace being removed. Captured here too.
    const idleOp = this.undoing || this.rewinding ? this.idleOpsLanded() : null;
    // Cancel any in-flight turn first. interrupt() is a no-op when
    // currentTurn is null, so this is always safe to call.
    await this.interrupt();
    // Abort any in-flight title generation so a slow flash call can't outlive
    // the session — and the composer's prediction with it.
    this.titler.dispose();
    this.abortPrediction();

    // Await the interrupted turn's REAL settlement (audit 2026-07-10,
    // finding 14): one setImmediate was not enough — a still-unwinding turn
    // (the bridge's done-marker append, the driver's persist) could land
    // appends after teardown, and deleteSession's rmSync then raced them:
    // a post-delete append recreated `<id>.jsonl` with no header, an
    // unlistable zombie that half-undid the delete. Bounded so a
    // pathologically hung turn can never wedge app quit (the before-quit
    // session-flush hold awaits close()).
    if (inFlight !== null || idleOp !== null) {
      let timer: NodeJS.Timeout | undefined;
      const cap = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CLOSE_SETTLE_CAP_MS);
      });
      try {
        // One cap for both: a turn and an undo never run at once.
        await Promise.race([Promise.all([inFlight, idleOp]), cap]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }

    await reads;

    // Pictures still sitting in the composer: deleted with a session closed
    // for good, left with the host when another session was opened (ADR 0048
    // §4 and its amendment 2026-12-28).
    await this.attachments.closeStaged(opts.keepUnsent === true);

    // Give the turn loop one event-loop tick to observe the AbortSignal and
    // emit turn.failed before we close the projector (which would close all
    // subscriber queues, potentially losing the failed event).
    await new Promise<void>((resolve) => setImmediate(resolve));

    this.projector.close();
    // V2RecordPersister has no explicit close — it appends synchronously.
  }

  // ── Async factory ─────────────────────────────────────────────────────────

  /**
   * Asynchronously construct a `SessionImpl`. Performs disk reads (static
   * prefix, meta-think corpus, supervisor reference) and returns a fully
   * wired session.
   *
   * The `deps` seam is test-only — production code passes `undefined`.
   * Tests construct `SessionImpl.create(...)` directly (bypassing
   * `createSessionHost`) to inject stub providers.
   */
  static async create(opts: {
    sessionId: string;
    workspaceRoot: string;
    /** The EFFECTIVE backend (板砖) workspace — the cwd the coding backend
     *  uses. Distinct from workspaceRoot (the record-store anchor). */
    effectiveWorkspace: string;
    /** Whether `effectiveWorkspace` is the managed-sandbox default (true)
     *  vs. an explicit caller override (false). */
    isDefaultWorkspace: boolean;
    config: AppServerConfig;
    persister: V2RecordPersister;
    initialRecord?: TerminalRecord;
    /** How the loaded session's last turn ended, when the file recorded it.
     *  Absent = the turn left no ending, i.e. a true mid-stream crash — the
     *  only case resume-recovery may regenerate (audit 2026-07-24, 1.6). */
    lastTurnEnd?: LastTurnEnd;
    deps?: SessionInternalDeps;
    /** Live DeepSeek key getter (from the host's mutable holder) so a key set
     *  in Settings / onboarding takes effect on the next turn. Falls back to the
     *  static config key when omitted (tests). */
    deepSeekKey?: () => string;
    /** Live getter for the other providers' keys (ADR 0088), from the host's
     *  holder, so a key set in Settings reaches 板砖's next dispatch. Falls
     *  back to the config's keys when omitted (tests, the CLI). */
    providerKeys?: () => OtherProviderKeys;
    /** Live getter for the user's PDF-picture transcription switch (from the
     *  host's holder, 2026-10-01). Absent = on (tests, the CLI). */
    transcribePdfPictures?: () => boolean;
    /** The host's keeping of unsent pictures (ADR 0048 amendment
     *  2026-12-28). Absent = they go when the session closes. */
    unsentPictures?: UnsentPictures;
    /** The host's reads in flight, and where what they bring goes once this
     *  session object is closed (ADR 0033 amendment 2026-12-29). Absent = a
     *  read ends with the object (tests, the CLI). */
    attachReads?: AttachReads;
    landAttached?: (
      sessionId: string,
      blocks: readonly SystemBlock[],
    ) => Promise<LateLanding>;
    /** Live getter for the composer-prediction switch (from the host's
     *  holder, 2026-10-10). Absent = off: a host that offers no switch
     *  (tests, the CLI) makes no prediction calls. */
    composerPredictions?: () => boolean;
    /** The session's browser page (ADR 0083), from the host's provider.
     *  Absent = no page steps (tests, the CLI). */
    browser?: BrowserHost | null;
    /** The session's dev servers (ADR 0083 §5), from the host's provider.
     *  Absent = no dev_server (tests, the CLI). */
    servers?: ServerHost | null;
    /** Live getter for the models and 板砖's effort (from the host's holder,
     *  ADR 0081). Absent = the config's, fixed (tests). */
    models?: () => SessionModels;
    /** Interaction language (slice 4): threaded into every language-
     *  parameterized constructor below (static prefix, seeds, opening,
     *  meta-think, hints, recap, title) and into the V2ActorDriver. The
     *  caller resolves it per session activation. Default "zh" —
     *  byte-identical to pre-slice-4 behavior. */
    lang?: PromptLang;
  }): Promise<SessionImpl> {
    const { sessionId, workspaceRoot, config, persister } = opts;
    const lang: PromptLang = opts.lang ?? "zh";
    const initialRecord = opts.initialRecord ?? [];
    const deps = opts.deps ?? {};

    // The effective backend workspace lives in ONE mutable holder shared
    // between the runtimeFactory closure (read fresh per dispatch) and the
    // SessionImpl instance, so a future setWorkspace mutates both at once.
    const wsHolder = { current: opts.effectiveWorkspace };

    // Live key: prefer the host-provided getter (updated when the user sets the
    // key in Settings / onboarding) so a new key takes effect on the next turn
    // without a restart; fall back to the static config key (tests).
    const deepSeekKey: () => string =
      opts.deepSeekKey ?? (() => config.providers.deepseekApiKey);
    const apiKey: ApiKey = deepSeekKey;
    const providerKeys: () => OtherProviderKeys =
      opts.providerKeys ??
      (() => ({
        ...(config.providers.anthropicApiKey !== undefined
          ? { anthropic: config.providers.anthropicApiKey }
          : {}),
        ...(config.providers.openaiApiKey !== undefined
          ? { openai: config.providers.openaiApiKey }
          : {}),
        ...(config.providers.geminiApiKey !== undefined
          ? { gemini: config.providers.geminiApiKey }
          : {}),
      }));
    // Dev-only chaos/staging lever (see types.ts providers.baseUrl) — spread
    // into every turn-path provider construction so a chaos proxy sees the
    // actor, backend, and router/supervisor/title traffic alike.
    const baseUrl =
      config.providers.baseUrl !== undefined
        ? { baseUrl: config.providers.baseUrl }
        : {};
    // ADR 0075: the automatic reviewer — flash, thinking low, the replay's
    // better config. It answers only where the owner opted the workspace in.
    // A test override takes the real provider's place; a test without one
    // mounts none, so nothing reaches the network under test.
    const reviewModel =
      deps.providerOverrides?.review !== undefined
        ? reviewModelFrom(deps.providerOverrides.review)
        : deps.providerOverrides === undefined
          ? defaultReviewModel(apiKey, baseUrl)
          : null;
    const autoReviewer =
      reviewModel === null ? null : new AutoReviewer(reviewModel);
    // The one way both hosts build it (session-wiring.ts): Settings →
    // Coprocessor supplies the model and the thinking level (default
    // "high"), the wiring supplies everything the CLI would spell the same.
    // Under the test seam a role left unstubbed is offline, never a real
    // provider (offline-providers.ts) — and the same for the actor's roles
    // and the title below.
    const stubs = deps.providerOverrides;
    // The live choice (ADR 0081): Herta's model is read at each turn's
    // start, 板砖's model and effort at each dispatch's — a change in
    // Settings lands at the next one, never inside a call.
    const chosenModels: () => SessionModels =
      opts.models ??
      (() => ({
        actorModel: config.providers.actorModel,
        backendModel: config.providers.backendModel,
        ...(config.providers.predictionModel !== undefined
          ? { predictionModel: config.providers.predictionModel }
          : {}),
        ...(config.thinking !== undefined ? { thinking: config.thinking } : {}),
      }));
    // Refusals and stand-down (ADR 0088 §19): a role stood down from its
    // provider runs on DeepSeek for the rest of the session, whatever the
    // choice says.
    const standDown = new ProviderStandDown();
    const models = (): SessionModels => {
      const m = chosenModels();
      return {
        ...m,
        actorModel: standDown.modelFor("herta", m.actorModel),
        backendModel: standDown.modelFor("banzhuan", m.backendModel),
        predictionModel: standDown.modelFor(
          "prediction",
          m.predictionModel ?? DEFAULT_PREDICTION_MODEL.deepseek,
        ),
      };
    };
    // One provider per model, effort and key, built when a dispatch first
    // needs it; a run in flight keeps the one it started with.
    const liveBackend = liveBackendProvider({
      models,
      providerKeys,
      apiKey,
      ...baseUrl,
    });
    let offlineBackend: ProviderAdapter | null = null;
    const backendProvider = (): ProviderAdapter => {
      if (stubs?.backend !== undefined) return stubs.backend;
      if (stubs !== undefined) {
        offlineBackend ??= offlineChatProvider("backend");
        return offlineBackend;
      }
      return liveBackend();
    };

    // 1. Backend stack (shared wiring — see session-wiring.ts). The
    //    OverlayAskResolver surfaces pending permission requests through the
    //    session's overlay snapshot and emits OverlayEvents via the projector.
    //    Its callbacks close over a mutable `sessionHolder` filled in after
    //    SessionImpl construction — safe because present() is only ever
    //    called during a live turn, which can only happen after create()
    //    returns the SessionImpl to the caller.
    const sessionHolder: { session: SessionImpl | null } = { session: null };
    let overlayResolver: OverlayAskResolver | undefined;
    // The steer channel (ADR 0063) exists before the stack: the runtime
    // factory closes over its `drain`, and every dispatch reads it.
    const steer = new SteerChannel();
    // The one thing the synchronous build would block on (a bash start, on
    // the desktop app's main thread) is found out here, awaited.
    await prepareBackendStack();
    const backend = createBackendStack({
      wsHolder,
      ...(config.reviewChoicesFile !== undefined
        ? { reviewChoicesFile: config.reviewChoicesFile }
        : {}),
      ...(config.shrinkPicture !== undefined
        ? { shrinkPicture: config.shrinkPicture }
        : {}),
      workspaceRoot,
      lang,
      pendingUserInput: () => steer.drain(),
      // The run journal beside the session's record (ADR 0071).
      journalPath: dispatchJournalPath(config.transcriptDir, sessionId),
      // Each run's id starts with the session's, so deleting the session
      // finds its command logs.
      sessionId,
      // And what 板砖's editors replace, for undo (ADR 0074).
      undoDir: undoStoreDir(config.transcriptDir, sessionId),
      // 板砖 runs on a bash (ADR 0040) and nothing else (ADR 0086). Without
      // one the session has no backend: Settings says so (`bashFound`), a NEW
      // session carries one `→ 系统` note naming the remedy, and a dispatch
      // fails with the same words (`backendUnavailableMessage`).
      // ADR 0067: a reopened record that already carries a document mounts
      // `digest_document` from the start; a fresh session waits for one.
      attachmentsPresent: initialRecord.some(
        (b) =>
          b.kind === "system" &&
          b.digest?.kind === "attachment" &&
          b.digest.unreadable !== "removed",
      ),
      backendProvider,
      // ADR 0048 §5: the stack mounts `view_image` only when this model can
      // actually see (isVisionModel, one rule for both hosts).
      backendModel: () => models().backendModel,
      // The digest tool's side model (ADR 0043): flash, thinking off. A test
      // override takes the place of the real provider; without one the tool
      // mounts as `unavailable` rather than reaching the network under test.
      digestModel:
        deps.providerOverrides?.digest !== undefined
          ? digestModelFrom(deps.providerOverrides.digest)
          : deps.providerOverrides === undefined
            ? defaultDigestModel(apiKey, baseUrl)
            : null,
      // The web tools (ADR 0080 §4): on whenever the session has the key —
      // which it always has here. A test with provider overrides never
      // reaches the network, so it gets none.
      webClient:
        deps.providerOverrides === undefined
          ? defaultWebClient(apiKey, baseUrl)
          : null,
      // The page the Trailblazer watches (ADR 0083), when the host has one.
      browser: opts.browser ?? null,
      // Its dev servers (ADR 0083 §5), when the host has a launcher.
      servers: opts.servers ?? null,
      makeAsk: ({ cache, workspacePermissions }) => {
        overlayResolver = new OverlayAskResolver({
          cache,
          permissions: workspacePermissions,
          workspace: () => sessionHolder.session?.backendWorkspace ?? "",
          // Automatic review is on by default in the managed sandbox (ADR 0064
          // amendment 2026-10-10): a new session's workspace under
          // ~/.herta/workspaces holds nothing of the user's. A provider —
          // setWorkspace moves the workspace mid-session.
          defaultAutoReview: () =>
            sessionHolder.session?.backendWorkspaceIsDefault === true,
          ...(autoReviewer !== null
            ? {
                review: {
                  reviewer: autoReviewer,
                  // What the sink has projected so far — this turn's own
                  // blocks included. `record` and the driver's `getRecord()`
                  // both commit at turn boundaries, so mid-turn neither yet
                  // holds the message this run answers (live lab 2026-10-09:
                  // the reviewer was sent no user message at all and denied
                  // what was asked for). The bridge reads the turn's working
                  // record, which the sink mirrors.
                  userMessages: () => {
                    const s = sessionHolder.session;
                    if (s === undefined || s === null) return [];
                    const live = s.sink.flushedRecord() ?? s.driver.getRecord();
                    return live.flatMap((b) =>
                      b.kind === "user" && b.resume !== true ? [b.text] : [],
                    );
                  },
                  workspace: () =>
                    sessionHolder.session?.backendWorkspace ?? "",
                  onReviewed: (notice) =>
                    sessionHolder.session?.projector.emitOverlay({
                      kind: "reviewed",
                      notice,
                    }),
                },
              }
            : {}),
          setPendingOverlay(overlay) {
            // biome-ignore lint/style/noNonNullAssertion: set before any turn runs
            sessionHolder.session!._overlay = overlay;
            // biome-ignore lint/style/noNonNullAssertion: set before any turn runs
            sessionHolder.session!.projector.emitOverlay({
              kind: "pending",
              overlay,
            });
          },
          clearOverlay(requestId) {
            // biome-ignore lint/style/noNonNullAssertion: set before any turn runs
            sessionHolder.session!._overlay = null;
            // biome-ignore lint/style/noNonNullAssertion: set before any turn runs
            sessionHolder.session!.projector.emitOverlay({
              kind: "resolved",
              requestId,
            });
          },
        });
        return overlayResolver;
      },
    });
    deps.backendStackObserver?.(backend);
    if (overlayResolver === undefined) {
      throw new Error("createBackendStack did not build the ask resolver");
    }
    if (backend.unavailable !== null) {
      console.warn(
        "[herta] no bash found (install Git for Windows or set HERTA_BASH): 板砖 cannot run coding tasks in this session",
      );
    }
    const { bus, workspacePermissions, runtimeFactory } = backend;

    // 1a. Event projector — subscribes to the bus so agent events fan-out
    //     to all SessionAgentEvent consumers automatically.
    //     Bus → wire-stream classification: the agent stream is a raw
    //     passthrough for all events. Record-stream projection is NOT done
    //     here — committed record blocks reach subscribers via
    //     BusActorStreamingSink.flushBlocks in canonical order (2026-06-01;
    //     see docs/superpowers/specs/2026-06-01-gui-record-stream-ordering-design.md).
    //     TurnLifecycleEvents are emitted directly by Session.submitText, NOT
    //     mapped from bus turn.* events — that path would double-emit (backend
    //     loop publishes turn.* on the bus and submitText also emits lifecycle).
    const projector = new SessionEventProjector({ bus, queueCapacity: 1000 });
    // The backend phase (ADR 0063): a steer has a boundary to reach only
    // between the backend's turn.started and its end. Read off the bus the
    // same way the renderer reads it; the turn's `finally` clears it too.
    bus.onAny((ev) => {
      const s = sessionHolder.session;
      if (s === null || ev.layer !== "backend") return;
      if (ev.type === "turn.started") s.backendRunning = true;
      else if (ev.type === "turn.finished" || ev.type === "turn.failed") {
        s.backendRunning = false;
        // 板砖's refusals (ADR 0088 §18, §19): the run's failure already
        // says the provider declined; a stand-down says what happens next.
        const runsOn = providerOf(models().backendModel);
        if (ev.type === "turn.finished") standDown.answered("banzhuan", runsOn);
        else if (runsOn !== "deepseek") {
          const failure = providerFailureOf(ev.error);
          const roles =
            failure !== null
              ? notedRoles(standDown.failed("banzhuan", runsOn, failure))
              : [];
          if (roles.length > 0 && failure !== null) {
            s.queueProviderNote(
              standDownNote(lang, {
                kind: "stood-down",
                roles,
                provider: runsOn,
                suspended: failure === "suspended",
              }),
            );
          }
        }
        // Nothing drains the channel from here. A steer left in it would
        // open a second dispatch in this turn as a message from nowhere
        // (ADR 0063; review 2026-11-05).
        steer.clear();
      }
    });

    // 2. Actor stack (shared wiring): providers, static prefix (+ reopen
    //    own-dream filter), opening seed, meta-think/hints/supervisor toggle,
    //    recap runtime, prompt dump. The test seams in `deps` thread through
    //    as overrides.
    const actor = await createActorStack({
      workspaceRoot,
      sessionId,
      lang,
      browser: (opts.browser ?? null) !== null,
      initialRecord,
      apiKey,
      ...(config.providers.baseUrl !== undefined
        ? { baseUrl: config.providers.baseUrl }
        : {}),
      // Supervisor toggle is config-driven (default ON).
      supervisorEnabled: config.supervisor?.enabled ?? true,
      dream: config.dream,
      promptDumpDir: config.transcriptDir,
      overrides: {
        ...(stubs !== undefined
          ? {
              actorProvider: stubs.actor ?? offlineCompletionProvider("actor"),
              routerProvider: stubs.router ?? offlineChatProvider("router"),
              // A router stub still covers the supervisor (and the recap,
              // which rides its adapter) — the wiring's own test-seam rule.
              supervisorProvider:
                stubs.supervisor ??
                stubs.router ??
                offlineChatProvider("supervisor"),
            }
          : {}),
        ...(deps.staticPrefixOverride !== undefined
          ? { staticPrefix: deps.staticPrefixOverride }
          : {}),
        ...(deps.metaThinkOverride !== undefined
          ? { metaThink: deps.metaThinkOverride }
          : {}),
        ...(deps.supervisorReferenceOverride !== undefined
          ? { supervisorReference: deps.supervisorReferenceOverride }
          : {}),
        ...(deps.openingOverride !== undefined
          ? { opening: deps.openingOverride }
          : {}),
      },
    });

    // The title model (see createTitleProvider) and the title/topics the
    // session opens with, judged against the record actually loaded.
    const titleProvider =
      stubs?.title ??
      (stubs !== undefined
        ? offlineChatProvider("title")
        : createTitleProvider(apiKey, baseUrl));
    const existing = loadSessionTitleState(
      config.transcriptDir,
      sessionId,
      opts.initialRecord ?? [],
    );

    const sink = new BusActorStreamingSink(
      bus,
      (ev) => projector.emitSpeech(ev),
      (ev) => projector.emitRecord(ev),
      // random + now keep their wall-clock defaults; `lang` selects the reveal
      // cadence (EN reveals speech by word, zh by code point).
      undefined,
      undefined,
      lang,
    );
    // Herta's synthesized voice (ADR 0042). Attached when the host provides a
    // synthesizer; the sink asks `available()` at every speech stream's start,
    // so the user's toggle, a missing model bundle and a dead worker all fold
    // into one live check — and every path without one (the CLI, tests) keeps
    // the paced text reveal byte-for-byte.
    //
    // Chinese only in v1, for the same reason as every other voice cue (ADR
    // 0013 §5): the model IS bilingual, but her English speaking voice has
    // never been reviewed, and shipping an unreviewed voice is a bigger claim
    // than shipping none.
    // The cue module is built below; the sink's hook reaches it through
    // this cell (ADR 0042 §7b: the veto reaction is armed as soon as a
    // supervised voiced reply has its first unit in flight).
    let voiceCues: SessionVoice | null = null;
    if (config.speech !== undefined && lang === "zh") {
      sink.attachVoice({
        synth: config.speech.synthesizer,
        emitVoice: (ev) => projector.emitVoice(ev),
        onSupervisedVoice: () => voiceCues?.armVetoReaction(),
      });
    }

    // 3. Voice (session-voice.ts): the opening's clip and clip-matched
    //    cadence, the particle cue, the veto reaction and the easter egg,
    //    with their catalogs read once. The clip root is config-driven since
    //    2026-07-06 so a PACKAGED app can point it at its bundled resources
    //    copy; the fallback is the dev layout under the workspace.
    const { opening, seedBlock } = actor;
    const voice = await loadSessionVoice({
      voiceAssetsDir:
        config.voiceAssetsDir ?? join(workspaceRoot, "data", "voice"),
      lang,
      opening,
      emit: (cue) => projector.emitVoice(cue),
      ...(deps.openingDurationMs !== undefined
        ? { openingDurationMs: deps.openingDurationMs }
        : {}),
      ...(deps.particleRandom !== undefined
        ? { particleRandom: deps.particleRandom }
        : {}),
      ...(deps.vetoRandom !== undefined ? { vetoRandom: deps.vetoRandom } : {}),
      ...(deps.easterEggRandom !== undefined
        ? { easterEggRandom: deps.easterEggRandom }
        : {}),
      ...(deps.easterEggNow !== undefined
        ? { easterEggNow: deps.easterEggNow }
        : {}),
      // One voice (ADR 0042 amendment 2026-09-08): the cues ask the same
      // synthesizer the sink speaks with. Chinese only, like the sink.
      ...(config.speech !== undefined && lang === "zh"
        ? { synth: config.speech.synthesizer }
        : {}),
    });
    voiceCues = voice;

    // 4. V2ActorDriver — owns the growing TerminalRecord, mood routing,
    //     the supervisor, and (via the persister) block persistence. An
    //     all-empty corpus drops the meta-think attachment and an empty
    //     supervisor reference disables the supervisor; the two-phase
    //     rhythm is unconditional. The per-turn AbortSignal is threaded by
    //     submitText into driver.runTurn so interrupt() can cancel.
    // Herta on a chat model (ADR 0088 §11): built per model and key, the
    // keys read live from the host's holder.
    const actorChat = liveActorChat({ site: "actor", providerKeys });
    const driver = new V2ActorDriver({
      provider: actor.actorProvider,
      model: () => models().actorModel,
      ...(stubs === undefined ? { chat: actorChat } : {}),
      chatHints: actor.chatHints,
      chatMetaThinkCorpus: actor.chatMetaThinkCorpus,
      // The composer's prediction on its own choice (ADR 0088 §17): on a
      // chat model the same window under one instruction. Its refusals are
      // counted like a role's, silently: it never enters the record (D7),
      // so only a suspension, which takes her and 板砖 off the provider
      // too, writes a note.
      predictionModel: () => models().predictionModel ?? "",
      ...(stubs === undefined
        ? {
            predictionChat: liveActorChat({
              site: "prediction",
              providerKeys,
            }),
          }
        : {}),
      onPredictionOutcome: (model: string, err: unknown) => {
        const provider = providerOf(model);
        if (provider === "deepseek") return;
        if (err === null) {
          standDown.answered("prediction", provider);
          return;
        }
        const failure = providerFailureOf(err);
        if (failure === null) return;
        const roles = notedRoles(
          standDown.failed("prediction", provider, failure),
        );
        if (roles.length > 0) {
          sessionHolder.session?.queueProviderNote(
            standDownNote(lang, {
              kind: "stood-down",
              roles,
              provider,
              suspended: failure === "suspended",
            }),
          );
        }
      },
      staticPrefix: actor.staticPrefix,
      bus,
      runtimeFactory,
      // Her `@板砖` during a run steers it (ADR 0085 §4), through the same
      // channel as the Trailblazer's steer.
      steerBackend: (text: string) => steer.push(text),
      persister,
      sink,
      onPrompt: actor.onPrompt,
      // Particle voice at the FIRST speech of each turn (not retries, beats
      // or regenerate) and the veto reaction — both the voice module's.
      onPrimarySpeechStart: (text: string) => voice.onPrimarySpeechStart(text),
      // The reaction's audio holds the voice lane so the retry's first
      // sentence waits for it (ADR 0042 §7b); 0 = a clip or silence.
      onSupervisorVeto: () => {
        sink.holdVoiceLaneUntil(voice.onSupervisorVeto());
      },
      routerProvider: actor.routerProvider,
      metaThinkCorpus: actor.metaThinkCorpus,
      hints: actor.actorHints,
      supervisorProvider: actor.supervisorProvider,
      supervisorReference: actor.supervisorReference,
      supervisorRevision: actor.supervisorRevision,
      speculativeThought: actor.speculativeThought,
      recap: actor.recap,
      // ADR 0069 §1: the prefix follows the corpus at a fold and after a
      // dream pass (the host marks it stale), never per turn.
      ...(actor.rebuildStaticPrefix !== undefined
        ? { rebuildStaticPrefix: actor.rebuildStaticPrefix }
        : {}),
      prefixRecapBoundary: actor.prefixRecapBoundary,
      // The line of time above a message (ADR 0095). A test's stubs keep it
      // out unless they hand a clock of their own.
      ...(deps.clock !== undefined
        ? { clock: deps.clock }
        : stubs === undefined
          ? { clock: () => new Date() }
          : {}),
      lang,
    });

    // Resume path: load the prior record into the driver. loadRecord does
    // NOT replay through the persister — the blocks are already on disk in
    // the (forResume) source file. New blocks the next turn writes append
    // to that same file.
    //
    // New-session path: when an opening was picked, inject its seed line as
    // TerminalRecord block 0 (loaded into the driver) AND persist it to the
    // new session's JSONL so it survives across resumes. The preamble is
    // already folded into effectiveStaticPrefix above; it does NOT enter
    // TerminalRecord (per Slice 8 §3 decision B). Mirrors the CLI's main.ts.
    if (initialRecord.length > 0) {
      driver.loadRecord(initialRecord); // resume — already on disk
    } else if (seedBlock !== null) {
      // D3 (streaming opening): persist the seed at create so a mid-stream close
      // never loses it (on resume it loads as block 0 = instant history), but
      // DEFER it from the in-memory record so the onReset snapshot is empty and
      // the renderer streams it in via playOpening (like a reply) instead of
      // showing it instantly. SessionImpl.playOpening — fired by the create
      // handler after the renderer subscribes — streams + commits it.
      persister.appendBlock(seedBlock);
    }

    // Seed the sink's canonical-diff cursor past any blocks already present
    // at session start (loaded record on resume, opening seed on a new
    // session) — those reached the GUI via the onReset snapshot, not the
    // stream. The first turn's flushBlocks then emits only its new blocks.
    // The record itself seeds the sink's resync mirror (record-drop heal).
    const seedRecord = driver.getRecord();
    sink.seedEmittedCount(seedRecord.length, seedRecord);

    const session = new SessionImpl({
      steer,
      bus,
      standDown,
      chosenModels,
      // ADR 0067: the digest tool waits for a document, decided by the
      // backend stack.
      // The session's dev servers stop when its workspace moves (ADR 0083
      // §5): they serve the folder that was.
      onWorkspaceChanged: () => {
        void opts.servers?.stopAll();
      },
      onDocumentAttached: () => backend.mountDigestTool(),
      servers: opts.servers ?? null,
      sessionId,
      workspaceRoot,
      wsHolder,
      isDefaultWorkspace: opts.isDefaultWorkspace,
      ...(opts.lastTurnEnd !== undefined
        ? { lastTurnEnd: opts.lastTurnEnd }
        : {}),
      persister,
      driver,
      sink,
      projector,
      overlayResolver,
      workspacePermissions,
      memory: backend.memory,
      transcriptDir: config.transcriptDir,
      titler: new SessionTitler({
        sessionId,
        transcriptDir: config.transcriptDir,
        lang,
        provider: titleProvider,
        getRecord: () => driver.getRecord(),
        emit: (event) => projector.emitTitle(event),
        initialTitle: existing.title,
        initialTopics: existing.topics,
      }),
      // D3: the deferred opening seed (new sessions with an opening). null for
      // resumed sessions (seedBlock is only set when initialRecord is empty) and
      // new sessions without an opening — playOpening then no-ops.
      pendingOpening: seedBlock,
      voice,
      // D3: opening-stream lead beat; undefined → the driver's OPENING_LEAD_MS.
      openingLeadMs: deps.openingLeadMs,
      deepSeekKey,
      lang,
      // NEW sessions only — a resumed record already carried the note when
      // it was new (and the machine state may have changed since).
      pendingContractNote:
        backend.unavailable !== null && initialRecord.length === 0
          ? backendUnavailableMessage(lang)
          : null,
      // The captioning instrument (ADR 0048 §3). Same shape as the digest
      // model above: absent under provider overrides, so a test never reaches
      // the network — images are then stored and marked `no_caption`, which
      // is a real production state too (no key, instrument down).
      captionImage:
        deps.providerOverrides === undefined
          ? deepseekVisionCaptioner({ apiKey, ...baseUrl })
          : null,
      ...(config.shrinkPicture !== undefined
        ? { shrinkPicture: config.shrinkPicture }
        : {}),
      ...(opts.unsentPictures !== undefined
        ? { unsentPictures: opts.unsentPictures }
        : {}),
      ...(opts.attachReads !== undefined
        ? { attachReads: opts.attachReads }
        : {}),
      ...(opts.landAttached !== undefined
        ? { landAttached: opts.landAttached }
        : {}),
      transcribePdfPictures: opts.transcribePdfPictures ?? (() => true),
      composerPredictions: opts.composerPredictions ?? (() => false),
      repo: sessionRepoReaders(deps),
      contract: backend.contract,
    });
    sessionHolder.session = session;
    // The repository card's first answer (ADR 0058): fire-and-forget, the
    // event reaches whoever subscribes; the open/create snapshot carries
    // whatever has landed by then.
    void session.refreshRepo();
    // Whether a 继续 is on offer (ADR 0071 §1.4) — AWAITED, unlike the repo
    // card: the open's snapshot is what a reload re-syncs from, and the
    // answer is one small file read.
    await session.refreshResumable();
    // A withdrawn turn's edits were undoable from a rewind notice, which did
    // not survive the restart; the latest turn's chip state is read fresh
    // (ADR 0074).
    await session.dropWithdrawnEdits();
    await session.refreshUndoable();
    return session;
  }
}
