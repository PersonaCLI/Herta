import type { ToolCallRequest, ToolResult } from "./tool.js";

export interface UserMessage {
  role: "user";
  text: string;
  ts: string;
}

/**
 * A model's own record of its reasoning, exactly as its provider returned it,
 * for the adapter that wrote it to send back unchanged on the run's next call
 * (ADR 0088 §6): Claude's thinking blocks, GPT's reasoning items, Gemini's
 * thought signatures. The harness never reads `data`. An adapter replays a
 * payload only when both `provider` and `model` are its own, so a run that
 * changes model, or a run continued on another provider, simply goes on
 * without it.
 */
export interface ReasoningPayload {
  /** The adapter that wrote it, e.g. "anthropic", "openai", "gemini". */
  readonly provider: string;
  /** The model that produced it. */
  readonly model: string;
  readonly data: unknown;
}

export interface AssistantMessage {
  role: "assistant";
  text: string;
  toolCalls: ToolCallRequest[];
  ts: string;
  /** DeepSeek's reasoning text, sent back as `reasoning_content`. */
  reasoningContent?: string;
  reasoningPayload?: ReasoningPayload;
}

export interface ToolMessage {
  role: "tool";
  toolCallId: string;
  result: ToolResult;
  ts: string;
}

export type Message = UserMessage | AssistantMessage | ToolMessage;
