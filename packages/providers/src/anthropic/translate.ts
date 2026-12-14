import type Anthropic from "@anthropic-ai/sdk";
import {
  type BackendPromptFrame,
  type Message,
  type ProviderPromptFrame,
  type ToolCallRequest,
  type ToolSchema,
  toolMessageContent,
} from "@herta/core";
import type { DocumentCachePlanner } from "./document-cache.js";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type TextBlockParam = Anthropic.Beta.Messages.BetaTextBlockParam;
type ToolParam = Anthropic.Beta.Messages.BetaTool;
type ToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;

/** The adapter's name on a reasoning payload and a usage line (ADR 0088). */
export const ANTHROPIC = "anthropic";

/** The user turn a conversation opens with when the transcript has none. */
export const OPENING_USER_TURN = "Begin the task described above.";

/**
 * What a Claude reply's reasoning payload holds (ADR 0088 §6): the reply's
 * content blocks in order. Thinking blocks and text are kept as returned; a
 * tool call is kept by id only, and rebuilt from the message's `toolCalls`
 * on replay, so the arguments sent back are the transcript's.
 */
export type AnthropicPayloadBlock =
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string };

export interface AnthropicRequestParts {
  system: TextBlockParam[];
  tools: ToolParam[];
  messages: MessageParam[];
  /** Whether the request sets the top-level automatic breakpoint. A
   *  document planned in pieces marks its own (`document-cache.ts`), and
   *  four is the API's limit. */
  autoCache: boolean;
}

/**
 * A frame → the request's system blocks, tools and messages.
 *
 * Cache: one breakpoint on the last system block caches the tools and the
 * system text (rendered in that order); the request's top-level automatic
 * breakpoint covers the messages. A frame that is one document (Herta's
 * record, a chat model's one user message) goes in pieces instead, with
 * the planner's marks and no automatic breakpoint (ADR 0088 amendment
 * 2026-12-14).
 *
 * The backend frame's `trailingState` goes last as a mid-conversation system
 * message, where these models take an operator's note after a user message.
 */
export function toAnthropicRequest(
  frame: ProviderPromptFrame,
  model: string,
  documents?: DocumentCachePlanner,
): AnthropicRequestParts {
  const systemTexts =
    "backendSystem" in frame
      ? [frame.backendSystem, frame.scopedMemory]
      : [frame.stableSystem, frame.memoryContext, frame.retrievedLore];
  const system: TextBlockParam[] = systemTexts
    .filter((t) => t.length > 0)
    .map((text) => ({ type: "text", text }));
  const last = system.at(-1);
  if (last !== undefined) last.cache_control = { type: "ephemeral" };

  const document = documents !== undefined ? documentText(frame) : undefined;
  if (document !== undefined && documents !== undefined) {
    const key = system.map((b) => b.text).join("\n\n");
    const content: TextBlockParam[] = documents
      .plan(key, document)
      .map((p) =>
        p.mark
          ? { type: "text", text: p.text, cache_control: { type: "ephemeral" } }
          : { type: "text", text: p.text },
      );
    return {
      system,
      tools: [],
      messages: [{ role: "user", content }],
      autoCache: false,
    };
  }

  const messages = toAnthropicMessages(frame.messages, model);
  // The API wants the conversation to open with a user turn. 板砖's first
  // call has none (the task is in the system text), and after the trim drops
  // old groups the transcript opens with the trim's note; a fixed turn, the
  // same on every call, opens it instead.
  if (messages[0]?.role !== "user") {
    messages.unshift({ role: "user", content: OPENING_USER_TURN });
  }
  const trailing =
    "backendSystem" in frame
      ? (frame as BackendPromptFrame).trailingState
      : undefined;
  if (trailing !== undefined && trailing.length > 0) {
    if (messages.at(-1)?.role === "user") {
      messages.push({ role: "system", content: trailing });
    } else {
      // A system message must follow a user message; with none to follow,
      // the note rides as one.
      messages.push({ role: "user", content: trailing });
    }
  }
  return {
    system,
    tools: frame.toolSchemas.map(toTool),
    messages,
    autoCache: true,
  };
}

/**
 * The frame's one document, or undefined: an actor frame (no backend
 * system) of one user message with text and no tools — a chat model's
 * completion of Herta's record, Flow's word, the prediction. 板砖's frames
 * grow by whole messages and keep the automatic breakpoint.
 */
function documentText(frame: ProviderPromptFrame): string | undefined {
  if ("backendSystem" in frame) return undefined;
  if (frame.toolSchemas.length > 0 || frame.messages.length !== 1) {
    return undefined;
  }
  const only = frame.messages[0];
  return only?.role === "user" && only.text.length > 0 ? only.text : undefined;
}

function toTool(s: ToolSchema): ToolParam {
  return {
    name: s.name,
    description: s.description,
    input_schema: s.inputSchema as ToolParam["input_schema"],
    // Arguments stream as they are written (the live view, ADR 0073); the
    // turn loop already answers a call whose arguments do not parse.
    eager_input_streaming: true,
  };
}

/**
 * Transcript → messages. A run of user text and tool results becomes one
 * user message, results first, as the API wants every `tool_use` answered
 * at the head of the next user message.
 */
export function toAnthropicMessages(
  ms: readonly Message[],
  model: string,
): MessageParam[] {
  const out: MessageParam[] = [];
  let user: ContentBlockParam[] = [];
  const flush = (): void => {
    if (user.length === 0) return;
    // Tool results first, in their order, then any text.
    const results = user.filter((b) => b.type === "tool_result");
    const rest = user.filter((b) => b.type !== "tool_result");
    out.push({ role: "user", content: [...results, ...rest] });
    user = [];
  };
  for (const m of ms) {
    if (m.role === "user") {
      if (m.text.length > 0) user.push({ type: "text", text: m.text });
    } else if (m.role === "tool") {
      user.push(toolResult(m));
    } else {
      flush();
      out.push({ role: "assistant", content: assistantContent(m, model) });
    }
  }
  flush();
  return out;
}

function toolResult(
  m: Extract<Message, { role: "tool" }>,
): ToolResultBlockParam {
  const text = toolMessageContent(m.result);
  const images = m.result.images ?? [];
  const block: ToolResultBlockParam = {
    type: "tool_result",
    tool_use_id: m.toolCallId,
    content:
      images.length === 0
        ? text
        : [
            { type: "text", text },
            ...images.flatMap((i) => {
              const parsed = parseDataUri(i.dataUri);
              return parsed === null
                ? []
                : [
                    {
                      type: "image" as const,
                      source: {
                        type: "base64" as const,
                        media_type: parsed.mediaType,
                        data: parsed.data,
                      },
                    },
                  ];
            }),
          ],
  };
  if (!m.result.ok) block.is_error = true;
  return block;
}

type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
const IMAGE_TYPES: readonly ImageMediaType[] = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];

function parseDataUri(
  uri: string,
): { mediaType: ImageMediaType; data: string } | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(uri);
  if (m === null) return null;
  const mediaType = IMAGE_TYPES.find((t) => t === m[1]);
  return mediaType === undefined || m[2] === undefined
    ? null
    : { mediaType, data: m[2] };
}

function toolUse(c: ToolCallRequest): ContentBlockParam {
  const input =
    c.input !== null && typeof c.input === "object" && !Array.isArray(c.input)
      ? (c.input as Record<string, unknown>)
      : {};
  return { type: "tool_use", id: c.id, name: c.tool, input };
}

/** This adapter's payload for this model, or null. */
function ownPayload(
  m: Extract<Message, { role: "assistant" }>,
  model: string,
): AnthropicPayloadBlock[] | null {
  const p = m.reasoningPayload;
  if (p === undefined || p.provider !== ANTHROPIC || p.model !== model) {
    return null;
  }
  return Array.isArray(p.data) ? (p.data as AnthropicPayloadBlock[]) : null;
}

/**
 * An assistant message's content. With this model's own payload, the reply
 * goes back as it came: its thinking blocks and text verbatim, its tool calls
 * from the transcript by id. Without one (DeepSeek's message, another
 * model's, the trim marker), its text and tool calls.
 */
function assistantContent(
  m: Extract<Message, { role: "assistant" }>,
  model: string,
): ContentBlockParam[] {
  const calls = new Map(m.toolCalls.map((c) => [c.id, c]));
  const content: ContentBlockParam[] = [];
  const payload = ownPayload(m, model);
  if (payload !== null) {
    for (const b of payload) {
      if (b.type === "tool_use") {
        const call = calls.get(b.id);
        if (call !== undefined) {
          content.push(toolUse(call));
          calls.delete(b.id);
        }
      } else if (b.type === "text") {
        if (b.text.length > 0) content.push({ type: "text", text: b.text });
      } else {
        content.push(b);
      }
    }
  } else if (m.text.length > 0) {
    content.push({ type: "text", text: m.text });
  }
  for (const call of calls.values()) content.push(toolUse(call));
  // A reply with nothing to show (its text empty, no calls) still needs a
  // block the API accepts.
  if (!content.some((b) => b.type === "text" || b.type === "tool_use")) {
    content.push({ type: "text", text: "(no reply text)" });
  }
  return content;
}
