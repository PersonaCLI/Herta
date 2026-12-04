import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { popOverlay, pushOverlay } from "../../lib/overlay-stack.js";
import { Dialog } from "./Dialog.js";

interface HarnessProps {
  readonly id?: string;
  readonly z?: number;
  readonly initialOpen?: boolean;
  readonly onDismiss?: () => void;
  readonly restoreFallback?: () => HTMLElement | null;
  readonly dismissOnOutside?: () => boolean;
  readonly children?: ReactNode;
  /** Hands the test a way to close the dialog the way a surface would. */
  readonly expose?: (setOpen: (open: boolean) => void) => void;
}

/** A surface over the shell: a trigger that opens it, a dismiss that closes. */
function Harness(props: HarnessProps): JSX.Element {
  const id = props.id ?? "test";
  const [open, setOpen] = useState(props.initialOpen ?? false);
  props.expose?.(setOpen);
  return (
    <>
      <button
        type="button"
        data-testid={`open-${id}`}
        onClick={() => setOpen(true)}
      >
        open {id}
      </button>
      <Dialog
        id={id}
        z={props.z ?? 60}
        open={open}
        onDismiss={() => {
          props.onDismiss?.();
          setOpen(false);
        }}
        label={`dialog ${id}`}
        className={`card-${id}`}
        testId={`scrim-${id}`}
        restoreFallback={props.restoreFallback}
        dismissOnOutside={props.dismissOnOutside}
      >
        {props.children ?? (
          <>
            <button type="button">first {id}</button>
            <button type="button">last {id}</button>
          </>
        )}
      </Dialog>
    </>
  );
}

/** Focus the trigger and open the dialog from it, as a hand would. */
function openFrom(id = "test"): HTMLElement {
  const trigger = screen.getByTestId(`open-${id}`);
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

const card = (id = "test"): HTMLElement =>
  screen.getByRole("dialog", { name: `dialog ${id}` });
const scrim = (id = "test"): HTMLElement | null =>
  screen.queryByTestId(`scrim-${id}`);
const isOpen = (id = "test"): boolean => {
  const s = scrim(id);
  return s !== null && !s.classList.contains("is-out");
};

describe("Dialog — the dialogs' one behaviour shell (ADR 0089 slice 6)", () => {
  it("renders nothing closed; open, a modal card over a scrim with the focus in it", () => {
    render(<Harness />);
    expect(scrim()).toBeNull();
    openFrom();
    const c = card();
    expect(c.getAttribute("aria-modal")).toBe("true");
    expect(c.className).toBe("dialog card-test");
    expect(scrim()?.className).toBe("scrim");
    expect(document.activeElement).toBe(c);
  });

  it("the focus goes to `initialFocus` when one is given", () => {
    function WithField(): JSX.Element {
      const field = useRef<HTMLInputElement>(null);
      return (
        <Dialog
          id="field"
          z={60}
          open
          onDismiss={() => {}}
          label="dialog field"
          initialFocus={field}
        >
          <input ref={field} aria-label="key" />
        </Dialog>
      );
    }
    render(<WithField />);
    expect(document.activeElement).toBe(screen.getByLabelText("key"));
  });

  it("Escape dismisses, and the focus goes back to what opened it", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);
    const trigger = openFrom();
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("a press outside the card dismisses, keeps the press from moving the focus, and the focus goes back", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);
    const trigger = openFrom();
    // Inside the card: nothing.
    expect(fireEvent.mouseDown(card())).toBe(true);
    expect(onDismiss).not.toHaveBeenCalled();
    // On the scrim: dismissed, and the press's default (a focus move to
    // the page's body) is stopped.
    expect(fireEvent.mouseDown(scrim() as HTMLElement)).toBe(false);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("a close of the surface's own (a button, a save) gives the focus back too", () => {
    let setOpen: (open: boolean) => void = () => {};
    render(<Harness expose={(s) => (setOpen = s)} />);
    const trigger = openFrom();
    act(() => setOpen(false));
    expect(document.activeElement).toBe(trigger);
  });

  it("the focus is not pulled back from somewhere it has moved on purpose", () => {
    let setOpen: (open: boolean) => void = () => {};
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      render(<Harness expose={(s) => (setOpen = s)} />);
      openFrom();
      elsewhere.focus();
      act(() => setOpen(false));
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });

  it("with what opened it gone, the focus goes to the fallback; with no fallback, it leaves the card", () => {
    const fallback = document.createElement("button");
    document.body.append(fallback);
    try {
      const first = render(
        <Harness initialOpen restoreFallback={() => fallback} />,
      );
      fireEvent.keyDown(document, { key: "Escape" });
      expect(document.activeElement).toBe(fallback);
      first.unmount();
      fallback.blur();
      render(<Harness initialOpen />);
      expect(document.activeElement).toBe(card());
      fireEvent.keyDown(document, { key: "Escape" });
      expect(document.activeElement).toBe(document.body);
    } finally {
      fallback.remove();
    }
  });

  it("the window's own buttons are not outside", () => {
    const onDismiss = vi.fn();
    const controls = document.createElement("div");
    controls.className = "window-controls";
    const minimise = document.createElement("button");
    controls.append(minimise);
    document.body.append(controls);
    try {
      render(<Harness initialOpen onDismiss={onDismiss} />);
      expect(fireEvent.mouseDown(minimise)).toBe(true);
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      controls.remove();
    }
  });

  it("`dismissOnOutside` saying no keeps the dialog — and the focus — where they are", () => {
    const onDismiss = vi.fn();
    render(
      <Harness initialOpen onDismiss={onDismiss} dismissOnOutside={() => false}>
        <input aria-label="key" />
      </Harness>,
    );
    const field = screen.getByLabelText("key");
    field.focus();
    expect(fireEvent.mouseDown(scrim() as HTMLElement)).toBe(false);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    // Escape still dismisses.
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  describe("Tab stays in the card", () => {
    it("wraps at both ends and skips a disabled control", () => {
      render(
        <Harness initialOpen>
          <button type="button">a</button>
          <button type="button">b</button>
          <button type="button" disabled>
            c
          </button>
        </Harness>,
      );
      const a = screen.getByText("a");
      const b = screen.getByText("b");
      b.focus();
      fireEvent.keyDown(b, { key: "Tab" });
      expect(document.activeElement).toBe(a);
      fireEvent.keyDown(a, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(b);
      // Shift+Tab from the card itself goes to the last control.
      card().focus();
      fireEvent.keyDown(card(), { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(b);
    });

    it("brings a focus that is outside the card back in", () => {
      const outside = document.createElement("button");
      document.body.append(outside);
      try {
        render(<Harness initialOpen />);
        outside.focus();
        fireEvent.keyDown(outside, { key: "Tab" });
        expect(document.activeElement).toBe(screen.getByText("first test"));
        outside.focus();
        fireEvent.keyDown(outside, { key: "Tab", shiftKey: true });
        expect(document.activeElement).toBe(screen.getByText("last test"));
      } finally {
        outside.remove();
      }
    });

    it("with nothing in the card to take it, the card keeps the focus", () => {
      render(
        <Harness initialOpen>
          <p>only words</p>
        </Harness>,
      );
      const e = fireEvent.keyDown(card(), { key: "Tab" });
      expect(e).toBe(false);
      expect(document.activeElement).toBe(card());
    });
  });

  describe("stacked, only the dialog on top answers", () => {
    function Two(): JSX.Element {
      return (
        <>
          <Harness id="under" z={60} />
          <Harness id="over" z={66} />
        </>
      );
    }

    it("Escape, Tab and a press on the upper backdrop are the upper dialog's alone", () => {
      render(<Two />);
      openFrom("under");
      const inUnder = screen.getByText("first under");
      inUnder.focus();
      fireEvent.click(screen.getByTestId("open-over"));
      expect(document.activeElement).toBe(card("over"));
      // Tab: the upper card's trap, not the lower one's.
      fireEvent.keyDown(card("over"), { key: "Tab" });
      expect(card("over").contains(document.activeElement)).toBe(true);
      // Escape: the upper one closes, the focus goes back into the lower.
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
      expect(isOpen("over")).toBe(false);
      expect(isOpen("under")).toBe(true);
      expect(document.activeElement).toBe(inUnder);
      // A press on the upper backdrop closes the upper one alone.
      fireEvent.click(screen.getByTestId("open-over"));
      fireEvent.mouseDown(scrim("over") as HTMLElement);
      expect(isOpen("over")).toBe(false);
      expect(isOpen("under")).toBe(true);
    });

    it("decided by who was on top when the press BEGAN: an upper dialog gone before the press reaches the document does not hand the press to the one under it", () => {
      let closeOver: (open: boolean) => void = () => {};
      render(
        <>
          <Harness id="under" z={60} />
          <Harness id="over" z={66} expose={(s) => (closeOver = s)} />
        </>,
      );
      openFrom("under");
      fireEvent.click(screen.getByTestId("open-over"));
      // The browser's timing, by hand: the upper dialog's close lands in
      // React between the press's listeners — after the capture phase,
      // before the document's.
      const closeMidPress = (): void => {
        flushSync(() => closeOver(false));
      };
      window.addEventListener("mousedown", closeMidPress, { capture: true });
      try {
        fireEvent.mouseDown(scrim("over") as HTMLElement);
      } finally {
        window.removeEventListener("mousedown", closeMidPress, {
          capture: true,
        });
      }
      expect(isOpen("over")).toBe(false);
      expect(isOpen("under")).toBe(true);
    });

    it("an overlay above that is not a dialog (a menu) takes Escape first", () => {
      const onDismiss = vi.fn();
      render(<Harness initialOpen onDismiss={onDismiss} />);
      act(() => pushOverlay("menu", 70));
      try {
        fireEvent.keyDown(document, { key: "Escape" });
        expect(onDismiss).not.toHaveBeenCalled();
      } finally {
        act(() => popOverlay("menu"));
      }
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });
  });

  it("leaves with the exit — hidden from assistive technology and out of reach while it plays — then is gone; a reopen during it takes the card back", async () => {
    render(<Harness />);
    openFrom();
    fireEvent.keyDown(document, { key: "Escape" });
    const s = scrim() as HTMLElement & { inert?: boolean };
    expect(s.classList.contains("is-out")).toBe(true);
    expect(s.getAttribute("aria-hidden")).toBe("true");
    expect(s.inert).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    // A reopen mid-exit: the same card, open again.
    openFrom();
    expect(isOpen()).toBe(true);
    expect(s.getAttribute("aria-hidden")).toBeNull();
    expect(s.inert).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(scrim()).toBeNull());
  });
});
