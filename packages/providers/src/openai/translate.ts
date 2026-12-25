import {
  type Message,
  type ProviderPromptFrame,
  type ToolCallRequest,
  type ToolSchema,
  toolMessageContent,
} from "@herta/core";

/** The adapter's name on a reasoning payload and a usage line (ADR 0088). */
export const OPENAI = "openai";

/** The user turn the input opens with when the transcript has none. */
export const OPENING_USER_TURN = "Begin the task described above.";

/** One Responses API input item, as this adapter writes it. A reply's own
 *  output items (reasoning, message, function_call) go back as returned. */
export type OpenAIInputItem = Record<string, unknown>;

export interface OpenAIRequestParts {
  input: OpenAIInputItem[];
  tools: OpenAIInputItem[];
}

/**
 * A frame → the Responses API's input and tools.
 *
 * The system text leads as a developer message (top-level `instructions`
 * are billed uncached on these models), so the implicit cache breakpoint at
 * the end of the initial developer block covers it; the trailing state goes
 * last as a developer message.
 */
export function toOpenAIRequest(
  frame: ProviderPromptFrame,
  model: string,
): OpenAIRequestParts {
  const systemTexts =
    "backendSystem" in frame
      ? [frame.backendSystem, frame.scopedMemory]
      : [frame.stableSystem, frame.memoryContext, frame.retrievedLore];
  const input: OpenAIInputItem[] = [];
  const parts = systemTexts
    .filter((t) => t.length > 0)
    .map((text) => ({ type: "input_text", text }));
  if (parts.length > 0) input.push({ role: "developer", content: parts });

  const conversation = toOpenAIItems(frame.messages, model);
  if (!startsWithUser(conversation)) {
    input.push(userText(OPENING_USER_TURN));
  }
  input.push(...conversation);

  const trailing = "backendSystem" in frame ? frame.trailingState : undefined;
  if (trailing !== undefined && trailing.length > 0) {
    input.push({
      role: "developer",
      content: [{ type: "input_text", text: trailing }],
    });
  }
  return { input, tools: frame.toolSchemas.map(toTool) };
}

function startsWithUser(items: readonly OpenAIInputItem[]): boolean {
  return items[0]?.role === "user";
}

function userText(text: string): OpenAIInputItem {
  return { role: "user", content: [{ type: "input_text", text }] };
}

function toTool(s: ToolSchema): OpenAIInputItem {
  return {
    type: "function",
    name: s.name,
    description: s.description,
    parameters: s.inputSchema,
    // The harness's schemas keep optional fields, which strict mode would
    // refuse; the turn loop answers arguments that do not parse.
    strict: false,
  };
}

function functionCall(c: ToolCallRequest): OpenAIInputItem {
  // Arguments cut off at the output limit are not sent again: half a file.
  const args =
    c.malformedArgs !== undefined && c.malformedArgs.truncated !== true
      ? c.malformedArgs.raw
      : JSON.stringify(c.input ?? {});
  return {
    type: "function_call",
    call_id: c.id,
    name: c.tool,
    arguments: args,
  };
}

/** This adapter's payload for this model: the reply's output items. */
function ownPayload(
  m: Extract<Message, { role: "assistant" }>,
  model: string,
): OpenAIInputItem[] | null {
  const p = m.reasoningPayload;
  if (p === undefined || p.provider !== OPENAI || p.model !== model) {
    return null;
  }
  return Array.isArray(p.data) ? (p.data as OpenAIInputItem[]) : null;
}

/**
 * Transcript → input items. A reply of this model goes back as its own
 * output items, in order (its reasoning, its message with its `phase`, its
 * calls); any other reply as its text and calls.
 */
export function toOpenAIItems(
  ms: readonly Message[],
  model: string,
): OpenAIInputItem[] {
  const out: OpenAIInputItem[] = [];
  for (const m of ms) {
    if (m.role === "user") {
      if (m.text.length > 0) out.push(userText(m.text));
    } else if (m.role === "tool") {
      out.push(functionCallOutput(m));
    } else {
      const payload = ownPayload(m, model);
      const calls = new Map(m.toolCalls.map((c) => [c.id, c]));
      if (payload !== null) {
        for (const item of payload) {
          out.push(item);
          if (item.type === "function_call") {
            calls.delete(String(item.call_id));
          }
        }
      } else if (m.text.length > 0) {
        out.push({ role: "assistant", content: m.text });
      }
      for (const c of calls.values()) out.push(functionCall(c));
    }
  }
  return out;
}

function functionCallOutput(
  m: Extract<Message, { role: "tool" }>,
): OpenAIInputItem {
  const text = toolMessageContent(m.result);
  const images = m.result.images ?? [];
  return {
    type: "function_call_output",
    call_id: m.toolCallId,
    output:
      images.length === 0
        ? text
        : [
            { type: "input_text", text },
            ...images.map((i) => ({
              type: "input_image",
              image_url: i.dataUri,
            })),
          ],
  };
}
