import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge, withSetting } from "../../ipc/mock-bridge.js";
import { DreamSettings } from "./DreamSettings.js";

describe("DreamSettings", () => {
  it("is OFF on the first frame when nothing has been read, and says what turning it on costs (opt-in, 2026-09-21)", () => {
    // A read that never answers: what paints is the pane's own fallback.
    const mock = createMockHertaBridge();
    Object.assign(
      mock.bridge,
      withSetting(mock.bridge, "dream", { get: () => new Promise(() => {}) }),
    );
    const { getByLabelText, getByText } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    expect(getByLabelText("Enable Dream").getAttribute("aria-checked")).toBe(
      "false",
    );
    // The row names the one trade-off that makes this a choice.
    expect(getByText(/uses your DeepSeek API quota/)).toBeTruthy();
  });

  it("names the provider the next pass runs on, and says why when a refusal put it back on Pro (ADR 0088 amendment items 23, 28)", async () => {
    const gpt = createMockHertaBridge({
      getDreamConfigResult: { enabled: true, provider: "openai" },
    });
    const first = renderWithLocale(
      <HertaBridgeProvider bridge={gpt.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    await waitFor(() =>
      expect(first.getByText(/uses your GPT API quota/)).toBeTruthy(),
    );
    expect(first.queryByText(/declined a dream request/)).toBeNull();
    first.unmount();

    const stood = createMockHertaBridge({
      getDreamConfigResult: {
        enabled: true,
        provider: "deepseek",
        stoodDown: { provider: "gemini", failure: "refusal" },
      },
    });
    const second = renderWithLocale(
      <HertaBridgeProvider bridge={stood.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    await waitFor(() =>
      expect(
        second.getByText(
          /Gemini declined a dream request, so that pass stopped\. Dreaming is back on DeepSeek Pro/,
        ),
      ).toBeTruthy(),
    );
    expect(second.getByText(/uses your DeepSeek API quota/)).toBeTruthy();
  });

  it("dream for less: its line says what it does for the next pass's provider, and a toggle writes it alone (ADR 0088 amendment item 30)", async () => {
    const lines: Record<string, RegExp> = {
      deepseek: /DeepSeek's off-peak hours/,
      gemini: /Gemini's flex tier/,
      openai: /GPT's background mode .* keeps the request's data/,
    };
    for (const provider of ["deepseek", "gemini", "openai"] as const) {
      const mock = createMockHertaBridge({
        getDreamConfigResult: { enabled: true, provider, cheaper: false },
      });
      const view = renderWithLocale(
        <HertaBridgeProvider bridge={mock.bridge}>
          <DreamSettings />
        </HertaBridgeProvider>,
      );
      const line = lines[provider] ?? /never/;
      await waitFor(() => expect(view.getByText(line)).toBeTruthy());
      const toggle = view.getByLabelText("Dream for less");
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      fireEvent.click(toggle);
      expect(mock.calls.setDreamConfig.at(-1)).toEqual({ cheaper: true });
      view.unmount();
    }
    // A bridge from before it existed shows no row.
    const old = createMockHertaBridge({
      getDreamConfigResult: { enabled: true },
    });
    const view = renderWithLocale(
      <HertaBridgeProvider bridge={old.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    await waitFor(() => expect(old.calls.getDreamConfig).toBe(1));
    expect(view.queryByLabelText("Dream for less")).toBeNull();
  });

  it("reflects the persisted value, writes on toggle, shows the restart note", async () => {
    const mock = createMockHertaBridge({
      getDreamConfigResult: { enabled: false },
    });
    const { getByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    const toggle = getByLabelText("Enable Dream");
    // The async Dream read resolves → toggle reflects enabled:false.
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false"),
    );
    // No restart note until the user changes it.
    expect(queryByText("Restart to apply")).toBeNull();
    fireEvent.click(toggle);
    expect(mock.calls.setDreamConfig).toEqual([{ enabled: true }]);
    expect(queryByText("Restart to apply")).toBeTruthy();
  });

  it("hides the restart note when toggled back to the original value", async () => {
    const mock = createMockHertaBridge({
      getDreamConfigResult: { enabled: true },
    });
    const { getByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    const toggle = getByLabelText("Enable Dream");
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(toggle); // off → differs from the loaded value
    expect(queryByText("Restart to apply")).toBeTruthy();
    fireEvent.click(toggle); // back on → matches the loaded value
    expect(queryByText("Restart to apply")).toBeNull();
  });

  it("compares against what the RUNNING app uses, so a pane reopened after a change still says restart (dream review 2026-09-22, finding 20)", async () => {
    // Saved ON in an earlier visit to the pane; the app still runs with OFF.
    const mock = createMockHertaBridge({
      getDreamConfigResult: { enabled: true, running: false },
    });
    const { getByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    const toggle = getByLabelText("Enable Dream");
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    expect(queryByText("Restart to apply")).toBeTruthy();
    fireEvent.click(toggle); // back to what the app runs with
    expect(queryByText("Restart to apply")).toBeNull();
  });

  it("reverts and surfaces an error if the write fails", async () => {
    const mock = createMockHertaBridge({
      getDreamConfigResult: { enabled: true },
    });
    Object.assign(
      mock.bridge,
      withSetting(mock.bridge, "dream", {
        set: async () => {
          throw new Error("disk full");
        },
      }),
    );
    const { getByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DreamSettings />
      </HertaBridgeProvider>,
    );
    const toggle = getByLabelText("Enable Dream");
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(toggle); // optimistic off → write fails → snaps back on
    await waitFor(() =>
      expect(queryByText("Could not save — try again.")).toBeTruthy(),
    );
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(queryByText("Restart to apply")).toBeNull();
  });
});
