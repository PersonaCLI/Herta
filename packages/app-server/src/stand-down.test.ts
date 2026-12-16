import { describe, expect, it } from "vitest";
import {
  notedRoles,
  ProviderStandDown,
  providerFailureOf,
  standDownNote,
} from "./stand-down.js";

const refusal = Object.assign(new Error("the model declined this request"), {
  code: "refusal",
});
const suspended = Object.assign(
  new Error(
    '403 {"type":"error","error":{"type":"permission_error","message":"model_access_suspended"}}',
  ),
  { code: "http", status: 403 },
);

describe("refusals and stand-down (ADR 0088 §18, §19)", () => {
  it("reads a refusal and a suspension, through a wrapping error's cause", () => {
    expect(providerFailureOf(refusal)).toBe("refusal");
    expect(providerFailureOf({ kind: "provider_failed", cause: refusal })).toBe(
      "refusal",
    );
    expect(providerFailureOf(suspended)).toBe("suspended");
    // A 403 that is not a suspension (a bad key) is not counted.
    expect(
      providerFailureOf(
        Object.assign(new Error("403 forbidden"), { status: 403 }),
      ),
    ).toBeNull();
    expect(providerFailureOf(new Error("network"))).toBeNull();
  });

  it("two refusals in a row stand a role down; an answer between them breaks the row", () => {
    const sd = new ProviderStandDown();
    expect(sd.failed("herta", "anthropic", "refusal")).toEqual([]);
    sd.answered("herta", "anthropic");
    expect(sd.failed("herta", "anthropic", "refusal")).toEqual([]);
    expect(sd.isDown("herta", "anthropic")).toBe(false);
    expect(sd.failed("herta", "anthropic", "refusal")).toEqual(["herta"]);
    expect(sd.modelFor("herta", "claude-opus-5-5")).toBe("deepseek-v4-pro");
    // Only that role, only that provider.
    expect(sd.modelFor("banzhuan", "claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(sd.modelFor("herta", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
  });

  it("three in a session stand it down, rows or not", () => {
    const sd = new ProviderStandDown();
    for (let i = 0; i < 2; i += 1) {
      expect(sd.failed("banzhuan", "openai", "refusal")).toEqual([]);
      sd.answered("banzhuan", "openai");
    }
    expect(sd.failed("banzhuan", "openai", "refusal")).toEqual(["banzhuan"]);
    expect(sd.modelFor("banzhuan", "gpt-6.2-sol")).toBe("deepseek-flash");
  });

  it("a suspension stands every role on that provider down at once", () => {
    const sd = new ProviderStandDown();
    expect(sd.failed("banzhuan", "anthropic", "suspended")).toEqual([
      "herta",
      "prediction",
      "banzhuan",
    ]);
    expect(sd.isDown("herta", "anthropic")).toBe(true);
    expect(sd.failed("herta", "anthropic", "suspended")).toEqual([]);
  });

  it("the prediction stands down like a role, to DeepSeek Pro, and no note names it (D7)", () => {
    const sd = new ProviderStandDown();
    expect(sd.failed("prediction", "openai", "refusal")).toEqual([]);
    expect(sd.failed("prediction", "openai", "refusal")).toEqual([
      "prediction",
    ]);
    expect(sd.modelFor("prediction", "gpt-6.2-sol")).toBe("deepseek-v4-pro");
    expect(sd.modelFor("herta", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(notedRoles(["herta", "prediction", "banzhuan"])).toEqual([
      "herta",
      "banzhuan",
    ]);
    expect(notedRoles(["prediction"])).toEqual([]);
  });

  it("DeepSeek is never stood down", () => {
    const sd = new ProviderStandDown();
    sd.failed("herta", "deepseek", "refusal");
    sd.failed("herta", "deepseek", "refusal");
    expect(sd.isDown("herta", "deepseek")).toBe(false);
  });

  it("the notes name the provider and what happens next, in the session's language", () => {
    expect(
      standDownNote("zh", {
        kind: "refused",
        role: "herta",
        provider: "anthropic",
      }),
    ).toBe("Claude 拒绝了本次请求，本轮没有回复。");
    expect(
      standDownNote("en", {
        kind: "stood-down",
        roles: ["herta", "banzhuan"],
        provider: "anthropic",
        suspended: true,
      }),
    ).toMatch(
      /^Claude has suspended .* the conversation and 板砖 run on DeepSeek/,
    );
    expect(
      standDownNote("zh", {
        kind: "stood-down",
        roles: ["herta", "banzhuan"],
        provider: "openai",
        suspended: false,
      }),
    ).toBe("GPT 多次拒绝请求。本次会话中，对话与板砖将改用 DeepSeek。");
  });
});
