import type { ActorPromptFrame, BackendPromptFrame } from "./prompt.js";
import type { ToolCallRequest } from "./tool.js";
import type { ReasoningPayload } from "./transcript.js";

export type ProviderEvent =
  | { type: "text-delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  /** The reply's reasoning as the provider returned it, to be sent back
   *  unchanged on the next call (ADR 0088 §6). At most one per reply, before
   *  `finish`; a later one replaces an earlier. */
  | { type: "reasoning-payload"; payload: ReasoningPayload }
  /** A fragment of a tool call's arguments as it streams (ADR 0073). Sent
   *  once the call's id and name are known; the finished call still arrives
   *  as `tool-call-request`. */
  | { type: "tool-call-delta"; id: string; tool: string; argsDelta: string }
  | { type: "tool-call-request"; call: ToolCallRequest }
  | { type: "finish"; reason: "stop" | "tool_calls" | "length" | "error" };

/**
 * A provider-bound prompt frame is either the actor frame (full Herta
 * identity context) or the backend frame (execution contract + brief, no
 * Herta identity). Translation logic dispatches on the discriminator.
 */
export type ProviderPromptFrame = ActorPromptFrame | BackendPromptFrame;

export interface ProviderAdapter {
  /** Whose API this adapter calls, as a run journal records it (ADR 0088
   *  §6): "anthropic", "openai", "gemini". Absent = DeepSeek. */
  readonly provider?: string;
  streamChat(
    frame: ProviderPromptFrame,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent>;
}
