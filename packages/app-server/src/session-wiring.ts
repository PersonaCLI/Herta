/**
 * Session wiring shared by BOTH front-ends of the v0.2 runtime — the desktop
 * host (`SessionImpl.create`) and the dev CLI (`packages/cli/src/app/main.ts`).
 *
 * Until 2026-08-19 each bootstrap assembled the identical stack by hand —
 * tool registry + contract fallback, permission engine + rules, backend
 * context builder, runtime factory, static prefix + own-dream exclusions,
 * opening seed, router/supervisor providers, prompt dump, recap — with
 * "mirrors the other one" comments pointing both ways, and the mirror broke
 * once (the CLI fed an EN session the zh dream manifest). `buildRecapRuntime`
 * had already been extracted for exactly this reason; this module finishes
 * the job. What stays in each caller is what genuinely differs: how asks are
 * presented (stdout prompt vs GUI overlay), where speech streams (terminal
 * renderer vs bus sink), voice cues, titles.
 *
 * Two layers, two factories:
 *   - `createBackendStack`  — the silent 板砖 side (D6): tools, permissions,
 *     context builder, per-dispatch `CodingAgentRuntime` factory, event bus.
 *   - `createActorStack`    — Herta's side (D8): providers, static prefix,
 *     opening, meta-think/hints/supervisor, recap, prompt dump.
 * The caller constructs the `V2ActorDriver` from the two (its sink and voice
 * callbacks are the front-end's own).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AgentEvent,
  type AskResolver,
  BACKEND_CONTRACT,
  BackendContextBuilder,
  type BrowserHost,
  CodingAgentRuntime,
  type CompletionProviderAdapter,
  darwinBackendHostNote,
  dreamDirFor,
  type EventBus,
  errorMessage,
  InMemoryEventBus,
  InMemoryToolRegistry,
  narrativeDirFor,
  type ProviderAdapter,
  RulePermissionEngine,
  type ServerHost,
  SessionApprovalCache,
  sweepEvidenceSoon,
  type TerminalRecord,
  type TerminalRecordBlock,
  type WebClient,
  WorkspacePermissions,
  wireTaskScopedApprovalCache,
} from "@herta/core";
import {
  type ActorChat,
  type ActorHints,
  buildRecapRuntime,
  buildStaticHertaPrefix,
  type ChatHints,
  chatCompletion,
  type DriverSessionScope,
  flowChatFrame,
  flowWordJudge,
  hertaWordOn,
  loadActorHints,
  loadChatHints,
  loadChatMetaThinkCorpus,
  loadMetaThinkCorpus,
  type MetaThinkCorpus,
  materializeSeedFeian,
  type OpeningChoice,
  type PromptLang,
  pickOpening,
  type RecapRuntime,
  readRecapCache,
  type StaticHertaPrefix,
  type StaticPrefixRebuilder,
  supervisorReferenceFor,
  type V2ActorDriverDeps,
  validRecapBoundary,
} from "@herta/herta";
// The narrow entry, NOT the package root: the root is the whole knowledge
// package — ingest, voice tooling, the SQLite store and its native addon —
// and cost the unbundled CLI ~470 ms on every start for these three names
// (measured 2026-09-21; see knowledge/src/dream-prompt.ts).
import {
  readManifest,
  resolveDreamConfig,
  selectPromptExclusions,
} from "@herta/knowledge/dream-prompt";
import { FileMemoryManager } from "@herta/memory";
import {
  type AnthropicEffort,
  type ApiKey,
  anthropicProvider,
  deepseekCompletionProvider,
  deepseekProvider,
  deepseekWebClient,
  type GeminiThinkingLevel,
  geminiProvider,
  type OpenAIEffort,
  openaiProvider,
} from "@herta/providers";
import {
  actorFormOf,
  type BackendEffort,
  claudeEffort as catalogClaudeEffort,
  geminiThinkingLevel as catalogGeminiThinkingLevel,
  gptEffort as catalogGptEffort,
  estimatedWindowOf,
  type ProviderId,
  providerOf,
  readsImages,
} from "@herta/providers/catalog";
import {
  browserActTool,
  browserNavigateTool,
  browserReadTool,
  browserScreenshotTool,
  createMinimalTools,
  type DigestModel,
  describeRepoContext,
  diffCommittedRange,
  digestToolFor,
  findBash,
  PersistentShell,
  type PictureShrinker,
  primeConsoleEncoding,
  primeShellPaths,
  probeRepoState,
  registerBrowserRules,
  registerDevServer,
  registerMinimalRules,
  registerWebRules,
  shellWorkspaceHint,
  viewImageToolFor,
} from "@herta/tools";
import type { FlowWord } from "./flow/flow-pipeline.js";
import type { AppServerConfig, OtherProviderKeys } from "./types.js";
import { WorkspaceMissingError, workspaceReady } from "./workspace-ready.js";

// The usage log (token counts per model call) — a host that builds its
// stacks by hand, as the CLI does, installs it from the same entry point.
// ADR 0075: the automatic reviewer — the desktop session mounts it itself;
// the CLI, a front-end over this same wiring, mounts it from here.
export {
  AutoReviewer,
  defaultReviewModel,
  ownerAnswers,
  type ReviewDeps,
  reviewBeforeCard,
  reviewTakes,
} from "./auto-review.js";
export { installUsageLog } from "./usage-log.js";

// ── Backend stack ───────────────────────────────────────────────────────────

/**
 * The BACKEND provider makes no transport retries of its own (2026-09-03).
 *
 * Two retry layers used to stack: the provider's `retryPost` retried a 429
 * or 5xx twice per call (0.5 s, 1 s), and the backend turn loop's
 * `BackendRetryState` then retried the whole call again and again — so one
 * persistent rate limit cost three times the full-prompt POSTs of the backend
 * frame, against an API that was already saying "slow down". The loop's
 * policy is the one designed for this (named reasons, jittered backoff, the
 * wait the provider asks for, a window of two to three minutes), so the
 * backend provider runs with the transport layer's retries off and lets the
 * policy pace. The actor and the sidecars keep the provider default — they
 * have no loop above them.
 */
export const BACKEND_PROVIDER_MAX_RETRIES = 0;

/**
 * Whose API serves a backend model (ADR 0088): the catalog's word, else the
 * name's prefix — `claude-` is Anthropic's, `gpt-` OpenAI's, `gemini-`
 * Google's, anything else DeepSeek's.
 */
export function backendProviderOf(model: string): ProviderId {
  return providerOf(model);
}

/** ADR 0081's effort for a GPT model: as for Claude, "off" is the lowest
 *  effort every one of them takes ("none" is refused on Astra and Sol). */
export function gptEffort(thinking: BackendEffort): OpenAIEffort {
  return catalogGptEffort(thinking);
}

/** ADR 0081's effort for a Gemini model as its thinking level. Thinking
 *  cannot be turned off; "max" is the highest the model has (Carbon stops at
 *  "high", Neon and Hydrogen go to "xhigh"). */
export function geminiThinkingLevel(
  model: string,
  thinking: BackendEffort,
): GeminiThinkingLevel {
  return catalogGeminiThinkingLevel(model, thinking);
}

/** ADR 0081's effort for a Claude model. These models cannot turn their
 *  thinking off, so "off" is the lowest effort; nothing chosen is "high". */
export function claudeEffort(thinking: BackendEffort): AnthropicEffort {
  return catalogClaudeEffort(thinking);
}

/**
 * The backend (板砖) model's provider, built the ONE way both hosts build it
 * (2026-09-03). The desktop session and the CLI each spelled this out —
 * model, thinking level, the retry constant, the base-URL lever — and the
 * two had already parted on a neighbour (the vision rule below). What
 * differs per host stays with the host: WHERE the model name and the
 * thinking level come from (Settings vs. env). `thinking` accepts the
 * Settings vocabulary ("off") and the CLI's (`false`) alike; absent →
 * "high". Per the DeepSeek doc (2026-09-10) both `deepseek-flash` and
 * `deepseek-v4-pro` take low / high / max; thinking is on by default at
 * "high" when the block is omitted.
 */
export function createBackendProvider(opts: {
  readonly apiKey: ApiKey;
  readonly model: string;
  readonly thinking?: "low" | "high" | "max" | "off" | false;
  /** The dev-only chaos/staging base URL (see AppServerConfig.providers). */
  readonly baseUrl?: string;
  /** The keys for a `claude-`, `gpt-` or `gemini-` model (ADR 0088 step 1:
   *  from the env). No key is the adapter's own `missing-key` failure at the
   *  dispatch, which names what is missing. */
  readonly anthropicApiKey?: string;
  readonly openaiApiKey?: string;
  readonly geminiApiKey?: string;
  /** Test seam. */
  readonly fetchImpl?: typeof fetch;
}): ProviderAdapter {
  const fetchImpl =
    opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {};
  switch (backendProviderOf(opts.model)) {
    case "anthropic":
      return anthropicProvider({
        site: "backend",
        apiKey: opts.anthropicApiKey ?? "",
        model: opts.model,
        effort: claudeEffort(opts.thinking),
        ...fetchImpl,
      });
    case "openai":
      return openaiProvider({
        site: "backend",
        apiKey: opts.openaiApiKey ?? "",
        model: opts.model,
        effort: gptEffort(opts.thinking),
        ...fetchImpl,
      });
    case "gemini":
      return geminiProvider({
        site: "backend",
        apiKey: opts.geminiApiKey ?? "",
        model: opts.model,
        thinkingLevel: geminiThinkingLevel(opts.model, opts.thinking),
        ...fetchImpl,
      });
    case "deepseek":
      break;
  }
  return deepseekProvider({
    site: "backend",
    apiKey: opts.apiKey,
    model: opts.model,
    thinking:
      opts.thinking === "off" || opts.thinking === false
        ? false
        : (opts.thinking ?? "high"),
    // The turn loop's retry policy paces a rate limit; the transport must
    // not stack its own retries under it (see the constant).
    maxRetries: BACKEND_PROVIDER_MAX_RETRIES,
    emptyIsDropped: true,
    ...(opts.baseUrl !== undefined ? { baseUrl: opts.baseUrl } : {}),
    ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
  });
}

/**
 * 板砖's adapter for the live choice (ADR 0081, ADR 0088): built when a
 * dispatch first asks, and again when the model, the effort or the selected
 * provider's key has changed since — a key set in Settings lands at the next
 * dispatch, never inside a run (a run in flight keeps the adapter it started
 * with). DeepSeek's key is read live through `apiKey`, so it is not part of
 * what is compared.
 */
export function liveBackendProvider(opts: {
  readonly models: () => {
    readonly backendModel: string;
    readonly thinking?: "low" | "high" | "max" | "off" | false;
  };
  readonly providerKeys: () => OtherProviderKeys;
  readonly apiKey: ApiKey;
  readonly baseUrl?: string;
  /** Test seam: what builds the adapter. */
  readonly build?: typeof createBackendProvider;
}): () => ProviderAdapter {
  const build = opts.build ?? createBackendProvider;
  let builtFor = "";
  let built: ProviderAdapter | null = null;
  return () => {
    const m = opts.models();
    const keys = opts.providerKeys();
    const provider = backendProviderOf(m.backendModel);
    const providerKey = provider === "deepseek" ? "" : (keys[provider] ?? "");
    const want = `${m.backendModel}|${String(m.thinking ?? "")}|${providerKey}`;
    if (built === null || want !== builtFor) {
      built = build({
        apiKey: opts.apiKey,
        model: m.backendModel,
        ...(m.thinking !== undefined ? { thinking: m.thinking } : {}),
        ...(opts.baseUrl !== undefined ? { baseUrl: opts.baseUrl } : {}),
        ...(keys.anthropic !== undefined
          ? { anthropicApiKey: keys.anthropic }
          : {}),
        ...(keys.openai !== undefined ? { openaiApiKey: keys.openai } : {}),
        ...(keys.gemini !== undefined ? { geminiApiKey: keys.gemini } : {}),
      });
      builtFor = want;
    }
    return built;
  };
}

/**
 * Whether the backend MODEL can read a picture (ADR 0048 §5). Derived from
 * the model name rather than a separate setting — the capability IS the
 * model, and two switches that could disagree would eventually disagree.
 * Since the 2026-09 API the flash itself reads images: `deepseek-flash`
 * (V4.1 Flash) sees, and so does the retired `deepseek-v4-flash-vision-exp`
 * DeepSeek still serves with it (the substring rule this started with).
 * `deepseek-v4-pro` does NOT — and no longer answers an image with a 400
 * either: it replies that it cannot see the picture (probe 2026-09-10), so
 * mounting `view_image` on it would let 板砖 "look" and be told nothing.
 * One rule for both hosts (2026-09-03): `createBackendStack` applies it
 * itself from the model name it is handed.
 */
export function isVisionModel(model: string): boolean {
  // The catalog's word (ADR 0088 §3); a name it does not list keeps the rule
  // above.
  return readsImages(model);
}

/** The digest tool's side model as both hosts mount it (ADR 0043): the
 *  flash sidecar over the same key and base URL as everything else. */
export function defaultDigestModel(
  apiKey: ApiKey,
  baseUrl: { baseUrl?: string } = {},
): DigestModel {
  return digestModelFrom(makeDigestProvider(apiKey, baseUrl));
}

/**
 * The digest tool's side model (ADR 0043): one chat call in, plain text out.
 * Flash with thinking OFF — a chunk summary is extraction, not reasoning,
 * and the reasoning chain would cost more tokens than the answer (the title
 * provider's lesson: a reasoning model's maxTokens must cover the chain).
 * `maxTokens` bounds a runaway summary; `temperature` low for stability
 * across the parallel calls. Built from a ProviderAdapter so the chaos
 * proxy / provider overrides see it like every other sidecar.
 */
export function digestModelFrom(provider: ProviderAdapter): DigestModel {
  return async ({ system, user }, signal) => {
    let out = "";
    for await (const ev of provider.streamChat(
      {
        stableSystem: system,
        memoryContext: "",
        retrievedLore: "",
        messages: [{ role: "user", text: user, ts: new Date().toISOString() }],
        toolSchemas: [],
      },
      signal,
    )) {
      if (ev.type === "text-delta") out += ev.text;
      else if (ev.type === "finish") {
        if (ev.reason === "error") throw new Error("digest model error");
        break;
      }
    }
    return out;
  };
}

/** The web seam as both hosts mount it (ADR 0080): DeepSeek's Search and
 *  Fetch over the same key and base URL as everything else. */
export function defaultWebClient(
  apiKey: ApiKey,
  baseUrl: { baseUrl?: string } = {},
): WebClient {
  return deepseekWebClient({ apiKey, ...baseUrl });
}

export function makeDigestProvider(
  apiKey: ApiKey,
  baseUrl: { baseUrl?: string } = {},
): ProviderAdapter {
  return deepseekProvider({
    site: "digest",
    apiKey,
    model: "deepseek-flash",
    thinking: false,
    maxTokens: 1024,
    temperature: 0.2,
    ...baseUrl,
  });
}

/** Flow's side model (ADR 0084 §5): the digest's flash with thinking off,
 *  but room for five cards or a 1 500-character write-up as JSON — the
 *  digest's 1 024 tokens cut either short, and then nothing parses. */
export function flowSideModel(
  apiKey: ApiKey,
  baseUrl: { baseUrl?: string } = {},
): DigestModel {
  return digestModelFrom(
    deepseekProvider({
      site: "flow",
      apiKey,
      model: "deepseek-flash",
      thinking: false,
      maxTokens: 4096,
      temperature: 0.2,
      ...baseUrl,
    }),
  );
}

/** Flow's judge of her word (ADR 0084 §7): flash with reasoning on, as the
 *  supervisor runs — the lab's judge without reasoning let invented numbers
 *  through. */
export function flowJudgeProvider(
  apiKey: ApiKey,
  baseUrl: { baseUrl?: string } = {},
): ProviderAdapter {
  return deepseekProvider({
    site: "flow-judge",
    apiKey,
    model: "deepseek-flash",
    thinking: "high",
    ...baseUrl,
  });
}

/** Herta's word on a Flow post (ADR 0084 §7): her own model over the
 *  completion endpoint, in Flow's own frame, each candidate past Flow's
 *  judge. The model is read per word, so a change in Settings reaches the
 *  next one. */
export function flowWordFrom(opts: {
  readonly apiKey: ApiKey;
  readonly baseUrl?: string;
  readonly model: () => string;
  /** The other providers' keys, read per word (ADR 0088 §16). Absent: a
   *  word on a chat model has no key, and comes back null. */
  readonly providerKeys?: () => OtherProviderKeys;
}): FlowWord {
  const baseUrl = opts.baseUrl !== undefined ? { baseUrl: opts.baseUrl } : {};
  const provider = deepseekCompletionProvider({
    site: "flow-word",
    apiKey: opts.apiKey,
    ...baseUrl,
  });
  const judgeProvider = flowJudgeProvider(opts.apiKey, baseUrl);
  // Her word follows her model (owner 2026-11-30): on a chat model it is
  // her speech alone, Claude included — Flow's prompt never asks for a
  // thought — with Flow's document as the one message. The judge stays on
  // DeepSeek.
  const chatFor = liveActorChat({
    site: "flow-word",
    providerKeys: opts.providerKeys ?? (() => ({})),
  });
  return (post, signal, lang) => {
    const model = opts.model();
    const chat = chatFor(model);
    const frame = flowChatFrame(lang);
    return hertaWordOn(
      post,
      {
        provider:
          chat !== undefined
            ? chatCompletion({
                provider: chat.provider,
                form: "speech-only",
                frames: { thought: frame, speech: frame },
                prefix: "",
              })
            : provider,
        model,
        lang,
        judge: flowWordJudge({ provider: judgeProvider, lang }),
      },
      signal,
    );
  };
}

/**
 * Herta's chat provider for a model (ADR 0088 §11), or undefined on
 * DeepSeek, whose completion mode stays her default. Each runs at its
 * model's lowest thinking setting, as the bake-off measured them: the
 * thought she writes is the prompt's, not the model's. Unlike 板砖's, it
 * retries a failure before the reply starts (a 429, a 5xx, a dropped
 * connection), as DeepSeek's transport does for her: her turn has no loop
 * above it to retry. A reply cut midway still ends the turn.
 */
const ACTOR_CHAT_RETRIES = 2;

export function createActorChatProvider(opts: {
  readonly model: string;
  readonly site: string;
  readonly keys: OtherProviderKeys;
}): ProviderAdapter | undefined {
  switch (backendProviderOf(opts.model)) {
    case "anthropic":
      return anthropicProvider({
        site: opts.site,
        apiKey: opts.keys.anthropic ?? "",
        model: opts.model,
        effort: "low",
        maxRetries: ACTOR_CHAT_RETRIES,
      });
    case "openai":
      return openaiProvider({
        site: opts.site,
        apiKey: opts.keys.openai ?? "",
        model: opts.model,
        effort: "low",
        maxRetries: ACTOR_CHAT_RETRIES,
      });
    case "gemini":
      return geminiProvider({
        site: opts.site,
        apiKey: opts.keys.gemini ?? "",
        model: opts.model,
        thinkingLevel: "low",
        maxRetries: ACTOR_CHAT_RETRIES,
      });
    case "deepseek":
      return undefined;
  }
}

/**
 * The chat model a turn on `model` runs on (`V2ActorDriverDeps.chat`):
 * one provider per model and key, built when a turn first asks and again
 * when the key changes, so a key set in Settings reaches her next turn.
 */
export function liveActorChat(opts: {
  readonly site: string;
  readonly providerKeys: () => OtherProviderKeys;
  /** Test seam: what builds the provider. */
  readonly build?: typeof createActorChatProvider;
}): (model: string) => ActorChat | undefined {
  const build = opts.build ?? createActorChatProvider;
  let builtFor = "";
  let built: ActorChat | undefined;
  return (model) => {
    const form = actorFormOf(model);
    if (form === "completion") return undefined;
    const keys = opts.providerKeys();
    const provider = backendProviderOf(model);
    const key = provider === "deepseek" ? "" : (keys[provider] ?? "");
    const want = `${model}|${key}`;
    if (built === undefined || want !== builtFor) {
      const adapter = build({ model, site: opts.site, keys });
      built =
        adapter !== undefined
          ? { provider: adapter, form, windowTokens: estimatedWindowOf(model) }
          : undefined;
      builtFor = want;
    }
    return built;
  };
}

export interface BackendStackOpts {
  /** The ONE mutable holder of the effective 板砖 workspace. Shared with the
   *  caller (setWorkspace / `/workspace set` mutate `.current`); every
   *  per-dispatch reader below reads it fresh. Never reassign the holder. */
  readonly wsHolder: { current: string };
  /** Makes a large view_image picture smaller before it is sent, where the
   *  host can decode images (the desktop, ADR 0048 amendment 2026-11-20).
   *  Absent: pictures go as they are. */
  readonly shrinkPicture?: PictureShrinker;
  /** Where the owner's automatic-review choices are kept
   *  (`reviewChoicesFileFor(home)`). Absent → in memory, for this stack. */
  readonly reviewChoicesFile?: string | null;
  /** Record-store anchor: her 废案 and the dream's drafts lie under it. */
  readonly workspaceRoot: string;
  readonly lang: PromptLang;
  /** 板砖's provider, or a getter for the live one (ADR 0081): resolved when
   *  each dispatch builds its runtime, so a run in flight keeps its own. */
  readonly backendProvider: ProviderAdapter | (() => ProviderAdapter);
  /** The backend model's NAME, beside its provider: the stack derives from
   *  it whether the model can read images (ADR 0048 §5, `isVisionModel`) and
   *  mounts `view_image` accordingly — so a visual question can be answered
   *  by a RE-LOOK rather than by the attachment caption's one-shot reading.
   *  Was a caller-supplied `vision` flag until 2026-09-03; the two hosts
   *  had each derived it their own way. */
  readonly backendModel: string | (() => string);
  /** The digest tool's side model (ADR 0043); null mounts the tool as
   *  `unavailable` (no key, tests). */
  readonly digestModel: DigestModel | null;
  /** The web seam (ADR 0080): mounts `web_search` / `web_fetch`. A host
   *  passes one whenever the session has a DeepSeek key
   *  (§4 — the environment decides, never a preference); absent or null
   *  leaves the tools out (tests, labs). */
  readonly webClient?: WebClient | null;
  /** The session's browser page (ADR 0083): the desktop's main hands one
   *  in, and the page steps mount with their rules. The CLI has none. */
  readonly browser?: BrowserHost | null;
  /** The session's dev servers (ADR 0083 §5): the desktop's main hands a
   *  launcher; the CLI none, and then there is no dev_server. */
  readonly servers?: ServerHost | null;
  /** Test seam for the host-note decision (ADR 0044) and the no-bash
   *  message's wording; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** Builds the front-end's ask resolver once the cache and the
   *  workspace's permission choices it consults exist. The returned
   *  resolver is the permission engine's. */
  readonly makeAsk: (deps: {
    readonly cache: SessionApprovalCache;
    readonly workspacePermissions: WorkspacePermissions;
  }) => AskResolver;
  /** The steer source (ADR 0063) every dispatch's runtime drains at its
   *  loop head — the session's `SteerChannel`. Absent (the CLI): no steer. */
  readonly pendingUserInput?: () => readonly string[];
  /** Where this session keeps its run journal (ADR 0071; see
   *  `dispatchJournalPath`). Absent (the CLI): no journal is kept. */
  readonly journalPath?: string;
  /** The chat session's id. Each run's id starts with it, so the logs a
   *  run's commands write (`.herta/logs/<run id>-<call>.log`) carry it and
   *  go when the session is deleted (`removeSessionEvidence`). Each run used
   *  a random id, and deleting a session removed none of its logs
   *  (2026-11-16). Absent: a random id, as before. */
  readonly sessionId?: string;
  /** Where this session keeps what 板砖's editors replace, for undo (ADR
   *  0074; see `undoStoreDir`). Absent (the CLI): nothing is kept. */
  readonly undoDir?: string;
  /** Whether the session already holds an attached document (a reopened
   *  record with attachment rows). Mounts `digest_document` at build; a
   *  session without one gets it from `mountDigestTool` when the first
   *  document lands (ADR 0067). Absent = false (the CLI never attaches). */
  readonly attachmentsPresent?: boolean;
}

/**
 * No bash on this machine, so 板砖 cannot run (ADR 0086, owner 2026-11-12).
 * The standard tool set used to step in here without a word; it is deleted,
 * and a session in this state says so instead: a note when it starts, and
 * this error when Herta dispatches, which the bridge shows as the run's
 * failure with the remedy in it.
 */
export class BackendUnavailableError extends Error {
  readonly code = "backend_unavailable";
  constructor(lang: PromptLang, platform: NodeJS.Platform = process.platform) {
    super(backendUnavailableMessage(lang, platform));
    this.name = "BackendUnavailableError";
  }
}

/** What a session with no bash tells its reader, and what to do about it.
 *  One text for the session's opening note and the dispatch's failure. */
export function backendUnavailableMessage(
  lang: PromptLang,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    return lang === "en"
      ? "no bash was found on this machine, so 板砖 cannot run coding tasks. Install Git for Windows (it includes bash), or point HERTA_BASH at one, then restart."
      : "本机没有找到 bash，板砖无法执行任务。安装 Git for Windows（自带 bash），或用 HERTA_BASH 指向一个 bash，然后重启。";
  }
  return lang === "en"
    ? "no bash was found on this machine, so 板砖 cannot run coding tasks. Install bash, or point HERTA_BASH at one, then restart."
    : "本机没有找到 bash，板砖无法执行任务。安装 bash，或用 HERTA_BASH 指向一个 bash，然后重启。";
}

export interface BackendStack {
  /** The tool set's name, as a run's journal records it (`BACKEND_CONTRACT`):
   *  a journal that names another is not offered for continuing. */
  readonly contract: typeof BACKEND_CONTRACT;
  /** The bash 板砖 runs on; null when none was found (see `unavailable`). */
  readonly bashPath: string | null;
  /** Why this stack has no backend, or null when it has one. */
  readonly unavailable: "no_bash" | null;
  /** Single shared bus across actor, backend, renderer and permission rules. */
  readonly bus: EventBus<AgentEvent>;
  readonly approvalCache: SessionApprovalCache;
  readonly workspacePermissions: WorkspacePermissions;
  readonly permissions: RulePermissionEngine;
  readonly backendTools: InMemoryToolRegistry;
  readonly backendBuilder: BackendContextBuilder;
  /** What 板砖 keeps of the folder it works in, as that folder is now
   *  (`<folder>/.herta/memory/project.jsonl`). */
  readonly memory: () => FileMemoryManager;
  /** Per-invocation `CodingAgentRuntime` (per ADR 0007): each `@板砖`
   *  dispatch gets a fresh one, reading the workspace holder at call time. */
  readonly runtimeFactory: () => CodingAgentRuntime;
  /** Mount `digest_document` (ADR 0067) — idempotent. The session calls it
   *  when the first document is attached; the builder lists tools per
   *  brief, so the next dispatch sees it. */
  readonly mountDigestTool: () => void;
}

/**
 * What `createBackendStack` would otherwise have to find out while holding
 * the thread: how this machine's bash spells `/tmp` (one bash start, Windows
 * only). The stack build is synchronous and, in the desktop app, runs on
 * the main thread — a host awaits this first and the build finds the answer
 * cached. Optional: a host that skips it gets the same stack, just slower.
 * Never rejects.
 *
 * And which code page this machine's native programs write in (Windows
 * only, one registry read): a child's output is read in it where it is not
 * UTF-8 (`console-decode.ts`, review 2026-11-10). A host that skips this
 * reads everything as UTF-8, as before.
 */
export function prepareBackendStack(): Promise<void> {
  return Promise.all([
    primeShellPaths(findBash()),
    primeConsoleEncoding(),
  ]).then(() => undefined);
}

/** Which host note a session's backend frame carries (ADR 0044, amended
 *  2026-09-23), as a spreadable deps fragment: macOS's, because the Mac's
 *  shell is a BSD userland. Windows had one for the standard set, which told
 *  it there was no bash; with no bash there is no backend now (ADR 0086).
 *  Exported for its tests. */
export function hostNoteFor(
  platform: NodeJS.Platform,
  lang: "zh" | "en",
): { hostNote?: string } {
  if (platform === "darwin") return { hostNote: darwinBackendHostNote(lang) };
  return {};
}

/**
 * A backend run's id: `<chat session id>-<8 hex>` when the session's id is
 * known, so the logs its commands write (`.herta/logs/<run id>-<call>.log`)
 * start with the session's and go when it is deleted; still one id per run.
 * A random id otherwise, as every run had before 2026-11-16.
 */
export function backendRunId(sessionId: string | undefined): string {
  return sessionId !== undefined
    ? `${sessionId}-${randomUUID().slice(0, 8)}`
    : randomUUID();
}

export function createBackendStack(opts: BackendStackOpts): BackendStack {
  const { wsHolder, lang } = opts;

  // What this workspace's commands left more than thirty days ago goes
  // (owner 2026-11-12, `evidence-retention.ts`). Detached, async, and at
  // most once every six hours for a workspace: the session does not wait.
  void sweepEvidenceSoon(wsHolder.current);
  // The record store's own folder holds the dream's rejected drafts
  // (`rejected-draft.ts`), and is another one when 板砖 works elsewhere.
  void sweepEvidenceSoon(opts.workspaceRoot);

  // Approval cache + the workspace's permission choices first: the ask
  // resolver consults them.
  const approvalCache = new SessionApprovalCache();
  // Whether automatic review is on (ADR 0075) — the owner's choice for the
  // EFFECTIVE workspace, kept outside every workspace (ADR 0064 amendment
  // 2026-11-12). Reads the holder so a mid-session workspace change
  // re-anchors the choice with the workspace.
  const workspacePermissions = new WorkspacePermissions(
    () => wsHolder.current,
    opts.reviewChoicesFile ?? null,
  );
  const ask = opts.makeAsk({ cache: approvalCache, workspacePermissions });
  const permissions = new RulePermissionEngine({ ask });

  // The facts belong to the folder 板砖 works in (ADR 0060 amendment
  // 2026-12-30). They lay under the record-store anchor, which in the
  // installed app is one folder for every session: what was saved in one
  // project was given to 板砖 in all of them. One manager per use costs
  // nothing: writes queue per file, process-wide.
  const memory = (): FileMemoryManager =>
    new FileMemoryManager({ workspaceRoot: wsHolder.current });

  const bus = new InMemoryEventBus<AgentEvent>();
  // Task-scope approval lifetime (ADR 0026): the remember cache clears when
  // each backend brief ends, so a remembered allow never outlives the task.
  wireTaskScopedApprovalCache(bus, approvalCache);

  // Tool registry — the trained two-tool shape (+ the record channels) on
  // the machine's bash (ADR 0040), and nothing else: the standard set that
  // used to be fallen back to here, silently, is deleted (ADR 0086). With no
  // bash there is no backend.
  const bashPath = findBash();
  const unavailable = bashPath === null ? "no_bash" : null;
  const backendTools = new InMemoryToolRegistry();
  // The shell's own spelling of the workspace, read fresh per schema /
  // prompt build so a mid-session workspace change is reflected.
  const workspaceShellPath = (): string =>
    bashPath === null
      ? wsHolder.current
      : new PersistentShell({ bashPath, workspaceRoot: wsHolder.current })
          .workspaceShellPath;
  // Whether the backend MODEL can read a picture (ADR 0048 §5). Mounts
  // `view_image`; false everywhere else, so a model
  // without vision is never told it can look.
  const backendModelNow = (): string =>
    typeof opts.backendModel === "function"
      ? opts.backendModel()
      : opts.backendModel;
  const backendProviderNow = (): ProviderAdapter =>
    typeof opts.backendProvider === "function"
      ? opts.backendProvider()
      : opts.backendProvider;
  const vision = isVisionModel(backendModelNow());
  // The toolset follows the environment, per session (ADR 0067): the
  // digest tool waits for a document. The decision is made here and at the
  // event that changes it — never per turn, since the tools array heads the
  // cached prefix.
  // No bash, no tools: nothing is mounted for a backend that cannot run.
  for (const t of bashPath === null
    ? []
    : createMinimalTools({
        bashPath,
        workspaceShellPath,
        digestModel: opts.digestModel,
        lang,
        vision,
        digest: false,
        webClient: opts.webClient ?? null,
      }))
    backendTools.register(t);
  const mountDigestTool = (): void => {
    if (backendTools.get("digest_document") !== undefined) return;
    backendTools.register(
      digestToolFor({ digestModel: opts.digestModel, lang, bashPath }),
    );
  };
  if (opts.attachmentsPresent === true) mountDigestTool();

  const backendBuilder = new BackendContextBuilder({
    tools: backendTools,
    workspaceHint: () =>
      bashPath !== null
        ? shellWorkspaceHint(bashPath, wsHolder.current, lang)
        : undefined,
    // ADR 0044 (amended 2026-09-23): on macOS the frame says what the host
    // is, because the GNU habits (`sed -i`, `grep -P`, bash-4 syntax) fail
    // in the Mac's BSD shell. Per SESSION, like the toolset (ADR 0067) —
    // never a per-turn prompt change. The note's text lives in core.
    ...hostNoteFor(opts.platform ?? process.platform, lang),
  });

  // Permission rules attach to the shared engine.
  if (bashPath !== null) registerMinimalRules(permissions, { bus, bashPath });
  // Neither web tool asks (ADR 0080 §3); the rule says so explicitly.
  if (opts.webClient != null) registerWebRules(permissions);
  // The page steps (ADR 0083 §6–§7): loopback only, judged before each step.
  const browser = opts.browser ?? null;
  if (browser !== null) {
    backendTools.register(browserNavigateTool({ host: browser }));
    backendTools.register(browserReadTool({ host: browser }));
    registerBrowserRules(permissions, browser);
  }
  // The launcher (ADR 0083 §5): a start judged as run_command would judge
  // the entry's argv.
  if (opts.servers != null) {
    registerDevServer(
      permissions,
      (t) => backendTools.register(t),
      opts.servers,
    );
  }
  let browserEyes: boolean | null = null;

  // `view_image` follows the model (ADR 0048 §5), checked when a dispatch
  // starts (ADR 0081) — a model switched in Settings mounts or drops it for
  // the next run, never inside one.
  const syncVisionTool = (): void => {
    const want = isVisionModel(backendModelNow());
    const have = backendTools.get("view_image") !== undefined;
    if (want && !have) {
      backendTools.register(
        viewImageToolFor({
          bashPath,
          ...(opts.shrinkPicture !== undefined
            ? { shrink: opts.shrinkPicture }
            : {}),
        }),
      );
    } else if (!want && have) backendTools.unregister("view_image");
    // The page's act and screenshot steps follow it too: a position from a
    // screenshot, and the picture itself, only for a model that reads
    // images (ADR 0083 §6) — at the same boundary.
    if (browser !== null && browserEyes !== want) {
      backendTools.unregister("browser_act");
      backendTools.unregister("browser_screenshot");
      backendTools.register(browserActTool({ host: browser, eyes: want }));
      backendTools.register(
        browserScreenshotTool({ host: browser, eyes: want }),
      );
      browserEyes = want;
    }
  };

  const runtimeFactory = (): CodingAgentRuntime => {
    // The bridge turns this into the run's failure, remedy included.
    if (unavailable !== null) {
      throw new BackendUnavailableError(lang, opts.platform);
    }
    syncVisionTool();
    return new CodingAgentRuntime({
      sessionId: backendRunId(opts.sessionId),
      provider: backendProviderNow(),
      tools: backendTools,
      permissions,
      backendBuilder,
      bus,
      clock: () => new Date(),
      // Read fresh from the shared holder so a mid-session workspace change
      // is picked up on the next dispatch.
      workspaceRoot: wsHolder.current,
      // A project folder that is not there ends the dispatch, with the
      // remedy in the failure; only the session's own sandbox is made.
      prepareWorkspace: async () => {
        const root = wsHolder.current;
        if (!(await workspaceReady(root, opts.sessionId))) {
          throw new WorkspaceMissingError(lang, root);
        }
      },
      memory: memory(),
      // The dispatch baseline (2026-08-25). INJECTED because the probe needs
      // git and core cannot import `@herta/tools` — tools already depends on
      // core, so importing the other way would close a cycle. Without it the
      // report only ever learns about a path from one of the three editors,
      // and `bash` is not one of them: on the DEFAULT contract every shell
      // write, move and delete was invisible to `changedFiles`.
      repoProbe: (signal) => probeRepoState(wsHolder.current, signal),
      // The baseline's second half (2026-08-26): attribute the committed
      // range when this dispatch moved HEAD forward, instead of refusing
      // attribution on every brief that ends in a commit.
      repoRangeDiff: (from, to, signal) =>
        diffCommittedRange(wsHolder.current, from, to, signal),
      // The frame's repo-snapshot section (ADR 0049 §2): gathered once at
      // brief start beside the baseline, so the backend stops spending tool
      // calls rediscovering branch/state the harness already held.
      repoContext: (signal) => describeRepoContext(wsHolder.current, signal),
      // The steer source (ADR 0063): one channel per session, read by every
      // dispatch's loop at the top of each iteration.
      ...(opts.pendingUserInput !== undefined
        ? { pendingUserInput: opts.pendingUserInput }
        : {}),
      // The run journal (ADR 0071): one per session, each dispatch replaces
      // it; the contract rides along so a resumed run can tell it still fits.
      ...(opts.journalPath !== undefined
        ? { journalPath: opts.journalPath }
        : {}),
      // The undo store (ADR 0074): what the editors replace, per segment.
      ...(opts.undoDir !== undefined ? { undoDir: opts.undoDir } : {}),
      contract: BACKEND_CONTRACT,
    });
  };

  return {
    contract: BACKEND_CONTRACT,
    bashPath,
    unavailable,
    bus,
    approvalCache,
    workspacePermissions,
    permissions,
    backendTools,
    backendBuilder,
    memory,
    runtimeFactory,
    mountDigestTool,
  };
}

// ── Actor stack ─────────────────────────────────────────────────────────────

/** The shipped default of ADR 0065's fast veto path: ON. Set by the lab
 *  (`scripts/respeak-lab.mjs` config `sup-revise` + `respeak-judge.mjs`,
 *  2026-09-17): the supervisor's corrected line won 10 of 12 blind pairs
 *  against the actor's rethink + respeak and tied the other 2, every line
 *  usable, ~5 s less on the veto path's mean. The ADR keeps the numbers;
 *  `HERTA_SUPERVISOR_REVISION=0` restores the two-stage path. */
const SUPERVISOR_REVISION_DEFAULT = true;

/** `HERTA_SUPERVISOR_REVISION=1|0` overrides the shipped default in both
 *  front-ends — the lab's A/B lever and the operator's escape hatch. */
function supervisorRevisionDefault(): boolean {
  const raw = process.env.HERTA_SUPERVISOR_REVISION;
  if (raw === "1") return true;
  if (raw === "0") return false;
  return SUPERVISOR_REVISION_DEFAULT;
}

/** Test-only seams (the app-server's `SessionInternalDeps` thread these
 *  through); production callers omit them. */
export interface ActorStackOverrides {
  readonly actorProvider?: CompletionProviderAdapter;
  readonly routerProvider?: ProviderAdapter;
  readonly supervisorProvider?: ProviderAdapter;
  /** Skip the async static-prefix disk scan AND the seed-废案 materialization. */
  readonly staticPrefix?: StaticHertaPrefix;
  readonly metaThink?: MetaThinkCorpus;
  readonly supervisorReference?: string;
  /** `null` → explicitly no opening; undefined → the real `pickOpening`. */
  readonly opening?: OpeningChoice | null;
}

export interface ActorStackOpts {
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly lang: PromptLang;
  /** 板砖 has a page this session (ADR 0083): the desktop's main hands one,
   *  the CLI mounts none. Herta's envSet follows it (R5). Required, so each
   *  host decides. */
  readonly browser: boolean;
  /** The record a reopened session loads (own-dream exclusions; no opening).
   *  Empty for a new session. */
  readonly initialRecord: TerminalRecord;
  readonly apiKey: ApiKey;
  /** Dev-only chaos/staging lever; spread into every provider built here. */
  readonly baseUrl?: string;
  /** Supervisor toggle (default ON in both front-ends). */
  readonly supervisorEnabled: boolean;
  /** ADR 0065: the supervisor's corrected line stands in for the actor's
   *  rethink + respeak on a veto. Undefined → the shipped default, unless
   *  `HERTA_SUPERVISOR_REVISION` overrides it (`1` on, `0` off — the lab's
   *  A/B lever and the operator's escape hatch). */
  readonly supervisorRevision?: boolean;
  /** Dream config for the reopen own-dream filter (app-server settings;
   *  the CLI passes nothing → defaults). */
  readonly dream?: AppServerConfig["dream"];
  /** Where `HERTA_DUMP_PROMPTS` writes `<sessionId>.prompts/` (transcript dir). */
  readonly promptDumpDir: string;
  /** A disk-loaded few-shot was rejected — a fact about the workspace's
   *  files, surfaced by the caller (CLI: stderr). */
  readonly onFewShotDropped?: (name: string, reason: string) => void;
  /** Prompt-dump lifecycle notes (CLI prints them; the host stays silent). */
  readonly onPromptDump?: (note: string) => void;
  readonly overrides?: ActorStackOverrides;
}

export interface ActorStack {
  readonly actorProvider: CompletionProviderAdapter;
  readonly routerProvider: ProviderAdapter;
  readonly supervisorProvider: ProviderAdapter;
  /** The static prefix with the opening's preamble (if any) folded in —
   *  ready for `V2ActorDriverDeps.staticPrefix`. */
  readonly staticPrefix: StaticHertaPrefix;
  /** The picked opening (new sessions only) — its voice pairing is the
   *  caller's concern. */
  readonly opening: OpeningChoice | undefined;
  /** The opening's seed line as TerminalRecord block 0 (stamped at
   *  construction so the in-memory seed matches the persisted one), or null
   *  when there is no opening. The caller decides whether to load it into
   *  the driver immediately (CLI) or stream it in (host). */
  readonly seedBlock: TerminalRecordBlock | null;
  readonly metaThinkCorpus: MetaThinkCorpus;
  /** Herta on a chat model (ADR 0088 §13, §14): the forms' frames and
   *  format notes, and the mood notes written for them. */
  readonly chatHints: ChatHints;
  readonly chatMetaThinkCorpus: MetaThinkCorpus;
  /** Resolved `supervisorRevision` (ADR 0065) for `V2ActorDriverDeps`. */
  readonly supervisorRevision: boolean;
  /** Whether the driver starts the first thought while the router is still
   *  classifying (ADR 0066 amendment 2026-09-21) — on unless
   *  `HERTA_SPECULATIVE_THOUGHT=0`. For `V2ActorDriverDeps`. */
  readonly speculativeThought: boolean;
  readonly actorHints: ActorHints;
  readonly supervisorReference: string;
  readonly recap: RecapRuntime;
  readonly onPrompt: V2ActorDriverDeps["onPrompt"];
  /** ADR 0069 §1, for `V2ActorDriverDeps`: re-derives the prefix at a step
   *  event. Undefined when the prefix is overridden (tests). */
  readonly rebuildStaticPrefix: StaticPrefixRebuilder | undefined;
  /** The recap boundary `staticPrefix` was derived against. */
  readonly prefixRecapBoundary: number;
  /** ADR 0069 §3: the session-scoped parts for ANOTHER session of this
   *  workspace and language — its prefix and exclusions, its recap runtime,
   *  its rebuilder. The CLI's in-REPL `/resume` rebinds the driver with
   *  them instead of keeping the boot session's. */
  readonly sessionScope: (
    sessionId: string,
    record: TerminalRecord,
  ) => Promise<DriverSessionScope>;
}

export async function createActorStack(
  opts: ActorStackOpts,
): Promise<ActorStack> {
  const { workspaceRoot, sessionId, lang, initialRecord } = opts;
  const overrides = opts.overrides ?? {};
  const baseUrl = opts.baseUrl !== undefined ? { baseUrl: opts.baseUrl } : {};

  // Fresh-workspace bootstrap (M-prompts-1): materialize the compiled seed
  // 废案 into the live narrative dir so the static prefix below finds a
  // starting memory corpus. No-op once ANY 废案 exists (never resurrects
  // cap-evicted seeds). Skipped when the prefix is overridden (tests).
  if (overrides.staticPrefix === undefined) {
    await materializeSeedFeian(workspaceRoot, lang);
  }

  // Static Herta prefix (bio/env compiled in; 废案 from the live, lang-aware
  // narrative dir — an EN session reads .herta/narrative-en, not the zh
  // corpus; must stay consistent with buildStaticHertaPrefix's lang-derived
  // relPath prefix), with the reopen own-dream filter applied: 废案 distilled
  // from the session's OWN episodes stay out while their source content is
  // still verbatim in its record (behind the recap boundary they return as
  // recovered memory). Derived at open, and again at each step event
  // (ADR 0069 §1) against the record and boundary of that moment.
  const derivePrefix = (
    sid: string,
    record: TerminalRecord,
    recapBoundaryIndex: number,
  ): Promise<StaticHertaPrefix> => {
    const excludeFewShotFiles =
      record.length > 0
        ? ownDreamExclusions({
            workspaceRoot,
            sessionId: sid,
            record,
            dream: opts.dream,
            lang,
            recapBoundaryIndex,
          })
        : undefined;
    return buildStaticHertaPrefix({
      workspaceRoot,
      lang,
      browser: opts.browser,
      // ALWAYS log a dropped few-shot (ADR 0051): the 2026-08-06 guard
      // regression silently dropped the entire 废案 corpus for 25 days
      // because only the CLI passed a logger and the GUI path had none —
      // a voice-defining failure with zero observable signal. The caller's
      // handler (when given) still runs; the warn is the floor, not the
      // ceiling.
      onFewShotDropped: (name, reason) => {
        console.warn(`few-shot dropped from prefix: ${name} — ${reason}`);
        opts.onFewShotDropped?.(name, reason);
      },
      readFile: async (relPath) =>
        readFile(join(workspaceRoot, relPath), "utf-8"),
      readNarrativeDir: async () => {
        try {
          return await readdir(narrativeDirFor(workspaceRoot, lang));
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code === "ENOENT") return [];
          throw err;
        }
      },
      ...(excludeFewShotFiles !== undefined ? { excludeFewShotFiles } : {}),
    });
  };
  // A rebuild keeps what the session-scoped prefix carries besides the
  // corpus: a new session's opening preamble stays for the session's life.
  // No rebuilder when the prefix is a test override — there is no corpus
  // behind it to follow.
  const rebuilderFor = (sid: string): StaticPrefixRebuilder | undefined =>
    overrides.staticPrefix !== undefined
      ? undefined
      : async ({ record, recapBoundaryIndex, current }) => {
          const next = await derivePrefix(sid, record, recapBoundaryIndex);
          return current.opening !== undefined
            ? { ...next, opening: current.opening }
            : next;
        };

  const prefixRecapBoundary =
    initialRecord.length > 0
      ? cachedRecapBoundary(workspaceRoot, sessionId, initialRecord, lang)
      : 0;
  const staticPrefix: StaticHertaPrefix =
    overrides.staticPrefix ??
    (await derivePrefix(sessionId, initialRecord, prefixRecapBoundary));

  // Opening (new sessions only — a resumed record already carries block 0).
  // The preamble is session-zero scaffolding visible only to the model: it
  // folds into the static prefix and never enters the TerminalRecord (Slice
  // 8 §3 decision B); the seed line becomes record block 0.
  const opening: OpeningChoice | undefined =
    initialRecord.length > 0
      ? undefined
      : overrides.opening !== undefined
        ? (overrides.opening ?? undefined)
        : pickOpening({ lang });
  const effectiveStaticPrefix: StaticHertaPrefix =
    opening !== undefined
      ? { ...staticPrefix, opening: opening.preamble }
      : staticPrefix;
  const seedBlock: TerminalRecordBlock | null =
    opening !== undefined
      ? {
          kind: "herta",
          surface: "speech",
          text: opening.seedText,
          at: new Date().toISOString(),
        }
      : null;

  // Providers. Router: flash with thinking OFF (router lab 2026-09-17,
  // `scripts/router-lab.mjs`: flash 4.1 routed 33/33 graded samples both
  // with and without thinking; off ran 670 ms mean / 1.3 s max against
  // 915 ms / 2.8 s at "low"). "low" had been the floor since 2026-08-03
  // because flash 4.0 could not classify without thinking — that failure
  // shape (empty output, schema metalanguage) did not recur in 39 calls.
  // The router sits on every turn's critical path, so the tail matters.
  // Supervisor: its own flash adapter at "high" — a precision gate (misses
  // buried-rule shapes ~1/3 even at high, trigger-gate 2026-07-29); the
  // recap summarizer rides this adapter for the same reason.
  const actorProvider =
    overrides.actorProvider ??
    deepseekCompletionProvider({
      apiKey: opts.apiKey,
      site: "actor",
      ...baseUrl,
    });
  const routerProvider =
    overrides.routerProvider ??
    deepseekProvider({
      site: "router",
      apiKey: opts.apiKey,
      model: "deepseek-flash",
      thinking: false,
      ...baseUrl,
    });
  // Test seam preserved: with only a router override present, the
  // supervisor (and recap, which takes this adapter) still receive that
  // stub — stub-session tests rely on one stub covering all three roles.
  const supervisorProvider =
    overrides.supervisorProvider ??
    overrides.routerProvider ??
    deepseekProvider({
      site: "supervisor",
      apiKey: opts.apiKey,
      model: "deepseek-flash",
      thinking: "high",
      ...baseUrl,
    });

  // Compiled prompt assets (M-prompts-1): hints and the meta-think corpus
  // resolve from the bundle; the supervisor toggle is config/env-driven.
  const metaThinkCorpus = overrides.metaThink ?? loadMetaThinkCorpus(lang);
  const actorHints = loadActorHints(lang);
  const supervisorReference =
    overrides.supervisorReference ??
    supervisorReferenceFor(opts.supervisorEnabled);
  const supervisorRevision =
    opts.supervisorRevision ?? supervisorRevisionDefault();

  // Recap runtime — automatic long-session compaction (ADR 0009). The
  // manual /compact path (CLI) bypasses `enabled`. Keyed by session: its
  // sidecar is `.herta/compaction/<sessionId>.json`.
  const recapFor = (sid: string): Promise<RecapRuntime> =>
    buildRecapRuntime({
      routerProvider: supervisorProvider,
      workspaceRoot,
      sessionId: sid,
      enabled: true,
      lang,
    });
  const recap = await recapFor(sessionId);

  // Another session of this workspace and language, rebound in place (the
  // CLI's in-REPL /resume, ADR 0069 §3). A loaded record is never new, so
  // there is no opening to carry.
  const sessionScope = async (
    sid: string,
    record: TerminalRecord,
  ): Promise<DriverSessionScope> => {
    const boundary =
      record.length > 0
        ? cachedRecapBoundary(workspaceRoot, sid, record, lang)
        : 0;
    const rebuild = rebuilderFor(sid);
    return {
      staticPrefix:
        overrides.staticPrefix ?? (await derivePrefix(sid, record, boundary)),
      recap: await recapFor(sid),
      ...(rebuild !== undefined ? { rebuildStaticPrefix: rebuild } : {}),
      prefixRecapBoundary: boundary,
    };
  };

  return {
    actorProvider,
    routerProvider,
    supervisorProvider,
    staticPrefix: effectiveStaticPrefix,
    opening,
    seedBlock,
    metaThinkCorpus,
    chatHints: loadChatHints(lang),
    chatMetaThinkCorpus: loadChatMetaThinkCorpus(lang),
    supervisorRevision,
    // On by default; `0` is the operator's escape hatch and the lab's A/B
    // lever, the same shape as HERTA_SUPERVISOR_REVISION.
    speculativeThought: process.env.HERTA_SPECULATIVE_THOUGHT !== "0",
    actorHints,
    supervisorReference,
    recap,
    onPrompt: makePromptDump(opts.promptDumpDir, sessionId, opts.onPromptDump),
    rebuildStaticPrefix: rebuilderFor(sessionId),
    prefixRecapBoundary,
    sessionScope,
  };
}

/**
 * The recap boundary a session's prompt starts from: the cached sidecar
 * boundary, validated by the recap runtime's own predicate
 * (`validRecapBoundary`: a turn's user block inside this record, in a recap
 * of the session's language), else the runtime treats the session as
 * uncompacted and so must everything that follows the runtime's view (the
 * own-dream filter, and the open session's dreamable span, ADR 0069 §2).
 * 0 = no recap engaged: the whole record is verbatim.
 */
export function cachedRecapBoundary(
  workspaceRoot: string,
  sessionId: string,
  record: TerminalRecord,
  lang: PromptLang,
): number {
  return validRecapBoundary(
    readRecapCache(workspaceRoot, sessionId),
    record,
    lang,
  );
}

/**
 * Filenames of dreamed 废案 to withhold from a session's prefix (design
 * 2026-07-07): those whose source episodes still sit verbatim in the record,
 * or were withdrawn from it. Fail-open — any error returns undefined (no
 * exclusions), which is exactly the pre-filter behavior. Lang-aware: an EN
 * session reads its own dream manifest (.herta/dream-en), not the zh one.
 */
export function ownDreamExclusions(opts: {
  workspaceRoot: string;
  sessionId: string;
  record: TerminalRecord;
  dream: AppServerConfig["dream"];
  lang: PromptLang;
  /** The boundary the prompt uses. Omitted → the validated cached one (a
   *  session being opened); a step-event rebuild passes the turn's own
   *  (ADR 0069 §1). */
  recapBoundaryIndex?: number;
}): ReadonlySet<string> | undefined {
  try {
    const recapBoundaryIndex =
      opts.recapBoundaryIndex ??
      cachedRecapBoundary(
        opts.workspaceRoot,
        opts.sessionId,
        opts.record,
        opts.lang,
      );
    const excluded = selectPromptExclusions({
      manifest: readManifest(dreamDirFor(opts.workspaceRoot, opts.lang)),
      sessionId: opts.sessionId,
      record: opts.record,
      recapBoundaryIndex,
      config: resolveDreamConfig(opts.dream),
    });
    return excluded.size > 0 ? excluded : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Optional prompt dump for debugging, enabled by `HERTA_DUMP_PROMPTS` (any
 * truthy value): each LLM call writes its literal prompt bytes to
 * `<dumpDir>/<sessionId>.prompts/turn-NNN-<label>.txt`. Off by default; a
 * dump failure must never break a turn (reported via `note`, then swallowed).
 */
function makePromptDump(
  dumpDir: string,
  sessionId: string,
  note?: (text: string) => void,
): V2ActorDriverDeps["onPrompt"] {
  if (!process.env.HERTA_DUMP_PROMPTS) return undefined;
  const promptsDir = join(dumpDir, `${sessionId}.prompts`);
  try {
    mkdirSync(promptsDir, { recursive: true });
  } catch (err) {
    const msg = errorMessage(err);
    note?.(`prompt dump disabled (mkdir failed: ${msg})`);
    return undefined;
  }
  note?.(`dumping prompts to ${promptsDir}/`);
  let promptCounter = 0;
  return (label, prompt): void => {
    try {
      promptCounter += 1;
      const filename = `turn-${String(promptCounter).padStart(3, "0")}-${label}.txt`;
      writeFileSync(join(promptsDir, filename), prompt, "utf-8");
    } catch (err) {
      const msg = errorMessage(err);
      note?.(`prompt dump failed: ${msg}`);
    }
  };
}
