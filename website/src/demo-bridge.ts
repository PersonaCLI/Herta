/**
 * The website's scripted HertaBridge: the REAL GUI renderer mounts on this
 * instead of the Electron preload bridge. It speaks the exact wire contract
 * the main process does — reset events, paced actor deltas, record blocks,
 * turn lifecycle, title events — so every animation in the renderer (streaming
 * bubbles, typewriter titles, activity lanes, connect morph) plays untouched.
 *
 * Bilingual (2026-07-15): the landing page's language toggle passes ?lang= into
 * the iframe, so the demo renders in the visitor's language. The EN variant is
 * the real English app — the locale setting "en" (English chrome), sessions stamped
 * lang "en" (so 板砖 renders @Brick and speech reveals by WORD), and the whole
 * script translated into Herta's English register. The zh variant is unchanged,
 * including its opening voice clip (there is no EN clip, so EN opens silent).
 *
 * Demo shape (user decision 2026-07-06):
 *   - boots DISCONNECTED (noSession reset) with a filled sidebar;
 *   - connect → createSession → the fixed opening line streams in;
 *   - anything the visitor sends gets the download/GitHub funnel reply
 *     (first send: full hint + generated title; repeats: shorter);
 *   - ONE unsealed archive opens to a settled showcase transcript — SIX
 *     topics, so the topic rail shows and its jumps genuinely scroll
 *     (2026-07-12; the whole record is loaded, so no dead controls); every
 *     other archive is SEALED — openSession resolves null and nothing switches
 *     (demo-freeze, user retest 2026-07-06);
 *   - only the visitor-created session can be deleted; createSession is
 *     idempotent so the opening line can never stack (the new-session icon
 *     is also frozen in the chrome — see freeze-chrome.ts);
 *   - the showcase's last topic is a commission still in hand: opening the
 *     session plays its run live, once (0.1.11). What the app does during a
 *     run is only visible during one: the open composer, the Steer tag, the
 *     trace card and its steer rows, her answers, 停止运行. The visitor can
 *     talk and steer it, and the scene answers without leaving its script.
 *     The posters are shot from it: `?poster=1`, 1440×900 at 2×, the showcase
 *     opened, 1.5 s into her answer that steers, downscaled to 1640×1025.
 *
 * Voice cues are never emitted (herta-voice:// protocol is Electron-only).
 */

import { codePieces } from "@gui/components/FileViewer/piece-segments";
import { viewerKindFor } from "@gui/components/FileViewer/viewer-kind";
import type {
  HertaBridge,
  LiveToolSnapshot,
  LiveToolView,
  SessionError,
  SessionNoSession,
  SessionSnapshot,
  SpeechControlEvent,
} from "@gui/ipc/bridge-types";
import { boundQuoteText, composeQuotedMessage } from "@gui/lib/quote-format";
import type {
  AgentEvent,
  OverlayEvent,
  RecordEvent,
  RepoContextSnapshot,
  SessionAgentEvent,
  SessionDeletedEvent,
  SessionMetadata,
  SessionTopic,
  TerminalRecordBlock,
  TitleEvent,
  TurnLifecycleEvent,
  VoiceCueEvent,
  WorkspaceEvent,
} from "@herta/app-server";
// Opus, not the 411 KB wav master: the same clip the desktop app ships
// (data/voice/openings/015-archive-cleanup.opus, byte-identical source) at
// 51 KB. Ogg Opus needs Safari 17.4+; older Safari rejects `play()` with
// NotSupportedError, which lands in the same catch as an autoplay refusal —
// the opening still reveals at voice pace, silently. Duration is unchanged,
// so `openingVoiceMs` below still describes it.
import openingVoiceUrl from "./assets/opening-voice.opus";
import { createDemoFlow } from "./demo-flow.js";
import {
  demoWorkspaceFiles,
  eventBusAfterPatch,
  sessionBus,
  sessionBusTest,
} from "./demo-workspace.js";

export type DemoLang = "zh" | "en";

const LIVE_ID = "demo-live";
const SHOWCASE_ID = "demo-showcase";

/**
 * How long the visitor waits before the reply starts arriving — the demo's
 * stand-in for the model's first-token latency.
 *
 * Not a free-choice number: the send's flying bubble takes 860ms
 * (OUTGOING_FLIGHT_MS in the renderer's Conversation), and the page's climb
 * into its reserved room only begins when that flight settles. A first token
 * that arrives sooner ends the echo window mid-flight and cuts the
 * choreography short, so this stays comfortably past it — which is also where
 * a real DeepSeek turn lands, and it gives the 消息正在穿越银河 row long enough
 * to be read rather than glimpsed.
 *
 * Raised 1100→2400 (2026-07-31): the galaxy row now appears 400ms after the
 * flight settles (GALAXY_APPEAR_DELAY_MS, raised to kill a real-app flash)
 * with a 450ms late-weighted entrance — at 1100 the row never mounted at all
 * (measured), and before the raise it mounted for ~140ms: the demo was
 * exhibiting the exact flash the app fix removes. At 2400 the row gets
 * ~450ms at full presence (~1s on screen, measured) before the reply cuts
 * it, and the wait is squarely inside real DeepSeek first-token range.
 */
const FIRST_TOKEN_MS = 2400;

/** Machine label for a backend block — CN in BOTH languages (D2/ADR 0013): the
 *  renderer localizes it to the "Coprocessor" chip for EN via record.chip.*. */
const CO = "差分协处理器" as const;

interface DemoContent {
  readonly workspaceRoot: string;
  /** The fixed opening line. zh is opening #015, matched to its voice clip. */
  readonly opening: string;
  /** Measured duration of opening-voice.opus — zh paces the reveal to it; EN
   *  has no clip (`null`) and paces by word. */
  readonly openingVoiceMs: number | null;
  readonly funnelFull: string;
  readonly funnelShort: string;
  readonly titleVisit: string;
  /** Session title = the LATEST topic's title, as in the real app. */
  readonly showTitle: string;
  /** Sealed-archive sidebar titles (metadata only — never opened). */
  readonly sealed: {
    readonly voice: string;
    readonly window: string;
    readonly dream: string;
    readonly crlf: string;
  };
  /** Build the settled showcase transcript + its topic-rail entries. */
  readonly showcase: () => {
    record: TerminalRecordBlock[];
    topics: SessionTopic[];
  };
  /** The run the showcase's last topic commissions, played on open. */
  readonly liveRun: () => readonly LiveStep[];
  /** Her verdict once it ends. */
  readonly liveVerdict: string;
  /** The composer's suggestion after it. */
  readonly livePrediction: string;
  /** The showcase workspace's repository, as the rail's repository card
   *  shows it (ADR 0058; on the site since 2026-09-10): what the record
   *  implies — the patched bus and its new test uncommitted, the last
   *  commit not yet pushed. Carried on the session's own snapshot, the way
   *  the desktop app answers a probe that has already finished. */
  readonly repo: RepoContextSnapshot;
}

/** The showcase repository. The commits are the ones the 0.1.5 release film
 *  shows on the same card, so the two tell one story. */
function showcaseRepo(root: string): RepoContextSnapshot {
  const commits = [
    {
      shortSha: "e4f1c02",
      subject: "fix: reset parser cursor",
      unpushed: true,
    },
    {
      shortSha: "b7a9d31",
      subject: "feat: async subscribe()",
      unpushed: false,
    },
    { shortSha: "9c02ee7", subject: "test: drain under load", unpushed: false },
  ] as const;
  const recentCommits = commits.map((c) => ({
    // A full id the card never shows; the tab it would open is not on the
    // demo bridge, so the ids stay plain text (ADR 0059's optional seam).
    sha: `${c.shortSha}${"0123456789abcdef".repeat(3).slice(0, 33)}`,
    shortSha: c.shortSha,
    subject: c.subject,
    unpushed: c.unpushed,
  }));
  return {
    root,
    prefix: "",
    gitDir: null,
    branch: "main",
    detached: false,
    headShort: "e4f1c02",
    upstream: "origin/main",
    ahead: 1,
    behind: 0,
    upstreamGone: false,
    defaultBranch: "origin/main",
    inProgress: null,
    conflicted: [],
    dirty: [
      { x: " ", y: "M", path: "packages/core/src/event-bus.ts" },
      { x: "A", y: " ", path: "packages/core/src/event-bus.test.ts" },
    ],
    dirtyTotal: 2,
    recentSubjects: recentCommits.map((c) => `${c.shortSha} ${c.subject}`),
    recentCommits,
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

/** The system-block member of the record union (no name-import needed). */
type SystemBlock = Extract<TerminalRecordBlock, { kind: "system" }>;
/** The op digest's verb union — same source of truth the harness projects. */
type OpVerb = Extract<
  NonNullable<SystemBlock["digest"]>,
  { kind: "op" }
>["verb"];
/** One section of a block's evidence detail (ADR 0029) — the structured lane
 *  the GUI localizes the 展开明细 / "show detail" pane from. */
type EvidenceSection = NonNullable<SystemBlock["evidence"]>[number];

/*
 * Record-block builders.
 *
 * Every system row below is the SHAPE THE REAL BRIDGE PROJECTS — body wording,
 * English chrome, and the structured `digest` that lets the GUI localize it
 * (读取/写入/运行). Rewritten 2026-08-01 after diffing the
 * demo against seven real transcripts in `.herta/transcript/v2` and against
 * projectBackendEvent itself: the old rows were hand-written Chinese prose
 * ("搜索 addListener 调用点", "↳ 17 处，横跨 6 个文件", "↳ 89 passed") that the
 * harness cannot emit, carried no digest, and skipped the patch-preview rows
 * entirely — so the showcase advertised a record the app never writes. Keep
 * them honest: if a row here has no counterpart in the record projection, it
 * does not belong in the demo (the todo rows left with the todo list, ADR
 * 0073).
 */
const ask = (text: string): TerminalRecordBlock => ({ kind: "user", text });
const say = (text: string): TerminalRecordBlock => ({
  kind: "herta",
  surface: "speech",
  text,
});
/** `tool.call.started` → "<Verb> <inputSummary>". */
const op = (verb: OpVerb, arg: string): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `${verb} ${arg}`.trim(),
  digest: { kind: "op", verb, arg },
});
/** A non-test run_command result: terse exit + line count, output in detail.
 *  The detail rides BOTH lanes — the canonical CN string Herta's prompt reads,
 *  and the structured section the pane localizes from (ADR 0029). */
const exitRow = (exitCode: number, out: readonly string[]): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `↳ exit ${exitCode} · ${out.length} lines`,
  digest: {
    kind: "text",
    text: `↳ exit ${exitCode} · ${out.length} lines`,
    exitCode,
    lineCount: out.length,
  },
  evidenceDetail: `↳ 输出:\n${out.join("\n")}`,
  evidence: [{ kind: "output", text: out.join("\n") }],
});
/** A DETECTED test run. `summary` is the runner's own line (`exit 0, 12.31s`) —
 *  detectTestRun reports exit + duration, never a case count. */
const testsRow = (summary: string): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `↳ tests: ${summary}`,
  digest: { kind: "tests", status: "passed", summary },
});
/** show_excerpt's finished row (ADR 0027): citation in the body, content in
 *  the detail lane the visitor can expand and Herta reads. */
const excerptRow = (
  path: string,
  from: number,
  to: number,
  excerpt: string,
): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `↳ excerpt ${path}:${from}-${to}`,
  digest: { kind: "excerpt", path, from, to },
  evidenceDetail: `↳ 摘录 ${path}:${from}-${to}\n${excerpt}`,
  evidence: [{ kind: "excerpt", path, from, to, text: excerpt }],
});
/**
 * A document handed over (ADR 0033). Mirrors `buildBlock` in
 * app-server/attachments.ts field for field: label 系统 (the INGEST is the
 * app's, not the coprocessor's), body `附件 <name> · N 行 · N 字 · <path>`,
 * and the head excerpt on both evidence lanes — the CN string Herta's prompt
 * reads and the structured section the pane localizes from.
 *
 * The demo's paperclip stays inert (a browser page has no filesystem to
 * ingest from — see the bridge stubs), so this is the only way a visitor sees
 * what an attachment actually looks like in the record. It is a REPLAY of a
 * real shape, not a mock-up of an imagined one.
 */
const attachmentRow = (a: {
  readonly name: string;
  readonly path: string;
  readonly lines: number;
  readonly chars: number;
  readonly head: string;
  readonly clipped?: boolean;
}): SystemBlock => {
  const count = (n: number): string =>
    n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(n);
  const clipped = a.clipped ?? false;
  return {
    kind: "system",
    label: "系统",
    body: `附件 ${a.name} · ${count(a.lines)} 行 · ${count(a.chars)} 字 · ${a.path}`,
    evidenceDetail: `↳ 附件 ${a.name}\n${a.head}${
      clipped ? "\n（仅开头部分，正文更长）" : ""
    }`,
    evidence: [
      {
        kind: "attachment",
        name: a.name,
        path: a.path,
        text: a.head,
        clipped,
      },
    ],
    digest: {
      kind: "attachment",
      name: a.name,
      path: a.path,
      lines: a.lines,
      chars: a.chars,
    },
  };
};
/**
 * A picture the 开拓者 sent with a message (ADR 0048). Mirrors `buildBlock`'s
 * image arm in app-server/attachments.ts field for field: label 系统, body
 * `附件 <name> · 图片 PNG · W×H · <caption> · <path>` — the caption rides the
 * BODY, because it is the picture's only textual form and must survive every
 * fold — and the digest carries the same facts so the GUI lifts the block
 * onto the user bubble as a thumbnail (leading image blocks immediately
 * after a user block, per liftUserImages) and the lightbox can open it.
 *
 * The bytes behind `path` are served by the demo's attachment-image shim
 * (demo-attachment-image.ts, aliased in vite.config.ts) — the desktop app
 * serves the same URL from disk over `herta-attachment://`. A new imageRow
 * needs its path added to that shim's map, or the thumb renders broken.
 */
const imageRow = (a: {
  readonly name: string;
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly caption: string;
}): SystemBlock => ({
  kind: "system",
  label: "系统",
  body: `附件 ${a.name} · 图片 PNG · ${a.width}×${a.height} · ${a.caption} · ${a.path}`,
  digest: {
    kind: "attachment",
    name: a.name,
    path: a.path,
    lines: 0,
    chars: 0,
    image: { format: "png", width: a.width, height: a.height },
    caption: a.caption,
  },
});
/** Added/removed counts of a unified diff — countDiffLines' own rule: `+`/`-`
 *  content lines only, never the `+++`/`---` file headers or `\ ` markers. */
const countDiff = (diff: string): { add: number; del: number } => {
  let add = 0;
  let del = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) add += 1;
    else if (line.startsWith("-")) del += 1;
  }
  return { add, del };
};
/** Every real edit is previewed before it lands — labelled 系统, not the
 *  coprocessor. Since 2026-08-25 the preview states its MAGNITUDE: the body
 *  head carries `(+N -M)` and the digest is `kind: "patch"` with the counts,
 *  which is what the GUI's `↳ +N −M` outcome row renders from and what lets
 *  Herta quote the same number the user sees. */
const patchPreview = (file: string, diff: string): SystemBlock => {
  const { add, del } = countDiff(diff);
  return {
    kind: "system",
    label: "系统",
    body: [
      `patch preview: ${file} (+${add} -${del})`,
      "",
      "```diff",
      diff.trimEnd(),
      "```",
    ].join("\n"),
    digest: { kind: "patch", files: [file], add, del },
  };
};
/** A DETECTED test run that went red (`data.testRun.status`): the same row,
 *  with the runner's output on the detail lane. */
const testsFailedRow = (
  summary: string,
  out: readonly string[],
): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `↳ tests: ${summary}`,
  digest: { kind: "tests", status: "failed", summary },
  evidenceDetail: `↳ 输出:\n${out.join("\n")}`,
  evidence: [{ kind: "output", text: out.join("\n") }],
});
/** report_finding's row (ADR 0039): the claim, and what it cites. */
const findingRow = (claim: string, cites: readonly string[]): SystemBlock => ({
  kind: "system",
  label: CO,
  body: `↳ finding: ${claim} — ${cites.join(", ")}`,
  digest: { kind: "finding", claim, cites },
});
/** The run-terminal marker. `tests` counts test COMMANDS, not cases — one
 *  `pnpm test` run is `测试 1/1`, however many cases it executed. */
const doneMarker = (m: {
  readonly body: string;
  readonly fileCount: number;
  /** Total added/removed lines (2026-08-25) — present only when EVERY changed
   *  file carried a per-file diff, exactly as totalChangedLines computes it. */
  readonly lines?: { readonly add: number; readonly del: number };
  readonly tests?: { readonly passed: number; readonly failed: number };
  /** The last command's output tail, which the real marker folds in first. */
  readonly output?: readonly string[];
  readonly files?: readonly string[];
}): SystemBlock => {
  // Composed exactly as buildDoneMarker does it: the canonical CN string and
  // its structured mirror built from the same values, in the same order.
  const parts: string[] = [];
  const sections: EvidenceSection[] = [];
  if (m.output !== undefined) {
    parts.push(`↳ 输出:\n${m.output.join("\n")}`);
    sections.push({ kind: "output", text: m.output.join("\n") });
  }
  if (m.files !== undefined) {
    parts.push(`↳ 改动文件: ${m.files.join(", ")}`);
    sections.push({ kind: "files", paths: m.files });
  }
  return {
    kind: "system",
    label: CO,
    body: m.body,
    role: "done-marker",
    markerSummary: {
      kind: "done",
      state: "completed",
      fileCount: m.fileCount,
      ...(m.lines === undefined ? {} : { lines: m.lines }),
      ...(m.tests === undefined ? {} : { tests: m.tests }),
      riskCount: 0,
    },
    ...(parts.length === 0
      ? {}
      : { evidenceDetail: parts.join("\n"), evidence: sections }),
  };
};

interface ShowcaseTopic {
  /** Rail title. The LAST topic's title is also the session title. */
  readonly title: string;
  /** When the topic opened, in minutes before now (descending across list). */
  readonly minutesAgo: number;
  /** Blocks in record order. The FIRST must be the user block that opens the
   *  topic — it is the rail anchor. */
  readonly blocks: readonly TerminalRecordBlock[];
}

/**
 * One step of the live run, in the order it plays. `wait` is the pause before
 * it. A `call` opens a tool call: its op row lands and, while the call stays
 * open, `ticker` flows through the trace card; `result` closes the open call.
 * A `talk` is a message to Herta and her answer, `steered` the sentence of it
 * that reached 板砖; a `steer` is said to 板砖, and she does not answer it; a
 * `beat` is her speaking unprompted, which she does only at a failure.
 */
type LiveStep = { readonly wait: number } & (
  | {
      readonly kind: "call";
      readonly verb: OpVerb;
      readonly arg: string;
      readonly tool: string;
      readonly ticker?: readonly string[];
    }
  | { readonly kind: "result"; readonly row?: SystemBlock }
  | { readonly kind: "row"; readonly row: SystemBlock }
  | {
      readonly kind: "talk";
      readonly text: string;
      readonly answer: string;
      readonly steered?: string;
    }
  | { readonly kind: "steer"; readonly text: string }
  | { readonly kind: "beat"; readonly text: string }
);

/** The showcase topics (one topic-rail entry each), the EventBus cleanup
 *  last so it stays the session title (latest topic = current title). Rail entries are
 *  built from the blocks so an anchor can never drift from its user block; the
 *  whole record is loaded, so rail jumps genuinely scroll. */
function makeShowcase(topics: readonly ShowcaseTopic[]): {
  record: TerminalRecordBlock[];
  topics: SessionTopic[];
} {
  const record: TerminalRecordBlock[] = [];
  const rail: SessionTopic[] = [];
  for (const topic of topics) {
    const opener = topic.blocks[0];
    if (opener === undefined || opener.kind !== "user") {
      throw new Error(
        `showcase topic "${topic.title}" must open with a user block`,
      );
    }
    rail.push({
      title: topic.title,
      anchorIndex: record.length,
      anchorText: opener.text,
      at: iso(topic.minutesAgo * 60_000),
    });
    // Blocks tick forward 20s inside a topic: monotonic, and far too small to
    // reach the next topic (they sit tens of minutes apart).
    topic.blocks.forEach((block, i) => {
      record.push({
        ...block,
        at: iso((topic.minutesAgo * 60 - i * 20) * 1000),
      });
    });
  }
  return { record, topics: rail };
}

/**
 * `rg -c addListener packages/core/src` output — six files, seventeen sites.
 * This is the only place the numbers she quotes exist: a SUCCESSFUL search
 * projects no row at all (projectBackendEvent returns null for every non-
 * run_command success), so a "17 处" line with no command behind it would be
 * her announcing 板砖 output that never entered the record. The counts here
 * are what she is reading off.
 */
const CALL_SITES = [
  "packages/core/src/event-bus.ts:9",
  "packages/core/src/backend/backend-turn-loop.ts:3",
  "packages/core/src/backend/coding-agent-runtime.ts:2",
  "packages/core/src/session-io/list-sessions.ts:1",
  "packages/core/src/tools/registry.ts:1",
  "packages/core/src/verification/runner.ts:1",
];

/** The previewed patch. `addListener` survives as a shell because he asked for
 *  the public interface not to move — which is what lets her claim it didn't. */
const EVENT_BUS_DIFF = (deprecatedNote: string): string =>
  `--- a/packages/core/src/event-bus.ts
+++ b/packages/core/src/event-bus.ts
@@
-  addListener(type: string, cb: (e: AgentEvent) => void): void {
-    const list = this.listeners.get(type) ?? [];
-    list.push(cb);
-    this.listeners.set(type, list);
-  }
+  /** ${deprecatedNote} */
+  addListener(type: string, cb: (e: AgentEvent) => void): void {
+    void this.drain(type, cb);
+  }
+
+  subscribe<T extends AgentEvent["type"]>(
+    type: T,
+  ): AsyncIterable<Extract<AgentEvent, { type: T }>> {
+    return this.queues.open(type);
+  }`;

/** The one diff line that differs by language — shared with the demo
 *  workspace's patched file (demo-workspace.ts), so the file the viewer
 *  opens carries the exact `+` lines the preview showed. */
const EVENT_BUS_NOTE = {
  zh: "@deprecated 用 subscribe()；保留只为不动公开签名。",
  en: "@deprecated use subscribe(); kept only so the public signature holds.",
} as const;
const EVENT_BUS_DIFF_ZH = EVENT_BUS_DIFF(EVENT_BUS_NOTE.zh);
const EVENT_BUS_DIFF_EN = EVENT_BUS_DIFF(EVENT_BUS_NOTE.en);

/**
 * A message quoting the patched bus's `addListener` shell (0.1.8, ADR 0078),
 * built exactly as the viewer would stage it: the code piece that holds
 * `addListener(`, its trailing blank lines dropped, the file's own language
 * as the fence, the session language's header — so the bubble's quote card
 * is the one a visitor's own pick would make, and its label opens the viewer
 * on the same lines. What she answers may cite only these lines.
 */
function quoteAddListener(lang: "zh" | "en", typed: string): string {
  const path = "packages/core/src/event-bus.ts";
  const lines = eventBusAfterPatch(EVENT_BUS_NOTE[lang]).split("\n");
  const at = lines.findIndex((l) => l.includes("addListener(")) + 1;
  const piece = codePieces(lines).find((p) => p.from <= at && at <= p.to);
  if (piece === undefined) throw new Error("no addListener piece to quote");
  let to = piece.to;
  while (to > piece.from && (lines[to - 1] ?? "").trim().length === 0) to -= 1;
  const fence = viewerKindFor(path).language;
  return composeQuotedMessage(
    [
      {
        id: "demo-quote",
        path,
        from: piece.from,
        to,
        text: boundQuoteText(lines.slice(piece.from - 1, to).join("\n"), lang),
        ...(fence !== undefined ? { fence } : {}),
      },
    ],
    typed,
    lang,
  );
}

/** show_excerpt's STARTED row carries the path and range as one arg —
 *  the shape ADR 0050 parses into an anchored open, so the click lands on
 *  the cited lines (was a bare `logs/alerts`, which no tool call spells). */
const ALERTS_EXCERPT = {
  path: "logs/alerts/2026-07-31.log",
  from: 41,
  to: 43,
} as const;
const ALERTS_EXCERPT_ARG = `${ALERTS_EXCERPT.path}:${ALERTS_EXCERPT.from}-${ALERTS_EXCERPT.to}`;

/** The patch's magnitude, measured off the diff itself (zh/en twins differ
 *  only in a comment's wording, so the counts are shared). Feeds the preview
 *  digest, the done-marker's `lines`, its canonical `+N −M` body segment, and
 *  the number Herta quotes — all four must be the same measurement. */
const EVENT_BUS_LINES = countDiff(EVENT_BUS_DIFF_ZH);

/** Lines `from`–`to` of a file, as show_excerpt would cite them. */
const linesOf = (file: string, from: number, to: number): string =>
  file
    .split("\n")
    .slice(from - 1, to)
    .join("\n");

const BUS_TEST_PATH = "packages/app-server/src/session-bus.test.ts";
const BUS_PATH = "packages/app-server/src/session-bus.ts";
const BUS_TEST_ARG = `${BUS_TEST_PATH}:6-12`;
const BUS_ARG = `${BUS_PATH}:5-11`;

/** What the runner prints as the suite goes by: the trace card's ticker. */
const SUITE_TICKER = [
  " ✓ packages/core/src/event-bus.test.ts (1)",
  " ✓ packages/core/src/backend/backend-turn-loop.test.ts (64)",
  " ✓ packages/tools/src/run-command/classifier.test.ts (212)",
  " ✓ packages/herta/src/narrative/parse.test.ts (88)",
  " ✓ packages/app-server/src/session.test.ts (105)",
  " ❯ packages/app-server/src/session-bus.test.ts (1 | 1 failed)",
  " ✓ packages/gui/src/renderer/store/session-store.test.ts (95)",
];
const SUITE_OUTPUT = [
  " FAIL  packages/app-server/src/session-bus.test.ts > SessionBus > hands the event over before publish returns",
  "AssertionError: expected [] to deeply equal [ 'turn.finished' ]",
  " ❯ packages/app-server/src/session-bus.test.ts:11:18",
  "",
  " Test Files  1 failed | 211 passed (212)",
  "      Tests  1 failed | 1842 passed (1843)",
];
const BUILD_OUTPUT = ["Scope: 9 of 10 workspace projects", "Done in 31.4s"];

/** The live run's rows are one record in both languages; only what she and
 *  the Trailblazer say, and what 板砖 reports, is the session's. */
function liveRunSteps(say: {
  readonly talk: { readonly text: string; readonly answer: string };
  readonly beat: string;
  readonly steer: string;
  readonly ask: {
    readonly text: string;
    readonly answer: string;
    readonly steered: string;
  };
  readonly finding: string;
}): readonly LiveStep[] {
  return [
    {
      kind: "call",
      wait: 900,
      verb: "Running",
      arg: "pnpm -r build",
      tool: "bash",
      ticker: ["packages/core build: Done", "packages/herta build: Done"],
    },
    { kind: "result", wait: 2800, row: exitRow(0, BUILD_OUTPUT) },
    {
      kind: "call",
      wait: 600,
      verb: "Running",
      arg: "pnpm test",
      tool: "bash",
      ticker: SUITE_TICKER,
    },
    { kind: "talk", wait: 3200, ...say.talk },
    {
      kind: "result",
      wait: 3000,
      row: testsFailedRow("exit 1, 48.20s", SUITE_OUTPUT),
    },
    { kind: "beat", wait: 900, text: say.beat },
    {
      kind: "call",
      wait: 800,
      verb: "Reading",
      arg: BUS_TEST_ARG,
      tool: "show_excerpt",
    },
    {
      kind: "result",
      wait: 1100,
      row: excerptRow(BUS_TEST_PATH, 6, 12, linesOf(sessionBusTest(), 6, 12)),
    },
    { kind: "steer", wait: 1500, text: say.steer },
    { kind: "talk", wait: 2200, ...say.ask },
    {
      kind: "call",
      wait: 900,
      verb: "Reading",
      arg: BUS_ARG,
      tool: "show_excerpt",
    },
    {
      kind: "result",
      wait: 1100,
      row: excerptRow(BUS_PATH, 5, 11, linesOf(sessionBus(), 5, 11)),
    },
    {
      kind: "row",
      wait: 1000,
      row: findingRow(say.finding, [`${BUS_TEST_PATH}:11`, `${BUS_PATH}:10`]),
    },
    {
      kind: "row",
      wait: 900,
      row: doneMarker({
        body: "完成 · 测试 0/1",
        fileCount: 0,
        tests: { passed: 0, failed: 1 },
        output: SUITE_OUTPUT,
      }),
    },
  ];
}

/** The two showcase pictures (ADR 0048). ONE pair of stored paths for both
 *  languages — the bytes are the bundled demo-panel assets, keyed by these
 *  exact paths in demo-attachment-image.ts; only the captions are per-session
 *  language (the captioning instrument writes in the session's language). */
const PANEL_IMAGES = {
  night: {
    name: "sensor07-night.png",
    path: ".herta/attachments/s-4f1c/sensor07-night-3fa1c220.png",
    width: 640,
    height: 400,
  },
  today: {
    name: "sensor07-today.png",
    path: ".herta/attachments/s-4f1c/sensor07-today-b47d9e01.png",
    width: 640,
    height: 400,
  },
} as const;

const ZH: DemoContent = {
  workspaceRoot: "/黑塔空间站",
  repo: showcaseRepo("/黑塔空间站"),
  opening:
    "进度条还在跑最后的百分之二。你有一段非常短的窗口期——别寒暄，说正事。",
  openingVoiceMs: 6580,
  funnelFull:
    "提醒一句，小家伙：这里只是官网的橱窗。想让我和板砖真动手，先装桌面版——下载入口就在这页下面，源码全在 GitHub 上。",
  funnelShort: "我说过了。先装本体，再谈委托。",
  titleVisit: "参观登记",
  showTitle: "说好的全量",
  sealed: {
    voice: "茶包消耗的统计问题",
    window: "人偶#2811 的抽搐记录",
    dream: "猫能不能上空间站",
    crlf: "CRLF 解析器修复",
  },
  showcase: () =>
    makeShowcase([
      // A read-only dispatch: 板砖 looks, finds nothing to change, and the
      // marker is a bare 完成 (fileCount 0). The excerpt's detail lane is
      // where her reading of it comes from — she cites nothing else.
      {
        title: "凌晨的三次误报",
        minutesAgo: 185,
        blocks: [
          ask("在吗？监控面板凌晨又误报了三次，我盯了半天也没看出规律……"),
          say(
            "三次踩的是同一个阈值，还是三个不同的？——算了，你要是看得出来，也不会来找我。\n@板砖，把凌晨那段告警捞出来。只读，别碰文件。",
          ),
          op("Reading", '"sensor-0"'),
          op("Reading", ALERTS_EXCERPT_ARG),
          excerptRow(
            ALERTS_EXCERPT.path,
            ALERTS_EXCERPT.from,
            ALERTS_EXCERPT.to,
            "03:14:07  WARN  sensor-07  temp 41.2 > 40.0  (dwell 0.4s)\n" +
              "04:02:51  WARN  sensor-07  temp 40.3 > 40.0  (dwell 0.2s)\n" +
              "05:47:33  WARN  sensor-07  temp 40.1 > 40.0  (dwell 0.1s)",
          ),
          doneMarker({ body: "完成", fileCount: 0 }),
          say(
            "三次都是 sensor-07，三次都贴着阈值线蹭一下就退回去——dwell 全在半秒以内。这不是过热，是抖动。",
          ),
          say(
            "阈值上调 5%，再加一道 2 秒的 dwell 门限。它下次再叫，就是真坏了——直接换掉，不用再来问我。",
          ),
        ],
      },
      // A document handed over (ADR 0033). The demo's paperclip is inert (no
      // filesystem in a browser), so this replay is the only place a visitor
      // sees the attachment lane.
      //
      // The block order is constrained from BOTH ends and only one shape
      // satisfies both. `attachFiles` runs at DROP time and is REFUSED while a
      // turn is in progress, so an ingest row can never sit between a user
      // line and the reply it triggered — the drop has to land while she is
      // idle. And makeShowcase requires a topic to OPEN with a user block (it
      // is the rail anchor). Hence: he says it, she answers, he drops the
      // file, he asks about it. Putting the row first threw at boot and left
      // the demo blank.
      //
      // Same rule as every other row: she cites the head excerpt and nothing
      // else, and says outright where her reading stops.
      {
        title: "运维发来的崩溃日志",
        minutesAgo: 168,
        blocks: [
          ask("运维说服务凌晨挂了，日志我发你看看。"),
          say("发。"),
          attachmentRow({
            name: "crash-2026-08-02.log",
            path: ".herta/attachments/s-4f1c/crash-2026-08-02-3f9c1a20.log",
            lines: 412,
            chars: 18700,
            head:
              "2026-08-02T03:14:07Z FATAL  worker-3    heap out of memory\n" +
              "  at TelemetryBuffer.flush (telemetry/buffer.ts:88)\n" +
              "  at Timeout._onTimeout (telemetry/buffer.ts:31)\n" +
              "2026-08-02T03:14:07Z INFO   supervisor  worker-3 exited (code 134)\n" +
              "2026-08-02T03:14:09Z INFO   supervisor  worker-3 restarted",
            clipped: true,
          }),
          ask("四百多行……从哪看起啊？"),
          say(
            "前五行。剩下四百行，都是它反复重启的回声。\nheap out of memory，栈顶是 TelemetryBuffer.flush——定时器里刷缓冲区，没刷动。",
          ),
          say(
            "我只读到第一次重启。是泄漏还是偶发的尖峰，得看后面还有没有第二次——想知道，我就让板砖把整份日志里的 FATAL 都摘出来。",
          ),
        ],
      },
      // No backend, no task. She refuses the consolation and gives the reason
      // as arithmetic — which is the closest thing she has to saying it.
      {
        title: "三十个小时",
        minutesAgo: 158,
        blocks: [
          ask(
            "黑塔。\n没什么事……就是我三十个小时没合眼了，刚才盯着终端，突然想不起来自己在干嘛。",
          ),
          say("三十个小时。你当自己是我的人偶吗？"),
          say(
            "我不会安慰人，也懒得学。\n不过三十个小时之后写出来的东西，明天我还得让板砖从头重跑一遍——这笔账，怎么算都不划算。",
          ),
          say("终端我替你开着。去睡。"),
        ],
      },
      // Pictures ride a message (ADR 0048): the record order is user block
      // then its image-attachment blocks, and the GUI lifts the leading
      // image run onto the bubble as thumbnails (click opens the lightbox).
      // The caption rides the body — it is the picture's only textual form,
      // and the only thing SHE can read (view_image is 板砖's, and this
      // topic needs no dispatch). So she says exactly that, and every fact
      // in her reply is in a caption: the crossings, the counters, the
      // labeled gate. The follow-up to topic 1: her fix was applied, and
      // she refuses the "fixed" the silent panel seems to offer.
      {
        title: "两张面板截图",
        minutesAgo: 145,
        blocks: [
          ask(
            "阈值和 dwell 门限都按你说的改了。截了两张图，昨晚的和今天下午的——改完到现在一次都没再报。这算修好了吧？",
          ),
          imageRow({
            ...PANEL_IMAGES.night,
            caption:
              "监控界面截图：折线图显示 sensor-07 的温度曲线，三次瞬时越过红色阈值线，右上角计数为“ALERTS 3”。",
          }),
          imageRow({
            ...PANEL_IMAGES.today,
            caption:
              "监控界面截图：同一条温度曲线多次接近但未触及标注为“42.0 THRESHOLD · DWELL 2s”的红色阈值线，计数为“ALERTS 0”。",
          }),
          say(
            "图收到了——准确地说，我读的是图的描述，像素归板砖管。\n昨晚：越线三次，ALERTS 3。今天：曲线还是那副德行，在新阈值线底下抖，只是够不着了，ALERTS 0。",
          ),
          say(
            "所以别急着庆祝。门限吃掉的是告警，不是抖动——sensor-07 本身一点没变。\n安静满两周，再来跟我说「好了」。要是隔着 2 秒的门限它还能叫——那就别修了，直接换。",
          ),
        ],
      },
      // The harness will not dispatch a request it cannot bound, and she says
      // so instead of guessing. Sets up the commission below: he rewrites it.
      {
        title: "先把话说清楚",
        minutesAgo: 132,
        blocks: [
          ask("黑塔女士，EventBus 那边好像有点不对劲……你帮我看着办呗？"),
          say("「有点不对劲」，「看着办」。一句话，两个没定义的词。"),
          say("你是要我猜，还是要板砖猜？猜错了算谁的？"),
          say(
            "重说一遍：哪个文件，什么症状，做到什么程度算完。说清楚了，我再派它去。",
          ),
        ],
      },
      // The centerpiece. Note what she is ALLOWED to say: the counts come from
      // the rg row's detail, the diff from the preview, the test verdict from
      // the tests row — and she volunteers that the run was one package, not
      // the full suite. Nothing here is asserted without a row behind it.
      {
        title: "EventBus 回调大扫除",
        minutesAgo: 120,
        blocks: [
          ask(
            "那我重说：packages/core/src/event-bus.ts。\n现在到处都是 addListener 回调，回调里还套回调，加一个事件类型要改六个地方。\n想换成类型化订阅，for await 那种。公开接口不能动，@herta/core 的测试要能跑过。",
          ),
          say(
            "瞧，这才叫需求：文件、症状、约束、验收条件，一样不缺。\n@板砖，先把调用点数清楚，一处都别漏；改完跑 core 的测试。",
          ),
          op("Reading", '"addListener"'),
          op("Running", "rg -c addListener packages/core/src"),
          exitRow(0, CALL_SITES),
          say("六个文件，十七处。最脏的是 event-bus.ts 自己——九处。"),
          patchPreview("packages/core/src/event-bus.ts", EVENT_BUS_DIFF_ZH),
          op("Writing", "packages/core/src/event-bus.ts"),
          op("Running", "pnpm test --filter @herta/core"),
          testsRow("exit 0, 12.31s"),
          doneMarker({
            body: `完成 · 1 个文件 · +${EVENT_BUS_LINES.add} −${EVENT_BUS_LINES.del} · 测试 1/1`,
            fileCount: 1,
            lines: EVENT_BUS_LINES,
            tests: { passed: 1, failed: 0 },
            output: CALL_SITES,
            files: ["packages/core/src/event-bus.ts"],
          }),
          say(
            `清完了。event-bus.ts 换成了类型化订阅；addListener 还在，只剩一层壳，签名一个字没动。+${EVENT_BUS_LINES.add} −${EVENT_BUS_LINES.del}，diff 在记录里——自己看，别听我转述。`,
          ),
          say(
            "测试只跑了 @herta/core 这一包，exit 0。不是全量——要全量，自己再开一条委托。",
          ),
          // He quotes the shell from the viewer (0.1.8). The four lines ride
          // his message, so they are hers to read; nothing past them is.
          ask(
            quoteAddListener(
              "zh",
              "等下，这个 addListener 每调一次就多开一个 drain？那以前加上的监听还能取消吗？",
            ),
          ),
          say(
            "眼睛挺尖嘛。`void this.drain`——每调一次就起一个，promise 当场扔掉，方法本身也只返回 void。你手里什么都没拿到，自然取消不了。",
          ),
          say(
            "drain 自己什么时候停，你圈的这四行里没写。要能退订，就用 subscribe；这层壳留着只为不动签名，别再往上挂新东西。",
          ),
          ask("不愧是黑塔女士。"),
          say("知道就好。"),
        ],
      },
      // The commission still in hand: she told him that run was not the full
      // suite, and here he opens the one she said to. Opening the session
      // plays its run live (liveRun below). Every number and name she says
      // there is on a row.
      {
        title: "说好的全量",
        minutesAgo: 1,
        blocks: [
          ask(
            "行，全量的委托我开了：所有包跑一遍。挂了先别修，告诉我是哪条就行。",
          ),
          say(
            "范围、约束都给全了。看来上回没白教。\n@板砖，全量跑一遍。红了别动手，原样报上来。",
          ),
        ],
      },
    ]),
  liveRun: () =>
    liveRunSteps({
      talk: {
        text: "全量得跑多久？我泡碗面来得及吗？",
        answer:
          "不知道，板砖又不报工期。\n\n你的面你自己盯着，泡烂了别算我头上。",
      },
      beat: "面泡上了吗？测试先红了——pnpm test，exit 1。\n\n板砖在查是哪条，别催。",
      steer: "先别重跑全量，就盯挂的这一条。",
      ask: {
        text: "等下，这条会不会是上回改 event-bus 弄挂的？让它看看。",
        answer:
          "哼，我还以为要等我开口。\n\n@板砖 查一下这条跟上回 event-bus 的改动有没有关系，只读。",
        steered: "@板砖 查一下这条跟上回 event-bus 的改动有没有关系，只读。",
      },
      finding:
        "这条是上回的改动弄挂的：addListener 改走 drain 之后，回调晚一拍才到，而 session-bus.test.ts 在 publish 返回时就断言已收到。",
    }),
  liveVerdict:
    "1842 条绿，1 条红：session-bus.test.ts。还真是上回那笔改动弄挂的，算你猜对了。\n\n你圈的那层壳，签名一个字没动，时序动了：走了 `drain` 之后回调晚一拍才到，这条用例偏要当场收到。core 那一包碰不到这儿。所以我说，那不是全量。\n\n板砖没动手，按你说的。要修，再开一条委托，把 session-bus 换成 subscribe。\n\n面该坨了。先去吃。",
  livePrediction: "行，那就改：session-bus 换成 subscribe，改完再跑一遍全量。",
};

const EN: DemoContent = {
  workspaceRoot: "/herta-station",
  repo: showcaseRepo("/herta-station"),
  opening:
    "The progress bar's still crawling through the last two percent. That gives you a very short window — skip the small talk, get to the point.",
  openingVoiceMs: null, // no EN voice clip — EN opens silent, paced by word
  funnelFull:
    "One thing, little one: this is just the site's display case. If you want Brick and me to actually do the work, install the desktop build first — the download's further down this page, and all the source is on GitHub.",
  funnelShort:
    "I already told you. Install the real thing first, then we talk commissions.",
  titleVisit: "Visitor log",
  showTitle: "The full suite you promised",
  sealed: {
    voice: "The tea-bag consumption stats",
    window: "Puppet #2811's twitching log",
    dream: "Can cats come aboard the station",
    crlf: "CRLF parser fix",
  },
  // The zh twin above carries the design notes; this is the same record in her
  // English register. System-row bodies are identical — their chrome is English
  // by contract and the GUI localizes from the digest, so an EN session shows
  // Reading / Writing where zh shows 读取 / 写入.
  showcase: () =>
    makeShowcase([
      {
        title: "Three false alarms overnight",
        minutesAgo: 185,
        blocks: [
          ask(
            "You around? The monitor threw three more false alarms overnight. I've stared at it forever and can't see a pattern…",
          ),
          say(
            "Same threshold all three times, or three different ones? — never mind. If you could tell, you wouldn't have come to me.\n@板砖, pull the overnight alerts. Read-only; don't touch anything.",
          ),
          op("Reading", '"sensor-0"'),
          op("Reading", ALERTS_EXCERPT_ARG),
          excerptRow(
            ALERTS_EXCERPT.path,
            ALERTS_EXCERPT.from,
            ALERTS_EXCERPT.to,
            "03:14:07  WARN  sensor-07  temp 41.2 > 40.0  (dwell 0.4s)\n" +
              "04:02:51  WARN  sensor-07  temp 40.3 > 40.0  (dwell 0.2s)\n" +
              "05:47:33  WARN  sensor-07  temp 40.1 > 40.0  (dwell 0.1s)",
          ),
          doneMarker({ body: "完成", fileCount: 0 }),
          say(
            "All three are sensor-07, all three scrape the line and fall straight back — every dwell under half a second. That isn't heat, it's jitter.",
          ),
          say(
            "Raise the threshold 5% and put a 2-second dwell gate on it. If it cries again after that, it's genuinely broken — replace it, and don't come asking me.",
          ),
        ],
      },
      // The attachment twin — same block order and the same reason for it (see
      // the zh comment). The system row's body stays CN by contract (the GUI
      // localizes it from the digest, exactly as with the op rows above), so
      // only the dialogue is in her English register.
      {
        title: "The crash log they sent over",
        minutesAgo: 168,
        blocks: [
          ask("Ops says the service died overnight. Sending you the log."),
          say("Send it."),
          attachmentRow({
            name: "crash-2026-08-02.log",
            path: ".herta/attachments/s-4f1c/crash-2026-08-02-3f9c1a20.log",
            lines: 412,
            chars: 18700,
            head:
              "2026-08-02T03:14:07Z FATAL  worker-3    heap out of memory\n" +
              "  at TelemetryBuffer.flush (telemetry/buffer.ts:88)\n" +
              "  at Timeout._onTimeout (telemetry/buffer.ts:31)\n" +
              "2026-08-02T03:14:07Z INFO   supervisor  worker-3 exited (code 134)\n" +
              "2026-08-02T03:14:09Z INFO   supervisor  worker-3 restarted",
            clipped: true,
          }),
          ask("Four hundred lines… where do I even start?"),
          say(
            "The first five lines. The other four hundred are the echo of it restarting.\nHeap out of memory, and the top of the stack is TelemetryBuffer.flush — the buffer flushes on a timer, and it couldn't.",
          ),
          say(
            "I've only read as far as the first restart. Whether that's a leak or a one-off spike depends on there being a second one further down — if you want to know, I'll have Brick pull every FATAL out of the file.",
          ),
        ],
      },
      {
        title: "Thirty hours",
        minutesAgo: 158,
        blocks: [
          ask(
            "Herta.\nIt's nothing. I just… haven't slept in thirty hours, and I was staring at the terminal and forgot what I was doing.",
          ),
          say("Thirty hours. What do you think you are, one of my puppets?"),
          say(
            "I don't do comfort, and I'm not about to learn.\nBut whatever you write after thirty hours awake, Brick redoes from scratch tomorrow — however you run those numbers, it's a loss.",
          ),
          say("I'll keep the terminal open for you. Go to sleep."),
        ],
      },
      // The picture twin — same stored paths (one pair of bundled assets),
      // captions in the session's language, as the captioning instrument
      // writes them. See the zh comment for the block-order constraint.
      {
        title: "Two panel screenshots",
        minutesAgo: 145,
        blocks: [
          ask(
            "Threshold and dwell gate changed, just like you said. Two screenshots — last night and this afternoon. Not one alarm since. So that's fixed, right?",
          ),
          imageRow({
            ...PANEL_IMAGES.night,
            caption:
              "Screenshot of a monitoring UI: a line chart of sensor-07's temperature crossing the red threshold line three times, with an “ALERTS 3” counter at the top right.",
          }),
          imageRow({
            ...PANEL_IMAGES.today,
            caption:
              "Screenshot of the same monitoring UI: the temperature curve repeatedly approaches but never reaches the red line labeled “42.0 THRESHOLD · DWELL 2s”; the counter reads “ALERTS 0”.",
          }),
          say(
            "Pictures received — what I read are their descriptions, to be precise; pixels are Brick's department.\nLast night: three crossings, ALERTS 3. Today: the curve is the same twitchy thing, scraping along under the new line — it just can't reach it any more. ALERTS 0.",
          ),
          say(
            "So hold the celebration. The gate ate the alarms, not the jitter — sensor-07 itself hasn't changed a hair.\nTwo quiet weeks, then you may say “fixed”. And if it still cries through a 2-second gate, don't repair it — replace it.",
          ),
        ],
      },
      {
        title: "Say it properly first",
        minutesAgo: 132,
        blocks: [
          ask(
            "Madam Herta, something seems off with the EventBus… could you just handle it?",
          ),
          say(
            "“Something seems off.” “Just handle it.” Two undefined terms in one sentence.",
          ),
          say(
            "Should I guess, or should Brick? And when the guess is wrong, whose is it?",
          ),
          say(
            "Say it again: which file, what symptom, and what counts as done. Then I'll send Brick.",
          ),
        ],
      },
      {
        title: "EventBus callback purge",
        minutesAgo: 120,
        blocks: [
          ask(
            "Again, then: packages/core/src/event-bus.ts.\nIt's addListener callbacks everywhere, callbacks nested inside callbacks — adding one event type means editing six places.\nI want typed subscriptions instead — the for-await kind. The public interface can't move, and @herta/core's tests have to pass.",
          ),
          say(
            "There — now that's a request: file, symptom, constraint, acceptance. Nothing missing.\n@板砖, count every call site first, don't miss one; run core's tests once the edit's in.",
          ),
          op("Reading", '"addListener"'),
          op("Running", "rg -c addListener packages/core/src"),
          exitRow(0, CALL_SITES),
          say(
            "Six files, seventeen sites. The filthiest one is event-bus.ts itself — nine.",
          ),
          patchPreview("packages/core/src/event-bus.ts", EVENT_BUS_DIFF_EN),
          op("Writing", "packages/core/src/event-bus.ts"),
          op("Running", "pnpm test --filter @herta/core"),
          testsRow("exit 0, 12.31s"),
          doneMarker({
            body: `完成 · 1 个文件 · +${EVENT_BUS_LINES.add} −${EVENT_BUS_LINES.del} · 测试 1/1`,
            fileCount: 1,
            lines: EVENT_BUS_LINES,
            tests: { passed: 1, failed: 0 },
            output: CALL_SITES,
            files: ["packages/core/src/event-bus.ts"],
          }),
          say(
            `Cleared. event-bus.ts is on typed subscriptions; addListener is still there — a shell now, signature untouched. +${EVENT_BUS_LINES.add} −${EVENT_BUS_LINES.del}; the diff's in the record, don't take my word for it.`,
          ),
          say(
            "Tests were @herta/core only, exit 0. Not the full suite. You want the full suite, open your own commission for it.",
          ),
          ask(
            quoteAddListener(
              "en",
              "Wait — so every call to addListener starts another drain? Can listeners added before ever be removed?",
            ),
          ),
          say(
            "Sharp eyes. `void this.drain` — each call starts one and throws the promise away on the spot, and the method itself returns only void. You're handed nothing, so of course nothing can be removed.",
          ),
          say(
            "When drain itself stops isn't in the four lines you circled. If you need to unsubscribe, use subscribe; the shell stays only to keep the signature — don't hang anything new on it.",
          ),
          ask("That's Madam Herta for you."),
          say("Good that you know."),
        ],
      },
      // The twin of the commission still in hand; see the zh comment.
      {
        title: "The full suite you promised",
        minutesAgo: 1,
        blocks: [
          ask(
            "Fine, the full-suite commission's open: every package. If something fails, don't fix it yet, just tell me which one.",
          ),
          say(
            "Scope and constraint, both stated. So last time wasn't wasted on you.\n@板砖, run the full suite. If anything goes red, hands off: report it as it stands.",
          ),
        ],
      },
    ]),
  liveRun: () =>
    liveRunSteps({
      talk: {
        text: "How long does the full suite take? Do I have time to make noodles?",
        answer:
          "No idea. Brick doesn't file estimates.\n\nWatch your own noodles. If they go soggy, that's not on me.",
      },
      beat: "Noodles on yet? The tests went red first — pnpm test, exit 1.\n\nBrick's finding out which one. Don't hover.",
      steer: "Don't rerun the whole suite. Stay on the one that failed.",
      ask: {
        text: "Wait, could this be from the last event-bus change? Have it check.",
        answer:
          "Hmph. I thought I'd have to say it for you.\n\n@板砖 check whether this failure ties back to the last event-bus change. Read-only.",
        steered:
          "@板砖 check whether this failure ties back to the last event-bus change. Read-only.",
      },
      finding:
        "The last change broke this: since addListener went through drain, the callback arrives a tick late, and session-bus.test.ts asserts it has arrived as soon as publish returns.",
    }),
  liveVerdict:
    "1842 green, 1 red: session-bus.test.ts. It was the last change after all. Call it a lucky guess.\n\nThe shell you circled kept its signature to the letter and lost its timing: through `drain` the callback arrives a tick late, and this test wants it on the spot. Core's own tests never reach this. That's why I said it wasn't the full suite.\n\nBrick touched nothing, as you asked. If you want it fixed, open another commission and move session-bus to subscribe.\n\nYour noodles have gone soggy by now. Go eat first.",
  livePrediction:
    "Fine, fix it: move session-bus to subscribe, then run the full suite again.",
};

const CONTENT: Record<DemoLang, DemoContent> = { zh: ZH, en: EN };

interface DemoSession {
  record: TerminalRecordBlock[];
  title: string | null;
  /** Topic-rail entries (showcase only — the live/sealed sessions have none). */
  topics?: SessionTopic[];
  meta: {
    sessionId: string;
    workspaceRoot: string;
    startedAt: string;
    lastActivityAt: string;
  };
}

class Channel<T> {
  private readonly cbs = new Set<(e: T) => void>();
  sub(cb: (e: T) => void): () => void {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  }
  emit(e: T): void {
    for (const cb of this.cbs) cb(e);
  }
}

/** Split `text` into reveal units. zh: one code point (per-glyph, as the real
 *  cjk sink emits). en: a word plus its trailing whitespace (or a whitespace
 *  run) — the real EN sink emits whole words, and the renderer pops each in one
 *  frame, so the demo must feed words to look word-paced rather than typed. */
function splitUnits(text: string, lang: DemoLang): string[] {
  if (lang === "zh") return [...text];
  return text.match(/\S+\s*|\s+/gu) ?? [];
}

export function createDemoBridge(
  lang: DemoLang = "zh",
  theme: "light" | "dark" = "light",
): HertaBridge {
  const c = CONTENT[lang];
  /** The showcase workspace's files, for the viewer panel (ADR 0050/0054 on
   *  the site, 2026-09-04). Keyed by the record's own spelling of each path;
   *  the LIVE session names no files, so only the showcase can read. */
  const files = demoWorkspaceFiles(EVENT_BUS_NOTE[lang]);
  const record = new Channel<RecordEvent>();
  const overlay = new Channel<OverlayEvent>();
  const speech = new Channel<SpeechControlEvent>();
  const agent = new Channel<SessionAgentEvent>();
  const turn = new Channel<TurnLifecycleEvent>();
  const reset = new Channel<
    SessionSnapshot | SessionError | SessionNoSession
  >();
  const title = new Channel<TitleEvent>();
  const deleted = new Channel<SessionDeletedEvent>();
  const workspace = new Channel<WorkspaceEvent>();
  const voice = new Channel<VoiceCueEvent>();
  const windowMax = new Channel<boolean>();
  const liveFeed = new Channel<LiveToolSnapshot>();

  const meta = (id: string, startedAgo: number, activeAgo: number) => ({
    sessionId: id,
    workspaceRoot: c.workspaceRoot,
    startedAt: iso(startedAgo),
    lastActivityAt: iso(activeAgo),
  });

  /** All demo sessions, keyed by id. Only OPENABLE ids ever leave the sidebar:
   *  sealed archives exist as metadata alone — openSession rejects them. */
  const showcase = c.showcase();
  const sessions = new Map<string, DemoSession>([
    [
      SHOWCASE_ID,
      {
        record: showcase.record,
        title: c.showTitle,
        topics: showcase.topics,
        meta: meta(SHOWCASE_ID, 190 * 60_000, 2 * HOUR),
      },
    ],
    [
      "demo-sealed-voice",
      {
        record: [], // sealed — never opened
        title: c.sealed.voice,
        meta: meta("demo-sealed-voice", DAY + 2 * HOUR, DAY),
      },
    ],
    [
      "demo-sealed-window",
      {
        record: [], // sealed — never opened
        title: c.sealed.window,
        meta: meta("demo-sealed-window", DAY + 5 * HOUR, DAY + 3 * HOUR),
      },
    ],
    [
      "demo-sealed-dream",
      {
        record: [], // sealed — never opened
        title: c.sealed.dream,
        meta: meta("demo-sealed-dream", 6 * DAY + HOUR, 6 * DAY),
      },
    ],
    [
      "demo-sealed-crlf",
      {
        record: [], // sealed — never opened
        title: c.sealed.crlf,
        meta: meta("demo-sealed-crlf", 5 * DAY + HOUR, 5 * DAY),
      },
    ],
  ]);

  let liveCreated = false;
  let hinted = false;
  let activeId: string | null = null;
  let seq = 0;
  let draining = false; // interrupt pressed: finish the stream instantly
  let gen = 0; // session switches cancel in-flight scripts
  let openingAudio: HTMLAudioElement | null = null;
  /** The showcase's live run: played once a page load. */
  let liveRunPlayed = false;
  /** It is on, and can take talk and a steer. */
  let liveRunOn = false;
  /** Stop was pressed during it. */
  let liveRunStopped = false;
  /** She is speaking in the run: one speech at a time, as the drain does. */
  let inRunSpeech: Promise<void> = Promise.resolve();

  /** Stop the opening clip — on interrupt, session switch, or delete. */
  const stopOpeningVoice = (): void => {
    openingAudio?.pause();
    openingAudio = null;
  };

  const snapshot = (id: string): SessionSnapshot => {
    const s = sessions.get(id);
    if (s === undefined) throw new Error(`unknown demo session ${id}`);
    return {
      sessionId: id,
      workspaceRoot: s.meta.workspaceRoot,
      record: [...s.record],
      overlay: null,
      title: s.title,
      lang, // EN sessions render @Brick + word-paced speech
      ...(s.topics !== undefined ? { topics: [...s.topics] } : {}),
      backendWorkspace: "~/.herta/workspaces/demo",
      backendWorkspaceIsDefault: true,
      // The repository card (ADR 0058): the showcase workspace is a
      // repository, the visitor's own session is the managed sandbox, which
      // is not — the card slides in for one and stays away for the other.
      repo: id === SHOWCASE_ID ? c.repo : null,
    };
  };

  const lastUserText = (s: DemoSession): string | undefined => {
    for (let i = s.record.length - 1; i >= 0; i--) {
      const b = s.record[i];
      if (b !== undefined && b.kind === "user") return b.text;
    }
    return undefined;
  };

  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  /** zh per-glyph pause (mirrors the cjk sink's punctuation holds). */
  const charPause = (ch: string) =>
    "，。！？——：".includes(ch) ? 220 : 55 + Math.random() * 35;
  /** en per-word pause (mirrors the word sink: lead + per-char, + a breath
   *  after sentence/clause punctuation). */
  const wordPause = (unit: string): number => {
    const w = unit.trim();
    let d = 130 + 16 * w.length + Math.random() * 30;
    const last = w.slice(-1);
    if (".!?".includes(last)) d += 260;
    else if (",;:".includes(last)) d += 130;
    return d;
  };

  const commitBlock = (id: string, block: TerminalRecordBlock): void => {
    const s = sessions.get(id);
    if (s === undefined) return;
    s.record.push(block);
    s.meta.lastActivityAt = new Date().toISOString();
    if (id === activeId) {
      record.emit({ kind: "block", blockId: `demo-b-${++seq}`, block });
    }
  };

  /** Her words as paced deltas: zh per glyph, en per word. A stop flushes the
   *  rest at once; a switch of session (`my` gone stale) ends it silently. */
  async function streamDeltas(
    text: string,
    my: number,
    paceMs?: number,
  ): Promise<void> {
    let sent = 0;
    for (const unit of splitUnits(text, lang)) {
      if (my !== gen) return;
      if (draining) {
        agent.emit({
          kind: "agent",
          event: {
            type: "assistant.delta",
            layer: "actor",
            text: text.slice(sent),
          } as AgentEvent,
        });
        return;
      }
      agent.emit({
        kind: "agent",
        event: {
          type: "assistant.delta",
          layer: "actor",
          text: unit,
        } as AgentEvent,
      });
      sent += unit.length;
      await sleep(
        lang === "zh" ? (paceMs ?? charPause(unit)) : wordPause(unit),
      );
    }
  }

  /** One actor turn: lifecycle + paced deltas + the settled block. Mirrors the
   *  real sink's cadence — zh per glyph (~80ms/char), en per word. */
  async function actorTurn(
    id: string,
    text: string,
    startDelay: number,
    /** Uniform per-CHAR pace override — the zh opening uses it to keep the
     *  streamed text in step with its voice clip. Ignored in EN (word-paced). */
    paceMs?: number,
    /** Fires once the wait is over and just before the first delta — the
     *  moment the real streaming sink first flushes the record. */
    beforeStream?: () => void,
  ): Promise<void> {
    const my = gen;
    const turnId = `demo-turn-${++seq}`;
    draining = false;
    turn.emit({ kind: "started", turnId });
    await sleep(startDelay);
    if (my !== gen) {
      // Abandoned inside the first-token wait (the visitor switched
      // sessions within FIRST_TOKEN_MS): the reply dies with the turn, but
      // the MESSAGE must not — beforeStream is the user block's commit, and
      // skipping it dropped the message from every record: the optimistic
      // echo died with the switch and switching back showed the session
      // without it (review 2026-07-31). commitBlock targets `id`'s record
      // and only emits when that session is still active, so this is a
      // silent record append, exactly like an interrupted real turn.
      beforeStream?.();
      return;
    }
    beforeStream?.();
    await streamDeltas(text, my, paceMs);
    if (my !== gen) return;
    commitBlock(id, {
      kind: "herta",
      surface: "speech",
      text,
      at: new Date().toISOString(),
    });
    turn.emit({ kind: "finished", turnId });
  }

  /** One in-run speech: paced deltas, then the settled `duringRun` block. */
  async function speakInRun(
    id: string,
    text: string,
    steered?: string,
  ): Promise<void> {
    await streamDeltas(text, gen);
    commitBlock(id, {
      kind: "herta",
      surface: "speech",
      text,
      duringRun: true,
      ...(steered !== undefined ? { steered } : {}),
      at: new Date().toISOString(),
    });
  }

  /** Words to her during the run: they land, and she answers. The drain is
   *  one lane, so a message waits for whatever she is saying. */
  const talkInRun = (
    id: string,
    text: string,
    answer: string,
    steered?: string,
  ): Promise<void> => {
    inRunSpeech = inRunSpeech.then(async () => {
      commitBlock(id, {
        kind: "user",
        text,
        duringRun: true,
        at: new Date().toISOString(),
      });
      await sleep(1100);
      await speakInRun(id, answer, steered);
    });
    return inRunSpeech;
  };

  /** The script from step `from` on, committed with nobody watching: a run
   *  the visitor walked away from still ends where it would have. */
  function settleLiveRun(
    id: string,
    steps: readonly LiveStep[],
    from: number,
  ): void {
    const land = (block: TerminalRecordBlock): void =>
      commitBlock(id, { ...block, at: new Date().toISOString() });
    const inRun = (text: string, steered?: string): void =>
      land({
        kind: "herta",
        surface: "speech",
        text,
        duringRun: true,
        ...(steered !== undefined ? { steered } : {}),
      });
    for (const step of steps.slice(from)) {
      switch (step.kind) {
        case "call":
          land(op(step.verb, step.arg));
          break;
        case "result":
          if (step.row !== undefined) land(step.row);
          break;
        case "row":
          land(step.row);
          break;
        case "talk":
          land({ kind: "user", text: step.text, duringRun: true });
          inRun(step.answer, step.steered);
          break;
        case "steer":
          land({ kind: "user", text: step.text, steer: true });
          break;
        case "beat":
          inRun(step.text);
          break;
      }
    }
    land({ kind: "herta", surface: "speech", text: c.liveVerdict });
  }

  /**
   * The showcase's live run. It speaks the wire a real one does, so every
   * surface of it is the renderer's own.
   */
  async function playLiveRun(id: string): Promise<void> {
    const my = gen;
    const turnId = `demo-turn-${++seq}`;
    const steps = c.liveRun();
    const left = (): boolean => my !== gen;

    liveRunOn = true;
    liveRunStopped = false;
    draining = false;
    turn.emit({ kind: "started", turnId });
    agent.emit({
      kind: "agent",
      event: { type: "turn.started", layer: "backend" } as AgentEvent,
    });

    const views: LiveToolView[] = [];
    let ops = 0;
    let open: LiveToolView | null = null;
    let ticker: ReturnType<typeof setInterval> | null = null;
    const update = (view: LiveToolView): void => {
      views[views.length - 1] = view;
      open = view.done ? null : view;
      liveFeed.emit({ views: [...views], startedOps: ops, focus: view.id });
    };
    const stopTicker = (): void => {
      if (ticker !== null) clearInterval(ticker);
      ticker = null;
    };
    const closeCall = (): void => {
      stopTicker();
      if (open === null) return;
      const { id: callId, tool } = open;
      update({ ...open, done: true, ok: true });
      agent.emit({
        kind: "agent",
        event: {
          type: "tool.call.finished",
          layer: "backend",
          id: callId,
          tool,
        } as unknown as AgentEvent,
      });
    };

    let at = 0;
    for (; at < steps.length; at += 1) {
      const step = steps[at] as LiveStep;
      await sleep(step.wait);
      await inRunSpeech;
      if (left() || liveRunStopped) break;
      switch (step.kind) {
        case "call": {
          const callId = `demo-call-${++seq}`;
          const inputSummary = `${step.verb} ${step.arg}`;
          agent.emit({
            kind: "agent",
            event: {
              type: "tool.call.started",
              layer: "backend",
              id: callId,
              tool: step.tool,
              inputSummary,
            } as AgentEvent,
          });
          const lines = step.ticker ?? [];
          views.push({
            id: callId,
            tool: step.tool,
            stage: "running",
            started: true,
            done: false,
            summary: inputSummary,
            streams: lines.length > 0,
            commandLine: step.arg,
            mode: "text",
            tail: "",
            lines: 0,
            ordinal: ops,
          });
          ops += 1;
          update(views[views.length - 1] as LiveToolView);
          commitBlock(id, {
            ...op(step.verb, step.arg),
            at: new Date().toISOString(),
          });
          let printed = 0;
          if (lines.length > 0) {
            ticker = setInterval(() => {
              if (open === null || printed >= lines.length) return;
              printed += 1;
              update({
                ...open,
                tail: lines.slice(0, printed).join("\n"),
                lines: printed,
              });
            }, 900);
          }
          break;
        }
        case "result":
          closeCall();
          if (step.row !== undefined) {
            commitBlock(id, { ...step.row, at: new Date().toISOString() });
          }
          break;
        case "row":
          commitBlock(id, { ...step.row, at: new Date().toISOString() });
          break;
        case "talk":
          await talkInRun(id, step.text, step.answer, step.steered);
          break;
        case "steer":
          commitBlock(id, {
            kind: "user",
            text: step.text,
            steer: true,
            at: new Date().toISOString(),
          });
          break;
        case "beat":
          inRunSpeech = inRunSpeech.then(() => speakInRun(id, step.text));
          await inRunSpeech;
          break;
      }
    }
    await inRunSpeech;

    if (left()) {
      stopTicker();
      liveRunOn = false;
      settleLiveRun(id, steps, at);
      return;
    }

    // Stopped: the record keeps what it reached, as a stopped run does.
    if (liveRunStopped) {
      closeCall();
      liveRunOn = false;
      commitBlock(id, {
        kind: "system",
        label: CO,
        body: "中断",
        role: "done-marker",
        markerSummary: {
          kind: "done",
          state: "interrupted",
          fileCount: 0,
          riskCount: 0,
        },
        at: new Date().toISOString(),
      });
      agent.emit({
        kind: "agent",
        event: {
          type: "turn.failed",
          layer: "backend",
          error: { kind: "interrupted", message: "interrupted" },
        } as unknown as AgentEvent,
      });
      turn.emit({
        kind: "failed",
        turnId,
        error: { code: "AbortError", message: "interrupted" },
      });
      return;
    }

    // The run is over: talk and steers go to the next turn from here.
    liveRunOn = false;
    agent.emit({
      kind: "agent",
      event: {
        type: "agent.report",
        layer: "backend",
        report: { status: "completed" },
      } as unknown as AgentEvent,
    });
    agent.emit({
      kind: "agent",
      event: { type: "turn.finished", layer: "backend" } as AgentEvent,
    });
    await sleep(1500);
    await streamDeltas(c.liveVerdict, my);
    commitBlock(id, {
      kind: "herta",
      surface: "speech",
      text: c.liveVerdict,
      at: new Date().toISOString(),
    });
    if (left()) return;
    turn.emit({ kind: "finished", turnId });
    turn.emit({ kind: "predicted", turnId, text: c.livePrediction });
  }

  const bridge: HertaBridge = {
    platform: "win32",

    submitText: async (text) => {
      const id = activeId ?? LIVE_ID;
      const my = gen;
      const reply = hinted ? c.funnelShort : c.funnelFull;
      const first = !hinted;
      hinted = true;
      // The user block lands with the reply's first delta, NOT at submit time.
      //
      // This mirrors the real app, where the block reaches the renderer only
      // when the actor's streaming sink first flushes — which is why the store
      // keeps an optimistic echo (`pendingUser`) in the meantime. The whole
      // send choreography hangs off that echo's lifetime: the flying bubble is
      // mounted on the echo's null→value edge and cancelled when the real block
      // lands, and the page's climb into its reserved room is handed to that
      // flight's settle.
      //
      // Committing synchronously (as this did until 2026-07-30) cleared the
      // echo in the same tick, so the clone never mounted and the demo showed
      // none of it — a visitor saw their message teleport into place while the
      // app flies it. Measured: zero `.morph-clone` in the send window, and the
      // only scroll movement was the pin-to-bottom.
      void actorTurn(id, reply, FIRST_TOKEN_MS, undefined, () => {
        commitBlock(id, { kind: "user", text, at: new Date().toISOString() });
      }).then(() => {
        if (my !== gen || !first) return;
        const live = sessions.get(LIVE_ID);
        if (id === LIVE_ID && live !== undefined && live.title === null) {
          live.title = c.titleVisit;
          title.emit({
            kind: "title",
            sessionId: LIVE_ID,
            title: c.titleVisit,
          });
        }
      });
      return { turnId: `demo-turn-${seq + 1}` };
    },

    interrupt: async () => {
      draining = true;
      if (liveRunOn) liveRunStopped = true;
      stopOpeningVoice();
      return { ok: true };
    },

    // The composer's two lanes during the live run (ADR 0085): a message to
    // her, and with the tag a steer to 板砖. Outside it, as in the app, they
    // answer `queued` and the composer holds the words.
    talkText: async (text) => {
      if (!liveRunOn || activeId === null) return { queued: true };
      const reply = hinted ? c.funnelShort : c.funnelFull;
      hinted = true;
      void talkInRun(activeId, text.trim(), reply);
      return { accepted: "demo-live-run" };
    },
    steerText: async (text) => {
      if (!liveRunOn || activeId === null) return { queued: true };
      commitBlock(activeId, {
        kind: "user",
        text: text.trim(),
        steer: true,
        at: new Date().toISOString(),
      });
      return { accepted: "demo-live-run" };
    },

    rewindLastTurn: async (sessionId) => {
      // Only the visitor-created session is rewindable (demo-freeze) —
      // sibling of deleteSession's guard below (audit 2026-07-10, finding
      // 20). The showcase transcript's only user block sits at index 0, so
      // an unguarded rewind (`record.slice(0, 0)`) emptied the entire
      // centerpiece with one click on the rewind control until page reload.
      if (sessionId !== LIVE_ID || !liveCreated) {
        return { ok: false, reason: "no_user_turn" };
      }
      const s = sessions.get(sessionId);
      if (s === undefined) return { ok: false, reason: "no_user_turn" };
      let userIdx = -1;
      let userText = "";
      for (let i = s.record.length - 1; i >= 0; i--) {
        const b = s.record[i];
        if (b !== undefined && b.kind === "user") {
          userIdx = i;
          userText = b.text;
          break;
        }
      }
      if (userIdx === -1) return { ok: false, reason: "no_user_turn" };
      s.record = s.record.slice(0, userIdx);
      if (sessionId === activeId) {
        record.emit({ kind: "reset", record: [...s.record] });
      }
      // The demo keeps no undo store (ADR 0074): nothing to take back.
      return { ok: true, userText, editedFiles: false, undoable: false };
    },

    maybePlayEasterEgg: async () => {},

    // The device card shows its scene — a picture of it on the site
    // (src/demo-device-scene.tsx), not the flat device alone.
    getDeviceScene: async () => true,

    listSessions: async () => {
      const list: SessionMetadata[] = [];
      if (liveCreated) {
        const live = sessions.get(LIVE_ID);
        if (live !== undefined) {
          list.push({
            ...live.meta,
            ...(live.title !== null ? { title: live.title } : {}),
            ...(lastUserText(live) !== undefined
              ? { lastUserText: lastUserText(live) }
              : {}),
          });
        }
      }
      for (const [id, s] of sessions) {
        if (id === LIVE_ID) continue;
        list.push({
          ...s.meta,
          ...(s.title !== null ? { title: s.title } : {}),
          ...(lastUserText(s) !== undefined
            ? { lastUserText: lastUserText(s) }
            : {}),
        });
      }
      return list;
    },

    openSession: async (sessionId) => {
      // Sealed archives don't respond at all (demo-freeze): resolving null
      // without a reset leaves the current session exactly as it was.
      const openable = sessionId === LIVE_ID || sessionId === SHOWCASE_ID;
      if (!openable || !sessions.has(sessionId)) return null;
      // Re-opening the ACTIVE session is a no-op — bumping `gen` here would
      // cancel a legitimately in-flight stream on this very session (the
      // renderer re-opens the session it was just handed after connect,
      // which used to kill the opening line before its first character).
      if (sessionId === activeId) return snapshot(sessionId);
      gen += 1;
      stopOpeningVoice();
      activeId = sessionId;
      // The run starts now, so its commission is stamped now: the run row
      // counts from the dispatch, and the page may have been open for a while.
      const startRun = sessionId === SHOWCASE_ID && !liveRunPlayed;
      if (startRun) {
        const s = sessions.get(SHOWCASE_ID);
        const [opener, dispatch] = s?.record.slice(-2) ?? [];
        if (s !== undefined && opener !== undefined && dispatch !== undefined) {
          s.record.splice(
            -2,
            2,
            { ...opener, at: iso(20_000) },
            { ...dispatch, at: iso(2_000) },
          );
        }
      }
      const snap = snapshot(sessionId);
      setTimeout(() => reset.emit(snap), 0);
      // Once the switch entrance has settled, the run goes.
      if (startRun) {
        liveRunPlayed = true;
        const my = gen;
        setTimeout(() => {
          if (my === gen) void playLiveRun(SHOWCASE_ID);
          else settleLiveRun(SHOWCASE_ID, c.liveRun(), 0);
        }, 700);
      }
      return snap;
    },

    createSession: async () => {
      // Idempotent: repeat calls re-point at the existing live session and
      // NEVER reschedule the opening (a spammed new-session control used to
      // stack overlapping opening turns). The opening is scheduled exactly
      // once per fresh live session — a delete + reconnect earns a new one.
      let live = sessions.get(LIVE_ID);
      if (liveCreated && live !== undefined) {
        if (activeId !== LIVE_ID) {
          gen += 1;
          activeId = LIVE_ID;
          const snap = snapshot(LIVE_ID);
          setTimeout(() => reset.emit(snap), 0);
          return snap;
        }
        return snapshot(LIVE_ID);
      }
      gen += 1;
      liveCreated = true;
      hinted = false;
      live = { record: [], title: null, meta: meta(LIVE_ID, 0, 0) };
      sessions.set(LIVE_ID, live);
      activeId = LIVE_ID;
      const snap = snapshot(LIVE_ID);
      setTimeout(() => reset.emit(snap), 0);
      // The fixed opening plays once, after the connect morph settles. In zh
      // the real clip's audio starts with the first streamed character and the
      // text is paced uniformly to finish with the voice; EN has no clip, so it
      // just word-paces. The connect CLICK is the gesture that authorizes
      // autoplay.
      setTimeout(() => {
        const voiceMs = c.openingVoiceMs;
        void actorTurn(
          LIVE_ID,
          c.opening,
          300,
          voiceMs === null ? undefined : Math.round(voiceMs / c.opening.length),
        );
        if (voiceMs !== null) {
          setTimeout(() => {
            try {
              stopOpeningVoice();
              openingAudio = new Audio(openingVoiceUrl);
              void openingAudio.play().catch(() => {
                // Autoplay refused (no gesture context) — the text still plays.
                openingAudio = null;
              });
            } catch {
              openingAudio = null;
            }
          }, 300);
        }
      }, 900);
      return snap;
    },

    deleteSession: async (sessionId) => {
      // Only the visitor-created session is deletable (demo-freeze): the
      // showcase and the sealed archives silently refuse.
      if (sessionId !== LIVE_ID || !liveCreated) {
        return { ok: false, wasActive: false };
      }
      const wasActive = sessionId === activeId;
      gen += 1; // cancel any in-flight opening/funnel stream
      stopOpeningVoice();
      sessions.delete(LIVE_ID);
      liveCreated = false;
      hinted = false;
      if (wasActive) activeId = null;
      deleted.emit({ sessionId });
      if (wasActive) setTimeout(() => reset.emit({ noSession: true }), 0);
      return { ok: true, wasActive };
    },

    resolveApproval: async () => ({ ok: true }),
    pickWorkspace: async () => null,
    setWorkspace: async () => ({ ok: true }),
    resetWorkspace: async () => ({ ok: true }),
    // Attachments (ADR 0033) are inert in the demo: the site runs the REAL
    // renderer, so the paperclip and the drop zone exist, but a browser page
    // has no filesystem to ingest from. Rather than hide the control (which
    // would make the demo diverge from the app it is showing), each entry
    // point dead-ends honestly.
    //
    // `pathForFile` returning "" is the load-bearing one: of a file with no
    // path the composer takes a picture alone, so a visitor dragging a
    // document onto the demo gets a no-op instead of a refusal notice for
    // something they could never do here. A picture, dropped or pasted, is
    // refused by `stageImages` below. `pickAttachments` returning null is the
    // same as cancelling the picker.
    pickAttachments: async () => null,
    attachFiles: async () => ({
      ok: false,
      message: "unavailable in the demo",
    }),
    removeAttachment: async () => ({ ok: true }),
    // Staging is refused for the same reason attachFiles is: the demo has no
    // filesystem and no captioning instrument, so a visitor pasting a
    // screenshot gets an honest refusal rather than a strip that never
    // resolves (ADR 0048 §4).
    stageImages: async () => ({
      ok: false,
      message: "unavailable in the demo",
    }),
    unstageImage: async () => false,
    pathForFile: () => "",
    // The file viewer (ADR 0050 / 0054): the same two reads the desktop app
    // answers from the session's workspace, answered here from the bundled
    // demo workspace — so a click on a file name in the showcase opens the
    // REAL panel and its renderers. Text only: nothing the record names is
    // a picture or an Office file (the two screenshots ride the lightbox),
    // so the bytes read has nothing to serve and says so.
    // The composer's @ list (ADR 0072 §2): the same files, in main's order
    // — shallowest first, then by name — and, as main never offers it,
    // nothing under Herta's own `.herta`.
    listWorkspaceFiles: async (sessionId) =>
      sessionId === SHOWCASE_ID
        ? {
            files: Object.keys(files)
              .filter((p) => !p.startsWith(".herta/"))
              .sort(
                (a, b) =>
                  a.split("/").length - b.split("/").length ||
                  a.localeCompare(b),
              ),
            truncated: false,
          }
        : null,
    readWorkspaceFile: async (sessionId, path) => {
      const content = sessionId === SHOWCASE_ID ? files[path] : undefined;
      if (content === undefined) return { ok: false, reason: "not_found" };
      return {
        ok: true,
        content,
        truncated: false,
        size: new TextEncoder().encode(content).byteLength,
        relative: path,
      };
    },
    readWorkspaceBytes: async () => ({ ok: false, reason: "not_found" }),
    // Flow (ADR 0084): a staged issue that gathers once on load and lands
    // unread, so the top bar's radio and the REAL panel play (demo-flow.ts).
    ...createDemoFlow(lang),
    // The room (离屏, ADR 0090): the top bar carries its button, as the app
    // does. The site draws no room (the scene's data is far past a page's
    // weight), so an entry is refused, standby is off, and the button
    // answers hover only (freeze-chrome.ts).
    roomDecision: async () => ({ form: "flat", passed: [] }),
    roomSettings: async () => ({
      on: true,
      form: "flat",
      standby: false,
      standbyMinutes: 10,
      knowsWayBack: false,
    }),
    roomEnter: async () => false,
    // The four settings the demo answers, through the app's one keyed pair;
    // every other Settings row hides. The theme pins the app's theme
    // controller to the SITE's effective theme (2026-07-16): without it the
    // controller follows the OS, which would drift from a manual site toggle.
    // A fixed pref (never "system") also means the controller arms no OS
    // listener inside the iframe. Writes are accepted and kept nowhere.
    settingKeys: ["dream", "locale", "theme", "closeToTray"],
    getSetting: (async (key: string) => {
      switch (key) {
        case "dream":
          return { enabled: true };
        case "locale":
          return lang;
        case "theme":
          return theme;
        case "closeToTray":
          return true;
        default:
          throw new Error(`the demo has no setting ${key}`);
      }
    }) as HertaBridge["getSetting"],
    setSetting: async () => {},
    // A key reads as set so the no-key onboarding never hijacks the funnel.
    getDeepSeekKeyStatus: async () => ({
      set: true,
      hint: "demo",
      encrypted: true,
    }),
    setDeepSeekKey: async () => ({
      ok: true,
      encrypted: true,
      status: { set: true, hint: "demo", encrypted: true },
      unverified: false,
    }),
    clearDeepSeekKey: async () => ({
      ok: true,
      status: { set: true, hint: "demo", encrypted: true },
    }),

    windowMinimize: () => {},
    windowToggleMaximize: () => {},
    windowClose: () => {},
    windowIsMaximized: async () => false,
    onWindowMaximized: (cb) => windowMax.sub(cb),

    onLive: (cb) => liveFeed.sub(cb),
    onWorkspace: (cb) => workspace.sub(cb),
    onRecord: (cb) => record.sub(cb),
    onOverlay: (cb) => overlay.sub(cb),
    onSpeech: (cb) => speech.sub(cb),
    onAgent: (cb) => agent.sub(cb),
    onTurn: (cb) => turn.sub(cb),
    onReset: (cb) => reset.sub(cb),
    onTitle: (cb) => title.sub(cb),
    onSessionDeleted: (cb) => deleted.sub(cb),
    onVoice: (cb) => voice.sub(cb),
  };

  // Boot disconnected: the sidebar fills from listSessions; the main panel
  // shows the connect prompt (bootstrapped + sessionId === null).
  setTimeout(() => reset.emit({ noSession: true }), 80);

  return bridge;
}
