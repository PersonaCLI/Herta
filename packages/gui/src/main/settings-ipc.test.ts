import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VoiceSettingsState } from "./settings-ipc.js";

/**
 * The Settings rows' IPC door, driven with a fake registrar (ADR 0042 §7c:
 * the 实时语音 toggle). `electron` is mocked to what the handlers reach at
 * this depth — `app.getPath("userData")`, into a temp dir, and a
 * `safeStorage` with no encryption, so a stored key lands in its plaintext
 * file there.
 */
const userData = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => userData.dir, isPackaged: false },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    getSelectedStorageBackend: () => "basic_text",
  },
}));

const { CMD } = await import("../preload/channels.js");
const { registerSettingsHandlers, settingRows } = await import(
  "./settings-ipc.js"
);
const { SETTING_KEYS } = await import("../shared/setting-keys.js");
const { storedProviderKeys } = await import("./provider-keys.js");
const { resetSecretsForTest } = await import("./key-store.js");

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

/** A setting through the keyed pair, as the renderer calls it (owner
 *  2026-11-23: one `settings:get` / `settings:set` for every row). */
function settingOf(
  handlers: Map<string, Handler>,
  key: string,
): { get: () => Promise<unknown>; set: (value: unknown) => Promise<unknown> } {
  const call = (channel: string, ...args: unknown[]): Promise<unknown> => {
    const fn = handlers.get(channel);
    if (fn === undefined) throw new Error(`no handler for ${channel}`);
    return fn(null, ...args);
  };
  return {
    get: () => call(CMD.getSetting, key),
    set: (value) => call(CMD.setSetting, key, value),
  };
}

afterEach(() => {
  if (userData.dir.length > 0) {
    rmSync(userData.dir, { recursive: true, force: true });
    userData.dir = "";
  }
});

describe("settings IPC — 实时语音 off mid-reply (ADR 0042 §7c)", () => {
  it("turning the voice OFF stops the speech in flight; turning it on stops nothing", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const stopSpeech = vi.fn();
    const voice: VoiceSettingsState = {
      synthesizer: null,
      voiceModel: null,
      minimaxVoice: null,
      engine: "local",
      realtimeEnabled: true,
      cleanVoice: false,
      spokenEnglish: false,
      minimaxFetch: (async () => new Response("")) as never,
      anyMiniMaxKey: () => false,
      minimaxRefusal: () => null,
      stopSpeech,
    };
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice,
    });
    expect(handlers.has(CMD.setSetting)).toBe(true);
    const { set } = settingOf(handlers, "realtimeVoice");
    await set(false);
    expect(stopSpeech).toHaveBeenCalledTimes(1);
    expect(voice.realtimeEnabled).toBe(false);
    await set(true);
    expect(stopSpeech).toHaveBeenCalledTimes(1);
    expect(voice.realtimeEnabled).toBe(true);
  });
});

describe("settings IPC — the voice model from a file (ADR 0061 amendment 2026-12-31)", () => {
  it("installs what the system's dialog named, whatever the window sends; a closed dialog changes nothing", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const absent = { phase: "absent" as const };
    const install = vi.fn(async () => ({ phase: "ready" as const }));
    let picked: string | null = null;
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice: {
        voiceModel: { state: async () => absent, install },
      } as unknown as VoiceSettingsState,
      pickVoiceModel: async () => picked,
    });
    const press = () =>
      handlers.get(CMD.installVoiceModelFile)?.(null, "C:/not/this.gz");
    expect(await press()).toBe(absent);
    expect(install).not.toHaveBeenCalled();
    picked = "D:/voice.tar.gz";
    expect(await press()).toEqual({ phase: "ready" });
    expect(install.mock.calls).toEqual([["D:/voice.tar.gz"]]);
  });
});

describe("settings IPC — the voice's two switches (ADR 0042 amendment 2026-12-25)", () => {
  it("both default off; a write is kept, reaches the running voice, and ignores anything but a boolean", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const voice: VoiceSettingsState = {
      synthesizer: null,
      voiceModel: null,
      minimaxVoice: null,
      engine: "minimax",
      realtimeEnabled: true,
      cleanVoice: false,
      spokenEnglish: false,
      minimaxFetch: (async () => new Response("")) as never,
      anyMiniMaxKey: () => false,
      minimaxRefusal: () => null,
      stopSpeech: () => {},
    };
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice,
    });
    for (const key of ["cleanVoice", "spokenEnglish"] as const) {
      const { get, set } = settingOf(handlers, key);
      expect(await get()).toBe(false);
      await set(true);
      expect(await get()).toBe(true);
      expect(voice[key]).toBe(true);
      await set("no");
      expect(await get()).toBe(true);
      expect(voice[key]).toBe(true);
    }
    const { set } = settingOf(handlers, "cleanVoice");
    await set(false);
    expect([voice.cleanVoice, voice.spokenEnglish]).toEqual([false, true]);
    expect(await settingOf(handlers, "spokenEnglish").get()).toBe(true);
  });
});

describe("settings IPC — Dream says what the running app has (dream review 2026-09-22, finding 20)", () => {
  it("answers the saved flag AND the running one; before bootstrap it says only the saved one", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    let running: boolean | undefined;
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
      dreamRunning: () => running,
      providerKeys: () => ({}),
    });
    const { get, set } = settingOf(handlers, "dream");
    expect(await get()).toEqual({
      enabled: false,
      cheaper: false,
      provider: "deepseek",
    });
    running = false; // the host bootstrapped with Dream off
    await set({ enabled: true });
    expect(await get()).toEqual({
      enabled: true,
      running: false,
      cheaper: false,
      provider: "deepseek",
    });
  });
});

describe("settings IPC — PDF picture transcription (2026-10-01)", () => {
  it("defaults on; a write persists, reaches the running host at once, and ignores anything but a boolean", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const setPdfPictureTranscription = vi.fn();
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => ({ setPdfPictureTranscription }) as never,
      workspaceRoot: () => userData.dir,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    });
    const { get, set } = settingOf(handlers, "pdfPictureTranscripts");
    expect(await get()).toBe(true);

    await set(false);
    expect(await get()).toBe(false);
    expect(setPdfPictureTranscription).toHaveBeenLastCalledWith(false);

    await set("yes");
    expect(setPdfPictureTranscription).toHaveBeenCalledTimes(1);
    expect(await get()).toBe(false);
  });
});

describe("settings IPC — attention (ADR 0072 §1)", () => {
  it("both default on; a write carries either one, ignores anything but a boolean, and tells main both values", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const changed = vi.fn();
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: { onAttentionChanged: changed },
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    });
    const { get, set } = settingOf(handlers, "attention");
    expect(await get()).toEqual({ notifications: true, keepAwake: true });

    await set({ keepAwake: false });
    expect(await get()).toEqual({
      notifications: true,
      keepAwake: false,
    });
    expect(changed).toHaveBeenLastCalledWith({
      notifications: true,
      keepAwake: false,
    });

    await set({ notifications: "no", keepAwake: 1 });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await get()).toEqual({
      notifications: true,
      keepAwake: false,
    });
  });
});

describe("settings IPC — models and effort apply live (ADR 0081)", () => {
  function setup(
    hooks: { pathReady?: Promise<unknown> } = {},
    keys: { anthropic?: string; openai?: string; gemini?: string } = {},
  ): {
    handlers: Map<string, Handler>;
    applied: unknown[];
  } {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const applied: unknown[] = [];
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks,
      host: () =>
        ({
          setModels: (m: unknown) => applied.push(m),
          setDreamCheaper: (c: boolean) => applied.push({ dreamCheaper: c }),
        }) as never,
      workspaceRoot: () => userData.dir,
      providerKeys: () => keys,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    });
    return { handlers, applied };
  }

  it("a model pick is saved and reaches the running host at once", async () => {
    const { handlers, applied } = setup();
    await settingOf(handlers, "model").set({
      actor: "deepseek-flash",
      backend: "deepseek-v4-pro",
    });
    expect(await settingOf(handlers, "model").get()).toMatchObject({
      actor: "deepseek-flash",
      backend: "deepseek-v4-pro",
    });
    expect(applied).toEqual([
      {
        actorModel: "deepseek-flash",
        backendModel: "deepseek-v4-pro",
        predictionModel: "deepseek-v4-pro",
        dreamModel: "deepseek-v4-pro",
      },
    ]);
  });

  it("板砖 runs on another provider once its key is there (ADR 0088)", async () => {
    const { handlers, applied } = setup({}, { anthropic: "sk-ant" });
    await settingOf(handlers, "model").set({
      actor: "deepseek-v4-pro",
      backend: "claude-opus-5-5",
    });
    expect(applied).toEqual([
      {
        actorModel: "deepseek-v4-pro",
        backendModel: "claude-opus-5-5",
        predictionModel: "deepseek-v4-pro",
        dreamModel: "deepseek-v4-pro",
      },
    ]);
    const read = (await settingOf(handlers, "model").get()) as {
      backend: string;
      catalog: {
        keyed: string[];
        herta: Array<{ id: string }>;
        banzhuan: Array<{ id: string; provider: string; preferred: boolean }>;
      };
    };
    expect(read.backend).toBe("claude-opus-5-5");
    expect(read.catalog.keyed).toEqual(["deepseek", "anthropic"]);
    // Herta runs on every chat model but Sonnet (ADR 0088 §12).
    const herta = read.catalog.herta.map((m) => m.id);
    expect(herta).toContain("claude-opus-5-5");
    expect(herta).toContain("gpt-6.1-terra");
    expect(herta).not.toContain("claude-sonnet-5-5");
    expect(
      read.catalog.banzhuan.filter((m) => m.preferred).map((m) => m.id),
    ).toEqual([
      "deepseek-flash",
      "claude-opus-5-5",
      "gpt-6.2-sol",
      "gemini-4-hydrogen",
    ]);
  });

  it("a provider without a key is refused, and a retired name is not written", async () => {
    const { handlers, applied } = setup();
    await expect(
      settingOf(handlers, "model").set({
        actor: "deepseek-v4-pro",
        backend: "gpt-6.2-sol",
      }),
    ).rejects.toThrow();
    await expect(
      settingOf(handlers, "model").set({
        actor: "deepseek-v4-pro",
        backend: "deepseek-v4-flash",
      }),
    ).rejects.toThrow();
    expect(applied).toEqual([]);
  });

  it("an effort pick reaches the host; a pick of the retired tool set is ignored (ADR 0086)", async () => {
    const { handlers, applied } = setup();
    await settingOf(handlers, "backend").set({ thinking: "max" });
    expect(applied).toEqual([{ thinking: "max" }]);
    // An older renderer could still send the choice: it is neither applied
    // nor saved, and the config it reads back has no such field.
    await settingOf(handlers, "backend").set({ contract: "standard" });
    expect(applied).toEqual([{ thinking: "max" }]);
    const read = (await settingOf(handlers, "backend").get()) as Record<
      string,
      unknown
    >;
    expect(read.thinking).toBe("max");
    expect("contract" in read).toBe(false);
    expect(typeof read.bashFound).toBe("boolean");
    expect(
      readFileSync(join(userData.dir, ".herta", "settings.json"), "utf-8"),
    ).not.toContain("contract");
  });

  it("the bash check answers once main has recovered PATH (review 2026-11-10)", async () => {
    // The window no longer waits for the PATH probes, so the pane can ask
    // first; `findBash` reads PATH, and an answer read before the probes
    // land would say no bash where a fresh terminal finds one.
    let land = (): void => {};
    const pathReady = new Promise<void>((resolve) => {
      land = resolve;
    });
    const { handlers } = setup({ pathReady });
    let answered = false;
    const read = settingOf(handlers, "backend")
      .get()
      .then((v) => {
        answered = true;
        return v;
      });
    await new Promise((r) => setTimeout(r, 20));
    expect(answered).toBe(false);
    land();
    expect(await read).toMatchObject({ thinking: "high" });
    expect(answered).toBe(true);
  });

  it("an env override still wins over a live pick, as at a fresh start", async () => {
    const { handlers, applied } = setup();
    vi.stubEnv("HERTA_ACTOR_MODEL", "deepseek-v4-pro");
    try {
      await settingOf(handlers, "model").set({
        actor: "deepseek-flash",
        backend: "deepseek-flash",
      });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(applied).toEqual([
      {
        actorModel: "deepseek-v4-pro",
        backendModel: "deepseek-flash",
        predictionModel: "deepseek-v4-pro",
        dreamModel: "deepseek-v4-pro",
      },
    ]);
  });

  it("a model pick and an effort pick in flight together are both saved (release review 2026-10-22)", async () => {
    const { handlers } = setup();
    await Promise.all([
      settingOf(handlers, "model").set({
        actor: "deepseek-flash",
        backend: "deepseek-v4-pro",
      }),
      settingOf(handlers, "backend").set({ thinking: "max" }),
      settingOf(handlers, "dream").set({ enabled: false }),
    ]);
    expect(await settingOf(handlers, "model").get()).toMatchObject({
      actor: "deepseek-flash",
      backend: "deepseek-v4-pro",
    });
    expect(await settingOf(handlers, "backend").get()).toMatchObject({
      thinking: "max",
    });
    expect(await settingOf(handlers, "dream").get()).toMatchObject({
      enabled: false,
    });
  });

  it("the prediction's pick is saved and reaches the host; Sonnet is one, a model off the list is not, and a write without it keeps it (ADR 0088 §17)", async () => {
    const { handlers, applied } = setup(
      {},
      { anthropic: "sk-ant", openai: "sk-oa" },
    );
    await settingOf(handlers, "model").set({
      actor: "deepseek-v4-pro",
      prediction: "gpt-6.1-terra",
      backend: "deepseek-flash",
    });
    expect(applied.at(-1)).toEqual({
      actorModel: "deepseek-v4-pro",
      backendModel: "deepseek-flash",
      predictionModel: "gpt-6.1-terra",
      dreamModel: "deepseek-v4-pro",
    });
    const read = (await settingOf(handlers, "model").get()) as {
      prediction: string;
      catalog: {
        prediction: Array<{ id: string; provider: string; preferred: boolean }>;
      };
    };
    expect(read.prediction).toBe("gpt-6.1-terra");
    expect(
      read.catalog.prediction.filter((m) => m.preferred).map((m) => m.id),
    ).toEqual([
      "deepseek-v4-pro",
      "claude-sonnet-5-5",
      "gpt-6.2-sol",
      "gemini-4-hydrogen",
    ]);
    await expect(
      settingOf(handlers, "model").set({
        actor: "deepseek-v4-pro",
        prediction: "gpt-9",
        backend: "deepseek-flash",
      }),
    ).rejects.toThrow();
    expect(applied).toHaveLength(1);
    await settingOf(handlers, "model").set({
      actor: "deepseek-v4-pro",
      prediction: "claude-sonnet-5-5",
      backend: "deepseek-flash",
    });
    expect(applied.at(-1)).toMatchObject({
      predictionModel: "claude-sonnet-5-5",
    });
    await settingOf(handlers, "model").set({
      actor: "deepseek-v4-pro",
      prediction: "gpt-6.1-terra",
      backend: "deepseek-flash",
    });
    // An older pane sends no prediction: the choice stays.
    await settingOf(handlers, "model").set({
      actor: "deepseek-flash",
      backend: "deepseek-flash",
    });
    expect(applied.at(-1)).toMatchObject({ predictionModel: "gpt-6.1-terra" });
  });

  it("the dream pass's pick: saved, live, a model off its list refused, and a pick ends a stand-down (ADR 0088 amendment items 23, 28)", async () => {
    const { handlers, applied } = setup({}, { openai: "sk-oa" });
    const settings = join(userData.dir, ".herta", "settings.json");
    mkdirSync(join(userData.dir, ".herta"), { recursive: true });
    writeFileSync(
      settings,
      JSON.stringify({
        models: { dream: "gpt-6.2-sol" },
        dream: {
          enabled: true,
          stoodDown: {
            model: "gpt-6.2-sol",
            provider: "openai",
            failure: "refusal",
            at: "2026-12-03T00:00:00.000Z",
          },
        },
      }),
    );
    // Stood down: the pass runs on Pro, and the Dream pane says why.
    const model = settingOf(handlers, "model");
    expect(await model.get()).toMatchObject({ dream: "deepseek-v4-pro" });
    expect(await settingOf(handlers, "dream").get()).toMatchObject({
      enabled: true,
      provider: "deepseek",
      stoodDown: { provider: "openai", failure: "refusal" },
    });
    // Claude and Terra are not the dream role's.
    for (const dream of [
      "claude-opus-5-5",
      "gpt-6.1-terra",
      "deepseek-flash",
    ]) {
      await expect(
        model.set({
          actor: "deepseek-v4-pro",
          backend: "deepseek-flash",
          dream,
        }),
      ).rejects.toThrow();
    }
    expect(applied).toEqual([]);
    // Picking again ends the stand-down.
    await model.set({
      actor: "deepseek-v4-pro",
      backend: "deepseek-flash",
      dream: "gpt-6.2-sol",
    });
    expect(applied.at(-1)).toMatchObject({ dreamModel: "gpt-6.2-sol" });
    expect(await settingOf(handlers, "dream").get()).toEqual({
      enabled: true,
      cheaper: false,
      provider: "openai",
    });
    const read = (await model.get()) as {
      dream: string;
      catalog: { dream: Array<{ id: string; preferred: boolean }> };
    };
    expect(read.dream).toBe("gpt-6.2-sol");
    expect(read.catalog.dream.map((m) => m.id)).toEqual([
      "deepseek-v4-pro",
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-4-hydrogen",
    ]);
  });

  it("dream for less: saved, live from the next pass, read back — and the enable switch left as it was (ADR 0088 amendment item 30)", async () => {
    const { handlers, applied } = setup();
    const dream = settingOf(handlers, "dream");
    await dream.set({ enabled: true });
    expect(await dream.get()).toMatchObject({ enabled: true, cheaper: false });
    await dream.set({ cheaper: true });
    expect(applied).toEqual([{ dreamCheaper: true }]);
    expect(await dream.get()).toMatchObject({ enabled: true, cheaper: true });
    // A write of neither field changes nothing.
    await dream.set({ cheaper: "yes" });
    expect(applied).toHaveLength(1);
  });

  it("an off-list model is refused and nothing reaches the host", async () => {
    const { handlers, applied } = setup();
    await expect(
      settingOf(handlers, "model").set({
        actor: "gpt-9",
        backend: "deepseek-flash",
      }),
    ).rejects.toThrow();
    expect(applied).toEqual([]);
  });
});

describe("settings IPC — the other providers' keys (ADR 0088 §20)", () => {
  function setup(verdict: "valid" | "rejected" | "unreachable") {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const keys: Array<[string, string]> = [];
    const models: unknown[] = [];
    const checked: Array<[string, string]> = [];
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () =>
        ({
          setProviderKey: (p: string, k: string) => keys.push([p, k]),
          setModels: (m: unknown) => models.push(m),
        }) as never,
      workspaceRoot: () => userData.dir,
      // The store's keys only: whatever the test run's env holds must not
      // reach the handlers.
      providerKeys: () => storedProviderKeys(),
      validateKey: async (p, k) => {
        checked.push([p, k]);
        return verdict;
      },
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    });
    const call = (channel: string, ...args: unknown[]): Promise<unknown> => {
      const fn = handlers.get(channel);
      if (fn === undefined) throw new Error(`no handler for ${channel}`);
      return fn(null, ...args);
    };
    return { call, keys, models, checked };
  }

  afterEach(() => resetSecretsForTest());

  it("a checked key is stored, masked on the way back, and handed to the running app", async () => {
    const { call, keys, models, checked } = setup("valid");
    const r = (await call(
      CMD.setProviderKey,
      "anthropic",
      "  sk-ant-abcd ",
    )) as {
      ok: boolean;
      status: { set: boolean; hint: string };
      unverified: boolean;
    };
    expect(checked).toEqual([["anthropic", "sk-ant-abcd"]]);
    expect(r).toMatchObject({
      ok: true,
      unverified: false,
      status: { set: true, hint: "abcd" },
    });
    expect(JSON.stringify(r)).not.toContain("sk-ant");
    expect(keys).toEqual([["anthropic", "sk-ant-abcd"]]);
    expect(models).toHaveLength(1);
    expect(await call(CMD.getProviderKeyStatus, "anthropic")).toMatchObject({
      set: true,
      hint: "abcd",
    });
  });

  it("a rejected key is not stored and nothing reaches the app", async () => {
    const { call, keys } = setup("rejected");
    expect(await call(CMD.setProviderKey, "openai", "sk-wrong")).toEqual({
      ok: false,
      reason: "rejected",
    });
    expect(keys).toEqual([]);
    expect(await call(CMD.getProviderKeyStatus, "openai")).toMatchObject({
      set: false,
    });
  });

  it("a key with a character no key has is turned away unasked; one with characters nobody sees is cleaned and kept (2026-12-28)", async () => {
    const { call, keys, checked } = setup("unreachable");
    for (const [channel, ...args] of [
      [CMD.setProviderKey, "openai", "ｓｋ-wide-1234"],
      [CMD.setProviderKey, "openai", "sk-two words"],
      [CMD.setProviderKey, "openai", "\u200b"],
      [CMD.setDeepSeekKey, "sk–dash-1234"],
      [CMD.setMiniMaxKey, "ｓｋ-wide-1234"],
      [CMD.setMiniMaxPlanKey, "ｓｋ-wide-1234"],
    ] as const) {
      expect(await call(channel, ...args)).toEqual({
        ok: false,
        reason: "malformed",
      });
    }
    expect(checked).toEqual([]);
    expect(keys).toEqual([]);
    expect(
      await call(CMD.setProviderKey, "openai", "\u200bsk-ab\u200b12\ufeff"),
    ).toMatchObject({ ok: true, status: { set: true, hint: "ab12" } });
    expect(checked).toEqual([["openai", "sk-ab12"]]);
    expect(keys).toEqual([["openai", "sk-ab12"]]);
  });

  it("an unreachable check stores the key, flagged", async () => {
    const { call } = setup("unreachable");
    expect(
      await call(CMD.setProviderKey, "gemini", "g-key-9999"),
    ).toMatchObject({ ok: true, unverified: true });
  });

  it("clearing a key takes 板砖 off that provider at once", async () => {
    const { call, keys, models } = setup("valid");
    await call(CMD.setProviderKey, "anthropic", "sk-ant-abcd");
    const settings = join(userData.dir, ".herta", "settings.json");
    mkdirSync(join(userData.dir, ".herta"), { recursive: true });
    writeFileSync(
      settings,
      JSON.stringify({
        models: { actor: "deepseek-v4-pro", backend: "claude-opus-5-5" },
      }),
    );
    await call(CMD.clearProviderKey, "anthropic");
    expect(keys.at(-1)).toEqual(["anthropic", ""]);
    expect(models.at(-1)).toEqual({
      actorModel: "deepseek-v4-pro",
      backendModel: "deepseek-flash",
      predictionModel: "deepseek-v4-pro",
      dreamModel: "deepseek-v4-pro",
    });
    // The choice stays in the file for when the key comes back.
    expect(readFileSync(settings, "utf-8")).toContain("claude-opus-5-5");
  });

  it("DeepSeek's key, or a name that is no provider, is refused on these channels", async () => {
    const { call } = setup("valid");
    await expect(call(CMD.setProviderKey, "deepseek", "sk-1")).rejects.toThrow(
      /not a provider/,
    );
    await expect(call(CMD.getProviderKeyStatus, "minimax")).rejects.toThrow(
      /not a provider/,
    );
  });
});

describe("settings IPC — one keyed pair (owner 2026-11-23)", () => {
  function deps(handlers: Map<string, Handler>) {
    return {
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () => null,
      workspaceRoot: () => userData.dir,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local" as const,
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    };
  }

  it("the table has a row for every key and for nothing else", () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const rows = settingRows(deps(new Map()));
    expect(Object.keys(rows).sort()).toEqual([...SETTING_KEYS].sort());
  });

  it("a key that is not a setting is refused, read or write, and nothing is written", async () => {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    registerSettingsHandlers(deps(handlers));
    await expect(settingOf(handlers, "deepSeekKey").get()).rejects.toThrow(
      /not a setting/,
    );
    await expect(settingOf(handlers, "__proto__").set(true)).rejects.toThrow(
      /not a setting/,
    );
    await expect(
      handlers.get(CMD.getSetting)?.(null, { key: "theme" }),
    ).rejects.toThrow(/not a setting/);
    expect(existsSync(join(userData.dir, "settings.json"))).toBe(false);
  });

  it("a write is a user action; a read is the pane loading (dream review 2026-09-22, finding 12)", () => {
    // The session service counts a channel by its name.
    expect(CMD.setSetting.startsWith("settings:set")).toBe(true);
    expect(CMD.getSetting.startsWith("settings:set")).toBe(false);
  });
});

describe("settings IPC — a model the table does not list yet (ADR 0088 amendment 2026-12-04)", () => {
  type CheckCall = { model: string; key: string };
  function setup(
    keys: { anthropic?: string; openai?: string; gemini?: string } = {},
    answer: (model: string) => unknown = () => ({ ok: true }),
  ): {
    handlers: Map<string, Handler>;
    applied: unknown[];
    checks: CheckCall[];
    call: (channel: string, ...args: unknown[]) => Promise<unknown>;
  } {
    userData.dir = mkdtempSync(join(tmpdir(), "herta-settings-"));
    const handlers = new Map<string, Handler>();
    const applied: unknown[] = [];
    const checks: CheckCall[] = [];
    registerSettingsHandlers({
      handle: ((channel: string, fn: Handler) => {
        handlers.set(channel, fn);
      }) as never,
      hooks: {},
      host: () =>
        ({
          setModels: (m: unknown) => applied.push(m),
        }) as never,
      workspaceRoot: () => userData.dir,
      providerKeys: () => keys,
      deepseekKey: () => "sk-deepseek",
      deepseekBaseUrl: () => undefined,
      checkModel: (async (opts: CheckCall) => {
        checks.push({ model: opts.model, key: opts.key });
        return answer(opts.model);
      }) as never,
      voice: {
        synthesizer: null,
        voiceModel: null,
        minimaxVoice: null,
        engine: "local",
        realtimeEnabled: false,
        cleanVoice: false,
        spokenEnglish: false,
        minimaxFetch: (async () => new Response("")) as never,
        anyMiniMaxKey: () => false,
        minimaxRefusal: () => null,
        stopSpeech: () => {},
      },
    });
    const call = (channel: string, ...args: unknown[]): Promise<unknown> => {
      const fn = handlers.get(channel);
      if (fn === undefined) throw new Error(`no handler for ${channel}`);
      return fn(null, ...args);
    };
    return { handlers, applied, checks, call };
  }
  type Config = {
    actor: string;
    backend: string;
    dream: string;
    catalog: {
      herta: Array<{ id: string; label: string; typed?: true }>;
      banzhuan: Array<{ id: string; label: string; typed?: true }>;
      dream: Array<{ id: string }>;
      prefixes: Record<string, string>;
    };
  };

  it("a checked name is kept, offered to the roles its family may serve, and can be picked", async () => {
    const { handlers, checks, call, applied } = setup({ openai: "sk-openai" });
    const r = (await call(CMD.checkModel, "herta", "openai", "6.3 Sol")) as {
      ok: boolean;
      id: string;
      label: string;
      config: Config;
    };
    expect(r).toMatchObject({
      ok: true,
      id: "gpt-6.3-sol",
      label: "GPT-6.3 Sol",
    });
    expect(checks).toEqual([{ model: "gpt-6.3-sol", key: "sk-openai" }]);
    expect(r.config.catalog.prefixes.openai).toBe("gpt-");
    for (const role of ["herta", "banzhuan", "dream"] as const) {
      expect(
        r.config.catalog[role].find((m) => m.id === "gpt-6.3-sol"),
        role,
      ).toMatchObject({ typed: true });
    }
    const file = JSON.parse(
      readFileSync(join(userData.dir, ".herta", "settings.json"), "utf-8"),
    ) as { models: { typed: Array<{ id: string; checkedAt: string }> } };
    expect(file.models.typed.map((m) => m.id)).toEqual(["gpt-6.3-sol"]);
    await settingOf(handlers, "model").set({
      actor: "gpt-6.3-sol",
      backend: "deepseek-flash",
    });
    expect(applied.at(-1)).toMatchObject({ actorModel: "gpt-6.3-sol" });
    expect(((await settingOf(handlers, "model").get()) as Config).actor).toBe(
      "gpt-6.3-sol",
    );
  });

  it("a family the role may not run is refused before any call: Sonnet or Haiku for Herta, any Claude for the dream pass", async () => {
    const { checks, call } = setup({ anthropic: "sk-ant" });
    for (const [role, name] of [
      ["herta", "sonnet 6"],
      ["herta", "haiku 6"],
      ["dream", "opus 6"],
    ] as const) {
      expect(
        await call(CMD.checkModel, role, "anthropic", name),
        `${role} ${name}`,
      ).toMatchObject({ ok: false, reason: "not_for_role" });
    }
    expect(checks).toEqual([]);
    // Opus for her is checked.
    expect(
      await call(CMD.checkModel, "herta", "anthropic", "Opus 6"),
    ).toMatchObject({
      ok: true,
      id: "claude-opus-6",
      label: "Claude Opus 6",
    });
  });

  it("no key, a bad name, a name the table lists: no call; a listed name answers with its row", async () => {
    const { checks, call } = setup();
    expect(
      await call(CMD.checkModel, "banzhuan", "openai", "6.3 sol"),
    ).toMatchObject({
      ok: false,
      reason: "no_key",
    });
    expect(
      await call(CMD.checkModel, "banzhuan", "deepseek", "v5/pro"),
    ).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(
      await call(CMD.checkModel, "banzhuan", "deepseek", "gpt-6.3-sol"),
    ).toEqual({
      ok: false,
      reason: "wrong_provider",
    });
    expect(
      await call(CMD.checkModel, "banzhuan", "deepseek", "flash"),
    ).toMatchObject({
      ok: true,
      id: "deepseek-flash",
      label: "DeepSeek Flash",
    });
    expect(checks).toEqual([]);
  });

  it("a failed check keeps nothing and says why", async () => {
    const { call } = setup({ gemini: "k" }, () => ({
      ok: false,
      reason: "unknown_model",
      status: 404,
    }));
    expect(await call(CMD.checkModel, "banzhuan", "gemini", "5 neon")).toEqual({
      ok: false,
      reason: "unknown_model",
      id: "gemini-5-neon",
      status: 404,
    });
    expect(existsSync(join(userData.dir, ".herta", "settings.json"))).toBe(
      false,
    );
  });

  it("a DeepSeek name its completion mode turns away is kept for 板砖 only", async () => {
    const { checks, call } = setup({}, () => ({ ok: true, completion: false }));
    const r = (await call(CMD.checkModel, "herta", "deepseek", "V5 Pro")) as {
      ok: boolean;
      reason: string;
      config: Config;
    };
    expect(checks).toEqual([{ model: "deepseek-v5-pro", key: "sk-deepseek" }]);
    expect(r).toMatchObject({ ok: false, reason: "no_completion" });
    expect(r.config.catalog.herta.map((m) => m.id)).not.toContain(
      "deepseek-v5-pro",
    );
    expect(r.config.catalog.banzhuan.map((m) => m.id)).toContain(
      "deepseek-v5-pro",
    );
  });

  it("taking a typed model out sends a role that had it back to its default", async () => {
    const { handlers, call, applied } = setup({ openai: "sk-openai" });
    await call(CMD.checkModel, "banzhuan", "openai", "6.3 sol");
    await settingOf(handlers, "model").set({
      actor: "deepseek-v4-pro",
      backend: "gpt-6.3-sol",
    });
    const after = (await call(CMD.forgetModel, "gpt-6.3-sol")) as Config;
    expect(after.backend).toBe("deepseek-flash");
    expect(after.catalog.banzhuan.map((m) => m.id)).not.toContain(
      "gpt-6.3-sol",
    );
    expect(applied.at(-1)).toMatchObject({ backendModel: "deepseek-flash" });
  });

  it("a hand-written file cannot make a role run a family it may not, or a name nobody checked", async () => {
    const { handlers } = setup({ anthropic: "sk-ant", openai: "sk-openai" });
    mkdirSync(join(userData.dir, ".herta"), { recursive: true });
    writeFileSync(
      join(userData.dir, ".herta", "settings.json"),
      JSON.stringify({
        models: {
          actor: "claude-sonnet-6",
          backend: "gpt-9-unchecked",
          typed: [{ id: "claude-sonnet-6" }],
        },
      }),
    );
    const read = (await settingOf(handlers, "model").get()) as Config;
    expect(read.actor).toBe("deepseek-v4-pro");
    expect(read.backend).toBe("deepseek-flash");
    await expect(
      settingOf(handlers, "model").set({
        actor: "claude-sonnet-6",
        backend: "deepseek-flash",
      }),
    ).rejects.toThrow();
  });
});
