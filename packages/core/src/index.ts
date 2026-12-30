export {
  type ApprovalPersistence,
  ApprovalPolicy,
  type ApprovalPolicyOpts,
  type ApprovalPreflight,
} from "./approval-policy.js";
export {
  type AtomicWriteOptions,
  renameWithRetry,
  writeFileAtomic,
  writeFileAtomicSync,
} from "./atomic-write.js";
export {
  BACKEND_CONTRACT,
  type BackendBuildInput,
  BackendContextBuilder,
  type BackendContextBuilderDeps,
  darwinBackendHostNote,
  minimalBackendContract,
  type RepoContextDirtyFile,
  type RepoContextSnapshot,
  type RepoInProgressState,
  type RepoRecentCommit,
  renderRepoContext,
  serializeUserHistory,
} from "./backend/backend-context-builder.js";
export {
  type BackendTurnDeps,
  type BackendTurnHandle,
  partitionToolCalls,
  runBackendTurnLoop,
  summarizeShellCommand,
  type ToolCallBatch,
} from "./backend/backend-turn-loop.js";
export {
  BackgroundHost,
  type BackgroundProcess,
} from "./backend/background-host.js";
export {
  CodingAgentRuntime,
  type CodingAgentRuntimeDeps,
  type RepoSnapshot,
  type ResumeBriefOptions,
  type RunBriefOptions,
} from "./backend/coding-agent-runtime.js";
export {
  type BackendPromptBudget,
  DEFAULT_BACKEND_PROMPT_BUDGET,
  estimateFrameBaseTokens,
  estimateMessagesTokens,
  type FitResult,
  fitMessagesToBudget,
} from "./backend/context-budget.js";
export {
  currentJournalHost,
  DISPATCH_JOURNAL_VERSION,
  DispatchJournal,
  type DispatchJournalEntry,
  dispatchJournalDir,
  dispatchJournalPath,
  hashFile,
  type JournalFrameInputs,
  type JournalHost,
  type JournalProcessFate,
  type JournalSpawnRole,
  type JournalStartEntry,
  journalLastAlive,
  journalUnavailableResult,
  markJournalOpen,
  openJournalIndexPath,
  parseDispatchJournal,
  readDispatchJournal,
  readJournalIndex,
} from "./backend/dispatch-journal.js";
export {
  type OpenDispatch,
  openDispatch,
  planResume,
  planSeal,
  processLine,
  type ResumableRun,
  type ResumePlan,
  resumableRun,
  type SealedCall,
  type SealedProcess,
  type SealPlan,
  type StopCause,
} from "./backend/journal-seal.js";
export {
  type RenderScopedMemoryOptions,
  renderScopedMemory,
  SCOPED_MEMORY_MAX_CHARS,
  SCOPED_MEMORY_MAX_ITEM_CHARS,
  SCOPED_MEMORY_MAX_ITEMS,
  SCOPED_MEMORY_MAX_WHY_CHARS,
  type ScopedMemory,
  scopedMemory,
} from "./backend/scoped-memory.js";
export {
  type ModelInferenceResult,
  streamModelInference,
} from "./backend/stream-model-inference.js";
export {
  toolMessageContent,
  toolResultPayloadJson,
} from "./backend/tool-message-content.js";
export {
  PERSIST_PREVIEW_CHARS,
  PERSIST_RESULT_THRESHOLD_CHARS,
  type PersistOutcome,
  persistOversizedResult,
} from "./backend/tool-result-persistence.js";
export {
  restoreUndo,
  type UndoOutcome,
  undoSpan,
} from "./backend/undo-restore.js";
export {
  readUndoIndex,
  UNDO_SESSION_MAX_BYTES,
  type UndoIndexEntry,
  type UndoMark,
  type UndoSegment,
  type UndoSegmentView,
  UndoStore,
  undoBlobPath,
  undoSegments,
  undoStoreDir,
} from "./backend/undo-store.js";
export { ExecutionReportBuilder } from "./bridge/report-builder.js";
export type * from "./bridge/types.js";
export {
  type BrowserFailure,
  type BrowserHost,
  BrowserHostError,
  type BrowserOpVerb,
  browserOpArg,
  browserOpVerb,
  isBrowserOpVerb,
  isLoopbackHost,
  isLoopbackUrl,
  type PageActed,
  type PageAction,
  type PageElements,
  type PageNavigated,
  type PageNavigation,
  type PageRead,
  type PageReadRequest,
  type PageShot,
  type PageView,
} from "./browser-host.js";
export { abortError, errorMessage, isAbortError } from "./errors.js";
export type { EventBus } from "./event-bus.js";
export { InMemoryEventBus, publishWithLayer } from "./event-bus.js";
export {
  type Finding,
  FindingsLedger,
  MAX_FINDINGS,
} from "./findings-ledger.js";
export { ensureHertaGitignore } from "./herta-dir-gitignore.js";
export type {
  MemoryItem,
  MemoryKind,
  MemoryManager,
  MemoryQuery,
  MemoryReplaceOutcome,
} from "./memory-manager.js";
export {
  MEMORY_HANDLE_LENGTH,
  MEMORY_KINDS,
  memoryConfirmedAt,
  memoryHandle,
  NoopMemoryManager,
  normalizeMemoryHandle,
} from "./memory-manager.js";
export {
  isPathInside,
  isPathInsideWith,
  type PathApi,
  type PathContainmentOptions,
} from "./path-containment.js";
export {
  CALL_ERROR_DENY_CODES,
  REFUSAL_DENY_CODES,
} from "./permission-deny-codes.js";
export type {
  AskAnswer,
  AskResolver,
  CommandConsequence,
  LineSpan,
  LinkLead,
  PermissionDecision,
  PermissionEngine,
  PermissionRule,
  ReviewerDenial,
  RiskLevel,
  RuleVerdict,
} from "./permission-engine.js";
export {
  NoopPermissionEngine,
  RulePermissionEngine,
} from "./permission-engine.js";
export {
  binaryBasename,
  EXEC_WRAPPER_PROGRAMS,
  isInterpreted,
  isProjectTest,
  packageExecCommand,
  pinnedScript,
  programScope,
  RUNS_ITS_ARGUMENTS,
  runnerSubcommand,
  SCRIPT_INTERPRETERS,
} from "./program-identity.js";
export { ReadLedger, type ReadLedgerEntry } from "./read-ledger.js";
export {
  isServerOpVerb,
  type LaunchEntry,
  type ServerFailure,
  type ServerHost,
  ServerHostError,
  type ServerLogs,
  type ServerOpVerb,
  type ServerPortHolder,
  type ServerStarted,
  type ServerStarter,
  type ServerState,
  type ServerStatus,
  serverOpArg,
  serverOpVerb,
} from "./server-host.js";
export {
  permissionCacheScope,
  permissionRemembers,
  type RememberReach,
  type Remembers,
  SessionApprovalCache,
  wireTaskScopedApprovalCache,
} from "./session-approval-cache.js";
export {
  deleteSessionFiles,
  recapCachePath,
} from "./session-io/delete-session-files.js";
export {
  EVIDENCE_CONFIRM_MS,
  EVIDENCE_KEEP_DAYS,
  removeSessionEvidence,
  sessionWorkspaces,
  sweepEvidence,
  sweepEvidenceSoon,
} from "./session-io/evidence-retention.js";
export { importLegacyReviewChoices } from "./session-io/import-review-choices.js";
export {
  type ListSessionsOpts,
  listSessionHeaders,
  listSessions,
  type SessionHeaderEntry,
  type SessionListEntry,
} from "./session-io/list-sessions.js";
export {
  countWorkspaceFiles,
  managedWorkspaceDir,
  type TrashItem,
  type WorkspaceFileCount,
} from "./session-io/managed-workspace.js";
export {
  type LastTurnEnd,
  readSessionFile,
  readSessionFileAsync,
  type SessionFileContents,
  SessionFileError,
  type SessionFileErrorCode,
  type SessionMeta,
} from "./session-io/read-session-file.js";
export { entryOf } from "./session-io/session-entry.js";
export {
  readSessionTitle,
  readSessionTopics,
  type SessionTopic,
  writeSessionTitle,
} from "./session-io/session-title-sidecar.js";
export {
  type ForNewSessionOpts,
  type ForResumeOpts,
  RecordUnsavedError,
  V2RecordPersister,
} from "./session-io/v2-record-persister.js";
export {
  compareNarrativeFiles,
  defaultWorkspaceFor,
  dreamDirFor,
  harnessHomeDir,
  narrativeDirFor,
  narrativeDirName,
  resolveEffectiveWorkspace,
  reviewChoicesFileFor,
  trailblazerNotesFileName,
  workspacesBaseDir,
} from "./session-io/workspace-paths.js";
export {
  aliasBanzhuanDisplay,
  aliasBanzhuanPlain,
  aliasBrickInput,
  aliasQuotedTrigger,
  BRICK_INPUT_MENTION,
  brickQueryVariant,
  dealiasBrickDraft,
  INLINE_CODE_SPAN,
  mapOutsideInlineSpans,
  mapOutsideQuotation,
  quotationRanges,
} from "./text/banzhuan-alias.js";
export { countDiffLines, countDiffLinesFor } from "./text/diff-lines.js";
export { estimatePromptTokens } from "./text/estimate-prompt-tokens.js";
export { iconvNameOf } from "./text/file-encoding.js";
export {
  composeMarkerSummary,
  type MarkerSummaryLabels,
  type TestRollup,
  testRollup,
} from "./text/marker-summary.js";
export {
  namePickedElements,
  pageElementWords,
} from "./text/page-element.js";
export {
  type PageMarkerLang,
  pageMarkerLine,
  pageMarkerShape,
} from "./text/page-marker.js";
export { nameQuotedPages, quotedPageUrls } from "./text/quoted-pages.js";
export {
  repoPathInsideWorkspace,
  workspaceRelativeRepoPath,
} from "./text/repo-path.js";
export { showHidden, stripDisplayUnsafe } from "./text-sanitize.js";
export type { ToolRegistry } from "./tool-registry.js";
export { InMemoryToolRegistry } from "./tool-registry.js";
export { TranscriptStore } from "./transcript-store.js";
export type * from "./types/approval-overlay.js";
export type * from "./types/completion-provider.js";
export type * from "./types/errors.js";
export type * from "./types/events.js";
export type * from "./types/prompt.js";
export type * from "./types/provider.js";
export {
  type CutoffOutcome,
  type CutoffStep,
  type DocumentFormat,
  type DoneMarkerSummary,
  type EvidenceSection,
  type HertaBlock,
  isSystemBlockLabel,
  type PickedElement,
  SYSTEM_BLOCK_LABELS,
  type SystemBlock,
  type SystemBlockDigest,
  type SystemBlockLabel,
  type TerminalRecord,
  type TerminalRecordBlock,
  type UndoFileResult,
  type UserBlock,
  type UserWhen,
} from "./types/terminal-record.js";
export type * from "./types/tool.js";
export type * from "./types/transcript.js";
export { UNDOABLE_WRITE_CODES, undoableWrite } from "./undoable-write.js";
export {
  type ActorTurnNote,
  type BackendRunNote,
  type ReviewNote,
  reportUsageNote,
  type SupervisorNote,
  setUsageNoteSink,
  type UsageNote,
  type UsageNoteSink,
  type WebNote,
} from "./usage-note.js";
export {
  type WebClient,
  WebClientError,
  type WebFailure,
  type WebPage,
  type WebSearchHit,
} from "./web-client.js";
export {
  importLegacyChoices,
  legacyChoicesImported,
  readLegacyChoice,
  WorkspacePermissions,
  workspaceKey,
} from "./workspace-permissions.js";
