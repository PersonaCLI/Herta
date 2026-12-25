import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SettingsModal } from "../components/Settings/SettingsModal.js";
import { Sidebar } from "../components/Sidebar/Sidebar.js";
import { HertaBridgeProvider } from "../context/HertaBridgeContext.js";
import { LocaleProvider } from "../i18n/LocaleProvider.js";
import type { UpdateState } from "../ipc/bridge-types.js";
import { createMockHertaBridge } from "../ipc/mock-bridge.js";
import { useUpdateReady } from "./useUpdateReady.js";

function Probe(): JSX.Element {
  return <output>{useUpdateReady() ? "ready" : "not"}</output>;
}

const wrap = (bridge: unknown, ui: JSX.Element): JSX.Element => (
  <LocaleProvider locale="en" onLocaleChange={() => undefined}>
    <HertaBridgeProvider bridge={bridge as never}>{ui}</HertaBridgeProvider>
  </LocaleProvider>
);

describe("useUpdateReady (ADR 0092)", () => {
  it("is true from the snapshot when the download ended before the window loaded", async () => {
    const mock = createMockHertaBridge({
      updateState: { phase: "ready", version: "0.2.1" },
    });
    render(wrap(mock.bridge, <Probe />));
    expect(await screen.findByText("ready")).toBeInTheDocument();
  });

  it("follows the changes, and an older answer never overrules a newer change", async () => {
    let answer: (s: UpdateState) => void = () => undefined;
    const mock = createMockHertaBridge();
    const bridge = {
      ...mock.bridge,
      getUpdateState: () =>
        new Promise<UpdateState>((r) => {
          answer = r;
        }),
    };
    render(wrap(bridge, <Probe />));
    act(() => mock.emitUpdate({ phase: "ready", version: "0.2.1" }));
    expect(screen.getByText("ready")).toBeInTheDocument();
    await act(async () => answer({ phase: "downloading", version: "0.2.1" }));
    expect(screen.getByText("ready")).toBeInTheDocument();
    act(() => mock.emitUpdate({ phase: "idle" }));
    expect(screen.getByText("not")).toBeInTheDocument();
  });

  it("asked before main has its updater (the call is refused): the first change says it", async () => {
    const mock = createMockHertaBridge();
    const bridge = {
      ...mock.bridge,
      getUpdateState: async () => {
        throw new Error("No handler registered for 'update:status'");
      },
    };
    render(wrap(bridge, <Probe />));
    act(() => mock.emitUpdate({ phase: "ready", version: "0.2.1" }));
    expect(await screen.findByText("ready")).toBeInTheDocument();
  });

  it("a bridge without updates (the website's demo) never shows the dot", () => {
    const mock = createMockHertaBridge();
    const bridge = {
      ...mock.bridge,
      getUpdateState: undefined,
      onUpdate: undefined,
    };
    render(wrap(bridge, <Probe />));
    expect(screen.getByText("not")).toBeInTheDocument();
  });
});

describe("where the dot shows (ADR 0092)", () => {
  it("the sidebar's Settings row carries it and says it, only while an update waits", async () => {
    const mock = createMockHertaBridge();
    const { container } = render(wrap(mock.bridge, <Sidebar />));
    const row = await screen.findByRole("button", { name: "Settings" });
    expect(row.querySelector(".update-dot")).toBeNull();
    act(() => mock.emitUpdate({ phase: "downloading", version: "0.2.1" }));
    expect(container.querySelector(".update-dot")).toBeNull();
    act(() => mock.emitUpdate({ phase: "ready", version: "0.2.1" }));
    expect(
      screen
        .getByRole("button", { name: "Settings, update ready" })
        .querySelector(".update-dot"),
    ).not.toBeNull();
  });

  it("in Settings it stands beside the Update section, and beside no other", () => {
    const mock = createMockHertaBridge();
    render(wrap(mock.bridge, <SettingsModal open onClose={() => undefined} />));
    act(() => mock.emitUpdate({ phase: "ready", version: "0.2.1" }));
    const dots = document.querySelectorAll(".settings-nav .update-dot");
    expect(dots).toHaveLength(1);
    expect(dots[0]?.closest("button")).toHaveTextContent("Updates");
    expect(dots[0]).toHaveAttribute("aria-label", "Update ready");
  });
});
