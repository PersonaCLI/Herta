import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

/** A menu's model labels, the hint word left off. */
const labelsOf = (menu: HTMLElement): string[] =>
  within(menu)
    .queryAllByRole("menuitemradio")
    .map(
      (o) =>
        o.querySelector(".settings-select__option-label")?.textContent ?? "",
    );

/** The provider menu a trigger opened. */
const providersOf = (role: string): HTMLElement =>
  screen.getByRole("menu", { name: `${role} model` });

/** Open a provider's models beside the provider menu. */
function openProvider(role: string, provider: string): HTMLElement {
  fireEvent.click(
    within(providersOf(role)).getByRole("menuitem", {
      name: new RegExp(`^${provider}`),
    }),
  );
  return screen.getByRole("menu", { name: `${provider} models` });
}

/** A provider's row in a role's open picker. */
const providerRow = (role: string, provider: string): HTMLElement => {
  const row = within(providersOf(role))
    .getAllByRole("menuitem")
    .find(
      (r) =>
        r.querySelector(".settings-select__option-label")?.textContent ===
        provider,
    );
  if (row === undefined) throw new Error(`no ${provider} row`);
  return row;
};

/** Every model a role's picker offers, provider by provider. */
function everyModel(role: string): string[] {
  const names = within(providersOf(role))
    .getAllByRole("menuitem")
    .map((b) => b.querySelector(".settings-select__option-label")?.textContent);
  return names.flatMap((n) => labelsOf(openProvider(role, n ?? "")));
}

describe("ModelSettings — Settings → 模型 (ADR 0088 §21): one row a role, a two-level picker (amended 2026-12-04)", () => {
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
    const { getByLabelText, queryByText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    const deepseek = openProvider("Herta", "DeepSeek");
    fireEvent.click(
      within(deepseek).getByRole("menuitemradio", { name: "DeepSeek Flash" }),
    );
    expect(mock.calls.setModelConfig).toEqual([
      {
        actor: "deepseek-flash",
        prediction: "deepseek-v4-pro",
        backend: "deepseek-flash",
        dream: "deepseek-v4-pro",
      },
    ]);
    expect(screen.queryByRole("menu")).toBeNull();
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

  it("the first level is the providers, each with its avatar, the pick's marked; a provider opens its models beside it", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    expect(brick.querySelector("img")?.getAttribute("src")).toContain(
      "llm-avatar-deepseek",
    );
    fireEvent.click(brick);
    const rows = within(providersOf("Brick")).getAllByRole("menuitem");
    expect(
      rows.map(
        (r) =>
          r.querySelector(".settings-select__option-label")?.textContent ?? "",
      ),
    ).toEqual(["DeepSeek", "Claude", "GPT", "Gemini"]);
    expect(
      rows.map((r) => r.querySelector("img")?.getAttribute("src")),
    ).toEqual([
      expect.stringContaining("llm-avatar-deepseek"),
      expect.stringContaining("llm-avatar-anthropic"),
      expect.stringContaining("llm-avatar-openai"),
      expect.stringContaining("llm-avatar-gemini"),
    ]);
    // The pick's provider carries the check.
    expect(
      rows.map((r) => r.querySelector(".settings-select__check") !== null),
    ).toEqual([true, false, false, false]);
    const claude = openProvider("Brick", "Claude");
    expect(rows[1]?.getAttribute("aria-expanded")).toBe("true");
    expect(labelsOf(claude)).toEqual([
      "Claude Fable 5.2",
      "Claude Opus 5.5",
      "Claude Sonnet 5.5",
    ]);
    fireEvent.click(
      within(claude).getByRole("menuitemradio", { name: /Sonnet/ }),
    );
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

  it("a provider with no key says it needs one; its models are listed and not pickable, and it has no 其他…", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    expect(
      within(providersOf("Brick")).getByRole("menuitem", { name: /^Claude/ })
        .textContent,
    ).toContain("Needs a key");
    const claude = openProvider("Brick", "Claude");
    const opus = within(claude).getByRole("menuitemradio", {
      name: /Claude Opus 5\.5/,
    }) as HTMLButtonElement;
    expect(opus.disabled).toBe(true);
    expect(opus.textContent).toContain("Needs a key");
    expect(
      within(claude).queryByRole("menuitem", { name: "Other…" }),
    ).toBeNull();
    fireEvent.click(opus);
    expect(mock.calls.setModelConfig).toEqual([]);
    // A keyed provider has it.
    expect(
      within(openProvider("Brick", "DeepSeek")).getByRole("menuitem", {
        name: "Other…",
      }),
    ).toBeTruthy();
  });

  it("Herta's models have no Sonnet (ADR 0088 §12); the prediction's have it (step 5)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    expect(everyModel("Herta")).toEqual([
      "DeepSeek Pro",
      "DeepSeek Flash",
      "Claude Fable 5.2",
      "Claude Opus 5.5",
      "GPT-6.3 Astra",
      "GPT-6.2 Sol",
      "GPT-6.1 Terra",
      "Gemini 4 Carbon",
      "Gemini 4 Neon",
      "Gemini 4 Hydrogen",
    ]);
    fireEvent.click(
      within(openProvider("Herta", "Claude")).getByRole("menuitemradio", {
        name: /Opus/,
      }),
    );
    expect(mock.calls.setModelConfig.at(-1)).toMatchObject({
      actor: "claude-opus-5-5",
    });
    const prediction = getByLabelText("Composer prediction model");
    fireEvent.click(prediction);
    expect(labelsOf(openProvider("Composer prediction", "Claude"))).toContain(
      "Claude Sonnet 5.5",
    );
  });

  it("Dream's picker: no Claude at all, no Flash, no Terra (ADR 0088 amendment item 23)", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED, openai: CONNECTED },
    });
    const { getByLabelText } = renderPane(mock);
    const model = getByLabelText("Dream model");
    await waitFor(() => expect(model.textContent).toContain("DeepSeek Pro"));
    fireEvent.click(model);
    expect(
      within(providersOf("Dream")).queryByRole("menuitem", { name: /^Claude/ }),
    ).toBeNull();
    expect(everyModel("Dream")).toEqual([
      "DeepSeek Pro",
      "GPT-6.3 Astra",
      "GPT-6.2 Sol",
      "Gemini 4 Carbon",
      "Gemini 4 Neon",
      "Gemini 4 Hydrogen",
    ]);
    fireEvent.click(
      within(openProvider("Dream", "GPT")).getByRole("menuitemradio", {
        name: "GPT-6.2 Sol",
      }),
    );
    expect(mock.calls.setModelConfig.at(-1)).toEqual({
      actor: "deepseek-v4-pro",
      prediction: "deepseek-v4-pro",
      backend: "deepseek-flash",
      dream: "gpt-6.2-sol",
    });
  });

  it("其他…: a name the app does not list is checked, picked, and offered to the other roles as Custom", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { openai: CONNECTED },
    });
    const { getByLabelText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    const gpt = openProvider("Herta", "GPT");
    fireEvent.click(within(gpt).getByRole("menuitem", { name: "Other…" }));
    const form = screen.getByRole("form", { name: "GPT models" });
    expect(form.querySelector(".model-menu__prefix")?.textContent).toBe("gpt-");
    expect(within(form).getByText(/e\.g\. gpt-6.3-astra/)).toBeTruthy();
    const field = within(form).getByLabelText("GPT model name");
    const check = within(form).getByRole("button", { name: "Check" });
    expect((check as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "6.3 Sol" } });
    fireEvent.click(check);
    await waitFor(() =>
      expect(mock.calls.setModelConfig.at(-1)).toMatchObject({
        actor: "gpt-6.3-sol",
      }),
    );
    expect(mock.calls.checkModel).toEqual([["herta", "openai", "6.3 Sol"]]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(herta.textContent).toContain("6.3 Sol");
    // 板砖 is offered it too, marked as the owner's own.
    fireEvent.click(getByLabelText("Brick model"));
    const brickGpt = openProvider("Brick", "GPT");
    const typed = within(brickGpt).getByRole("menuitemradio", {
      name: /6\.3 Sol/,
    });
    expect(typed.textContent).toContain("Custom");
  });

  it("其他…: a failed check says why and picks nothing; a family the role may not run is refused", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { anthropic: CONNECTED },
    });
    const { getByLabelText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    fireEvent.click(herta);
    fireEvent.click(
      within(openProvider("Herta", "Claude")).getByRole("menuitem", {
        name: "Other…",
      }),
    );
    const form = screen.getByRole("form", { name: "Claude models" });
    const field = within(form).getByLabelText("Claude model name");
    fireEvent.change(field, { target: { value: "sonnet 6" } });
    fireEvent.submit(field);
    expect((await within(form).findByRole("alert")).textContent).toBe(
      "Herta does not support this series.",
    );
    fireEvent.change(field, { target: { value: "nope-6" } });
    expect(within(form).queryByRole("alert")).toBeNull();
    fireEvent.submit(field);
    expect((await within(form).findByRole("alert")).textContent).toBe(
      "Claude has no model named claude-nope-6, or this key may not use it.",
    );
    expect(mock.calls.setModelConfig).toEqual([]);
    // Back returns to the models.
    fireEvent.click(within(form).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("menu", { name: "Claude models" })).toBeTruthy();
  });

  it("a typed model not picked has a ×, which takes it out", async () => {
    const mock = createMockHertaBridge({
      providerKeyStatus: { openai: CONNECTED },
    });
    await mock.bridge.checkModel?.("banzhuan", "openai", "6.3 sol");
    const { getByLabelText } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(mock.calls.getModelConfig).toBe(1));
    fireEvent.click(brick);
    const gpt = openProvider("Brick", "GPT");
    expect(labelsOf(gpt)).toContain("6.3 Sol");
    // The table's own rows have none.
    expect(
      within(gpt).queryByRole("button", { name: /Remove GPT/ }),
    ).toBeNull();
    fireEvent.click(
      within(gpt).getByRole("button", { name: "Remove 6.3 Sol" }),
    );
    await waitFor(() =>
      expect(mock.calls.forgetModel).toEqual(["gpt-6.3-sol"]),
    );
    await waitFor(() => expect(labelsOf(gpt)).not.toContain("6.3 Sol"));
  });

  it("the keyboard: ↓ opens, → opens a provider's models and focuses the first, ← goes back, Escape closes", async () => {
    const mock = createMockHertaBridge();
    const { getByLabelText } = renderPane(mock);
    const herta = getByLabelText("Herta model");
    await waitFor(() => expect(herta.textContent).toContain("Pro"));
    herta.focus();
    fireEvent.keyDown(herta, { key: "ArrowDown" });
    const list = providersOf("Herta");
    fireEvent.keyDown(herta, { key: "ArrowDown" });
    const first = within(list).getAllByRole("menuitem")[0] as HTMLElement;
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowRight" });
    const deepseek = screen.getByRole("menu", { name: "DeepSeek models" });
    expect(document.activeElement).toBe(
      within(deepseek).getAllByRole("menuitemradio")[0],
    );
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(herta);
  });

  it("a refused write snaps back and shows the error note", async () => {
    const mock = createMockHertaBridge({ failSetModelConfig: true });
    const { getByLabelText, queryByText } = renderPane(mock);
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    fireEvent.click(
      within(openProvider("Brick", "DeepSeek")).getByRole("menuitemradio", {
        name: "DeepSeek Pro",
      }),
    );
    await waitFor(() => expect(queryByText(/Could not save/)).toBeTruthy());
    expect(brick.textContent).toContain("Flash");
  });

  it("a move down the providers opens each one's models at once, and only that row is lit (amended 2026-12-10)", async () => {
    const { getByLabelText } = renderPane(createMockHertaBridge());
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    const list = providersOf("Brick");
    const deepseek = providerRow("Brick", "DeepSeek");
    fireEvent.mouseMove(list, { clientX: 100, clientY: 10 });
    fireEvent.mouseEnter(deepseek, { clientX: 100, clientY: 12 });
    expect(screen.getByRole("menu", { name: "DeepSeek models" })).toBeTruthy();
    // Straight down onto Claude: no wait. Before, the flyout stayed on
    // DeepSeek, lit beside Claude, until the pointer rested 140 ms.
    fireEvent.mouseMove(list, { clientX: 100, clientY: 20 });
    const claude = providerRow("Brick", "Claude");
    fireEvent.mouseEnter(claude, { clientX: 100, clientY: 42 });
    expect(screen.getByRole("menu", { name: "Claude models" })).toBeTruthy();
    expect(claude.getAttribute("aria-expanded")).toBe("true");
    expect(deepseek.getAttribute("aria-expanded")).toBe("false");
    expect(claude.classList.contains("is-passing")).toBe(false);
  });

  it("a move across a provider on its way into the open flyout keeps that flyout and leaves the row unlit while it heads there; resting there opens it (amended 2026-12-10)", async () => {
    const { getByLabelText } = renderPane(createMockHertaBridge());
    const brick = getByLabelText("Brick model");
    await waitFor(() => expect(brick.textContent).toContain("Flash"));
    fireEvent.click(brick);
    const list = providersOf("Brick");
    const deepseek = providerRow("Brick", "DeepSeek");
    fireEvent.mouseEnter(deepseek, { clientX: 100, clientY: 12 });
    const flyout = screen.getByRole("menu", { name: "DeepSeek models" });
    // The flyout on the menu's right, its near edge at x 204.
    vi.spyOn(flyout, "getBoundingClientRect").mockReturnValue({
      left: 204,
      right: 404,
      top: 0,
      bottom: 160,
      x: 204,
      y: 0,
      width: 200,
      height: 160,
      toJSON: () => ({}),
    });
    vi.useFakeTimers();
    try {
      fireEvent.mouseMove(list, { clientX: 100, clientY: 20 });
      const claude = providerRow("Brick", "Claude");
      // Down and to the right, toward the flyout's rows.
      fireEvent.mouseEnter(claude, { clientX: 130, clientY: 42 });
      expect(
        screen.getByRole("menu", { name: "DeepSeek models" }),
      ).toBeTruthy();
      fireEvent.mouseMove(list, { clientX: 130, clientY: 42 });
      expect(deepseek.getAttribute("aria-expanded")).toBe("true");
      expect(claude.classList.contains("is-passing")).toBe(true);
      // Still heading for the flyout when it is looked at again: it waits on.
      act(() => {
        vi.advanceTimersByTime(100);
      });
      fireEvent.mouseMove(list, { clientX: 150, clientY: 60 });
      act(() => {
        vi.advanceTimersByTime(40);
      });
      expect(
        screen.getByRole("menu", { name: "DeepSeek models" }),
      ).toBeTruthy();
      expect(claude.classList.contains("is-passing")).toBe(true);
      // The pointer rests on Claude: its models open.
      act(() => {
        vi.advanceTimersByTime(140);
      });
      expect(screen.getByRole("menu", { name: "Claude models" })).toBeTruthy();
      expect(claude.classList.contains("is-passing")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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
