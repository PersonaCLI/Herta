// What stands of a line of hers whose turn was stopped while she was saying it
// (ADR 0036 amendment 2026-12-31).

import type { HertaBlock, TerminalRecord } from "@herta/core";
import type { ActorTurnDeps } from "./actor-turn-deps.js";
import { abandonController, stripStrayOpenTags } from "./actor-turn-stream.js";
import { isUnusableBlock, stripHintScaffolding } from "./block-shape.js";
import { sanitizeActorText } from "./escape.js";
import { neutralizeBanzhuanTrigger } from "./parse.js";
import type { SlowStreamController } from "./streaming-sink.js";
import { formatSelfCorrectionText } from "./thought-hint.js";

/**
 * The block a stopped line becomes: `shown`, the text as far as the screen
 * had it, through the guards of an ordinary commit. Null when that leaves
 * nothing worth keeping.
 *
 * An `@板砖` in it is a mention: the turn ended before the dispatch, so a
 * live token would stand for a run that never was. `vetoReason`: why the
 * version before this one was taken back, where this was the re-speak.
 */
export function stoppedSpeech(
  shown: string,
  vetoReason?: string,
): HertaBlock | null {
  const text = neutralizeBanzhuanTrigger(
    sanitizeActorText(
      stripStrayOpenTags(stripHintScaffolding(shown), "speech"),
      { role: "speech" },
    ),
  );
  if (isUnusableBlock(text)) return null;
  return {
    kind: "herta",
    surface: "speech",
    text,
    stopped: true,
    ...(vetoReason !== undefined
      ? {
          selfCorrection: sanitizeActorText(
            formatSelfCorrectionText(vetoReason),
            { role: "speech" },
          ),
        }
      : {}),
  };
}

/**
 * End the stream of a line whose turn was stopped, and answer the record the
 * turn leaves behind: `record`, with that line after it as far as it was
 * shown. Where nothing was shown, or the sink cannot say what was, `record`
 * as it stands and nothing on the screen.
 *
 * It used to be taken off the screen and out of the record in every case,
 * and the Trailblazer lost what they had been reading (owner 2026-12-31:
 * "Keep stopped replies"). A candidate the supervisor had not judged yet
 * therefore stands without its check: the one exception to it, for text that
 * had already been read, and never past it.
 */
export async function recordAsStopped(opts: {
  readonly deps: ActorTurnDeps;
  readonly record: TerminalRecord;
  /** The reveal that was showing the line. */
  readonly controller?: SlowStreamController | undefined;
  /** What of it went to the sink as it was written, on the lane with no
   *  controller (the supervisor switched off). */
  readonly streamed?: string;
  readonly vetoReason?: string | undefined;
}): Promise<TerminalRecord> {
  const { deps, record, controller, streamed = "" } = opts;
  const block = stoppedSpeech(
    controller?.stopHere?.() ?? streamed,
    opts.vetoReason,
  );
  if (block === null) {
    await abandonController(controller);
    return record;
  }
  // The stream it was written into is closed for a line that stays, and only
  // then: a sink counts a closed stream as a block of the record.
  if (streamed.length > 0) deps.sink?.endHertaStream();
  const kept = [...record, block];
  deps.sink?.flushBlocks(kept);
  return kept;
}
