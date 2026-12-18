import type { AgentEvent } from "@herta/core";
import type {
  RecordEvent,
  SpeechControlEvent,
  TurnLifecycleEvent,
} from "./types.js";

/**
 * Her line as the chat has been sent it so far in the turn in flight — what
 * a window that reloads mid-reply needs to show her bubble where it stands
 * (ADR 0085 amendment 2026-12-18). Before it, the reset carried no speech:
 * the bubble came back empty, rose again and typed on from the middle of a
 * sentence, and the line's beginning appeared only when it was committed.
 *
 * Fed in dispatch order by the session's projector, by the rules the
 * renderer's store keeps its own `streamingText` by: a turn's start clears
 * it, an actor delta grows it, a retract switches to the retry's text (the
 * vetoed one is being taken back), a committed herta block or a dropped
 * speech event clears it, and a turn's end clears it. Thought tokens never
 * reach the bus, so none is counted.
 */
export interface LiveSpeech {
  onAgent(event: AgentEvent): void;
  onSpeech(event: SpeechControlEvent): void;
  onRecord(event: RecordEvent): void;
  onTurn(event: TurnLifecycleEvent): void;
  /** The text her bubble shows now, or null when none is streaming. */
  text(): string | null;
}

export function createLiveSpeech(): LiveSpeech {
  let inTurn = false;
  let streaming: string | null = null;
  // A retract's retry: null when no retract is under way.
  let retry: string | null = null;
  const clear = (): void => {
    streaming = null;
    retry = null;
  };
  return {
    onAgent(event) {
      if (event.type !== "assistant.delta" || event.layer !== "actor") return;
      if (!inTurn) return;
      if (retry !== null) retry += event.text;
      else streaming = (streaming ?? "") + event.text;
    },
    onSpeech(event) {
      if (event.kind === "dropped") clear();
      else if (event.kind === "retract" && retry === null) retry = "";
    },
    onRecord(event) {
      if (event.kind === "block" && event.block.kind === "herta") clear();
    },
    onTurn(event) {
      if (event.kind === "started") {
        inTurn = true;
        clear();
      } else if (event.kind === "finished" || event.kind === "failed") {
        inTurn = false;
        clear();
      }
    },
    text() {
      const shown = retry ?? streaming;
      return shown === null || shown.length === 0 ? null : shown;
    },
  };
}
