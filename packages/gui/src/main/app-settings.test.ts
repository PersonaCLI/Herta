import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  chosenDreamModel,
  chosenModel,
  dreamEnabled,
  dreamStoodDown,
  effectiveModels,
  isBackendThinking,
  type KeyedProviders,
  readAppSettings,
  writeAppSettings,
} from "./app-settings.js";

const onlyDeepSeek: KeyedProviders = (p) => p === "deepseek";
const everyone: KeyedProviders = () => true;

describe("app-settings", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const mk = (): string => {
    dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    return dir;
  };

  it("returns {} for a missing file", async () => {
    expect(await readAppSettings(mk())).toEqual({});
  });

  it("Dream is opt-in: no recorded choice reads as OFF, a recorded one is kept (2026-09-21)", async () => {
    // The ONE resolver the bootstrap and the Settings pane both read — the
    // pane can never show a default the app is not running with.
    expect(dreamEnabled({})).toBe(false);
    expect(dreamEnabled({ backend: { thinking: "low" } })).toBe(false);
    expect(dreamEnabled({ dream: {} })).toBe(false);
    expect(dreamEnabled({ dream: { enabled: true } })).toBe(true);
    expect(dreamEnabled({ dream: { enabled: false } })).toBe(false);
    // …and through the file: a missing one, then a written choice.
    const ws = mk();
    expect(dreamEnabled(await readAppSettings(ws))).toBe(false);
    await writeAppSettings(ws, { dream: { enabled: true } });
    expect(dreamEnabled(await readAppSettings(ws))).toBe(true);
  });

  it("write then read round-trips", async () => {
    const ws = mk();
    await writeAppSettings(ws, { dream: { enabled: false } });
    expect(await readAppSettings(ws)).toEqual({ dream: { enabled: false } });
  });

  it("returns {} for corrupt JSON", async () => {
    const ws = mk();
    mkdirSync(join(ws, ".herta"), { recursive: true });
    writeFileSync(join(ws, ".herta", "settings.json"), "{ not json", "utf-8");
    expect(await readAppSettings(ws)).toEqual({});
  });

  it("returns {} for a malformed nested dream field", async () => {
    const ws = mk();
    mkdirSync(join(ws, ".herta"), { recursive: true });
    writeFileSync(
      join(ws, ".herta", "settings.json"),
      JSON.stringify({ dream: 5 }),
      "utf-8",
    );
    expect(await readAppSettings(ws)).toEqual({});
  });

  it("backend.thinking round-trips", async () => {
    const ws = mk();
    await writeAppSettings(ws, { backend: { thinking: "low" } });
    expect(await readAppSettings(ws)).toEqual({ backend: { thinking: "low" } });
  });

  it("returns {} for a malformed nested backend field", async () => {
    const ws = mk();
    mkdirSync(join(ws, ".herta"), { recursive: true });
    writeFileSync(
      join(ws, ".herta", "settings.json"),
      JSON.stringify({ backend: "max" }),
      "utf-8",
    );
    expect(await readAppSettings(ws)).toEqual({});
  });

  it("a file that still carries the retired tool-set choice reads as before (ADR 0086)", async () => {
    const ws = mk();
    // Written by a build that had the choice: nothing reads the field now,
    // and its presence must not cost the settings beside it.
    await writeAppSettings(ws, {
      backend: { thinking: "max", contract: "standard" },
    } as never);
    const read = await readAppSettings(ws);
    expect(read.backend?.thinking).toBe("max");
    expect(effectiveModels(read).thinking).toBe("max");
  });

  it("isBackendThinking accepts the three tiers and rejects everything else", () => {
    expect(isBackendThinking("low")).toBe(true);
    expect(isBackendThinking("high")).toBe(true);
    expect(isBackendThinking("max")).toBe(true);
    // A hand-edited settings.json can hold anything — off-enum values must
    // fall back to the default rather than reach the API.
    expect(isBackendThinking("medium")).toBe(false);
    expect(isBackendThinking("off")).toBe(false);
    expect(isBackendThinking("")).toBe(false);
    expect(isBackendThinking(undefined)).toBe(false);
    expect(isBackendThinking(5)).toBe(false);
  });

  it("models round-trips, and a malformed models section falls back to {} (2026-08-17)", async () => {
    const ws = mk();
    await writeAppSettings(ws, {
      models: { actor: "deepseek-flash", backend: "claude-opus-5-5" },
    });
    expect(await readAppSettings(ws)).toEqual({
      models: { actor: "deepseek-flash", backend: "claude-opus-5-5" },
    });
    writeFileSync(
      join(ws, ".herta", "settings.json"),
      JSON.stringify({ models: "flash" }),
      "utf-8",
    );
    expect(await readAppSettings(ws)).toEqual({});
  });

  it("a role reads a current catalog name it takes, and a retired one as its successor (ADR 0088 §3)", () => {
    expect(chosenModel("deepseek-v4-pro", "herta", everyone)).toBe(
      "deepseek-v4-pro",
    );
    // A settings.json from before the 2026-09 rename reads as the flash —
    // never as the Pro default, at Pro prices.
    expect(chosenModel("deepseek-v4-flash", "herta", everyone)).toBe(
      "deepseek-flash",
    );
    expect(
      chosenModel("deepseek-v4-flash-vision-exp", "banzhuan", everyone),
    ).toBe("deepseek-flash");
    expect(chosenModel("claude-opus-5", "banzhuan", everyone)).toBe(
      "claude-opus-5-5",
    );
    // Not a name the app knows, or not one the role takes (Herta never runs
    // on Sonnet, ADR 0088 §12).
    expect(chosenModel("deepseek-v4-base", "herta", everyone)).toBeUndefined();
    expect(chosenModel("claude-sonnet-5-5", "herta", everyone)).toBeUndefined();
    expect(chosenModel("claude-opus-5-5", "herta", everyone)).toBe(
      "claude-opus-5-5",
    );
    expect(chosenModel(undefined, "banzhuan", everyone)).toBeUndefined();
    expect(chosenModel(5, "banzhuan", everyone)).toBeUndefined();
  });

  it("a model whose provider has no key reads as the default, and the file keeps the choice", () => {
    const settings = {
      models: { actor: "deepseek-flash", backend: "gpt-6.2-sol" },
    };
    const env = {};
    expect(effectiveModels(settings, env, onlyDeepSeek)).toMatchObject({
      actorModel: "deepseek-flash",
      backendModel: "deepseek-flash",
    });
    expect(effectiveModels(settings, env, everyone).backendModel).toBe(
      "gpt-6.2-sol",
    );
    // The env override is the dev knob, and wins either way.
    expect(
      effectiveModels(
        settings,
        { HERTA_BACKEND_MODEL: "gemini-4-neon" },
        onlyDeepSeek,
      ).backendModel,
    ).toBe("gemini-4-neon");
  });

  it("nothing chosen runs Herta and the prediction on Pro and 板砖 on the flash", () => {
    expect(effectiveModels({}, {})).toEqual({
      actorModel: "deepseek-v4-pro",
      backendModel: "deepseek-flash",
      predictionModel: "deepseek-v4-pro",
      dreamModel: "deepseek-v4-pro",
      thinking: "high",
    });
  });

  it("the dream pass runs on its choice while the key is there, on Pro without it, and on Pro while it stands down from that model (ADR 0088 amendment items 28, 29)", () => {
    const gpt = { models: { dream: "gpt-6.2-sol" } };
    expect(effectiveModels(gpt, {}, everyone).dreamModel).toBe("gpt-6.2-sol");
    expect(effectiveModels(gpt, {}, onlyDeepSeek).dreamModel).toBe(
      "deepseek-v4-pro",
    );
    const stood = {
      ...gpt,
      dream: {
        stoodDown: {
          model: "gpt-6.2-sol",
          provider: "openai",
          failure: "refusal" as const,
          at: "2026-12-03T00:00:00.000Z",
        },
      },
    };
    expect(effectiveModels(stood, {}, everyone).dreamModel).toBe(
      "deepseek-v4-pro",
    );
    expect(dreamStoodDown(stood, everyone)?.provider).toBe("openai");
    // Another model chosen since: the stand-down no longer applies.
    const moved = { ...stood, models: { dream: "gemini-4-neon" } };
    expect(effectiveModels(moved, {}, everyone).dreamModel).toBe(
      "gemini-4-neon",
    );
    expect(dreamStoodDown(moved, everyone)).toBeUndefined();
    // Not the dream role's: Claude, Terra, Flash.
    for (const dream of [
      "claude-fable-5-2",
      "gpt-6.1-terra",
      "deepseek-flash",
    ]) {
      expect(chosenDreamModel({ models: { dream } }, everyone)).toBe(
        "deepseek-v4-pro",
      );
    }
  });

  it("the prediction has its own choice: any provider's model once keyed, Sonnet included, never Herta's model by default (ADR 0088 §17)", () => {
    const env = {};
    // It no longer follows Herta's DeepSeek model.
    expect(
      effectiveModels({ models: { actor: "deepseek-flash" } }, env)
        .predictionModel,
    ).toBe("deepseek-v4-pro");
    const gpt = { models: { prediction: "gpt-6.1-terra" } };
    expect(effectiveModels(gpt, env, everyone).predictionModel).toBe(
      "gpt-6.1-terra",
    );
    expect(effectiveModels(gpt, env, onlyDeepSeek).predictionModel).toBe(
      "deepseek-v4-pro",
    );
    const sonnet = { models: { prediction: "claude-sonnet-5-5" } };
    expect(effectiveModels(sonnet, env, everyone).predictionModel).toBe(
      "claude-sonnet-5-5",
    );
    expect(effectiveModels(sonnet, env, onlyDeepSeek).predictionModel).toBe(
      "deepseek-v4-pro",
    );
    // No env knob: Herta's override does not move it.
    expect(
      effectiveModels(gpt, { HERTA_ACTOR_MODEL: "deepseek-flash" }, everyone)
        .predictionModel,
    ).toBe("gpt-6.1-terra");
  });

  it("read + merge + write preserves unrelated keys (the handler pattern)", async () => {
    const ws = mk();
    mkdirSync(join(ws, ".herta"), { recursive: true });
    writeFileSync(
      join(ws, ".herta", "settings.json"),
      JSON.stringify({ dream: { enabled: true }, other: 42 }),
      "utf-8",
    );
    const s = await readAppSettings(ws);
    await writeAppSettings(ws, { ...s, dream: { ...s.dream, enabled: false } });
    const out = (await readAppSettings(ws)) as Record<string, unknown>;
    expect(out.other).toBe(42);
    expect((out.dream as { enabled: boolean }).enabled).toBe(false);
  });
});
