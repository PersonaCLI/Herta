import { describe, expect, it } from "vitest";
import {
  actorFormOf,
  catalogModel,
  claudeEffort,
  DEFAULT_BANZHUAN_MODEL,
  DEFAULT_DREAM_MODEL,
  DEFAULT_HERTA_MODEL,
  DEFAULT_PREDICTION_MODEL,
  estimatedWindowOf,
  geminiThinkingLevel,
  listedModel,
  MODEL_CATALOG,
  MODEL_PREFIX,
  modelsFor,
  normalizeModel,
  PROVIDER_WINDOWS,
  PROVIDERS,
  providerOf,
  readsImages,
  seriesOf,
  typedModelId,
  typedModelLabel,
  typedModelRoles,
  typedModels,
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

  it("Herta runs on every chat model but Sonnet; the prediction on every model, Sonnet included (step 5)", () => {
    expect(modelsFor("prediction", "anthropic").map((m) => m.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ]);
    expect(modelsFor("prediction")).toHaveLength(MODEL_CATALOG.length);
    for (const p of PROVIDERS) {
      const d = catalogModel(DEFAULT_PREDICTION_MODEL[p]);
      expect(d?.provider, p).toBe(p);
      expect(d?.roles, p).toContain("prediction");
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

  it("the dream pass: DeepSeek Pro, GPT-6.3 Astra and GPT-6.2 Sol, Gemini's three; no Claude, Flash or Terra (ADR 0088 amendment)", () => {
    expect(modelsFor("dream").map((m) => m.id)).toEqual([
      "deepseek-v4-pro",
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-4-hydrogen",
    ]);
    expect(DEFAULT_DREAM_MODEL).toEqual({
      deepseek: "deepseek-v4-pro",
      openai: "gpt-6.2-sol",
      gemini: "gemini-4-hydrogen",
    });
    expect(normalizeModel("claude-opus-5-5", "dream")).toBeUndefined();
    expect(normalizeModel("gpt-6.1-terra", "dream")).toBeUndefined();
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
    expect(normalizeModel("gpt-6.2-astra", "dream")).toBe("gpt-6.3-astra");
    expect(normalizeModel("gpt-6-astra", "herta")).toBe("gpt-6.3-astra");
    expect(normalizeModel("claude-sonnet-5-5", "herta")).toBeUndefined();
    expect(normalizeModel("claude-sonnet-5", "prediction")).toBe(
      "claude-sonnet-5-5",
    );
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

describe("a model the table does not list yet (ADR 0088 amendment 2026-12-04)", () => {
  it("every row belongs to a family that serves exactly its roles", () => {
    for (const m of MODEL_CATALOG) {
      const s = seriesOf(m.id);
      expect(s?.provider, m.id).toBe(m.provider);
      expect([...(s?.roles ?? [])].sort(), m.id).toEqual([...m.roles].sort());
    }
  });

  it("takes the name as typed, the provider's prefix added, Claude's version dots as hyphens", () => {
    expect(typedModelId("openai", "6.3 Sol")).toEqual({
      ok: true,
      id: "gpt-6.3-sol",
    });
    expect(typedModelId("openai", "  GPT-6.3 Sol ")).toEqual({
      ok: true,
      id: "gpt-6.3-sol",
    });
    expect(typedModelId("deepseek", "V5 Pro")).toEqual({
      ok: true,
      id: "deepseek-v5-pro",
    });
    expect(typedModelId("anthropic", "Claude Opus 5.5")).toEqual({
      ok: true,
      id: "claude-opus-5-5",
    });
    expect(typedModelId("gemini", "gemini-4.5-neon")).toEqual({
      ok: true,
      id: "gemini-4.5-neon",
    });
    expect(typedModelId("gemini", "  ")).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(typedModelId("openai", "gpt-")).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(typedModelId("deepseek", "gpt-6.3-sol")).toEqual({
      ok: false,
      reason: "wrong_provider",
    });
    expect(typedModelId("openai", "sol/../6")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(typedModelId("openai", "x".repeat(70))).toEqual({
      ok: false,
      reason: "invalid",
    });
    for (const p of PROVIDERS) {
      const named = typedModelId(p, "next");
      expect(named.ok && named.id.startsWith(MODEL_PREFIX[p])).toBe(true);
      expect(named.ok && providerOf(named.id)).toBe(p);
    }
  });

  it("serves its family's roles: no Sonnet for Herta, a new Claude for her only of Opus or Fable, no Claude for the dream pass", () => {
    expect(typedModelRoles({ id: "gpt-6.3-sol" })).toContain("dream");
    expect(typedModelRoles({ id: "gpt-6.3-terra" })).not.toContain("dream");
    expect(typedModelRoles({ id: "gpt-7-luna" })).toEqual([
      "herta",
      "prediction",
      "banzhuan",
    ]);
    expect(typedModelRoles({ id: "claude-opus-6" })).toContain("herta");
    expect(typedModelRoles({ id: "claude-fable-6" })).toContain("herta");
    expect(typedModelRoles({ id: "claude-sonnet-6" })).toEqual([
      "prediction",
      "banzhuan",
    ]);
    expect(typedModelRoles({ id: "claude-haiku-6" })).toEqual([
      "prediction",
      "banzhuan",
    ]);
    for (const id of ["claude-opus-6", "claude-fable-6", "claude-mythos-1"]) {
      expect(typedModelRoles({ id }), id).not.toContain("dream");
    }
    expect(typedModelRoles({ id: "gemini-5-carbon" })).toContain("dream");
  });

  it("on DeepSeek, serves Herta and the prediction only once its completion mode took the name", () => {
    expect(typedModelRoles({ id: "deepseek-v5-pro" })).toEqual([
      "banzhuan",
      "dream",
    ]);
    expect(
      typedModelRoles({ id: "deepseek-v5-pro", completion: true }),
    ).toEqual(["herta", "prediction", "banzhuan", "dream"]);
    expect(typedModelRoles({ id: "deepseek-v5-flash" })).toEqual(["banzhuan"]);
  });

  it("a role reads a checked typed model while its family may serve the role, and nothing else", () => {
    const typed = [
      { id: "gpt-6.3-sol" },
      { id: "claude-sonnet-6" },
      { id: "deepseek-v5-pro" },
    ];
    expect(normalizeModel("gpt-6.3-sol", "herta", typed)).toBe("gpt-6.3-sol");
    expect(normalizeModel("gpt-6.3-sol", "dream", typed)).toBe("gpt-6.3-sol");
    expect(normalizeModel("claude-sonnet-6", "herta", typed)).toBeUndefined();
    expect(normalizeModel("claude-sonnet-6", "banzhuan", typed)).toBe(
      "claude-sonnet-6",
    );
    expect(normalizeModel("deepseek-v5-pro", "herta", typed)).toBeUndefined();
    expect(normalizeModel("deepseek-v5-pro", "banzhuan", typed)).toBe(
      "deepseek-v5-pro",
    );
    // Not checked: not run.
    expect(normalizeModel("gpt-6.4-sol", "banzhuan", typed)).toBeUndefined();
  });

  it("reads a settings file's list: valid names once, never one the table lists or retired", () => {
    expect(
      typedModels([
        { id: "gpt-6.3-sol", checkedAt: "x" },
        { id: "gpt-6.3-sol" },
        { id: "deepseek-v5-pro", completion: true },
        { id: "claude-opus-5.5" },
        { id: "gpt-6.2-sol" },
        { id: "gpt-6.1-sol" },
        { id: "GPT-7" },
        { id: 4 },
        "gpt-7",
        null,
      ]),
    ).toEqual([
      { id: "gpt-6.3-sol" },
      { id: "deepseek-v5-pro", completion: true },
    ]);
    expect(typedModels("gpt-7")).toEqual([]);
    expect(listedModel("gpt-6.1-sol")).toBe("gpt-6.2-sol");
    expect(listedModel("gpt-6.3-sol")).toBeUndefined();
  });

  it("holds each provider to its own window, in estimated tokens (amendment 2026-12-12)", () => {
    expect(estimatedWindowOf("deepseek-v4-pro")).toBe(1_000_000);
    expect(estimatedWindowOf("claude-opus-5-5")).toBe(606_060);
    expect(estimatedWindowOf("claude-sonnet-5-5")).toBe(606_060);
    expect(estimatedWindowOf("gpt-6.3-astra")).toBe(737_600);
    expect(estimatedWindowOf("gpt-6.1-terra")).toBe(737_600);
    expect(estimatedWindowOf("gemini-4-carbon")).toBe(953_250);
    // A name typed under 其他… takes its provider's.
    expect(estimatedWindowOf("claude-opus-6")).toBe(606_060);
    expect(estimatedWindowOf("gpt-6.4-astra")).toBe(737_600);
    // Every one holds the compaction mark and 板砖's working set (300K).
    for (const p of Object.values(PROVIDER_WINDOWS)) {
      expect(p.inputTokens / p.perEstimatedToken).toBeGreaterThan(300_000);
    }
  });

  it("is named as the table names its rows", () => {
    for (const m of MODEL_CATALOG) {
      if (m.id === "deepseek-v4-pro") continue; // the table drops its version
      expect(typedModelLabel(m.id), m.id).toBe(m.label);
    }
    expect(typedModelLabel("gpt-6.3-sol")).toBe("GPT-6.3 Sol");
    expect(typedModelLabel("claude-opus-6-1")).toBe("Claude Opus 6.1");
    expect(typedModelLabel("claude-opus-6-20270101")).toBe(
      "Claude Opus 6 20270101",
    );
    expect(typedModelLabel("deepseek-v5-pro")).toBe("DeepSeek V5 Pro");
    expect(typedModelLabel("gemini-4.5-neon")).toBe("Gemini 4.5 Neon");
  });

  it("a typed Carbon stops at its family's highest thinking level", () => {
    expect(geminiThinkingLevel("gemini-5-carbon", "max")).toBe("high");
    expect(geminiThinkingLevel("gemini-5-neon", "max")).toBe("xhigh");
  });
});
