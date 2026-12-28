import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { en } from "../../i18n/messages/en.js";
import { zh } from "../../i18n/messages/zh.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { TurnFailedRow, turnFailedMessageKey } from "./TurnFailedRow.js";

const CAUSES = [
  "no-key",
  "key-rejected",
  "key-unusable",
  "no-balance",
  "limit-reached",
  "rate-limited",
  "no-access",
  "model-unavailable",
  "busy",
  "server-error",
  "network-tls",
] as const;

describe("turnFailedMessageKey", () => {
  it("every cause a provider can be blamed for has its own message, and it names the provider", () => {
    const keys = CAUSES.map((c) => turnFailedMessageKey(c, "anthropic"));
    expect(new Set(keys).size).toBe(CAUSES.length);
    expect(keys).not.toContain("workspace.turnFailed");
    for (const k of keys) {
      for (const text of [zh[k], en[k]]) {
        expect(text).toContain("{provider}");
        expect(text).not.toContain("DeepSeek");
      }
    }
  });

  it("everything else stays the generic connection-lost message", () => {
    expect(turnFailedMessageKey(null, null)).toBe("workspace.turnFailed");
    // A malformed request is a bug on OUR side: generic by design.
    expect(turnFailedMessageKey("http", "openai")).toBe("workspace.turnFailed");
    expect(turnFailedMessageKey("network", "openai")).toBe(
      "workspace.turnFailed",
    );
    expect(turnFailedMessageKey("stall", "openai")).toBe(
      "workspace.turnFailed",
    );
    // No name to put in it.
    expect(turnFailedMessageKey("no-balance", null)).toBe(
      "workspace.turnFailed",
    );
  });

  it("a message too large for the model says so, and not `connection lost` (review 2026-11-10)", () => {
    expect(turnFailedMessageKey("prompt-too-large", null)).toBe(
      "workspace.turnFailedTooLarge",
    );
  });

  it("a conversation that could not be saved names the disk, whoever answered, and asks for no resend (2026-12-28)", () => {
    expect(turnFailedMessageKey("record-unsaved", null)).toBe(
      "workspace.turnFailedUnsaved",
    );
    expect(zh["workspace.turnFailedUnsaved"]).not.toContain("重新发送");
    expect(en["workspace.turnFailedUnsaved"]).not.toContain("send again");
  });

  it("a declined request is not a lost connection (2026-12-16)", () => {
    expect(turnFailedMessageKey("refusal", "anthropic")).toBe(
      "workspace.turnFailedRefused",
    );
    expect(turnFailedMessageKey("stood-down", "anthropic")).toBe(
      "workspace.turnFailedStoodDown",
    );
  });
});

describe("TurnFailedRow", () => {
  it.each([
    ["deepseek", "DeepSeek"],
    ["anthropic", "Claude"],
    ["openai", "GPT"],
    ["gemini", "Gemini"],
  ] as const)("a refused %s key names %s", (provider, name) => {
    renderWithLocale(
      <TurnFailedRow providerCode="key-rejected" provider={provider} />,
    );
    expect(screen.getByTestId("turn-failed-row")).toHaveTextContent(
      `${name} did not accept the current API key. Replace it in Settings, then send again.`,
    );
  });

  it("a failure with no cause shows the generic message", () => {
    renderWithLocale(<TurnFailedRow />);
    expect(screen.getByTestId("turn-failed-row")).toHaveTextContent(
      "The connection was lost and this reply was not delivered. Please send again.",
    );
  });

  it("a declined request never asks for the same message again", () => {
    renderWithLocale(
      <TurnFailedRow providerCode="refusal" provider="anthropic" />,
    );
    const row = screen.getByTestId("turn-failed-row");
    expect(row).toHaveTextContent("The model declined this request");
    expect(row.textContent).not.toContain("connection was lost");
    expect(row.textContent).not.toContain("Please send again");
  });

  it("a proxy/certificate failure says sending again will not help", () => {
    renderWithLocale(
      <TurnFailedRow providerCode="network-tls" provider="gemini" />,
    );
    expect(screen.getByTestId("turn-failed-row")).toHaveTextContent(
      "The secure connection to Gemini was refused, usually by a company proxy or VPN. Sending again will not help; please check your network settings.",
    );
  });
});
