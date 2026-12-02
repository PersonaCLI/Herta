import { fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import {
  createMockHertaBridge,
  MOCK_CATALOG,
  withoutSettings,
} from "../../ipc/mock-bridge.js";
import { ModelSettings } from "./ModelSettings.js";

function renderPane(mock: ReturnType<typeof createMockHertaBridge>) {
  return renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <ModelSettings />
    </HertaBridgeProvider>,
  );
}

const CONNECTED = { set: true, hint: "abcd", encrypted: true } as const;

describe("ModelSettings — Settings → 模型 (ADR 0088 §21)", () => {
  it("loads the persisted choice into the rows", async () => {
    const mock = createMockHertaBridge({
      getModelConfigResult: {
        actor: "deepseek-flash",
        backend: "deepseek-v4-pro",
        catalog: { ...MOCK_CATALOG, keyed: ["deepseek"] },
      },
    });
    const { getByLabelText } = renderPane(mock);
    const actor = getByLabelText("Conversation model");
    const provider = getByLabelText("Coprocessor provider");
    const backend = getByLabelText("Coprocessor model");
    await waitFor(() => expect(actor.textContent).toContain("Flash"));
    expect(provider.textContent).toContain("DeepSeek");
    expect(backend.textContent).toContain("DeepSeek Pro");
    expect(mock.calls.getModelConfig).toBe(1);
  });

  it("a pick sends both names and the intro says when it applies — no restart note", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, getByRole, queryByText } = renderPane(mock);
    const actor = getByLabelText("Conversation model");
    await waitFor(() => expect(actor.textContent).toContain("Pro"));
    fireEvent.click(actor);
    fireEvent.click(getByRole("option", { name: "DeepSeek Flash" }));
    expect(mock.calls.setModelConfig).toEqual([
      { actor: "deepseek-flash", backend: "deepseek-flash" },
    ]);
    expect(queryByText("Restart to apply")).toBeNull();
    expect(queryByText(/from the next delegation/)).toBeTruthy();
  });

  it("a provider without a key is listed but not pickable, and says it needs one", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, getByRole } = renderPane(mock);
    const provider = getByLabelText("Coprocessor provider");
    await waitFor(() => expect(provider.textContent).toContain("DeepSeek"));
    fireEvent.click(provider);
    const claude = getByRole("option", { name: /Claude/ }) as HTMLButtonElement;
    expect(claude.disabled).toBe(true);
    expect(claude.textContent).toContain("Needs a key");
    fireEvent.click(claude);
    expect(mock.calls.setModelConfig).toEqual([]);
  });

  it("picking a provider with a key moves 板砖 to that provider's preferred model, and the model row lists only its models", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText, getByRole, queryByRole } = renderPane(mock);
    const provider = getByLabelText("Coprocessor provider");
    await waitFor(() => expect(provider.textContent).toContain("DeepSeek"));
    fireEvent.click(provider);
    fireEvent.click(getByRole("option", { name: "Claude" }));
    expect(mock.calls.setModelConfig).toEqual([
      { actor: "deepseek-v4-pro", backend: "claude-opus-5-5" },
    ]);
    const backend = getByLabelText("Coprocessor model");
    expect(backend.textContent).toContain("Claude Opus 5.5");
    fireEvent.click(backend);
    expect(getByRole("option", { name: "Claude Sonnet 5.5" })).toBeTruthy();
    expect(queryByRole("option", { name: "DeepSeek Flash" })).toBeNull();
    fireEvent.click(getByRole("option", { name: "Claude Sonnet 5.5" }));
    expect(mock.calls.setModelConfig.at(-1)).toEqual({
      actor: "deepseek-v4-pro",
      backend: "claude-sonnet-5-5",
    });
  });

  it("Herta picks a provider and a model of it, Sonnet not among them (ADR 0088 §12)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText, getByRole } = renderPane(mock);
    const provider = getByLabelText("Conversation provider");
    await waitFor(() => expect(provider.textContent).toContain("DeepSeek"));
    fireEvent.click(provider);
    fireEvent.click(getByRole("option", { name: "Claude" }));
    expect(mock.calls.setModelConfig).toEqual([
      { actor: "claude-opus-5-5", backend: "deepseek-flash" },
    ]);
    const actor = getByLabelText("Conversation model");
    fireEvent.click(actor);
    const menu = getByRole("listbox", { name: "Conversation model" });
    expect(
      within(menu)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Claude Fable 5.2", "Claude Opus 5.5"]);
  });

  it("a refused write snaps back and shows the error note", async () => {
    const mock = createMockHertaBridge({ failSetModelConfig: true });
    const { getByLabelText, getByRole, queryByText } = renderPane(mock);
    const backend = getByLabelText("Coprocessor model");
    await waitFor(() => expect(backend.textContent).toContain("Flash"));
    fireEvent.click(backend);
    fireEvent.click(getByRole("option", { name: "DeepSeek Pro" }));
    await waitFor(() => expect(queryByText(/Could not save/)).toBeTruthy());
    expect(backend.textContent).toContain("Flash");
  });

  it("hides the rows when the host has no model setting", () => {
    const mock = createMockHertaBridge();
    const { queryByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={withoutSettings(mock.bridge, "model")}>
        <ModelSettings />
      </HertaBridgeProvider>,
    );
    expect(queryByText(/from the next delegation/)).toBeTruthy();
    expect(queryByLabelText("Conversation model")).toBeNull();
  });
});
