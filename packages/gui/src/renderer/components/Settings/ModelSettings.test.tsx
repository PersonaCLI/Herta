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

/** A menu's option labels, the hint word left off. */
const labelsOf = (menu: HTMLElement): string[] =>
  within(menu)
    .getAllByRole("option")
    .map(
      (o) =>
        o.querySelector(".settings-select__option-label")?.textContent ?? "",
    );

describe("ModelSettings — Settings → 模型 (ADR 0088 §21): one row a role, one menu of its models", () => {
  it("loads the persisted choice into the rows", async () => {
    const mock = createMockHertaBridge({
      getModelConfigResult: {
        actor: "deepseek-flash",
        backend: "deepseek-v4-pro",
        catalog: { ...MOCK_CATALOG, keyed: ["deepseek"] },
      },
    });
    const { getByLabelText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(herta.textContent).toContain("Flash"));
    expect(brick.textContent).toContain("DeepSeek Pro");
    expect(mock.calls.getModelConfig).toBe(1);
  });

  it("a pick sends every role's name; the intro says when it applies and carries no line about DeepSeek's models", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, getByRole, queryByText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    fireEvent.click(getByRole("option", { name: "DeepSeek Flash" }));
    expect(mock.calls.setModelConfig).toEqual([
      {
        actor: "deepseek-flash",
        prediction: "deepseek-v4-pro",
        backend: "deepseek-flash",
        dream: "deepseek-v4-pro",
      },
    ]);
    expect(queryByText("Restart to apply")).toBeNull();
    expect(queryByText(/from the next delegation/)).toBeTruthy();
    expect(queryByText(/faster and cheaper/)).toBeNull();
  });

  it("the rows read 大黑塔, 输入预测, 板砖, 入梦 — four rows, no provider rows; a bridge with no prediction rows shows no prediction row", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, container } = renderPane(mock);
    await waitFor(() =>
      expect(getByLabelText("Composer prediction model").textContent).toContain(
        "Pro",
      ),
    );
    expect(
      [...container.querySelectorAll(".settings-row-title")].map(
        (n) => n.textContent,
      ),
    ).toEqual(["Herta", "Composer prediction", "Brick", "Dream"]);
    const old = createMockHertaBridge({
      getModelConfigResult: {
        actor: "deepseek-v4-pro",
        backend: "deepseek-flash",
        catalog: {
          herta: MOCK_CATALOG.herta,
          banzhuan: MOCK_CATALOG.banzhuan,
          keyed: ["deepseek"],
        },
      },
    });
    const second = renderPane(old);
    await waitFor(() => expect(old.calls.getModelConfig).toBe(1));
    await waitFor(() =>
      expect(second.container.querySelectorAll(".settings-row")).toHaveLength(
        2,
      ),
    );
    expect(
      within(second.container).queryByLabelText("Composer prediction model"),
    ).toBeNull();
  });

  it("a model whose provider has no key is listed but not pickable, and says it needs one", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText, getByRole } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    const opus = getByRole("option", {
      name: /Claude Opus 5\.5/,
    }) as HTMLButtonElement;
    expect(opus.disabled).toBe(true);
    expect(opus.textContent).toContain("Needs a key");
    fireEvent.click(opus);
    expect(mock.calls.setModelConfig).toEqual([]);
  });

  it("板砖's one menu lists every provider's models, a hairline between providers, and a keyed provider's model is picked straight from it", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText, getByRole } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    const menu = getByRole("listbox", { name: "Brick model" });
    expect(labelsOf(menu).slice(0, 5)).toEqual([
      "DeepSeek Pro",
      "DeepSeek Flash",
      "Claude Fable 5.2",
      "Claude Opus 5.5",
      "Claude Sonnet 5.5",
    ]);
    expect(menu.querySelectorAll(".settings-select__sep")).toHaveLength(3);
    // Every model wears its provider's avatar (amended 2026-12-03).
    const avatarOf = (name: RegExp): string =>
      within(menu)
        .getByRole("option", { name })
        .querySelector("img")
        ?.getAttribute("src") ?? "";
    expect(avatarOf(/DeepSeek Flash/)).toContain("llm-avatar-deepseek");
    expect(avatarOf(/Claude Opus/)).toContain("llm-avatar-anthropic");
    expect(avatarOf(/GPT-6.2 Sol/)).toContain("llm-avatar-openai");
    expect(avatarOf(/Gemini 4 Neon/)).toContain("llm-avatar-gemini");
    expect(brick.querySelector("img")?.getAttribute("src")).toContain(
      "llm-avatar-deepseek",
    );
    fireEvent.click(within(menu).getByRole("option", { name: /Sonnet/ }));
    expect(mock.calls.setModelConfig).toEqual([
      {
        actor: "deepseek-v4-pro",
        prediction: "deepseek-v4-pro",
        backend: "claude-sonnet-5-5",
        dream: "deepseek-v4-pro",
      },
    ]);
    expect(brick.textContent).toContain("Claude Sonnet 5.5");
  });

  it("Herta's menu has no Sonnet (ADR 0088 §12)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText, getByRole } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    const menu = getByRole("listbox", { name: "Herta model" });
    expect(labelsOf(menu)).toEqual([
      "DeepSeek Pro",
      "DeepSeek Flash",
      "Claude Fable 5.2",
      "Claude Opus 5.5",
      "GPT-6.2 Astra",
      "GPT-6.2 Sol",
      "GPT-6.1 Terra",
      "Gemini 4 Carbon",
      "Gemini 4 Neon",
      "Gemini 4 Hydrogen",
    ]);
    fireEvent.click(within(menu).getByRole("option", { name: /Opus/ }));
    expect(mock.calls.setModelConfig.at(-1)).toMatchObject({
      actor: "claude-opus-5-5",
    });
  });

  it("the prediction's menu has Sonnet (ADR 0088 §17, step 5)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText, getByRole } = renderPane(mock);
    const model = getByLabelText("Composer prediction model");
    await waitFor(() => expect(model.textContent).toContain("DeepSeek Pro"));
    fireEvent.click(model);
    const menu = getByRole("listbox", { name: "Composer prediction model" });
    expect(labelsOf(menu)).toContain("Claude Sonnet 5.5");
    fireEvent.click(within(menu).getByRole("option", { name: /Sonnet/ }));
    expect(mock.calls.setModelConfig).toEqual([
      {
        actor: "deepseek-v4-pro",
        prediction: "claude-sonnet-5-5",
        backend: "deepseek-flash",
        dream: "deepseek-v4-pro",
      },
    ]);
  });

  it("Dream's menu: no Claude, no Flash, no Terra (ADR 0088 amendment item 23)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED, openai: CONNECTED },
    });
    const { getByLabelText, getByRole } = renderPane(mock);
    const model = getByLabelText("Dream model");
    await waitFor(() => expect(model.textContent).toContain("DeepSeek Pro"));
    fireEvent.click(model);
    const menu = getByRole("listbox", { name: "Dream model" });
    expect(labelsOf(menu)).toEqual([
      "DeepSeek Pro",
      "GPT-6.2 Astra",
      "GPT-6.2 Sol",
      "Gemini 4 Carbon",
      "Gemini 4 Neon",
      "Gemini 4 Hydrogen",
    ]);
    fireEvent.click(within(menu).getByRole("option", { name: "GPT-6.2 Sol" }));
    expect(mock.calls.setModelConfig.at(-1)).toEqual({
      actor: "deepseek-v4-pro",
      prediction: "deepseek-v4-pro",
      backend: "deepseek-flash",
      dream: "gpt-6.2-sol",
    });
  });

  it("a refused write snaps back and shows the error note", async () => {
    const mock = createMockHertaBridge({ failSetModelConfig: true });
    const { getByLabelText, getByRole, queryByText } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    fireEvent.click(getByRole("option", { name: "DeepSeek Pro" }));
    await waitFor(() => expect(queryByText(/Could not save/)).toBeTruthy());
    expect(brick.textContent).toContain("Flash");
  });

  it("hides the rows when the host has no model setting", () => {
    const mock = createMockHertaBridge();
    const { queryByLabelText, queryByText } = renderWithLocale(
      <HertaBridgeProvider bridge={withoutSettings(mock.bridge, "model")}>
        <ModelSettings />
      </HertaBridgeProvider>,
    );
    expect(queryByText(/from the next delegation/)).toBeTruthy();
    expect(queryByLabelText("Herta model")).toBeNull();
  });
});
