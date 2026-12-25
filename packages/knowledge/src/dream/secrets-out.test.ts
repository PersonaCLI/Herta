import type { TerminalRecordBlock } from "@herta/core";
import { describe, expect, it } from "vitest";
import { withoutSecrets } from "./secrets-out.js";
import type { Episode } from "./types.js";

/** Stands in for the tools' redactor, which this package cannot import. */
const redact = (text: string): string =>
  text.replace(/\bsk-[a-z0-9]{8,}/g, "[REDACTED:api_key]");

const episode = (blocks: readonly TerminalRecordBlock[]): Episode => ({
  sessionId: "s1",
  episodeHash: "h1",
  blocks,
  startIndex: 0,
  endIndex: blocks.length,
  settled: true,
});

const said = (text: string, lang: "zh" | "en" = "zh"): string => {
  const [b] = withoutSecrets(
    episode([{ kind: "user", text }]),
    redact,
    lang,
  ).blocks;
  return b?.kind === "user" ? b.text : "";
};

describe("a dream is told no key and no password (ADR 0036 amendment 2026-12-25)", () => {
  it("an ellipsis stands in a key's place, in the pass's language", () => {
    expect(said("我的 key 是 sk-abcdefgh1234，帮我配一下")).toBe(
      "我的 key 是 ……，帮我配一下",
    );
    expect(said("my key is sk-abcdefgh1234, set it up", "en")).toBe(
      "my key is …, set it up",
    );
  });

  it("so does a password told in a sentence, which no format gives away", () => {
    expect(said("数据库密码是 Tr0ub4dor&3，别告诉别人")).toBe(
      "数据库密码是 ……，别告诉别人",
    );
    expect(said("密码：hunter2hunter2")).toBe("密码：……");
    expect(said("The password is hunter2hunter2 ok?", "en")).toBe(
      "The password is … ok?",
    );
  });

  it("talk about passwords stays as it was said", () => {
    for (const text of [
      "密码是什么？",
      "密码为空的时候会报错",
      "the password is required here",
      "口令：下次再说",
      "提交 8dc0e70d2f1c 之后就坏了",
    ])
      expect(said(text)).toBe(text);
  });

  it("a long line without a blank is read in one go", () => {
    const line = "password:".repeat(60_000);
    expect(said(line)).toBe(line);
    // A long password goes whole.
    expect(said(`password: a1${"x".repeat(400)} 就这样`)).toBe(
      "password: …… 就这样",
    );
  });

  it("her own words too, her correction with them; 板砖's rows as they are", () => {
    const row: TerminalRecordBlock = {
      kind: "system",
      role: "system",
      label: "→ 系统",
      body: "Running echo sk-abcdefgh1234",
    } as unknown as TerminalRecordBlock;
    const ep = episode([
      {
        kind: "herta",
        surface: "speech",
        text: "sk-abcdefgh1234 就这么贴出来？",
        selfCorrection: "不该复述 sk-abcdefgh1234",
      },
      { kind: "herta", surface: "thought", text: "又一个 sk-abcdefgh1234。" },
      row,
    ]);
    const out = withoutSecrets(ep, redact, "zh");
    expect(out.blocks[0]).toMatchObject({
      text: "…… 就这么贴出来？",
      selfCorrection: "不该复述 ……",
    });
    expect(out.blocks[1]).toMatchObject({ text: "又一个 ……。" });
    expect(out.blocks[1]).not.toHaveProperty("selfCorrection");
    expect(out.blocks[2]).toBe(row);
    // What identifies the episode is the record's own.
    expect(out).toMatchObject({ sessionId: "s1", episodeHash: "h1" });
    // …and the record's blocks are not touched.
    expect(ep.blocks[0]).toMatchObject({
      text: "sk-abcdefgh1234 就这么贴出来？",
    });
  });
});
