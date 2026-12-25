import type {
  AgentEvent,
  SystemBlock,
  TerminalRecord,
  TerminalRecordBlock,
} from "@herta/core";
import { describe, expect, it } from "vitest";
import { projectBackendEvent } from "./backend-record-projection.js";
import { buildCompactionBody } from "./compact-record.js";
import { predictionPrompt } from "./next-message-prediction.js";
import { withPatchOutcomes } from "./patch-outcome.js";
import { serializeTerminalRecord } from "./serialize.js";

const user = (text: string, extra: object = {}): TerminalRecordBlock => ({
  kind: "user",
  text,
  ...extra,
});
const herta = (text: string, extra: object = {}): TerminalRecordBlock => ({
  kind: "herta",
  surface: "speech",
  text,
  ...extra,
});
/** What a row carries of its call; null: a row from before 2026-12-25. */
const from = (call: string | null) => (call === null ? {} : { call });
const preview = (file = "a.ts", call: string | null = "c1"): SystemBlock => ({
  kind: "system",
  label: "系统",
  body: `patch preview: ${file} (+1 -1)\n\n\`\`\`diff\n-x\n+y\n\`\`\``,
  digest: { kind: "patch", files: [file], add: 1, del: 1, ...from(call) },
});
const op = (
  verb: "Writing" | "Running" | "Reading",
  arg: string,
  call: string | null = "c1",
): SystemBlock => ({
  kind: "system",
  label: "差分协处理器",
  body: `${verb} ${arg}`,
  digest: { kind: "op", verb, arg, ...from(call) },
});
const failed = (code: string, call: string | null = "c1"): SystemBlock => ({
  kind: "system",
  label: "系统",
  body: `↳ str_replace_editor failed: ${code}: no`,
  digest: {
    kind: "tool-fail",
    tool: "str_replace_editor",
    code,
    message: "no",
    ...from(call),
  },
});
const note: SystemBlock = { kind: "system", label: "系统", body: "模型已切换" };
const marker: SystemBlock = {
  kind: "system",
  label: "差分协处理器",
  body: "部分完成",
  role: "done-marker",
  markerSummary: {
    kind: "done",
    state: "partial",
    fileCount: 0,
    riskCount: 0,
  },
};

/** What the record says of the edit it previews first. */
function cameOf(...after: TerminalRecordBlock[]): string | undefined {
  return outcomeIn([preview(), ...after]);
}
function outcomeIn(record: TerminalRecord): string | undefined {
  const [row] = withPatchOutcomes(record);
  return row?.kind === "system" && row.digest?.kind === "patch"
    ? row.digest.outcome
    : undefined;
}

describe("what came of a previewed edit (review 2026-12-24)", () => {
  it("made: its own step follows it, whatever was said in between", () => {
    expect(cameOf(op("Writing", "a.ts"))).toBe("made");
    expect(
      cameOf(
        user("改哪儿了？", { duringRun: true }),
        herta("a.ts。", { duringRun: true }),
        user("顺手改 b", { steer: true }),
        note,
        op("Writing", "a.ts"),
        marker,
      ),
    ).toBe("made");
    // A file written by a heredoc.
    expect(cameOf(op("Running", "cat > a.ts <<'EOF' …"))).toBe("made");
  });

  it("not made: refused, or stopped at its card", () => {
    expect(cameOf(marker)).toBe("unmade");
    expect(cameOf(user("算了"), op("Writing", "a.ts"))).toBe("unmade");
    expect(cameOf(op("Reading", "b.ts", "c2"))).toBe("unmade");
    // The next call, however long its command: once any of these passed for
    // the edit's own step.
    expect(cameOf(op("Running", "grep -n foo a.ts …", "c2"))).toBe("unmade");
    // Proposed again and made: the second preview's step.
    expect(cameOf(preview("a.ts", "c2"), op("Writing", "a.ts", "c2"))).toBe(
      "unmade",
    );
    // Refused by the harness itself: no step.
    expect(cameOf(failed("no_match", "c2"))).toBe("unmade");
    expect(cameOf(failed("review_denied"))).toBe("unmade");
  });

  it("not made: its step ran and wrote nothing", () => {
    // The file changed while the card was open.
    expect(cameOf(op("Writing", "a.ts"), failed("edit_not_found"))).toBe(
      "unmade",
    );
    // The next edit's refusal is not this one's.
    expect(cameOf(op("Writing", "a.ts"), failed("edit_not_found", "c2"))).toBe(
      "made",
    );
    const heredoc = op("Running", "cat > a.ts <<'EOF' …");
    expect(cameOf(heredoc, failed("workspace_missing"))).toBe("unmade");
    // It ran, and may have written before the time was up.
    expect(cameOf(heredoc, failed("timeout"))).toBe("made");
  });

  it("nothing yet: its card is open, or the app died before the step was written down", () => {
    expect(cameOf()).toBe("open");
    expect(cameOf(user("这是要改什么？", { duringRun: true }))).toBe("open");
    const crashed: SystemBlock = {
      ...marker,
      markerSummary: {
        kind: "done",
        state: "interrupted",
        fileCount: 1,
        riskCount: 0,
        crashed: true,
      },
    };
    expect(cameOf(crashed)).toBe("open");
  });

  it("the preview, its step and its failure are tied by their call, as the run projects them", () => {
    const rows = [
      {
        type: "patch.preview",
        layer: "backend",
        id: "c7",
        diff: "-x\n+y",
        files: ["a.ts"],
      },
      {
        type: "tool.call.started",
        layer: "backend",
        id: "c7",
        tool: "str_replace_editor",
        inputSummary: "str_replace a.ts",
      },
      {
        type: "tool.call.finished",
        layer: "backend",
        id: "c7",
        tool: "str_replace_editor",
        result: {
          ok: false,
          summary: "failed",
          error: { code: "edit_not_found", message: "no", retryable: false },
        },
      },
    ].map((e) => projectBackendEvent(e as AgentEvent) as SystemBlock);
    expect(outcomeIn(rows)).toBe("unmade");
    expect(outcomeIn(rows.slice(0, 2))).toBe("made");
  });

  it("rows from before they carried a call are read by their shape", () => {
    const old = (...after: TerminalRecordBlock[]) =>
      outcomeIn([preview("a.ts", null), ...after]);
    expect(old(op("Writing", "a.ts", null))).toBe("made");
    expect(old(op("Running", "cat > a.ts <<'EOF' …", null))).toBe("made");
    expect(old(op("Running", "git status", null))).toBe("unmade");
    expect(old(failed("no_match", null))).toBe("unmade");
    expect(old(marker)).toBe("unmade");
    const writing = op("Writing", "a.ts", null);
    expect(old(writing, failed("non_utf8_file", null))).toBe("unmade");
    // Perhaps the next edit's.
    expect(old(writing, failed("no_match", null))).toBe("made");
  });

  it("is decided once, and leaves a record without previews as it was", () => {
    const whole = withPatchOutcomes([preview(), op("Writing", "a.ts")]);
    expect(withPatchOutcomes(whole.slice(0, 1))).toEqual(whole.slice(0, 1));
    const plain: TerminalRecord = [user("在吗"), herta("在。")];
    expect(withPatchOutcomes(plain)).toBe(plain);
  });
});

describe("how she reads one that was not made", () => {
  const refused: TerminalRecord = [
    user("改 a.ts"),
    herta("@板砖 改。"),
    preview(),
    marker,
    herta("没改。"),
  ];

  it("fresh, with its diff, and folded in a later turn; never why (D7)", () => {
    const now = serializeTerminalRecord(refused.slice(0, 4));
    expect(now).toContain("提出改动 a.ts（+1 −1），没有落盘");
    expect(now).toContain("+y");
    const later = [...refused, user("你刚才改了什么？")];
    for (const [lang, line] of [
      ["zh", "提出改动 a.ts（+1 −1），没有落盘"],
      ["en", "Proposed a change to a.ts (+1 −1); it was not made"],
    ] as const) {
      const view = serializeTerminalRecord(later, { lang });
      expect(view).toContain(line);
      expect(view).not.toMatch(/拒绝|denied|refused|权限|permission/iu);
    }
  });

  it("one at its card reads as proposed, and no more: she may be asked about it meanwhile", () => {
    const asked: TerminalRecord = [
      ...refused.slice(0, 3),
      user("这是要改什么？", { duringRun: true }),
    ];
    for (const [lang, line] of [
      ["zh", /提出改动 a\.ts（\+1 −1）(?!，没有落盘)/u],
      ["en", /Proposed a change to a\.ts \(\+1 −1\)(?!; it was not made)/u],
    ] as const) {
      expect(serializeTerminalRecord(asked, { lang })).toMatch(line);
    }
  });

  it("the composer's prediction reads it the same", () => {
    expect(predictionPrompt(refused, "zh")?.text).toContain(
      "提出改动 a.ts（+1 −1），没有落盘",
    );
  });

  it("one that was made reads as before", () => {
    const rows = [preview(), op("Writing", "a.ts")];
    expect(
      buildCompactionBody(withPatchOutcomes(rows) as readonly SystemBlock[]),
    ).toBe(buildCompactionBody(rows));
    expect(serializeTerminalRecord([user("改"), ...rows, marker])).toContain(
      "改动 a.ts（+1 −1）\n",
    );
  });
});
