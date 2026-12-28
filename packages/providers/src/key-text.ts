import { ProviderError } from "./errors.js";

/**
 * A key as its owner meant it (ADR 0088 amendment 2026-12-28): without the
 * characters nobody sees, which a chat app or a web page puts into what is
 * copied from it (a zero-width space, a direction mark), and trimmed.
 * `trim()` alone leaves them in.
 */
export function cleanKey(raw: string): string {
  return raw.replace(/\p{Cf}/gu, "").trim();
}

/**
 * Whether a key can ride in a request's header: printable ASCII, no space.
 * Any other character, such as a full-width letter from an input method,
 * means the key was typed or copied wrong, and no provider has to be asked.
 */
export function isSendableKey(key: string): boolean {
  return /^[\x21-\x7e]+$/.test(key);
}

/**
 * The key, where it can be sent. `Headers` throws a TypeError of its own on
 * one that cannot, and every message then failed as a lost connection. An
 * empty key passes: what it means is the caller's to say.
 */
export function sendableKey(key: string): string {
  if (key.length > 0 && !isSendableKey(key)) {
    throw new ProviderError({
      code: "unusable-key",
      retryable: false,
      message:
        "the API key holds a character no key has (a space, or a full-width letter); set it again",
    });
  }
  return key;
}
