import { existsSync } from "node:fs";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanKey } from "@herta/providers";
import { app, safeStorage } from "electron";

/**
 * Secure, main-process-only store for API keys, over Electron `safeStorage`
 * (OS keychain — Keychain on macOS, libsecret on Linux, DPAPI on Windows).
 * The raw key NEVER crosses IPC: the renderer only ever sees the masked
 * status (`set` + last-4 `hint`). See the 2026-06-24-deepseek-key design.
 *
 * Each secret lives in its own pair of files under `app.getPath("userData")`:
 *  - `deepseek-key.enc` / `deepseek-key.txt` — the DeepSeek API key;
 *  - `minimax-key.enc` / `minimax-key.txt` — the MiniMax pay-as-you-go key
 *    for the cloud voice (ADR 0062, 2026-09-08): clones her voice, and
 *    speaks when no plan key is set;
 *  - `minimax-plan-key.enc` / `.txt` — the MiniMax token-plan (`sk-cp-…`)
 *    key (ADR 0062 §1.8): speaks under the plan; cannot clone;
 *  - `anthropic-key`, `openai-key`, `gemini-key` — the keys for Claude, GPT
 *    and Gemini (ADR 0088 §20): 板砖's for now, Herta's and the prediction's
 *    from the ADR's later steps.
 * `.enc` is the `safeStorage`-encrypted form (preferred); `.txt` the
 * plaintext fallback when encryption is unavailable — or, on Linux, only
 * nominal (`basic_text`, see `encryptionProtects`). The fallback is
 * owner-only (0600) and flagged `encrypted: false` so the UI can warn, and
 * moves to `.enc` once encryption is available (`sealPlaintext`).
 *
 * The store uses `safeStorage`'s async calls (ADR 0088 §20: the sync ones are
 * deprecated in Electron 45 and gone in 46). Every key is decrypted ONCE, by
 * `loadSecrets()` — awaited before anything reads one — into an in-memory
 * cache; `readSecretPlain` answers from it, so the getters the sessions and
 * the synthesizers hold stay synchronous. A write or a clear changes the
 * files and the cache together.
 *
 * All reads are best-effort: a missing / corrupt / undecryptable store resolves
 * to `null` rather than throwing — a bad store must never wedge the app.
 */
export type SecretName =
  | "deepseek"
  | "minimax"
  | "minimax-plan"
  | "anthropic"
  | "openai"
  | "gemini";

const SECRET_NAMES: readonly SecretName[] = [
  "deepseek",
  "minimax",
  "minimax-plan",
  "anthropic",
  "openai",
  "gemini",
];

function encPath(name: SecretName): string {
  return join(app.getPath("userData"), `${name}-key.enc`);
}

function txtPath(name: SecretName): string {
  return join(app.getPath("userData"), `${name}-key.txt`);
}

/** Delete a store file. Best-effort: a missing or locked file is success —
 *  a stale sibling is shadowed by read order anyway; never fail a key save. */
async function rmIfExists(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch {
    /* best effort */
  }
}

async function encryptionAvailable(): Promise<boolean> {
  try {
    return await safeStorage.isAsyncEncryptionAvailable();
  } catch {
    return false;
  }
}

/**
 * Whether `safeStorage` really protects a secret on this machine.
 *
 * On Linux without a keyring — a tiling window manager, a minimal distro, no
 * gnome-keyring / KWallet running — Electron picks its `basic_text` backend,
 * which "encrypts" with a password hard-coded into Chromium. The ciphertext
 * is then no protection at all, yet the store used to write it as `.enc` and
 * report `encrypted: true`, and Settings told the user the key was stored
 * encrypted (platform review 2026-09-23). That backend now counts as NOT
 * encrypted: the key goes to the owner-only plaintext file and the UI says so.
 */
async function encryptionProtects(): Promise<boolean> {
  if (!(await encryptionAvailable())) return false;
  if (process.platform === "linux") {
    try {
      return safeStorage.getSelectedStorageBackend() !== "basic_text";
    } catch {
      return false;
    }
  }
  return true;
}

/** Owner-only on POSIX (the default 0644 let any local account read a
 *  plaintext key); `mode` only applies when the file is CREATED, so an
 *  existing file is tightened too. Best-effort: Windows ignores POSIX modes,
 *  and a failed chmod must not fail the save. */
async function writeOwnerOnly(
  path: string,
  data: string | Buffer,
): Promise<void> {
  await writeFile(
    path,
    data,
    typeof data === "string"
      ? { encoding: "utf-8", mode: 0o600 }
      : { mode: 0o600 },
  );
  try {
    await chmod(path, 0o600);
  } catch {
    /* best effort */
  }
}

export interface KeyStatus {
  /** Whether a non-empty key is stored. */
  readonly set: boolean;
  /** Last 4 characters of the key, for the "Connected · …last4" UI. Null when
   *  unset. The full key is never sent to the renderer. */
  readonly hint: string | null;
  /** False when the key is stored as plaintext (encryption unavailable). */
  readonly encrypted: boolean;
}

/** The DeepSeek status's historical name; the same shape serves every key. */
export type DeepSeekKeyStatus = KeyStatus;

/** What the cache holds per secret: the key (null = none) and whether it
 *  sits in the encrypted store on a backend that protects it. */
interface Entry {
  readonly key: string | null;
  readonly encrypted: boolean;
}

const NONE: Entry = { key: null, encrypted: false };
const cache = new Map<SecretName, Entry>();
let loading: Promise<void> | null = null;

/** Keys whose move into the encrypted store failed this run: tried once per
 *  launch, so a keychain that keeps refusing is not asked again. */
const sealRefused = new Set<SecretName>();

/**
 * Decrypt every stored key into the cache. Memoized: the first call does the
 * work, every later one awaits it. Main awaits it before the voice stack and
 * the session host start; the Settings handlers await it before they answer.
 * Never rejects.
 */
export function loadSecrets(): Promise<void> {
  loading ??= (async () => {
    for (const name of SECRET_NAMES) {
      cache.set(name, await readFromDisk(name));
    }
  })();
  return loading;
}

/** Test seam: forget the cache, so the next `loadSecrets` reads the disk —
 *  what a new launch does. */
export function resetSecretsForTest(): void {
  cache.clear();
  loading = null;
  sealRefused.clear();
}

async function readFromDisk(name: SecretName): Promise<Entry> {
  try {
    if (existsSync(encPath(name)) && (await encryptionAvailable())) {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
        await readFile(encPath(name)),
      );
      const key = cleanKey(result);
      if (key.length === 0) return NONE;
      // Sealed under a key the OS has since rotated, or a weaker one: seal it
      // again under the current one. A refusal keeps the old ciphertext,
      // which still decrypts.
      if (shouldReEncrypt) await reseal(name, key);
      // A `.enc` written under `basic_text` still DECRYPTS (a key saved
      // before 2026-09-23 keeps working) — but it is not reported as
      // encrypted, because it is not.
      return { key, encrypted: await encryptionProtects() };
    }
  } catch {
    // Corrupt/undecryptable .enc — fall through to the plaintext fallback.
  }
  try {
    if (existsSync(txtPath(name))) {
      const key = cleanKey(await readFile(txtPath(name), "utf-8"));
      if (key.length === 0) return NONE;
      return { key, encrypted: await sealPlaintext(name, key) };
    }
  } catch {
    // Unreadable .txt — treat as no key.
  }
  return NONE;
}

/** Seal `key`, and check the ciphertext reads back as the same key. */
async function sealChecked(key: string): Promise<Buffer> {
  const sealed = await safeStorage.encryptStringAsync(key);
  const back = await safeStorage.decryptStringAsync(sealed);
  if (back.result.trim() !== key) {
    throw new Error("the sealed key does not read back");
  }
  return sealed;
}

async function reseal(name: SecretName, key: string): Promise<void> {
  if (!(await encryptionProtects())) return;
  try {
    await writeOwnerOnly(encPath(name), await sealChecked(key));
  } catch {
    /* the old ciphertext stays, and still decrypts */
  }
}

/**
 * A key saved in plaintext because encryption was unavailable THEN moves to
 * the encrypted store once it is available. It stayed `.txt` for good: one
 * Keychain "Deny" on a Mac — or a Linux keyring still locked when the key was
 * saved — left it readable by every process of this user from then on, and
 * Settings warned with no way out but typing the key again (Mac findings
 * 2026-10-24, item 7). The ciphertext must decrypt to the same key before
 * the plaintext goes. Best-effort: a refusal keeps the `.txt`. Resolves to
 * whether the key is now sealed.
 */
async function sealPlaintext(name: SecretName, key: string): Promise<boolean> {
  if (sealRefused.has(name) || !(await encryptionProtects())) return false;
  try {
    await writeOwnerOnly(encPath(name), await sealChecked(key));
    await rmIfExists(txtPath(name));
    return true;
  } catch {
    sealRefused.add(name);
    return false;
  }
}

/** Persist `key` (cleaned, `cleanKey`). Encrypts via safeStorage when available,
 *  else writes a plaintext fallback. Clears the other file afterwards so the two never
 *  coexist and shadow each other. An empty/whitespace key clears the store
 *  instead. */
export async function setSecret(
  name: SecretName,
  key: string,
): Promise<{ encrypted: boolean }> {
  await loadSecrets();
  const trimmed = cleanKey(key);
  if (trimmed.length === 0) {
    await clearSecret(name);
    return { encrypted: false };
  }
  // Write the NEW key before clearing the old one (audit BL7). The old order
  // deleted both files first, so a failed write left the user with no stored
  // key at all — they had typed a valid key, seen an error, and lost the one
  // they already had. The running session was unaffected (the throw precedes
  // host.setDeepSeekKey), which is exactly what made the loss easy to miss
  // until the next launch.
  if (await encryptionProtects()) {
    await writeOwnerOnly(
      encPath(name),
      await safeStorage.encryptStringAsync(trimmed),
    );
    await rmIfExists(txtPath(name));
    cache.set(name, { key: trimmed, encrypted: true });
    return { encrypted: true };
  }
  await writeOwnerOnly(txtPath(name), trimmed);
  await rmIfExists(encPath(name));
  cache.set(name, { key: trimmed, encrypted: false });
  return { encrypted: false };
}

/** The stored key in plaintext, or null when none is set / readable — from
 *  the cache `loadSecrets` filled (null before it has). Main-process only —
 *  used by `buildConfig` and the synthesizers, never sent to the renderer. */
export function readSecretPlain(name: SecretName): string | null {
  return (cache.get(name) ?? NONE).key;
}

/** Masked status for the renderer. The raw key never leaves the main process. */
export async function getSecretStatus(name: SecretName): Promise<KeyStatus> {
  await loadSecrets();
  const { key, encrypted } = cache.get(name) ?? NONE;
  if (key === null) return { set: false, hint: null, encrypted: false };
  // Last 4 only — never echo a whole (short) key back across IPC.
  const hint = key.length >= 4 ? key.slice(-4) : null;
  return { set: true, hint, encrypted };
}

/** Delete the stored key (both files). */
export async function clearSecret(name: SecretName): Promise<void> {
  await loadSecrets();
  await rmIfExists(encPath(name));
  await rmIfExists(txtPath(name));
  cache.set(name, NONE);
}

// ── the DeepSeek key, under its historical names ─────────────────────────────

export function setDeepSeekKey(key: string): Promise<{ encrypted: boolean }> {
  return setSecret("deepseek", key);
}
export function readDeepSeekKeyPlain(): string | null {
  return readSecretPlain("deepseek");
}
export function getDeepSeekKeyStatus(): Promise<DeepSeekKeyStatus> {
  return getSecretStatus("deepseek");
}
export function clearDeepSeekKey(): Promise<void> {
  return clearSecret("deepseek");
}

// ── the MiniMax key (ADR 0062) ───────────────────────────────────────────────

export function setMiniMaxKey(key: string): Promise<{ encrypted: boolean }> {
  return setSecret("minimax", key);
}
export function readMiniMaxKeyPlain(): string | null {
  return readSecretPlain("minimax");
}
export function getMiniMaxKeyStatus(): Promise<KeyStatus> {
  return getSecretStatus("minimax");
}
export function clearMiniMaxKey(): Promise<void> {
  return clearSecret("minimax");
}

// ── the MiniMax token-plan key (ADR 0062 §1.8) ──────────────────────────────

export function setMiniMaxPlanKey(
  key: string,
): Promise<{ encrypted: boolean }> {
  return setSecret("minimax-plan", key);
}
export function readMiniMaxPlanKeyPlain(): string | null {
  return readSecretPlain("minimax-plan");
}
export function getMiniMaxPlanKeyStatus(): Promise<KeyStatus> {
  return getSecretStatus("minimax-plan");
}
export function clearMiniMaxPlanKey(): Promise<void> {
  return clearSecret("minimax-plan");
}
