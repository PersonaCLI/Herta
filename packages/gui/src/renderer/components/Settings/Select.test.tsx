import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithLocale } from "../../i18n/test-util.js";
import {
  OVERLAY_Z,
  popOverlay,
  pushOverlay,
  topOverlay,
} from "../../lib/overlay-stack.js";
import { Select } from "./Select.js";

const OPTIONS = [
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
] as const;

function renderSelect(onChange = vi.fn()): ReturnType<typeof vi.fn> {
  renderWithLocale(
    <Select
      value="zh"
      options={OPTIONS}
      onChange={onChange}
      ariaLabel="Display language"
    />,
  );
  return onChange;
}

describe("Select", () => {
  it("shows the selected label on the trigger; the menu is closed initially", () => {
    renderSelect();
    const trigger = screen.getByLabelText("Display language");
    expect(trigger.textContent).toContain("中文");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("opens on click, marks the selected option, picks + closes on option click", () => {
    const onChange = renderSelect();
    fireEvent.click(screen.getByLabelText("Display language"));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(
      screen
        .getByRole("option", { name: "中文" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "English" }));
    expect(onChange).toHaveBeenCalledWith("en");
    // Presence keeps the menu mounted through its exit; the OPEN class drops
    // immediately (the close is committed).
    expect(document.querySelector(".settings-select-menu.is-open")).toBeNull();
  });

  it("re-picking the current value closes without firing onChange", () => {
    const onChange = renderSelect();
    fireEvent.click(screen.getByLabelText("Display language"));
    fireEvent.click(screen.getByRole("option", { name: "中文" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Escape and outside mousedown close the menu", () => {
    renderSelect();
    const trigger = screen.getByLabelText("Display language");
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("owns the TOPMOST overlay while open, above a settings-level overlay below it", () => {
    // The fix: an open Select registers at cardMenu level (above settings), so
    // a Settings modal below defers its Escape to the dropdown instead of both
    // closing at once (adversarial review 2026-07-15).
    pushOverlay("settings-below", OVERLAY_Z.settings);
    try {
      renderSelect();
      const trigger = screen.getByLabelText("Display language");
      expect(topOverlay()).toBe("settings-below"); // closed: settings is top
      fireEvent.click(trigger); // open
      expect(topOverlay()).not.toBe("settings-below"); // the Select is now top
      fireEvent.keyDown(document, { key: "Escape" }); // close
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(topOverlay()).toBe("settings-below"); // settings regains top
    } finally {
      popOverlay("settings-below");
    }
  });

  it("a disabled option shows its hint, is skipped by the arrows, and does not pick (ADR 0088 §21)", () => {
    const onChange = vi.fn();
    renderWithLocale(
      <Select
        value="deepseek"
        options={[
          { value: "deepseek", label: "DeepSeek" },
          {
            value: "anthropic",
            label: "Claude",
            disabled: true,
            hint: "Needs a key",
          },
          { value: "openai", label: "GPT" },
        ]}
        onChange={onChange}
        ariaLabel="Provider"
      />,
    );
    fireEvent.click(screen.getByLabelText("Provider"));
    const claude = screen.getByRole("option", { name: /Claude/ });
    expect(claude.getAttribute("aria-disabled")).toBe("true");
    expect(claude.textContent).toContain("Needs a key");
    fireEvent.click(claude);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeNull();
    // The arrows walk past it: DeepSeek, then GPT.
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("GPT");
  });

  it("an option's icon sits before its label, and the pick's on the trigger; options without one have none", () => {
    renderWithLocale(
      <Select
        value="a"
        options={[
          { value: "a", label: "DeepSeek Pro", icon: "deepseek.png" },
          { value: "b", label: "Plain" },
        ]}
        onChange={vi.fn()}
        ariaLabel="Model"
      />,
    );
    const trigger = screen.getByLabelText("Model");
    expect(trigger.querySelector("img")?.getAttribute("src")).toBe(
      "deepseek.png",
    );
    expect(trigger.textContent).toBe("DeepSeek Pro");
    fireEvent.click(trigger);
    const [withIcon, plain] = screen.getAllByRole("option");
    expect(withIcon?.querySelector("img")?.getAttribute("alt")).toBe("");
    expect(plain?.querySelector("img")).toBeNull();
  });

  it("a floating menu sits at the body, outside the box that holds its trigger; a press in it is not outside, Tab and a scroll close it (owner 2026-12-03)", () => {
    const onChange = vi.fn();
    const { container } = renderWithLocale(
      <div className="clipping-box">
        <Select
          floating
          value="a"
          options={[
            { value: "a", label: "DeepSeek Pro" },
            { value: "b", label: "GPT-6.2 Sol", startsGroup: true },
          ]}
          onChange={onChange}
          ariaLabel="Brick model"
        />
      </div>,
    );
    const trigger = screen.getByLabelText("Brick model");
    fireEvent.click(trigger);
    const menu = screen.getByRole("listbox");
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.classList.contains("is-floating")).toBe(true);
    expect(menu.querySelectorAll(".settings-select__sep")).toHaveLength(1);
    // A press inside the menu is not an outside press.
    fireEvent.mouseDown(screen.getByRole("option", { name: "GPT-6.2 Sol" }));
    expect(screen.queryByRole("listbox")).not.toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "GPT-6.2 Sol" }));
    expect(onChange).toHaveBeenCalledWith("b");
    // Tab closes it and hands focus back to the trigger.
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Tab" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
    // A scroll of the page under it closes it.
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.scroll(container);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
});
