import { describe, expect, it } from "vitest";
import { cleanKey, isSendableKey, sendableKey } from "./key-text.js";

describe("a key as it was typed or pasted (ADR 0088 amendment 2026-12-28)", () => {
  it("loses what nobody sees in it, wherever that sits, and nothing else", () => {
    // A zero-width space, a byte-order mark, a direction mark, a soft hyphen.
    expect(cleanKey("\u200bsk-ab\u200bcd\ufeff")).toBe("sk-abcd");
    expect(cleanKey(" \u202ask-ab\u00adcd\u202c\n")).toBe("sk-abcd");
    expect(cleanKey("sk-ant-a_b.C9")).toBe("sk-ant-a_b.C9");
    // What can be seen is the owner's to correct.
    expect(cleanKey("sk-ab cd")).toBe("sk-ab cd");
    expect(cleanKey("ｓｋ-ab")).toBe("ｓｋ-ab");
  });

  it("can be sent only as printable ASCII without a space", () => {
    expect(isSendableKey("sk-ant-a_b.C9")).toBe(true);
    for (const bad of ["", "sk-ab cd", "ｓｋ-ab", "sk–ab", "sk-é", "a\nb"]) {
      expect(isSendableKey(bad)).toBe(false);
    }
  });

  it("one that cannot be sent throws without its text in the message; no key at all is the caller's to name", () => {
    expect(sendableKey("sk-abcd")).toBe("sk-abcd");
    expect(sendableKey("")).toBe("");
    let thrown: unknown;
    try {
      sendableKey("ｓｋ-secret");
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({ code: "unusable-key", retryable: false });
    expect(String(thrown)).not.toContain("secret");
  });
});
