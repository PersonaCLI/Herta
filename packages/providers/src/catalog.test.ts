import { describe, expect, it } from "vitest";
import {
  actorFormOf,
  catalogModel,
  claudeEffort,
  DEFAULT_BANZHUAN_MODEL,
  DEFAULT_HERTA_MODEL,
  DEFAULT_PREDICTION_MODEL,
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

  it("Herta runs on every chat model but Sonnet; the prediction on DeepSeek, GPT and Gemini, no Claude until step 5", () => {
    expect(modelsFor("prediction", "anthropic")).toHaveLength(0);
    expect(modelsFor("prediction", "deepseek")).toHaveLength(2);
    expect(modelsFor("prediction", "openai")).toHaveLength(3);
    expect(modelsFor("prediction", "gemini")).toHaveLength(3);
    for (const p of PROVIDERS) {
      const d = DEFAULT_PREDICTION_MODEL[p];
      if (p === "anthropic") {
        expect(d, p).toBeUndefined();
        continue;
      }
      expect(catalogModel(d ?? "")?.provider, p).toBe(p);
      expect(catalogModel(d ?? "")?.roles, p).toContain("prediction");
    }
    expect(modelsFor("herta", "anthropic").map((m) => m.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
    ]);
    expect(modelsFor("herta", "openai")).toHaveLength(3);
    expect(modelsFor("herta", "gemini")).toHaveLength(3);
    for (const p of PROVIDERS) {
      expect(catalogModel(DEFAULT_HERTA_MODEL[p])?.roles, p).toContain("herta");
    }
    expect(modelsFor("banzhuan", "anthropic").map((m) => m.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ]);
  });

  it("how her record is completed: DeepSeek by completion, Claude her speech alone, GPT and Gemini one reply", () => {
    expect(actorFormOf("deepseek-v4-pro")).toBe("completion");
    expect(actorFormOf("claude-opus-5-5")).toBe("speech-only");
    expect(actorFormOf("gpt-6.1-terra")).toBe("one-reply");
    expect(actorFormOf("gemini-4-neon")).toBe("one-reply");
  });

  it("a retired name reads as its successor; an unknown one, or one the role does not take, as nothing", () => {
    expect(normalizeModel("deepseek-v4-flash-vision-exp", "banzhuan")).toBe(
      "deepseek-flash",
    );
    expect(normalizeModel("gpt-6.1-sol", "banzhuan")).toBe("gpt-6.2-sol");
    expect(normalizeModel("claude-sonnet-5-5", "herta")).toBeUndefined();
    expect(normalizeModel("claude-opus-5-5", "prediction")).toBeUndefined();
    expect(normalizeModel("gpt-6-sol", "prediction")).toBe("gpt-6.2-sol");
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
