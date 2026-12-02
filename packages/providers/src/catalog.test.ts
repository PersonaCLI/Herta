import { describe, expect, it } from "vitest";
import {
  catalogModel,
  claudeEffort,
  DEFAULT_BANZHUAN_MODEL,
  geminiThinkingLevel,
  MODEL_CATALOG,
  modelsFor,
  normalizeModel,
  PROVIDERS,
  providerOf,
  readsImages,
} from "./catalog.js";

describe("the model catalog (ADR 0088 §3)", () => {
  it("names each model once, and each provider's 板砖 default is one of its own 板砖 models", () => {
    const ids = MODEL_CATALOG.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PROVIDERS) {
      const d = catalogModel(DEFAULT_BANZHUAN_MODEL[p]);
      expect(d?.provider, p).toBe(p);
      expect(d?.roles, p).toContain("banzhuan");
    }
  });

  it("Herta and the prediction stay on DeepSeek until the ADR's steps 3 and 4", () => {
    for (const role of ["herta", "prediction"] as const) {
      expect(modelsFor(role).map((m) => m.provider)).toEqual([
        "deepseek",
        "deepseek",
      ]);
    }
    expect(modelsFor("banzhuan", "anthropic").map((m) => m.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ]);
  });

  it("a retired name reads as its successor; an unknown one, or one the role does not take, as nothing", () => {
    expect(normalizeModel("deepseek-v4-flash-vision-exp", "banzhuan")).toBe(
      "deepseek-flash",
    );
    expect(normalizeModel("gpt-6.1-sol", "banzhuan")).toBe("gpt-6.2-sol");
    expect(normalizeModel("claude-opus-5-5", "herta")).toBeUndefined();
    expect(normalizeModel("gpt-9", "banzhuan")).toBeUndefined();
    expect(normalizeModel(7, "banzhuan")).toBeUndefined();
  });

  it("whose API serves a name, listed or not", () => {
    expect(providerOf("gemini-4-neon")).toBe("gemini");
    expect(providerOf("claude-next")).toBe("anthropic");
    expect(providerOf("gpt-7")).toBe("openai");
    expect(providerOf("deepseek-v5")).toBe("deepseek");
  });

  it("which models read pictures: Pro does not, the flash and the other three do", () => {
    expect(readsImages("deepseek-v4-pro")).toBe(false);
    expect(readsImages("deepseek-flash")).toBe(true);
    expect(readsImages("claude-sonnet-5-5")).toBe(true);
    expect(readsImages("gemini-unlisted")).toBe(true);
  });

  it("the effort per provider: no model of the three turns thinking off", () => {
    expect(claudeEffort("off")).toBe("low");
    expect(claudeEffort(undefined)).toBe("high");
    expect(geminiThinkingLevel("gemini-4-carbon", "max")).toBe("high");
    expect(geminiThinkingLevel("gemini-4-hydrogen", "max")).toBe("xhigh");
  });
});
