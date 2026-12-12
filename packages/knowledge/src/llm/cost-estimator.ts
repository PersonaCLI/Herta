export interface ModelRates {
  /** USD per million input tokens. */
  readonly inputUsdPerMTok: number;
  /** USD per million output tokens. */
  readonly outputUsdPerMTok: number;
}

/**
 * Per-model rate table. Update when DeepSeek (or other provider) pricing
 * changes. The CLI's --budget-cap-usd uses these. Numbers reflect the
 * 2026-05-09 published rates and MUST be verified before any production run.
 */
export const MODEL_RATES = {
  "deepseek-v4-pro": {
    inputUsdPerMTok: 3.0,
    outputUsdPerMTok: 15.0,
  },
  // The dream pass's other models (ADR 0088 amendment item 29: the manual
  // pass's cap prices the model it runs), at the rates the providers' pages
  // gave on 2026-11-29 for the actor bake-off, uncached (GPT-6.3 Astra kept
  // 6.2's rates, 2026-12-12).
  "gpt-6.3-astra": { inputUsdPerMTok: 8.0, outputUsdPerMTok: 40.0 },
  "gpt-6.2-sol": { inputUsdPerMTok: 2.0, outputUsdPerMTok: 10.0 },
  "gemini-4-carbon": { inputUsdPerMTok: 2.0, outputUsdPerMTok: 10.0 },
  "gemini-4-neon": { inputUsdPerMTok: 3.0, outputUsdPerMTok: 15.0 },
  "gemini-4-hydrogen": { inputUsdPerMTok: 1.5, outputUsdPerMTok: 7.5 },
} as const satisfies Record<string, ModelRates>;

export interface EstimateCostInputDirect {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface EstimateCostInputPerCall {
  model: string;
  calls: number;
  inputTokensPerCall: number;
  outputTokensPerCall: number;
}

export type EstimateCostInput =
  | EstimateCostInputDirect
  | EstimateCostInputPerCall;

export function estimateCostUsd(input: EstimateCostInput): number {
  const rates = MODEL_RATES[input.model as keyof typeof MODEL_RATES];
  if (rates === undefined) {
    throw new Error(`unknown model: ${input.model}`);
  }
  let inputTokens: number;
  let outputTokens: number;
  if ("calls" in input) {
    inputTokens = input.calls * input.inputTokensPerCall;
    outputTokens = input.calls * input.outputTokensPerCall;
  } else {
    inputTokens = input.inputTokens;
    outputTokens = input.outputTokens;
  }
  return (
    (inputTokens / 1_000_000) * rates.inputUsdPerMTok +
    (outputTokens / 1_000_000) * rates.outputUsdPerMTok
  );
}

export function formatCostUsd(usd: number): string {
  return `$${usd.toFixed(2)}`;
}
