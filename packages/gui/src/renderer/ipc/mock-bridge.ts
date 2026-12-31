import type {
  ApprovalResult,
  AutoReviewState,
  ContinueInterruptedResult,
  CreateSessionOpts,
  DeleteSessionResult,
  OverlayEvent,
  RecordEvent,
  RenameSessionResult,
  RepoEvent,
  ResolveApprovalOpts,
  ResumeEvent,
  RewindResult,
  SessionAgentEvent,
  SessionDeletedEvent,
  SessionExportSource,
  SessionMetadata,
  SessionSearchHit,
  SteerTextResult,
  SubmitTextResult,
  TalkTextResult,
  TerminalRecord,
  TitleEvent,
  TurnLifecycleEvent,
  UndoEvent,
  UndoTarget,
  UndoTurnEditsResult,
  VoiceCueEvent,
  WorkspaceEvent,
  WorkspaceMemory,
} from "@herta/app-server";
import { jumpRange, pageEnd, pageStart } from "@herta/core/record-window";
import type { BackupState, BackupStep } from "../../shared/backup-state.js";
import { findInRecord, NOTHING_FOUND } from "../../shared/chat-find.js";
import { SETTING_KEYS, type SettingKey } from "../../shared/setting-keys.js";
import type {
  AttachProgressEvent,
  AttentionSettings,
  BackendConfig,
  DeepSeekKeyStatus,
  DreamConfig,
  HertaBridge,
  InteractionLanguageChoice,
  KeyRefusal,
  LiveToolSnapshot,
  MiniMaxRefusalState,
  MiniMaxVoiceState,
  ModelCatalog,
  ModelCheckResult,
  ModelConfig,
  ModelOption,
  ModelRoleId,
  NavBlockedEvent,
  OtherProvider,
  ProviderId,
  RealtimeVoiceState,
  RecordWindowRequest,
  SessionError,
  SessionFileCount,
  SessionNoSession,
  SessionOpenFailure,
  SessionSnapshot,
  SessionsAddedEvent,
  SettingReads,
  SettingWrites,
  SpeechControlEvent,
  StagedImageInfo,
  StageImagesReply,
  ThemePref,
  UpdateState,
  VoiceEngine,
  VoiceModelState,
} from "./bridge-types.js";

/** Herta's rows of the stand-in catalog below. */
const MOCK_HERTA: readonly ModelOption[] = [
  {
    id: "deepseek-v4-pro",
    provider: "deepseek",
    label: "DeepSeek Pro",
    preferred: true,
  },
  {
    id: "deepseek-flash",
    provider: "deepseek",
    label: "DeepSeek Flash",
    preferred: false,
  },
  {
    id: "claude-fable-5-2",
    provider: "anthropic",
    label: "Claude Fable 5.2",
    preferred: false,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    preferred: true,
  },
  {
    id: "gpt-6.3-astra",
    provider: "openai",
    label: "GPT-6.3 Astra",
    preferred: false,
  },
  {
    id: "gpt-6.2-sol",
    provider: "openai",
    label: "GPT-6.2 Sol",
    preferred: true,
  },
  {
    id: "gpt-6.1-terra",
    provider: "openai",
    label: "GPT-6.1 Terra",
    preferred: false,
  },
  {
    id: "gemini-4-carbon",
    provider: "gemini",
    label: "Gemini 4 Carbon",
    preferred: false,
  },
  {
    id: "gemini-4-neon",
    provider: "gemini",
    label: "Gemini 4 Neon",
    preferred: false,
  },
  {
    id: "gemini-4-hydrogen",
    provider: "gemini",
    label: "Gemini 4 Hydrogen",
    preferred: true,
  },
];

/** A stand-in for main's catalog (ADR 0088 §3), for the model pane's
 *  tests: the renderer carries no model table of its own. The prediction
 *  takes Herta's rows and Sonnet 5.5, Claude's model for it (§17, step 5). */
export const MOCK_CATALOG: Omit<ModelCatalog, "keyed"> = {
  prefixes: {
    deepseek: "deepseek-",
    anthropic: "claude-",
    openai: "gpt-",
    gemini: "gemini-",
  },
  herta: MOCK_HERTA,
  prediction: [
    ...MOCK_HERTA.filter((m) => m.provider === "deepseek"),
    ...MOCK_HERTA.filter((m) => m.provider === "anthropic").map((m) => ({
      ...m,
      preferred: false,
    })),
    {
      id: "claude-sonnet-5-5",
      provider: "anthropic",
      label: "Claude Sonnet 5.5",
      preferred: true,
    },
    ...MOCK_HERTA.filter(
      (m) => m.provider === "openai" || m.provider === "gemini",
    ),
  ],
  // The dream role (ADR 0088 amendment item 23): no Claude, no Flash, no
  // Terra.
  dream: MOCK_HERTA.filter(
    (m) =>
      m.id === "deepseek-v4-pro" ||
      m.id === "gpt-6.3-astra" ||
      m.id === "gpt-6.2-sol" ||
      m.provider === "gemini",
  ),
  banzhuan: [
    {
      id: "deepseek-v4-pro",
      provider: "deepseek",
      label: "DeepSeek Pro",
      preferred: false,
    },
    {
      id: "deepseek-flash",
      provider: "deepseek",
      label: "DeepSeek Flash",
      preferred: true,
    },
    {
      id: "claude-fable-5-2",
      provider: "anthropic",
      label: "Claude Fable 5.2",
      preferred: false,
    },
    {
      id: "claude-opus-5-5",
      provider: "anthropic",
      label: "Claude Opus 5.5",
      preferred: true,
    },
    {
      id: "claude-sonnet-5-5",
      provider: "anthropic",
      label: "Claude Sonnet 5.5",
      preferred: false,
    },
    {
      id: "gpt-6.3-astra",
      provider: "openai",
      label: "GPT-6.3 Astra",
      preferred: false,
    },
    {
      id: "gpt-6.2-sol",
      provider: "openai",
      label: "GPT-6.2 Sol",
      preferred: true,
    },
    {
      id: "gpt-6.1-terra",
      provider: "openai",
      label: "GPT-6.1 Terra",
      preferred: false,
    },
    {
      id: "gemini-4-carbon",
      provider: "gemini",
      label: "Gemini 4 Carbon",
      preferred: false,
    },
    {
      id: "gemini-4-neon",
      provider: "gemini",
      label: "Gemini 4 Neon",
      preferred: false,
    },
    {
      id: "gemini-4-hydrogen",
      provider: "gemini",
      label: "Gemini 4 Hydrogen",
      preferred: true,
    },
  ],
};

export interface MockHertaBridgeOpts {
  readonly submitTextResult?: SubmitTextResult;
  readonly interruptResult?: { readonly ok: boolean };
  /** What `steerText` answers (ADR 0063); default accepted on "mock-turn". */
  readonly steerTextResult?: SteerTextResult;
  /** What `talkText` answers (ADR 0085); default accepted on "mock-turn". */
  readonly talkTextResult?: TalkTextResult;
  /** What `continueInterrupted` answers (ADR 0071 §1.4); default a turn. */
  readonly continueInterruptedResult?: ContinueInterruptedResult;
  readonly rewindLastTurnResult?: RewindResult;
  /** What `undoLastTurnEdits` answers (ADR 0074); default nothing to undo. */
  readonly undoLastTurnEditsResult?: UndoTurnEditsResult;
  readonly listSessionsResult?: readonly SessionMetadata[];
  /** Seed for searchSessions (transcript content search). Default []. */
  readonly searchSessionsResult?: readonly SessionSearchHit[];
  /** Seed for recordSlice (load-earlier paging). Default empty slice. */
  readonly recordSliceResult?: {
    readonly start: number;
    readonly blocks: TerminalRecord;
  };
  /** The whole record behind findInSession, recordWindow (a jump, a later
   *  page) and, when no `recordSliceResult` is seeded, behind recordSlice:
   *  the mock answers by the app's own rules, as main does. Without it they
   *  answer nothing. */
  readonly fullRecord?: TerminalRecord;
  readonly openSessionResult?: SessionSnapshot | SessionOpenFailure;
  readonly createSessionResult?: SessionSnapshot;
  readonly resolveApprovalResult?: ApprovalResult;
  /** Seed for getAutoReview (ADR 0075); setAutoReview mutates it so tests
   *  observe the round-trip. Default: a real project, off. */
  readonly autoReview?: AutoReviewState;
  /** Seed for readWorkspaceMemory; forgetWorkspaceFact takes a fact out of
   *  it. Default: nothing saved, in the session's own folder. */
  readonly workspaceMemory?: WorkspaceMemory;
  readonly pickWorkspaceResult?: string | null;
  readonly setWorkspaceResult?: { ok: boolean; message?: string };
  /** Seed for the attachment picker (ADR 0033). Null = cancelled. */
  readonly pickAttachmentsResult?: readonly string[] | null;
  /** Lets a test drive the refusal paths (turn in progress, too many) — or,
   *  as a promise, hold the ingest open to see what the composer shows while
   *  a document is being read. */
  readonly attachFilesResult?:
    | { ok: boolean; message?: string }
    | Promise<{ ok: boolean; message?: string }>;
  readonly removeAttachmentResult?: { ok: boolean; message?: string };
  /** Seed for stageImages (ADR 0048 §4). Default: every input stages, with a
   *  synthetic id/path — enough for the composer strip to render. */
  readonly stageImagesResult?: StageImagesReply | Promise<StageImagesReply>;
  readonly unstageImageResult?: boolean;
  readonly getDreamConfigResult?: DreamConfig;
  /** Seed for getBackendConfig (Settings → Coprocessor). Default
   *  `{ thinking: "high", contract: "minimal" }` (the real handler's
   *  defaults). */
  readonly getBackendConfigResult?: BackendConfig;
  /** When true, setBackendConfig rejects (simulates a failed settings
   *  write) — mirrors failSetInteractionLanguage, so the snap-back +
   *  error-note paths are testable. */
  readonly failSetBackendConfig?: boolean;
  /** Seed for getModelConfig (Settings → 模型). Default actor Pro /
   *  backend the flash (the real handler's defaults), with `MOCK_CATALOG`
   *  keyed by the provider statuses below. */
  readonly getModelConfigResult?: ModelConfig;
  /** Seed Claude's, GPT's and Gemini's masked statuses (ADR 0088 §20).
   *  Mutated by setProviderKey / clearProviderKey. */
  readonly providerKeyStatus?: Partial<
    Record<OtherProvider, DeepSeekKeyStatus>
  >;
  /** When true, setProviderKey rejects every key, as a key the provider
   *  refuses; a reason names another one. */
  readonly rejectProviderKey?: boolean | KeyRefusal;
  /** What a check of a typed model answers (Settings → 模型 → 其他…).
   *  Absent: a stand-in for main's — a name with "nope" in it is a model
   *  the provider does not serve, a Sonnet is not for Herta, anything else
   *  passes and is kept for every role. */
  readonly checkModelResult?: ModelCheckResult;
  /** When true, the bridge has no provider-key methods (an older host, the
   *  website demo). */
  readonly omitProviderKeys?: boolean;
  /** When true, setModelConfig rejects — same seam as failSetBackendConfig. */
  readonly failSetModelConfig?: boolean;
  /** Seed the masked DeepSeek key status. Mutated by setDeepSeekKey /
   *  clearDeepSeekKey so tests observe the live status round-trip. */
  readonly deepSeekKeyStatus?: DeepSeekKeyStatus;
  /** When true, setDeepSeekKey rejects every key (simulates a wrong key that
   *  fails the validation check) — returns `{ ok: false, reason: "rejected" }`
   *  and leaves the status unchanged; a reason names another one. */
  readonly rejectDeepSeekKey?: boolean | KeyRefusal;
  /** Seed for getCloseToTray (Settings → Window). Default true. */
  readonly closeToTrayResult?: boolean;
  /** When true, setCloseToTray rejects (simulates a failed settings write). */
  readonly failSetCloseToTray?: boolean;
  /** Seed for getAttention (Settings → Window, ADR 0072 §1). UNDEFINED (the
   *  default) omits the surface — the rows hide, like the website demo. */
  readonly attentionResult?: AttentionSettings;
  /** When true, setAttention rejects (simulates a failed settings write). */
  readonly failSetAttention?: boolean;
  /** The workspace's files for the composer's @-mention list (ADR 0072
   *  §2). UNDEFINED (the default) omits the surface — `@` completes only
   *  `@板砖`, like the website demo. */
  readonly workspaceFiles?: readonly string[];
  /** The sidebar session menu's surface (ADR 0072 §3): rename, and the
   *  export's read and save. UNDEFINED (the default) omits all three — the
   *  menu offers nothing, like the website demo. Rename answers the trimmed
   *  title unless `renameResult` says otherwise; the read answers
   *  `exportSource` (null = unreadable); the save answers `saveResult`
   *  (default saved). */
  readonly sessionActions?: {
    readonly renameResult?: RenameSessionResult;
    readonly exportSource?: SessionExportSource | null;
    readonly saveResult?: {
      readonly saved: boolean;
      readonly failed?: boolean;
    };
  };
  /** Seed for getTheme (Settings → Window appearance). Default "light". */
  readonly themeResult?: ThemePref;
  /** Seed for getDeviceScene (whether the host draws the 3D device card,
   *  ADR 0057). UNDEFINED (the default) omits the surface entirely — the rail
   *  card stays flat, like the website demo's bridge; true is the desktop. */
  readonly deviceSceneResult?: boolean;
  /** Seed for getPdfPictureTranscripts (2026-10-01). UNDEFINED (the default)
   *  omits the surface — the row hides, like the website demo's bridge. */
  readonly pdfPictureTranscriptsResult?: boolean;
  /** When true, setPdfPictureTranscripts rejects. */
  readonly failSetPdfPictureTranscripts?: boolean;
  /** Seed for getComposerPredictions (2026-10-10). UNDEFINED (the default)
   *  omits the surface — the row hides, like the website demo's bridge. */
  readonly composerPredictionsResult?: boolean;
  /** Seed for getInteractionLanguage (Settings → Language, slice 4).
   *  Default "follow" (no stored choice). Mutated by setInteractionLanguage
   *  so tests observe the round-trip. */
  readonly interactionLanguageResult?: InteractionLanguageChoice;
  /** When true, setInteractionLanguage rejects (simulates a failed settings
   *  write) — mirrors failSetCloseToTray, so the snap-back + error-note paths
   *  are testable. */
  readonly failSetInteractionLanguage?: boolean;
  /** Platform reported by the bridge (window controls hide on darwin).
   *  Defaults to "win32". */
  readonly platform?: string;
  /** What a delete answers; default: gone, nothing kept. */
  readonly deleteSessionResult?: DeleteSessionResult;
  /** The files a delete would move to the recycle bin; default: none. */
  readonly sessionFiles?: SessionFileCount;
  /** Seed for windowIsMaximized. Default false. */
  readonly windowIsMaximizedResult?: boolean;
  /** Seed for windowIsFullScreen. Default false. */
  readonly windowIsFullScreenResult?: boolean;
  /** Seed for getUpdateState (Settings → Update). Default idle. */
  readonly updateState?: UpdateState;
  /** Seed for backupState (Settings → 备份, ADR 0097). Default idle. */
  readonly backupState?: BackupState;
  /** Seed for getAppVersion. Default "0.1.0". */
  readonly appVersion?: string;
  /** Seed for getRealtimeVoice (Settings → Voice, ADR 0042). Default: on,
   *  with the assets present. Mutated by setRealtimeVoice so tests observe
   *  the round-trip. */
  readonly realtimeVoiceResult?: Omit<
    RealtimeVoiceState,
    "model" | "engine" | "minimax"
  > & {
    readonly model?: VoiceModelState;
    readonly engine?: VoiceEngine;
    readonly minimax?: {
      readonly key?: DeepSeekKeyStatus;
      readonly planKey?: DeepSeekKeyStatus;
      readonly voice?: MiniMaxVoiceState;
      readonly refusal?: MiniMaxRefusalState | null;
    };
  };
  /** Seeds for Settings → 语音's two switches (ADR 0042 amendment
   *  2026-12-25). Default off, as in the app; mutated by a write. */
  readonly cleanVoiceResult?: boolean;
  readonly spokenEnglishResult?: boolean;
  /** When true, a write of either rejects. */
  readonly failSetVoiceSwitch?: boolean;
  /** When true, setMiniMaxKey rejects every key (neither platform accepts
   *  it) — `{ ok: false, reason: "rejected" }`, status unchanged. */
  readonly rejectMiniMaxKey?: boolean;
  /** When true, MiniMax cannot be reached: a key is stored `unverified`
   *  and every clone attempt fails with `network`. */
  readonly offlineMiniMax?: boolean;
  /** When true, setRealtimeVoice rejects — same seam as
   *  failSetInteractionLanguage, so the snap-back + error-note path is
   *  testable. */
  readonly failSetRealtimeVoice?: boolean;
}

export interface MockHertaBridge {
  readonly bridge: HertaBridge;
  readonly calls: {
    submitText: string[];
    /** The `@` mentions sent with each submitText, positionally paired. */
    submitTextMentions: Array<readonly string[] | undefined>;
    /** The picked page elements sent with each submitText (ADR 0083 §4). */
    submitTextPicks: Array<readonly { readonly line: string }[] | undefined>;
    /** The staged-image ids sent WITH each submitText, positionally paired
     *  with `submitText` (ADR 0048 §4). */
    submitTextStaged: Array<readonly string[] | undefined>;
    interrupt: Array<string | undefined>;
    /** The texts steered while 板砖 ran (ADR 0063). */
    steerText: string[];
    talkText: string[];
    /** 继续 presses (ADR 0071 §1.4). */
    continueInterrupted: number;
    rewindLastTurn: number;
    /** Each undo asked for: the session it was bound to, and its target. */
    undoLastTurnEdits: Array<readonly [string, UndoTarget]>;
    maybePlayEasterEgg: number;
    openSession: string[];
    createSession: CreateSessionOpts[];
    deleteSession: string[];
    openSessionFolder: Array<readonly [id: string, what?: "copies"]>;
    resolveApproval: ResolveApprovalOpts[];
    getAutoReview: number;
    setAutoReview: Array<boolean | null>;
    readWorkspaceMemory: string[];
    forgetWorkspaceFact: Array<[string, string]>;
    resyncRecord: number;
    checkForUpdate: number;
    restartAndInstall: number;
    backup: BackupStep[];
    openExternal: string[];
    openWebPage: Array<[string, string]>;
    listSessions: number;
    searchSessions: string[];
    findInSession: Array<[string, string]>;
    recordSlice: Array<[string, number, number]>;
    recordWindow: Array<[string, RecordWindowRequest]>;
    pickWorkspace: number;
    setWorkspace: Array<[string, string]>;
    resetWorkspace: string[];
    refreshRepo: number;
    pickAttachments: number;
    attachFiles: Array<[string, readonly string[]]>;
    removeAttachment: Array<[string, string]>;
    stageImages: Array<
      [
        string,
        readonly {
          readonly path?: string;
          readonly bytes?: Uint8Array;
          readonly name?: string;
        }[],
      ]
    >;
    unstageImage: Array<[string, string]>;
    pathForFile: number;
    getDreamConfig: number;
    setDreamConfig: SettingWrites["dream"][];
    getBackendConfig: number;
    setBackendConfig: BackendConfig[];
    getModelConfig: number;
    setModelConfig: ModelConfig[];
    getDeepSeekKeyStatus: number;
    setDeepSeekKey: string[];
    clearDeepSeekKey: number;
    setProviderKey: Array<[OtherProvider, string]>;
    clearProviderKey: OtherProvider[];
    checkModel: Array<[ModelRoleId, ProviderId, string]>;
    forgetModel: string[];
    getCloseToTray: number;
    setCloseToTray: boolean[];
    setAttention: Partial<AttentionSettings>[];
    listWorkspaceFiles: number;
    renameSession: Array<[string, string]>;
    readSessionForExport: string[];
    saveSessionExport: Array<[string, string]>;
    setTheme: ThemePref[];
    setPdfPictureTranscripts: boolean[];
    setComposerPredictions: boolean[];
    getInteractionLanguage: number;
    setInteractionLanguage: InteractionLanguageChoice[];
    getRealtimeVoice: number;
    setRealtimeVoice: boolean[];
    setCleanVoice: boolean[];
    setSpokenEnglish: boolean[];
    downloadVoiceModel: number;
    installVoiceModelFile: number;
    cancelVoiceModelDownload: number;
    removeVoiceModel: number;
    setVoiceEngine: VoiceEngine[];
    setMiniMaxKey: string[];
    clearMiniMaxKey: number;
    setMiniMaxPlanKey: string[];
    clearMiniMaxPlanKey: number;
    prepareMiniMaxVoice: number;
    windowMinimize: number;
    windowToggleMaximize: number;
    windowClose: number;
  };
  emitWindowMaximized(maximized: boolean): void;
  emitWindowFullScreen(fullScreen: boolean): void;
  /** The application menu's Settings… item. */
  emitOpenSettings(): void;
  /** The menu's Close (Ctrl/⌘+W, ADR 0082). */
  emitCloseRequested(): void;
  emitRecord(e: RecordEvent): void;
  /** Replace the record recordWindow answers from (main's copy moved on). */
  setFullRecord(record: TerminalRecord): void;
  emitOverlay(e: OverlayEvent): void;
  emitSpeech(e: SpeechControlEvent): void;
  emitAgent(e: SessionAgentEvent): void;
  emitTurn(e: TurnLifecycleEvent): void;
  emitReset(e: SessionSnapshot | SessionError | SessionNoSession): void;
  emitTitle(e: TitleEvent): void;
  emitSessionDeleted(e: SessionDeletedEvent): void;
  emitWorkspace(e: WorkspaceEvent): void;
  emitVoice(e: VoiceCueEvent): void;
  emitUpdate(e: UpdateState): void;
  /** Where a backup or a restore stands (ADR 0097). */
  emitBackup(e: BackupState): void;
  emitSessionsAdded(e: SessionsAddedEvent): void;
  /** The voice model's stream (ADR 0061) — a progress tick, a phase change. */
  emitVoiceModel(e: VoiceModelState): void;
  /** The cloud clone's stream (ADR 0062). */
  emitMiniMaxVoice(e: MiniMaxVoiceState): void;
  /** A speech refusal recorded or cleared mid-reply (ADR 0062 §5). */
  emitMiniMaxSpeech(e: MiniMaxRefusalState | null): void;
  emitNavBlocked(e: NavBlockedEvent): void;
  /** The repository card's stream (ADR 0058). */
  emitRepo(e: RepoEvent): void;
  /** The 继续 offer's stream (ADR 0071 §1.4). */
  emitResume(e: ResumeEvent): void;
  /** The 撤销 chip's stream (ADR 0074 §4). */
  emitUndo(e: UndoEvent): void;
  /** The live views of the call in flight (ADR 0073). */
  emitLive(e: LiveToolSnapshot): void;
  /** Drive the pending attach row's progress (2026-10-01). */
  emitAttachProgress(e: AttachProgressEvent): void;
}

const DEFAULT_SNAPSHOT: SessionSnapshot = {
  sessionId: "mock-session",
  workspaceRoot: "/mock",
  record: [],
  overlay: null,
  title: null,
  backendWorkspace: "/mock",
  backendWorkspaceIsDefault: true,
};

/** A set-key answer that turns the key down: `true` is the provider's own
 *  refusal. */
const refusedKey = (why: true | KeyRefusal) => ({
  ok: false as const,
  reason: why === true ? ("rejected" as const) : why,
});

export function createMockHertaBridge(
  opts: MockHertaBridgeOpts = {},
): MockHertaBridge {
  const recordCbs = new Set<(e: RecordEvent) => void>();
  let fullRecord = opts.fullRecord;
  const overlayCbs = new Set<(e: OverlayEvent) => void>();
  const speechCbs = new Set<(e: SpeechControlEvent) => void>();
  const agentCbs = new Set<(e: SessionAgentEvent) => void>();
  const turnCbs = new Set<(e: TurnLifecycleEvent) => void>();
  const resetCbs = new Set<
    (e: SessionSnapshot | SessionError | SessionNoSession) => void
  >();
  const titleCbs = new Set<(e: TitleEvent) => void>();
  const deletedCbs = new Set<(e: SessionDeletedEvent) => void>();
  const workspaceCbs = new Set<(e: WorkspaceEvent) => void>();
  const repoCbs = new Set<(e: RepoEvent) => void>();
  const resumeCbs = new Set<(e: ResumeEvent) => void>();
  const undoCbs = new Set<(e: UndoEvent) => void>();
  const liveCbs = new Set<(e: LiveToolSnapshot) => void>();
  const attachProgressCbs = new Set<(e: AttachProgressEvent) => void>();
  const voiceCbs = new Set<(e: VoiceCueEvent) => void>();
  const updateCbs = new Set<(e: UpdateState) => void>();
  const backupCbs = new Set<(e: BackupState) => void>();
  const addedCbs = new Set<(e: SessionsAddedEvent) => void>();
  const navBlockedCbs = new Set<(e: NavBlockedEvent) => void>();

  const calls: MockHertaBridge["calls"] = {
    submitText: [],
    submitTextMentions: [],
    submitTextPicks: [],
    submitTextStaged: [],
    interrupt: [],
    steerText: [],
    talkText: [],
    continueInterrupted: 0,
    rewindLastTurn: 0,
    undoLastTurnEdits: [],
    maybePlayEasterEgg: 0,
    openSession: [],
    createSession: [],
    deleteSession: [],
    openSessionFolder: [],
    resolveApproval: [],
    getAutoReview: 0,
    setAutoReview: [],
    readWorkspaceMemory: [],
    forgetWorkspaceFact: [],
    resyncRecord: 0,
    checkForUpdate: 0,
    restartAndInstall: 0,
    backup: [],
    openExternal: [],
    openWebPage: [],
    listSessions: 0,
    searchSessions: [],
    findInSession: [],
    recordSlice: [],
    recordWindow: [],
    pickWorkspace: 0,
    getDreamConfig: 0,
    setDreamConfig: [],
    getBackendConfig: 0,
    setBackendConfig: [],
    getModelConfig: 0,
    setModelConfig: [],
    getDeepSeekKeyStatus: 0,
    setDeepSeekKey: [],
    clearDeepSeekKey: 0,
    setProviderKey: [],
    clearProviderKey: [],
    checkModel: [],
    forgetModel: [],
    getCloseToTray: 0,
    setCloseToTray: [],
    setAttention: [],
    listWorkspaceFiles: 0,
    renameSession: [],
    readSessionForExport: [],
    saveSessionExport: [],
    setTheme: [],
    setPdfPictureTranscripts: [],
    setComposerPredictions: [],
    getInteractionLanguage: 0,
    setInteractionLanguage: [],
    getRealtimeVoice: 0,
    setRealtimeVoice: [],
    setCleanVoice: [],
    setSpokenEnglish: [],
    downloadVoiceModel: 0,
    installVoiceModelFile: 0,
    cancelVoiceModelDownload: 0,
    removeVoiceModel: 0,
    setVoiceEngine: [],
    setMiniMaxKey: [],
    clearMiniMaxKey: 0,
    setMiniMaxPlanKey: [],
    clearMiniMaxPlanKey: 0,
    prepareMiniMaxVoice: 0,
    windowMinimize: 0,
    windowToggleMaximize: 0,
    windowClose: 0,
    setWorkspace: [],
    resetWorkspace: [],
    refreshRepo: 0,
    pickAttachments: 0,
    attachFiles: [],
    removeAttachment: [],
    stageImages: [],
    unstageImage: [],
    pathForFile: 0,
  };

  // Live masked status, seeded then mutated by set/clear so tests can observe
  // the round-trip the real main process performs.
  let keyStatus: DeepSeekKeyStatus = opts.deepSeekKeyStatus ?? {
    set: false,
    hint: null,
    encrypted: false,
  };
  const noKey: DeepSeekKeyStatus = { set: false, hint: null, encrypted: false };
  const providerKeys: Record<OtherProvider, DeepSeekKeyStatus> = {
    anthropic: opts.providerKeyStatus?.anthropic ?? noKey,
    openai: opts.providerKeyStatus?.openai ?? noKey,
    gemini: opts.providerKeyStatus?.gemini ?? noKey,
  };
  const keyedNow = (): readonly ProviderId[] => [
    "deepseek",
    ...(["anthropic", "openai", "gemini"] as const).filter(
      (p) => providerKeys[p].set,
    ),
  ];
  // The typed models a check kept (ADR 0088 amendment 2026-12-04), as
  // main's catalog lists them after the table's rows.
  let typedRows: readonly ModelOption[] = [];
  const catalogNow = (): ModelCatalog => {
    const withTyped = (
      rows: readonly ModelOption[],
      role: ModelRoleId,
    ): readonly ModelOption[] => [
      ...rows,
      ...typedRows.filter(
        (m) =>
          !(role === "dream" && m.provider === "anthropic") &&
          !(role === "herta" && m.id.includes("sonnet")),
      ),
    ];
    return {
      ...MOCK_CATALOG,
      herta: withTyped(MOCK_CATALOG.herta, "herta"),
      prediction: withTyped(MOCK_CATALOG.prediction ?? [], "prediction"),
      banzhuan: withTyped(MOCK_CATALOG.banzhuan, "banzhuan"),
      dream: withTyped(MOCK_CATALOG.dream ?? [], "dream"),
      keyed: keyedNow(),
    };
  };
  let modelPicks: ModelConfig = opts.getModelConfigResult ?? {
    actor: "deepseek-v4-pro",
    prediction: "deepseek-v4-pro",
    dream: "deepseek-v4-pro",
    // Mirrors the real handler's default: the flash, which reads images
    // since the 2026-09 rename (ADR 0048 §5a/§5b).
    backend: "deepseek-flash",
  };
  const modelConfigNow = (): ModelConfig =>
    opts.getModelConfigResult !== undefined &&
    opts.getModelConfigResult.catalog !== undefined &&
    typedRows.length === 0
      ? opts.getModelConfigResult
      : { ...modelPicks, catalog: catalogNow() };

  // Live interaction-language choice, seeded then mutated by
  // setInteractionLanguage so tests observe the round-trip ("follow" =
  // no stored choice, the real handler's default).
  let interactionLanguage: InteractionLanguageChoice =
    opts.interactionLanguageResult ?? "follow";

  // Live automatic review (ADR 0075), seeded then mutated by setAutoReview.
  let autoReview: AutoReviewState = opts.autoReview ?? {
    on: false,
    explicit: null,
    isDefaultWorkspace: false,
  };

  // What 板砖 keeps of the folder, seeded then mutated by a removal.
  let workspaceMemory: WorkspaceMemory = opts.workspaceMemory ?? {
    ownFolder: true,
    facts: [],
  };

  // Live real-time-voice state (ADR 0042), seeded then mutated by
  // setRealtimeVoice. The default is the healthy install: on, assets present.
  const seededVoice = opts.realtimeVoiceResult ?? {
    enabled: true,
    bundle: true,
    runtime: true,
    failed: false,
  };
  // The downloadable model (ADR 0061): ready by default (the healthy
  // install); seeded per test, mutated by download/cancel/remove, pushed to
  // onVoiceModel subscribers like main does.
  let voiceModel: VoiceModelState = seededVoice.model ?? {
    phase: seededVoice.bundle ? "ready" : "absent",
    receivedBytes: 0,
    totalBytes: 60_000_000,
    unpackedBytes: 116_000_000,
  };
  // The cloud engine (ADR 0062): the masked MiniMax key and the clone,
  // seeded per test, mutated by the key/engine/prepare/reset calls, pushed
  // to onMiniMaxVoice subscribers like main does.
  let minimaxKey: DeepSeekKeyStatus = seededVoice.minimax?.key ?? {
    set: false,
    hint: null,
    encrypted: false,
  };
  let minimaxPlanKey: DeepSeekKeyStatus = seededVoice.minimax?.planKey ?? {
    set: false,
    hint: null,
    encrypted: false,
  };
  let minimaxVoice: MiniMaxVoiceState = seededVoice.minimax?.voice ?? {
    phase: "absent",
  };
  let voiceEngine: VoiceEngine = seededVoice.engine ?? "local";
  const minimaxCbs = new Set<(e: MiniMaxVoiceState) => void>();
  const pushMiniMax = (next: MiniMaxVoiceState): void => {
    minimaxVoice = next;
    for (const cb of minimaxCbs) cb(next);
  };
  let minimaxRefusal: MiniMaxRefusalState | null =
    seededVoice.minimax?.refusal ?? null;
  const minimaxSpeechCbs = new Set<(e: MiniMaxRefusalState | null) => void>();
  const pushMiniMaxSpeech = (next: MiniMaxRefusalState | null): void => {
    minimaxRefusal = next;
    for (const cb of minimaxSpeechCbs) cb(next);
  };
  /** The clone as main makes it: preparing, then ready — or failed without
   *  a key, or with only the plan key on an account that has no clone to
   *  adopt (the mock's account is empty). */
  const mockPrepare = (): void => {
    if (!minimaxKey.set && !minimaxPlanKey.set) {
      pushMiniMax({ phase: "failed", error: "no_key" });
      return;
    }
    pushMiniMax({ phase: "preparing" });
    if (opts.offlineMiniMax === true) {
      pushMiniMax({ phase: "failed", error: "network" });
      return;
    }
    if (!minimaxKey.set) {
      pushMiniMax({ phase: "failed", error: "no_clone_key" });
      return;
    }
    pushMiniMax({
      phase: "ready",
      voiceId: "herta_mock000001",
      host: "https://api.minimaxi.com",
      clonedAt: "2026-09-08T10:00:00.000Z",
    });
  };
  const minimaxView = (): RealtimeVoiceState["minimax"] => ({
    key: minimaxKey,
    planKey: minimaxPlanKey,
    voice: minimaxVoice,
    refusal: minimaxRefusal,
  });
  let cleanVoice = opts.cleanVoiceResult ?? false;
  let spokenEnglish = opts.spokenEnglishResult ?? false;
  const voiceView = (): RealtimeVoiceState => ({
    ...seededVoice,
    bundle: realtimeVoice.bundle,
    enabled: realtimeVoice.enabled,
    model: voiceModel,
    engine: voiceEngine,
    minimax: minimaxView(),
  });
  let realtimeVoice: RealtimeVoiceState = {
    ...seededVoice,
    model: voiceModel,
    engine: voiceEngine,
    minimax: minimaxView(),
  };
  const voiceModelCbs = new Set<(e: VoiceModelState) => void>();
  const pushVoiceModel = (next: VoiceModelState): void => {
    voiceModel = next;
    realtimeVoice = {
      ...realtimeVoice,
      bundle: next.phase === "ready",
      model: next,
    };
    for (const cb of voiceModelCbs) cb(next);
  };

  function sub<T>(set: Set<(e: T) => void>, cb: (e: T) => void): () => void {
    set.add(cb);
    return () => set.delete(cb);
  }

  const windowMaximizedCbs = new Set<(maximized: boolean) => void>();
  const windowFullScreenCbs = new Set<(fullScreen: boolean) => void>();
  const openSettingsCbs = new Set<() => void>();
  const closeRequestedCbs = new Set<() => void>();

  // The settings this mock answers, through the one keyed pair (owner
  // 2026-11-23). Attention, PDF pictures and composer predictions are here
  // only when their seed is given, and automatic updates never, as their
  // pairs were: a pane's row hides where the key is missing.
  type MockSettingRow<K extends SettingKey> = {
    readonly get: () => Promise<SettingReads[K]>;
    readonly set: (value: SettingWrites[K]) => Promise<void>;
  };
  const settingRows: { [K in SettingKey]?: MockSettingRow<K> } = {
    dream: {
      get: async () => {
        calls.getDreamConfig += 1;
        // The shipped default: Dream is opt-in (2026-09-21).
        return opts.getDreamConfigResult ?? { enabled: false };
      },
      set: async (cfg) => {
        calls.setDreamConfig.push(cfg);
      },
    },
    backend: {
      get: async () => {
        calls.getBackendConfig += 1;
        // Mirrors the real handler's defaults.
        return (
          opts.getBackendConfigResult ?? { thinking: "high", bashFound: true }
        );
      },
      set: async (cfg) => {
        calls.setBackendConfig.push(cfg);
        if (opts.failSetBackendConfig) {
          throw new Error("settings write failed");
        }
      },
    },
    model: {
      get: async () => {
        calls.getModelConfig += 1;
        return modelConfigNow();
      },
      set: async (cfg) => {
        calls.setModelConfig.push(cfg);
        if (opts.failSetModelConfig) {
          throw new Error("settings write failed");
        }
        modelPicks = { ...modelPicks, ...cfg };
      },
    },
    locale: {
      get: async () => "en" as const,
      set: async () => {},
    },
    closeToTray: {
      get: async () => {
        calls.getCloseToTray += 1;
        return opts.closeToTrayResult ?? true;
      },
      set: async (enabled) => {
        calls.setCloseToTray.push(enabled);
        if (opts.failSetCloseToTray === true) {
          throw new Error("write failed");
        }
      },
    },
    theme: {
      get: async () => opts.themeResult ?? "light",
      set: async (theme) => {
        calls.setTheme.push(theme);
      },
    },
    ...(opts.attentionResult !== undefined
      ? {
          attention: {
            get: async () => {
              const seed = opts.attentionResult as AttentionSettings;
              return { ...seed };
            },
            set: async (prefs: Partial<AttentionSettings>) => {
              calls.setAttention.push(prefs);
              if (opts.failSetAttention === true) {
                throw new Error("write failed");
              }
            },
          },
        }
      : {}),
    ...(opts.pdfPictureTranscriptsResult !== undefined
      ? {
          pdfPictureTranscripts: {
            get: async () => opts.pdfPictureTranscriptsResult === true,
            set: async (enabled: boolean) => {
              calls.setPdfPictureTranscripts.push(enabled);
              if (opts.failSetPdfPictureTranscripts === true) {
                throw new Error("write failed");
              }
            },
          },
        }
      : {}),
    ...(opts.composerPredictionsResult !== undefined
      ? {
          composerPredictions: {
            get: async () => opts.composerPredictionsResult === true,
            set: async (enabled: boolean) => {
              calls.setComposerPredictions.push(enabled);
            },
          },
        }
      : {}),
    interactionLanguage: {
      get: async () => {
        calls.getInteractionLanguage += 1;
        return interactionLanguage;
      },
      set: async (choice) => {
        calls.setInteractionLanguage.push(choice);
        if (opts.failSetInteractionLanguage === true) {
          throw new Error("write failed");
        }
        interactionLanguage = choice;
      },
    },
    realtimeVoice: {
      get: async () => {
        calls.getRealtimeVoice += 1;
        return voiceView();
      },
      set: async (enabled) => {
        calls.setRealtimeVoice.push(enabled);
        if (opts.failSetRealtimeVoice === true) throw new Error("write failed");
        realtimeVoice = { ...realtimeVoice, enabled };
      },
    },
    cleanVoice: {
      get: async () => cleanVoice,
      set: async (on) => {
        calls.setCleanVoice.push(on);
        if (opts.failSetVoiceSwitch === true) throw new Error("write failed");
        cleanVoice = on;
      },
    },
    spokenEnglish: {
      get: async () => spokenEnglish,
      set: async (on) => {
        calls.setSpokenEnglish.push(on);
        if (opts.failSetVoiceSwitch === true) throw new Error("write failed");
        spokenEnglish = on;
      },
    },
  };
  const settingRow = <K extends SettingKey>(key: K): MockSettingRow<K> => {
    const row = settingRows[key] as MockSettingRow<K> | undefined;
    if (row === undefined) throw new Error(`the mock has no setting ${key}`);
    return row;
  };

  const bridge: HertaBridge = {
    platform: opts.platform ?? "win32",
    windowMinimize: () => {
      calls.windowMinimize += 1;
    },
    windowToggleMaximize: () => {
      calls.windowToggleMaximize += 1;
    },
    windowClose: () => {
      calls.windowClose += 1;
    },
    windowIsMaximized: async () => opts.windowIsMaximizedResult ?? false,
    onWindowMaximized: (cb) => {
      windowMaximizedCbs.add(cb);
      return () => windowMaximizedCbs.delete(cb);
    },
    windowIsFullScreen: async () => opts.windowIsFullScreenResult ?? false,
    onWindowFullScreen: (cb) => sub(windowFullScreenCbs, cb),
    onOpenSettings: (cb) => sub(openSettingsCbs, cb),
    onCloseRequested: (cb) => sub(closeRequestedCbs, cb),
    submitText: async (text, stagedImageIds, mentions, picks) => {
      calls.submitText.push(text);
      calls.submitTextStaged.push(stagedImageIds);
      calls.submitTextMentions.push(mentions);
      calls.submitTextPicks.push(picks);
      return opts.submitTextResult ?? { turnId: "mock-turn" };
    },
    interrupt: async (turnId) => {
      calls.interrupt.push(turnId);
      return opts.interruptResult ?? { ok: true };
    },
    continueInterrupted: async () => {
      calls.continueInterrupted += 1;
      return opts.continueInterruptedResult ?? { turnId: "mock-turn" };
    },
    onResume: (cb) => sub(resumeCbs, cb),
    talkText: async (text) => {
      calls.talkText.push(text);
      return opts.talkTextResult ?? { accepted: "mock-turn" };
    },
    steerText: async (text) => {
      calls.steerText.push(text);
      return opts.steerTextResult ?? { accepted: "mock-turn" };
    },
    rewindLastTurn: async (_sessionId) => {
      calls.rewindLastTurn += 1;
      return opts.rewindLastTurnResult ?? { ok: false, reason: "no_user_turn" };
    },
    undoLastTurnEdits: async (sessionId, target) => {
      calls.undoLastTurnEdits.push([sessionId, target]);
      return (
        opts.undoLastTurnEditsResult ?? { ok: false, reason: "nothing_to_undo" }
      );
    },
    onUndo: (cb) => sub(undoCbs, cb),
    maybePlayEasterEgg: async () => {
      calls.maybePlayEasterEgg += 1;
    },
    listSessions: async () => {
      calls.listSessions += 1;
      return opts.listSessionsResult ?? [];
    },
    searchSessions: async (query) => {
      calls.searchSessions.push(query);
      return opts.searchSessionsResult ?? [];
    },
    findInSession: async (sessionId, query) => {
      calls.findInSession.push([sessionId, query]);
      return fullRecord === undefined
        ? NOTHING_FOUND
        : findInRecord(fullRecord, query, "zh");
    },
    recordSlice: async (sessionId, before, count) => {
      calls.recordSlice.push([sessionId, before, count]);
      if (opts.recordSliceResult !== undefined) return opts.recordSliceResult;
      if (fullRecord === undefined) return { start: 0, blocks: [] };
      const end = Math.min(before, fullRecord.length);
      const start = pageStart(fullRecord, count, end);
      return { start, blocks: fullRecord.slice(start, end) };
    },
    recordWindow: async (sessionId, req) => {
      calls.recordWindow.push([sessionId, req]);
      const full = fullRecord;
      if (full === undefined) return { start: 0, blocks: [] };
      if (req.kind === "later") {
        if (req.after >= full.length) return { start: 0, blocks: [] };
        const end = pageEnd(full, req.count, req.after);
        return { start: req.after, blocks: full.slice(req.after, end) };
      }
      const range = jumpRange(full, { start: req.start, end: req.end }, req.to);
      if (range === null) return { start: 0, blocks: [] };
      return { start: range.start, blocks: full.slice(range.start, range.end) };
    },
    openSession: async (id) => {
      calls.openSession.push(id);
      return opts.openSessionResult ?? { ...DEFAULT_SNAPSHOT, sessionId: id };
    },
    createSession: async (o) => {
      calls.createSession.push(o);
      return opts.createSessionResult ?? DEFAULT_SNAPSHOT;
    },
    deleteSession: async (id) => {
      calls.deleteSession.push(id);
      return opts.deleteSessionResult ?? { ok: true, wasActive: false };
    },
    sessionFiles: async () => opts.sessionFiles ?? null,
    openSessionFolder: async (id, what) => {
      calls.openSessionFolder.push(what === undefined ? [id] : [id, what]);
      return true;
    },
    resolveApproval: async (o) => {
      calls.resolveApproval.push(o);
      return opts.resolveApprovalResult ?? { ok: true };
    },
    getAutoReview: async () => {
      calls.getAutoReview += 1;
      return autoReview;
    },
    setAutoReview: async (on) => {
      calls.setAutoReview.push(on);
      autoReview = {
        ...autoReview,
        explicit: on,
        on: on ?? autoReview.isDefaultWorkspace,
      };
      return autoReview;
    },
    readWorkspaceMemory: async (sessionId) => {
      calls.readWorkspaceMemory.push(sessionId);
      return workspaceMemory;
    },
    forgetWorkspaceFact: async (sessionId, key) => {
      calls.forgetWorkspaceFact.push([sessionId, key]);
      workspaceMemory = {
        ...workspaceMemory,
        facts: workspaceMemory.facts.filter((f) => f.key !== key),
      };
      return true;
    },
    resyncRecord: async () => {
      calls.resyncRecord += 1;
    },
    checkForUpdate: async () => {
      calls.checkForUpdate += 1;
    },
    restartAndInstall: async () => {
      calls.restartAndInstall += 1;
    },
    openExternal: async (url) => {
      calls.openExternal.push(url);
    },
    openWebPage: async (sessionId, url) => {
      calls.openWebPage.push([sessionId, url]);
      return true;
    },
    getUpdateState: async () => opts.updateState ?? { phase: "idle" },
    getAppVersion: async () => opts.appVersion ?? "0.1.0",
    onUpdate: (cb) => sub(updateCbs, cb),
    backupState: async () => opts.backupState ?? { phase: "idle" },
    backup: async (step) => {
      calls.backup.push(step);
    },
    onBackup: (cb) => sub(backupCbs, cb),
    pickWorkspace: async () => {
      calls.pickWorkspace += 1;
      return opts.pickWorkspaceResult ?? null;
    },
    setWorkspace: async (sid, path) => {
      calls.setWorkspace.push([sid, path]);
      return opts.setWorkspaceResult ?? { ok: true };
    },
    resetWorkspace: async (sid) => {
      calls.resetWorkspace.push(sid);
      return { ok: true };
    },
    pickAttachments: async () => {
      calls.pickAttachments += 1;
      return opts.pickAttachmentsResult ?? null;
    },
    attachFiles: async (sid, paths) => {
      calls.attachFiles.push([sid, paths]);
      return (await opts.attachFilesResult) ?? { ok: true };
    },
    removeAttachment: async (sid, path) => {
      calls.removeAttachment.push([sid, path]);
      return opts.removeAttachmentResult ?? { ok: true };
    },
    stageImages: async (sid, inputs) => {
      calls.stageImages.push([sid, inputs]);
      if (opts.stageImagesResult !== undefined) return opts.stageImagesResult;
      // Default: split by EXTENSION. The real main process decides by magic
      // bytes — a mock cannot, and must not pretend to — but it does have to
      // route documents to `not_image` the way the real one does, or every
      // document test here would silently stage instead of ingesting.
      const staged: StagedImageInfo[] = [];
      const rejected: { name: string; reason: string }[] = [];
      inputs.forEach((input, i) => {
        const name =
          input.name ??
          (input.path ?? "").split(/[\\/]/).at(-1) ??
          `image-${i}.png`;
        if (!/\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) {
          rejected.push({ name, reason: "not_image" });
          return;
        }
        staged.push({
          // Positional ids so a test can predict them.
          id: `staged-${staged.length}`,
          name,
          path: `.herta/attachments/${sid}/${name}`,
          width: 800,
          height: 600,
        });
      });
      // The per-message picture cap, whole-batch like the real handler, which
      // counts pictures alone. The real one also counts what is ALREADY
      // staged; this mock is stateless across calls, so a cross-call
      // accumulation test seeds `stageImagesResult` instead.
      if (staged.length > 5) {
        return { ok: false, message: "five images per message" };
      }
      return { ok: true, staged, rejected };
    },
    unstageImage: async (sid, id) => {
      calls.unstageImage.push([sid, id]);
      return opts.unstageImageResult ?? true;
    },
    // jsdom Files have no real path; the mock returns the name so a drop test
    // can assert what got forwarded without pretending to know a temp path.
    pathForFile: (file) => {
      calls.pathForFile += 1;
      return file.name;
    },
    settingKeys: SETTING_KEYS.filter((k) => settingRows[k] !== undefined),
    getSetting: async (key) => settingRow(key).get(),
    setSetting: async (key, value) => settingRow(key).set(value),
    getDeepSeekKeyStatus: async () => {
      calls.getDeepSeekKeyStatus += 1;
      return keyStatus;
    },
    setDeepSeekKey: async (key) => {
      calls.setDeepSeekKey.push(key);
      if (opts.rejectDeepSeekKey) return refusedKey(opts.rejectDeepSeekKey);
      const trimmed = key.trim();
      keyStatus =
        trimmed.length === 0
          ? { set: false, hint: null, encrypted: false }
          : {
              set: true,
              hint: trimmed.length >= 4 ? trimmed.slice(-4) : null,
              encrypted: true,
            };
      return {
        ok: true,
        encrypted: keyStatus.encrypted,
        status: keyStatus,
        unverified: false,
      };
    },
    clearDeepSeekKey: async () => {
      calls.clearDeepSeekKey += 1;
      keyStatus = { set: false, hint: null, encrypted: false };
      return { ok: true, status: keyStatus };
    },
    ...(opts.omitProviderKeys === true
      ? {}
      : {
          getProviderKeyStatus: async (provider: OtherProvider) =>
            providerKeys[provider],
          setProviderKey: async (provider: OtherProvider, key: string) => {
            calls.setProviderKey.push([provider, key]);
            if (opts.rejectProviderKey) {
              return refusedKey(opts.rejectProviderKey);
            }
            const trimmed = key.trim();
            providerKeys[provider] = {
              set: true,
              hint: trimmed.length >= 4 ? trimmed.slice(-4) : null,
              encrypted: true,
            };
            return {
              ok: true as const,
              encrypted: true,
              status: providerKeys[provider],
              unverified: false,
            };
          },
          clearProviderKey: async (provider: OtherProvider) => {
            calls.clearProviderKey.push(provider);
            providerKeys[provider] = noKey;
            return { ok: true as const, status: noKey };
          },
          checkModel: async (
            role: ModelRoleId,
            provider: ProviderId,
            name: string,
          ): Promise<ModelCheckResult> => {
            calls.checkModel.push([role, provider, name]);
            if (opts.checkModelResult !== undefined) {
              const r = opts.checkModelResult;
              if (r.ok) {
                typedRows = [
                  ...typedRows.filter((m) => m.id !== r.id),
                  {
                    id: r.id,
                    provider,
                    label: r.label,
                    preferred: false,
                    typed: true,
                  },
                ];
                return { ...r, config: modelConfigNow() };
              }
              return r;
            }
            const prefix = MOCK_CATALOG.prefixes?.[provider] ?? "";
            const flat = name.trim().toLowerCase().replace(/\s+/g, "-");
            if (flat === "") return { ok: false, reason: "empty" };
            const id = flat.startsWith(prefix) ? flat : `${prefix}${flat}`;
            if (role === "herta" && id.includes("sonnet")) {
              return { ok: false, reason: "not_for_role", id };
            }
            if (id.includes("nope")) {
              return { ok: false, reason: "unknown_model", id, status: 404 };
            }
            const label = id
              .slice(prefix.length)
              .split("-")
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ");
            typedRows = [
              ...typedRows.filter((m) => m.id !== id),
              { id, provider, label, preferred: false, typed: true },
            ];
            return { ok: true, id, label, config: modelConfigNow() };
          },
          forgetModel: async (id: string): Promise<ModelConfig> => {
            calls.forgetModel.push(id);
            typedRows = typedRows.filter((m) => m.id !== id);
            return modelConfigNow();
          },
        }),
    ...(opts.workspaceFiles !== undefined
      ? {
          listWorkspaceFiles: async () => {
            calls.listWorkspaceFiles += 1;
            return {
              files: [...(opts.workspaceFiles as readonly string[])],
              truncated: false,
            };
          },
        }
      : {}),
    ...(opts.sessionActions !== undefined
      ? {
          renameSession: async (id: string, title: string) => {
            calls.renameSession.push([id, title]);
            const r = opts.sessionActions?.renameResult;
            if (r !== undefined) return r;
            const clean = title.trim();
            return clean === ""
              ? { ok: false as const }
              : { ok: true as const, title: clean };
          },
          readSessionForExport: async (id: string) => {
            calls.readSessionForExport.push(id);
            const src = opts.sessionActions?.exportSource;
            return src === undefined
              ? { sessionId: id, title: null, lang: "zh" as const, record: [] }
              : src;
          },
          saveSessionExport: async (name: string, markdown: string) => {
            calls.saveSessionExport.push([name, markdown]);
            return opts.sessionActions?.saveResult ?? { saved: true };
          },
        }
      : {}),
    ...(opts.deviceSceneResult !== undefined
      ? { getDeviceScene: async () => opts.deviceSceneResult === true }
      : {}),
    downloadVoiceModel: async () => {
      calls.downloadVoiceModel += 1;
      pushVoiceModel({ ...voiceModel, phase: "downloading", receivedBytes: 0 });
      pushVoiceModel({
        ...voiceModel,
        phase: "ready",
        receivedBytes: voiceModel.totalBytes,
      });
      return voiceModel;
    },
    installVoiceModelFile: async () => {
      calls.installVoiceModelFile += 1;
      pushVoiceModel({ ...voiceModel, phase: "installing", receivedBytes: 0 });
      pushVoiceModel({ ...voiceModel, phase: "ready" });
      return voiceModel;
    },
    cancelVoiceModelDownload: async () => {
      calls.cancelVoiceModelDownload += 1;
      pushVoiceModel({ ...voiceModel, phase: "absent", receivedBytes: 0 });
    },
    removeVoiceModel: async () => {
      calls.removeVoiceModel += 1;
      pushVoiceModel({ ...voiceModel, phase: "absent", receivedBytes: 0 });
      return voiceModel;
    },
    onVoiceModel: (cb) => sub(voiceModelCbs, cb),
    setVoiceEngine: async (engine) => {
      calls.setVoiceEngine.push(engine);
      voiceEngine = engine;
      // Main makes the clone unasked when the cloud is chosen with a key.
      if (
        engine === "minimax" &&
        (minimaxKey.set || minimaxPlanKey.set) &&
        minimaxVoice.phase !== "ready"
      ) {
        mockPrepare();
      }
    },
    getMiniMaxKeyStatus: async () => minimaxKey,
    setMiniMaxKey: async (key) => {
      calls.setMiniMaxKey.push(key);
      if (opts.rejectMiniMaxKey === true) {
        return { ok: false, reason: "rejected" };
      }
      const trimmed = key.trim();
      minimaxKey = {
        set: true,
        hint: trimmed.slice(-4),
        encrypted: true,
      };
      // Main forgets the old clone and, with the cloud chosen, makes a new
      // one right away.
      pushMiniMax({ phase: "absent" });
      if (voiceEngine === "minimax") mockPrepare();
      return {
        ok: true,
        encrypted: true,
        unverified: opts.offlineMiniMax === true,
        status: minimaxKey,
      };
    },
    clearMiniMaxKey: async () => {
      calls.clearMiniMaxKey += 1;
      minimaxKey = { set: false, hint: null, encrypted: false };
      return { ok: true, status: minimaxKey };
    },
    getMiniMaxPlanKeyStatus: async () => minimaxPlanKey,
    setMiniMaxPlanKey: async (key) => {
      calls.setMiniMaxPlanKey.push(key);
      if (opts.rejectMiniMaxKey === true) {
        return { ok: false, reason: "rejected" };
      }
      minimaxPlanKey = {
        set: true,
        hint: key.trim().slice(-4),
        encrypted: true,
      };
      // The plan key never touches an existing clone; with none, main
      // tries for one (adoption on a real account).
      if (voiceEngine === "minimax" && minimaxVoice.phase !== "ready") {
        mockPrepare();
      }
      return {
        ok: true,
        encrypted: true,
        unverified: opts.offlineMiniMax === true,
        status: minimaxPlanKey,
      };
    },
    clearMiniMaxPlanKey: async () => {
      calls.clearMiniMaxPlanKey += 1;
      minimaxPlanKey = { set: false, hint: null, encrypted: false };
      return { ok: true, status: minimaxPlanKey };
    },
    prepareMiniMaxVoice: async () => {
      calls.prepareMiniMaxVoice += 1;
      mockPrepare();
      return minimaxVoice;
    },
    onMiniMaxVoice: (cb) => sub(minimaxCbs, cb),
    onMiniMaxSpeech: (cb) => sub(minimaxSpeechCbs, cb),
    onWorkspace: (cb) => sub(workspaceCbs, cb),
    onRepo: (cb) => sub(repoCbs, cb),
    onLive: (cb) => sub(liveCbs, cb),
    onAttachProgress: (cb) => sub(attachProgressCbs, cb),
    refreshRepo: async () => {
      calls.refreshRepo += 1;
    },
    onRecord: (cb) => sub(recordCbs, cb),
    onOverlay: (cb) => sub(overlayCbs, cb),
    onSpeech: (cb) => sub(speechCbs, cb),
    onAgent: (cb) => sub(agentCbs, cb),
    onTurn: (cb) => sub(turnCbs, cb),
    onReset: (cb) => sub(resetCbs, cb),
    onTitle: (cb) => sub(titleCbs, cb),
    onSessionDeleted: (cb) => sub(deletedCbs, cb),
    onSessionsAdded: (cb) => sub(addedCbs, cb),
    onNavBlocked: (cb) => sub(navBlockedCbs, cb),
    onVoice: (cb) => sub(voiceCbs, cb),
  };

  return {
    bridge,
    calls,
    emitRecord: (e) => {
      for (const cb of recordCbs) cb(e);
    },
    setFullRecord: (record) => {
      fullRecord = record;
    },
    emitOverlay: (e) => {
      for (const cb of overlayCbs) cb(e);
    },
    emitSpeech: (e) => {
      for (const cb of speechCbs) cb(e);
    },
    emitAgent: (e) => {
      for (const cb of agentCbs) cb(e);
    },
    emitTurn: (e) => {
      for (const cb of turnCbs) cb(e);
    },
    emitReset: (e) => {
      for (const cb of resetCbs) cb(e);
    },
    emitTitle: (e) => {
      for (const cb of titleCbs) cb(e);
    },
    emitSessionDeleted: (e) => {
      for (const cb of deletedCbs) cb(e);
    },
    emitWorkspace: (e) => {
      for (const cb of workspaceCbs) cb(e);
    },
    emitRepo: (e) => {
      for (const cb of repoCbs) cb(e);
    },
    emitResume: (e) => {
      for (const cb of resumeCbs) cb(e);
    },
    emitUndo: (e) => {
      for (const cb of undoCbs) cb(e);
    },
    emitLive: (e) => {
      for (const cb of liveCbs) cb(e);
    },
    emitAttachProgress: (e) => {
      for (const cb of attachProgressCbs) cb(e);
    },
    emitVoice: (e) => {
      for (const cb of voiceCbs) cb(e);
    },
    emitUpdate: (e) => {
      for (const cb of updateCbs) cb(e);
    },
    emitBackup: (e) => {
      for (const cb of backupCbs) cb(e);
    },
    emitSessionsAdded: (e) => {
      for (const cb of addedCbs) cb(e);
    },
    emitVoiceModel: (e) => pushVoiceModel(e),
    emitMiniMaxVoice: (e) => pushMiniMax(e),
    emitMiniMaxSpeech: (e) => pushMiniMaxSpeech(e),
    emitNavBlocked: (e) => {
      for (const cb of navBlockedCbs) cb(e);
    },
    emitWindowMaximized: (maximized) => {
      for (const cb of windowMaximizedCbs) cb(maximized);
    },
    emitWindowFullScreen: (fullScreen) => {
      for (const cb of windowFullScreenCbs) cb(fullScreen);
    },
    emitOpenSettings: () => {
      for (const cb of openSettingsCbs) cb();
    },
    emitCloseRequested: () => {
      for (const cb of closeRequestedCbs) cb();
    },
  };
}

/** `bridge` with `key` read and/or written by `row` (owner 2026-11-23: the
 *  settings are one keyed pair, so a test that changes one setting wraps the
 *  pair instead of replacing a method). The key joins `settingKeys`. */
export function withSetting<K extends SettingKey>(
  bridge: HertaBridge,
  key: K,
  row: {
    readonly get?: () => Promise<SettingReads[K]>;
    readonly set?: (value: SettingWrites[K]) => Promise<void>;
  },
): HertaBridge {
  // The pair as it is now: `Object.assign(mock.bridge, withSetting(...))`
  // replaces it, and the wrapper must not then call itself.
  const baseGet = bridge.getSetting;
  const baseSet = bridge.setSetting;
  const getSetting = (<J extends SettingKey>(k: J) =>
    k === (key as SettingKey) && row.get !== undefined
      ? row.get()
      : baseGet(k)) as HertaBridge["getSetting"];
  const setSetting = (<J extends SettingKey>(k: J, value: SettingWrites[J]) =>
    k === (key as SettingKey) && row.set !== undefined
      ? row.set(value as unknown as SettingWrites[K])
      : baseSet(k, value)) as HertaBridge["setSetting"];
  return {
    ...bridge,
    settingKeys: bridge.settingKeys.includes(key)
      ? bridge.settingKeys
      : [...bridge.settingKeys, key],
    getSetting,
    setSetting,
  };
}

/** `bridge` as a host without `keys`: their rows hide. */
export function withoutSettings(
  bridge: HertaBridge,
  ...keys: readonly SettingKey[]
): HertaBridge {
  return {
    ...bridge,
    settingKeys: bridge.settingKeys.filter((k) => !keys.includes(k)),
  };
}
