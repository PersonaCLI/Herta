import { fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import { KeysSettings } from "./KeysSettings.js";

function renderPane(mock: ReturnType<typeof createMockHertaBridge>) {
  return renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <KeysSettings />
    </HertaBridgeProvider>,
  );
}

/** The card row a provider's key field sits in. */
function rowOf(input: HTMLElement): HTMLElement {
  const row = input.closest(".settings-row");
  if (!(row instanceof HTMLElement)) throw new Error("no row");
  return row;
}

describe("KeysSettings — Settings → API keys (ADR 0088 §20)", () => {
  it("lists DeepSeek's key first, then Claude, GPT and Gemini", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, getAllByText } = renderPane(mock);
    expect(getByLabelText("DeepSeek API key")).toBeTruthy();
    for (const name of ["Claude", "GPT", "Gemini"]) {
      expect(getByLabelText(`${name} API key`)).toBeTruthy();
    }
    await waitFor(() => expect(getAllByText("No key set")).toHaveLength(4));
  });

  it("each provider's key has a title row with its avatar before its name — DeepSeek's too, its status at the trailing edge (ADR 0088 item 21, amended 2026-12-03)", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, container } = renderPane(mock);
    const deepseek = container.querySelector(
      ".settings-key-status .settings-row-title",
    );
    expect(deepseek?.textContent).toBe("DeepSeek");
    expect(deepseek?.querySelector("img")?.getAttribute("src")).toContain(
      "llm-avatar-deepseek",
    );
    await waitFor(() =>
      expect(
        container.querySelector(".settings-key-status .settings-key-state")
          ?.textContent,
      ).toBe("No key set"),
    );
    for (const [name, id] of [
      ["Claude", "anthropic"],
      ["GPT", "openai"],
      ["Gemini", "gemini"],
    ] as const) {
      const title = rowOf(getByLabelText(`${name} API key`)).querySelector(
        ".settings-row-title",
      );
      expect(title?.textContent).toBe(name);
      expect(title?.querySelector("img")?.getAttribute("src")).toContain(
        `llm-avatar-${id}`,
      );
    }
  });

  it("a saved key is sent with its provider and reads Connected, masked", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText } = renderPane(mock);
    const input = getByLabelText("GPT API key");
    fireEvent.change(input, { target: { value: "sk-openai-wxyz" } });
    fireEvent.click(within(rowOf(input)).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        within(rowOf(input)).queryByText(/Connected · …wxyz/),
      ).toBeTruthy(),
    );
    expect(mock.calls.setProviderKey).toEqual([["openai", "sk-openai-wxyz"]]);
  });

  it("a rejected key names the provider and is not Connected", async () => {
    const mock = createMockHertaBridge({ rejectProviderKey: true });
    const { getByLabelText } = renderPane(mock);
    const input = getByLabelText("Gemini API key");
    fireEvent.change(input, { target: { value: "AIza-wrong" } });
    fireEvent.click(within(rowOf(input)).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        within(rowOf(input)).queryByText(/Gemini rejected that key/),
      ).toBeTruthy(),
    );
    expect(within(rowOf(input)).queryByText(/Connected/)).toBeNull();
  });

  it("Delete clears that provider's key only", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: {
        anthropic: { set: true, hint: "1111", encrypted: true },
        gemini: { set: true, hint: "2222", encrypted: true },
      },
    });
    const { getByLabelText } = renderPane(mock);
    const claude = rowOf(getByLabelText("Claude API key"));
    await waitFor(() =>
      expect(within(claude).queryByText(/…1111/)).toBeTruthy(),
    );
    fireEvent.click(within(claude).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(within(claude).queryByText("No key set")).toBeTruthy(),
    );
    expect(mock.calls.clearProviderKey).toEqual(["anthropic"]);
    expect(
      within(rowOf(getByLabelText("Gemini API key"))).queryByText(/…2222/),
    ).toBeTruthy();
  });

  it("a host without the three shows DeepSeek's key alone", () => {
    const mock = createMockHertaBridge({ omitProviderKeys: true });
    const { getByLabelText, queryByLabelText } = renderPane(mock);
    expect(getByLabelText("DeepSeek API key")).toBeTruthy();
    expect(queryByLabelText("Claude API key")).toBeNull();
  });
});
