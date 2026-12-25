import type {
  SystemBlock,
  SystemBlockDigest,
  TerminalRecord,
  TerminalRecordBlock,
} from "@herta/core";

/**
 * What came of each edit the record previews (review 2026-12-24).
 *
 * A preview is written by the permission RULE, before anybody answers and
 * before the tool runs, and neither the request nor its answer enters the
 * record (D7). So an edit the Trailblazer refused, or one still at its card
 * when they pressed Stop, left its preview and nothing that takes it back,
 * and later turns folded it to `改动 a.ts（+1 −1）`: a change she would then
 * speak of as made.
 *
 * What tells them apart is the next of 板砖's rows. An edit that went ahead
 * is followed by its own step, which carries the same call. Another row
 * there, and it was not made. No row yet, and nothing has come of it: its
 * card is open, and she may be asked about it meanwhile.
 *
 * A view only: the outcome rides on a copy of the row's digest, and the
 * stored record keeps its rows and their order.
 */
export function withPatchOutcomes(record: TerminalRecord): TerminalRecord {
  if (!record.some(isUndecided)) return record;
  return record.map((b, i) =>
    isUndecided(b)
      ? { ...b, digest: { ...b.digest, outcome: outcomeOf(record, i, b) } }
      : b,
  );
}

type PatchDigest = Extract<SystemBlockDigest, { kind: "patch" }>;
type PreviewBlock = SystemBlock & { readonly digest: PatchDigest };

/** Decided once, over the largest piece: a caller that cuts the record in
 *  two decides first, or a preview at the cut would lose its step. */
function isUndecided(b: TerminalRecordBlock): b is PreviewBlock {
  return (
    b.kind === "system" &&
    b.digest?.kind === "patch" &&
    b.digest.outcome === undefined
  );
}

function outcomeOf(
  record: TerminalRecord,
  at: number,
  { digest: preview }: PreviewBlock,
): NonNullable<PatchDigest["outcome"]> {
  const step = nextRow(record, at);
  if (step === "none yet") return "open";
  if (step === "turn over") return "unmade";
  // The app died while the step waited to be written down: the marker says
  // what the harness found on disk, and the preview says neither.
  if (step.row.markerSummary?.crashed === true) return "open";
  const op = step.row.digest;
  if (op?.kind !== "op" || !isStepOf(preview, op)) return "unmade";
  const result = nextRow(record, step.at);
  return typeof result !== "string" &&
    result.row.digest?.kind === "tool-fail" &&
    wroteNothing(preview, op, result.row.digest)
    ? "unmade"
    : "made";
}

type OpDigest = Extract<SystemBlockDigest, { kind: "op" }>;
type FailDigest = Extract<SystemBlockDigest, { kind: "tool-fail" }>;

/** Rows written before 2026-12-25 carry no call and are read by their shape:
 *  an editor's step says `Writing`; a heredoc has a body, so its command runs
 *  over several lines and its header is cut. */
function isStepOf(preview: PatchDigest, op: OpDigest): boolean {
  if (preview.call !== undefined) return op.call === preview.call;
  return (
    op.verb === "Writing" || (op.verb === "Running" && op.arg.endsWith("…"))
  );
}

/** Whether the failure after a step is that step's own, and nothing was
 *  written. A command that reached its timeout may have written first. */
function wroteNothing(
  preview: PatchDigest,
  step: OpDigest,
  failure: FailDigest,
): boolean {
  if (preview.call !== undefined)
    return failure.call === preview.call && failure.code !== "timeout";
  return step.verb === "Writing" && FROM_THE_TOOL.has(failure.code);
}

/** For the older rows: failures only the tool itself reports. A refusal by
 *  the rule (`no_match`, `stale_view`) belongs to the NEXT call, which has no
 *  step of its own. */
const FROM_THE_TOOL: ReadonlySet<string> = new Set([
  "journal_unavailable",
  "non_utf8_file",
  "tool_crashed",
  "workspace_missing",
  "write_failed",
]);

/** The next of 板砖's rows after `from`. Talk while it works lands between
 *  its rows, with what came along with it, and a note of the harness's has
 *  no digest: none of them is a step. */
function nextRow(
  record: TerminalRecord,
  from: number,
):
  | { readonly row: SystemBlock; readonly at: number }
  | "none yet"
  | "turn over" {
  for (let at = from + 1; at < record.length; at++) {
    const b = record[at];
    if (b === undefined || b.kind === "herta") continue;
    if (b.kind === "user") {
      if (b.steer === true || b.duringRun === true) continue;
      return "turn over";
    }
    if (b.digest?.kind === "attachment") continue;
    if (b.digest === undefined && b.role === undefined) continue;
    return { row: b, at };
  }
  return "none yet";
}
