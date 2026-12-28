import {
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Electron is a path string under Node, so the real `app`/`safeStorage` are
// absent in tests. Mock them: `app.getPath` points at a per-test temp dir, and
// `safeStorage` does a reversible toy "encryption" so the round-trip is real.
const state = vi.hoisted(() => ({
  userData: "",
  encAvailable: true,
  backend: "gnome_libsecret",
  /** A keychain that refuses (a Mac's "Deny"): encryption rejects. */
  refuse: false,
  /** The OS rotated its key: a decrypt of the old form asks for a re-seal. */
  rotated: false,
  encrypts: 0,
}));
vi.mock("electron", () => ({
  app: { getPath: () => state.userData },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => state.encAvailable,
    getSelectedStorageBackend: () => state.backend,
    encryptStringAsync: async (s: string) => {
      state.encrypts += 1;
      if (state.refuse) throw new Error("User denied keychain access");
      return Buffer.from(`${state.rotated ? "enc2" : "enc"}:${s}`, "utf-8");
    },
    decryptStringAsync: async (b: Buffer) => {
      const text = b.toString("utf-8");
      return {
        result: text.replace(/^enc2?:/, ""),
        shouldReEncrypt: state.rotated && text.startsWith("enc:"),
      };
    },
  },
}));

/** Run `fn` as if on `platform` (the store reads process.platform). */
async function onPlatform<T>(
  platform: NodeJS.Platform,
  fn: () => Promise<T>,
): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", {
    value: platform,
    configurable: true,
  });
  try {
    return await fn();
  } finally {
    if (real !== undefined) Object.defineProperty(process, "platform", real);
  }
}

import {
  clearDeepSeekKey,
  clearMiniMaxKey,
  clearMiniMaxPlanKey,
  clearSecret,
  getDeepSeekKeyStatus,
  getMiniMaxKeyStatus,
  getMiniMaxPlanKeyStatus,
  getSecretStatus,
  loadSecrets,
  readDeepSeekKeyPlain,
  readMiniMaxKeyPlain,
  readMiniMaxPlanKeyPlain,
  readSecretPlain,
  resetSecretsForTest,
  setDeepSeekKey,
  setMiniMaxKey,
  setMiniMaxPlanKey,
  setSecret,
} from "./key-store.js";

/** What a new launch does: forget the cache and read the disk again. */
async function relaunch(): Promise<void> {
  resetSecretsForTest();
  await loadSecrets();
}

describe("key-store", () => {
  beforeEach(async () => {
    state.userData = mkdtempSync(join(tmpdir(), "herta-key-store-"));
    state.encAvailable = true;
    state.backend = "gnome_libsecret";
    state.refuse = false;
    state.rotated = false;
    state.encrypts = 0;
    await relaunch();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("round-trips: set → readPlain returns the key, status is masked (last4)", async () => {
    const r = await setDeepSeekKey("sk-abcd1234");
    expect(r.encrypted).toBe(true);
    expect(readDeepSeekKeyPlain()).toBe("sk-abcd1234");
    expect(await getDeepSeekKeyStatus()).toEqual({
      set: true,
      hint: "1234",
      encrypted: true,
    });
  });

  it("a key an earlier version stored with a zero-width space in it reads without (2026-12-28)", async () => {
    writeFileSync(
      join(state.userData, "openai-key.enc"),
      "enc:sk-ab\u200bcd1234\u200b",
    );
    await relaunch();
    expect(readSecretPlain("openai")).toBe("sk-abcd1234");
  });

  it("a key saved in one launch reads in the next, from the sealed file", async () => {
    await setDeepSeekKey("sk-abcd1234");
    expect(
      readFileSync(join(state.userData, "deepseek-key.enc"), "utf-8"),
    ).toBe("enc:sk-abcd1234");
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBe("sk-abcd1234");
    expect((await getDeepSeekKeyStatus()).encrypted).toBe(true);
  });

  it("nothing reads before the store is loaded; the status waits for the load", async () => {
    await setDeepSeekKey("sk-abcd1234");
    resetSecretsForTest();
    expect(readDeepSeekKeyPlain()).toBeNull();
    expect((await getDeepSeekKeyStatus()).hint).toBe("1234");
    expect(readDeepSeekKeyPlain()).toBe("sk-abcd1234");
  });

  it("trims the key on write", async () => {
    await setDeepSeekKey("  sk-spaced  ");
    expect(readDeepSeekKeyPlain()).toBe("sk-spaced");
  });

  it("reports no key before anything is stored", async () => {
    expect(readDeepSeekKeyPlain()).toBeNull();
    expect(await getDeepSeekKeyStatus()).toEqual({
      set: false,
      hint: null,
      encrypted: false,
    });
  });

  it("clear removes the key, in this launch and the next", async () => {
    await setDeepSeekKey("sk-tobecleared");
    await clearDeepSeekKey();
    expect(readDeepSeekKeyPlain()).toBeNull();
    expect((await getDeepSeekKeyStatus()).set).toBe(false);
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBeNull();
  });

  it("setting an empty key clears the store", async () => {
    await setDeepSeekKey("sk-first");
    const r = await setDeepSeekKey("   ");
    expect(r.encrypted).toBe(false);
    expect(readDeepSeekKeyPlain()).toBeNull();
  });

  it("falls back to plaintext when encryption is unavailable (flagged)", async () => {
    state.encAvailable = false;
    const r = await setDeepSeekKey("sk-plain1234");
    expect(r.encrypted).toBe(false);
    expect(readDeepSeekKeyPlain()).toBe("sk-plain1234");
    expect(await getDeepSeekKeyStatus()).toEqual({
      set: true,
      hint: "1234",
      encrypted: false,
    });
  });

  it("a fresh write does not leave a stale file from the other mode", async () => {
    state.encAvailable = false;
    await setDeepSeekKey("sk-plainfirst");
    // Encryption becomes available; the next write must clear the .txt fallback
    // so the next launch does not read the stale plaintext.
    state.encAvailable = true;
    await setDeepSeekKey("sk-enc-second99");
    expect(existsSync(join(state.userData, "deepseek-key.txt"))).toBe(false);
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBe("sk-enc-second99");
    expect((await getDeepSeekKeyStatus()).encrypted).toBe(true);
  });

  // ── A plaintext key moves to the encrypted store (Mac findings item 7) ──

  it("a key saved in plaintext while encryption was unavailable is sealed once it is available", async () => {
    state.encAvailable = false;
    await setDeepSeekKey("sk-denied-5555");
    expect(existsSync(join(state.userData, "deepseek-key.txt"))).toBe(true);
    // A later launch: the keychain works again.
    state.encAvailable = true;
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBe("sk-denied-5555");
    expect(existsSync(join(state.userData, "deepseek-key.txt"))).toBe(false);
    expect(existsSync(join(state.userData, "deepseek-key.enc"))).toBe(true);
    expect(await getDeepSeekKeyStatus()).toEqual({
      set: true,
      hint: "5555",
      encrypted: true,
    });
  });

  it("a keychain that refuses keeps the plaintext, and is asked once per launch", async () => {
    state.encAvailable = false;
    await setMiniMaxPlanKey("sk-cp-refused-4444");
    state.encAvailable = true;
    state.refuse = true;
    await relaunch();
    expect(readMiniMaxPlanKeyPlain()).toBe("sk-cp-refused-4444");
    await getMiniMaxPlanKeyStatus();
    expect(state.encrypts).toBe(1);
    expect(existsSync(join(state.userData, "minimax-plan-key.txt"))).toBe(true);
    expect((await getMiniMaxPlanKeyStatus()).encrypted).toBe(false);
  });

  // ── The OS rotated its key (safeStorage's async `shouldReEncrypt`) ──────

  it("a key the OS asks to re-seal is sealed again under the current key", async () => {
    await setDeepSeekKey("sk-rotate-6666");
    state.rotated = true;
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBe("sk-rotate-6666");
    expect(
      readFileSync(join(state.userData, "deepseek-key.enc"), "utf-8"),
    ).toBe("enc2:sk-rotate-6666");
  });

  it("a refused re-seal keeps the old ciphertext, which still reads", async () => {
    await setDeepSeekKey("sk-rotate-7777");
    state.rotated = true;
    state.refuse = true;
    await relaunch();
    expect(readDeepSeekKeyPlain()).toBe("sk-rotate-7777");
    expect(
      readFileSync(join(state.userData, "deepseek-key.enc"), "utf-8"),
    ).toBe("enc:sk-rotate-7777");
  });

  // ── Linux without a keyring (platform review 2026-09-23) ──────────────────

  it("Linux `basic_text` is not encryption, so its plaintext key stays where it is", async () => {
    state.backend = "basic_text";
    await onPlatform("linux", () => setMiniMaxKey("sk-mm-basic-3333"));
    await onPlatform("linux", relaunch);
    expect(readMiniMaxKeyPlain()).toBe("sk-mm-basic-3333");
    expect(existsSync(join(state.userData, "minimax-key.txt"))).toBe(true);
    expect(existsSync(join(state.userData, "minimax-key.enc"))).toBe(false);
  });

  it("Linux `basic_text` is not encryption: the key goes to the plaintext file and is reported unencrypted", async () => {
    state.backend = "basic_text"; // available, but a hard-coded password
    const r = await onPlatform("linux", () => setDeepSeekKey("sk-basic-9999"));
    expect(r.encrypted).toBe(false);
    expect(existsSync(join(state.userData, "deepseek-key.txt"))).toBe(true);
    expect(existsSync(join(state.userData, "deepseek-key.enc"))).toBe(false);
    expect(await getDeepSeekKeyStatus()).toEqual({
      set: true,
      hint: "9999",
      encrypted: false,
    });
  });

  it("a key saved as `.enc` under `basic_text` before the fix still reads — but is not called encrypted", async () => {
    // Written by the old store: libsecret-less Linux, `.enc` via basic_text.
    writeFileSync(
      join(state.userData, "deepseek-key.enc"),
      Buffer.from("enc:sk-legacy-7777", "utf-8"),
    );
    state.backend = "basic_text";
    await onPlatform("linux", relaunch);
    expect(readDeepSeekKeyPlain()).toBe("sk-legacy-7777");
    expect((await getDeepSeekKeyStatus()).encrypted).toBe(false);
  });

  it("a real Linux keyring still encrypts", async () => {
    state.backend = "gnome_libsecret";
    const r = await onPlatform("linux", () =>
      setDeepSeekKey("sk-keyring-5555"),
    );
    expect(r.encrypted).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "the plaintext fallback is owner-only (0600), even over an existing 0644 file",
    async () => {
      state.encAvailable = false;
      const txt = join(state.userData, "deepseek-key.txt");
      writeFileSync(txt, "old", { mode: 0o644 });
      await setDeepSeekKey("sk-private-4444");
      expect(statSync(txt).mode & 0o777).toBe(0o600);
    },
  );

  // ── the MiniMax key (ADR 0062) ────────────────────────────────────────────

  it("the MiniMax key has its own store: setting one never touches the other", async () => {
    await setDeepSeekKey("sk-deepseek-1111");
    const r = await setMiniMaxKey("sk-api-minimax-2222");
    expect(r.encrypted).toBe(true);
    expect(readMiniMaxKeyPlain()).toBe("sk-api-minimax-2222");
    expect(await getMiniMaxKeyStatus()).toEqual({
      set: true,
      hint: "2222",
      encrypted: true,
    });
    expect(readDeepSeekKeyPlain()).toBe("sk-deepseek-1111");
    await clearMiniMaxKey();
    expect(readMiniMaxKeyPlain()).toBeNull();
    expect((await getMiniMaxKeyStatus()).set).toBe(false);
    expect(readDeepSeekKeyPlain()).toBe("sk-deepseek-1111");
  });

  it("the MiniMax token-plan key is a third store beside the pay-as-you-go one (ADR 0062 §1.8)", async () => {
    await setMiniMaxKey("sk-api-minimax-2222");
    const r = await setMiniMaxPlanKey("sk-cp-plan-3333");
    expect(r.encrypted).toBe(true);
    expect(readMiniMaxPlanKeyPlain()).toBe("sk-cp-plan-3333");
    expect(await getMiniMaxPlanKeyStatus()).toEqual({
      set: true,
      hint: "3333",
      encrypted: true,
    });
    expect(readMiniMaxKeyPlain()).toBe("sk-api-minimax-2222");
    await clearMiniMaxPlanKey();
    expect(readMiniMaxPlanKeyPlain()).toBeNull();
    expect(readMiniMaxKeyPlain()).toBe("sk-api-minimax-2222");
  });

  // ── the other providers' keys (ADR 0088 §20) ──────────────────────────────

  it("Claude, GPT and Gemini each have a sealed file of their own", async () => {
    await setDeepSeekKey("sk-deepseek-1111");
    await setSecret("anthropic", "sk-ant-2222");
    await setSecret("openai", "sk-openai-3333");
    await setSecret("gemini", "AIza.gemini-4444");
    for (const [name, file] of [
      ["anthropic", "anthropic-key.enc"],
      ["openai", "openai-key.enc"],
      ["gemini", "gemini-key.enc"],
    ] as const) {
      expect(existsSync(join(state.userData, file))).toBe(true);
      expect((await getSecretStatus(name)).set).toBe(true);
    }
    await relaunch();
    expect(readSecretPlain("anthropic")).toBe("sk-ant-2222");
    expect(readSecretPlain("openai")).toBe("sk-openai-3333");
    expect(readSecretPlain("gemini")).toBe("AIza.gemini-4444");
    await clearSecret("openai");
    expect(readSecretPlain("openai")).toBeNull();
    expect(readSecretPlain("anthropic")).toBe("sk-ant-2222");
    expect(readDeepSeekKeyPlain()).toBe("sk-deepseek-1111");
  });
});
