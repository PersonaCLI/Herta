import { describe, expect, it } from "vitest";
import { LiveOutput } from "./live-output.js";

function collect(): { out: string[]; live: LiveOutput } {
  const out: string[] = [];
  return { out, live: new LiveOutput((t) => out.push(t)) };
}

describe("LiveOutput (ADR 0073)", () => {
  it("hands on whole lines as they complete, a batch per push; the last partial line on flush", () => {
    const { out, live } = collect();
    live.push("a\nb");
    live.push("c\r\nd\n");
    live.push("e");
    live.flush();
    live.flush();
    expect(out).toEqual(["a\n", "bc\nd\n", "e"]);
  });

  it("redacts as the stored output is redacted — a token split across two chunks is caught whole", () => {
    const { out, live } = collect();
    live.push("export OPENAI_API_KEY=sk-abcdef");
    live.push("ghijklmnopqrstuv\nnext\n");
    expect(out.join("")).toBe(
      "export OPENAI_API_KEY=[REDACTED:env_secret]\nnext\n",
    );
  });

  it("a private key block becomes one marker, however many lines and chunks it spans", () => {
    const { out, live } = collect();
    live.push("before\n-----BEGIN RSA PRIVATE KEY-----\nMIIE");
    live.push("xyz\nabc\n-----END RSA PRIVATE KEY-----\nafter\n");
    expect(out.join("")).toBe("before\n[REDACTED:private_key]\nafter\n");
  });

  it("a PuTTY key's lines become one marker, and a .netrc's password is masked on a line of its own (review 2026-12-24)", () => {
    const { out, live } = collect();
    live.push("Private-Lines: 2\r\nAAABAQCtW3pV\r\nAAABAQ");
    live.push("CtW3pW\r\nPrivate-MAC: ab\r\n");
    live.push("machine github.com\nlogin bob\npassword s3cretPass42\n");
    live.push("machine other login bob password an0therPass\n");
    expect(out.join("")).toBe(
      [
        "Private-Lines: 2",
        "[REDACTED:private_key]",
        "Private-MAC: ab",
        "machine github.com",
        "login bob",
        "password [REDACTED:password]",
        "machine other login bob password [REDACTED:password]",
        "",
      ].join("\n"),
    );
  });

  it("a key in base64 becomes one marker, folded over lines or cut by a chunk (2026-12-25)", () => {
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7".repeat(
      120,
    );
    const key = Buffer.from(
      `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
    ).toString("base64");
    const folded = (key.match(/.{1,76}/g) ?? []).join("\n");
    for (const text of [`a\n${key}\nb\n`, `a\n${folded}\nb\n`])
      for (const size of [7, 1000, 4096, 5000, 100_000]) {
        const { out, live } = collect();
        for (let at = 0; at < text.length; at += size)
          live.push(text.slice(at, at + size));
        live.flush();
        expect(out.join(""), `${size}`).toBe("a\n[REDACTED:private_key]\nb\n");
      }
  });

  it("behind a certificate too, and a word after it is no part of it (2026-12-25)", () => {
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7";
    const block = (what: string, times: number): string =>
      `-----BEGIN ${what}-----\n${`${body}\n`.repeat(times)}-----END ${what}-----\n`;
    // The certificate alone is longer than a line waits for.
    const bundle = Buffer.from(
      block("CERTIFICATE", 90) + block("PRIVATE KEY", 30),
    ).toString("base64");
    const folded = (bundle.match(/.{1,76}/g) ?? []).join("\n");
    for (const text of [
      `a\n${bundle}\ndone\n`,
      `a\n${folded}\ndone\n`,
      `a\n{"cert":"${bundle}","n":1}\ndone\n`,
    ])
      for (const size of [7, 1000, 4096, 5000, 100_000]) {
        const { out, live } = collect();
        for (let at = 0; at < text.length; at += size)
          live.push(text.slice(at, at + size));
        live.flush();
        const [front = "", ...behind] = out
          .join("")
          .split("[REDACTED:private_key]");
        expect(behind, `${size}`).toEqual([
          text.includes("{") ? `","n":1}\ndone\n` : "\ndone\n",
        ]);
        // What it shows of it is the front, up to where the key begins.
        expect(text.startsWith(front), `${size}`).toBe(true);
        const shown = front.replace(/^a\n(?:\{"cert":")?/, "");
        const read = Buffer.from(shown, "base64").toString("latin1");
        expect(read, `${size}`).not.toContain("PRIVATE KEY");
      }
  });

  it("reads a line that keeps starting one in linear time", () => {
    const { live } = collect();
    const started = performance.now();
    live.push(`${`LS0tLS1CRUdJTi${"A".repeat(20)}/`.repeat(10_000)},\n`);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("a very long line with no newline goes out as it stands rather than waiting forever", () => {
    const { out, live } = collect();
    live.push("x".repeat(5_000));
    expect(out.join("")).toBe("x".repeat(5_000));
  });
});
