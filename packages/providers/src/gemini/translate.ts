import {
  type Message,
  type ProviderPromptFrame,
  type ToolCallRequest,
  type ToolSchema,
  toolMessageContent,
} from "@herta/core";

/** The adapter's name on a reasoning payload and a usage line (ADR 0088). */
export const GEMINI = "gemini";

/** The user turn the input opens with when the transcript has none. */
export const OPENING_USER_TURN = "Begin the task described above.";

/** One Interactions API step, as this adapter writes it. A reply's own
 *  steps (thought with its signature, model output, function call) go back
 *  as they came. */
export type GeminiStep = Record<string, unknown>;

export interface GeminiRequestParts {
  systemInstruction: string;
  input: GeminiStep[];
  tools: GeminiStep[];
}

/**
 * A frame → the Interactions API's system instruction, input steps and
 * tools. Stateless: the whole conversation goes on every call. The trailing
 * state goes last as a user step (the API has no mid-conversation system
 * turn).
 */
export function toGeminiRequest(
  frame: ProviderPromptFrame,
  model: string,
): GeminiRequestParts {
  const systemTexts =
    "backendSystem" in frame
      ? [frame.backendSystem, frame.scopedMemory]
      : [frame.stableSystem, frame.memoryContext, frame.retrievedLore];
  const input = toGeminiSteps(frame.messages, model);
  if (input[0]?.type !== "user_input") {
    input.unshift(userStep(OPENING_USER_TURN));
  }
  const trailing = "backendSystem" in frame ? frame.trailingState : undefined;
  if (trailing !== undefined && trailing.length > 0) {
    input.push(userStep(trailing));
  }
  return {
    systemInstruction: systemTexts.filter((t) => t.length > 0).join("\n\n"),
    input,
    tools: frame.toolSchemas.map(toTool),
  };
}

function userStep(text: string): GeminiStep {
  return { type: "user_input", content: [{ type: "text", text }] };
}

function toTool(s: ToolSchema): GeminiStep {
  return {
    type: "function",
    name: s.name,
    description: s.description,
    parameters: s.inputSchema,
  };
}

function functionCall(c: ToolCallRequest): GeminiStep {
  const args =
    c.input !== null && typeof c.input === "object" && !Array.isArray(c.input)
      ? c.input
      : {};
  return { type: "function_call", id: c.id, name: c.tool, arguments: args };
}

function ownPayload(
  m: Extract<Message, { role: "assistant" }>,
  model: string,
): GeminiStep[] | null {
  const p = m.reasoningPayload;
  if (p === undefined || p.provider !== GEMINI || p.model !== model) {
    return null;
  }
  return Array.isArray(p.data) ? (p.data as GeminiStep[]) : null;
}

/**
 * Transcript → steps. A reply of this model goes back as its own steps, in
 * order, its thought signatures with them (the API wants them resent as
 * received); any other reply as its text and calls. A function result names
 * its call's tool, found from the call.
 */
export function toGeminiSteps(
  ms: readonly Message[],
  model: string,
): GeminiStep[] {
  const out: GeminiStep[] = [];
  const toolOf = new Map<string, string>();
  for (const m of ms) {
    if (m.role === "user") {
      if (m.text.length > 0) out.push(userStep(m.text));
    } else if (m.role === "tool") {
      out.push(functionResult(m, toolOf.get(m.toolCallId) ?? ""));
    } else {
      for (const c of m.toolCalls) toolOf.set(c.id, c.tool);
      const payload = ownPayload(m, model);
      const calls = new Map(m.toolCalls.map((c) => [c.id, c]));
      if (payload !== null) {
        for (const step of payload) {
          out.push(step);
          if (step.type === "function_call") calls.delete(String(step.id));
        }
      } else if (m.text.length > 0) {
        out.push({
          type: "model_output",
          content: [{ type: "text", text: m.text }],
        });
      }
      for (const c of calls.values()) out.push(functionCall(c));
    }
  }
  return out;
}

function functionResult(
  m: Extract<Message, { role: "tool" }>,
  name: string,
): GeminiStep {
  const images = (m.result.images ?? []).flatMap((i) => {
    const parsed = /^data:([^;,]+);base64,(.*)$/s.exec(i.dataUri);
    return parsed === null || parsed[1] === undefined || parsed[2] === undefined
      ? []
      : [{ type: "image", data: parsed[2], mime_type: parsed[1] }];
  });
  return {
    type: "function_result",
    name,
    call_id: m.toolCallId,
    result: [{ type: "text", text: toolMessageContent(m.result) }, ...images],
  };
}
