import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ROOM_SETTINGS_DEFAULT } from "../../../shared/room.js";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { makeT } from "../../i18n/LocaleProvider.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import { type RoomBridgeOpts, withRoom } from "../../test-utils/room-bridge.js";
import { RoomSettingsPane, roomDecisionLines } from "./RoomSettingsPane.js";

function setup(opts: RoomBridgeOpts | null = {}, locale: "en" | "zh" = "en") {
  const mock = createMockHertaBridge();
  const room = opts === null ? null : withRoom(mock.bridge, opts);
  renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <RoomSettingsPane />
    </HertaBridgeProvider>,
    { locale },
  );
  return { mock, room };
}

describe("Settings → Off-screen (ADR 0090 §11)", () => {
  it("shows the switch, the form and which form this PC draws and why", async () => {
    setup({
      decision: { form: "rest", passed: [{ form: "live", why: "memory" }] },
    });
    expect(
      await screen.findByText("This PC draws: Rest view."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Not Touchable scene: This PC has less than 16 GB of memory.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Turn on Off-screen" }),
    ).toBeChecked();
  });

  it("writes a change, and asks main for its decision again", async () => {
    const { room } = setup();
    await screen.findByText("This PC draws: Touchable scene.");
    const before = room?.calls.decision ?? 0;
    fireEvent.click(screen.getByRole("switch", { name: "Turn on Off-screen" }));
    await waitFor(() =>
      expect(room?.calls.setSettings).toEqual([
        { ...ROOM_SETTINGS_DEFAULT, on: false },
      ]),
    );
    await waitFor(() => expect(room?.calls.decision).toBeGreaterThan(before));
    expect(
      await screen.findByText("Off-screen is turned off."),
    ).toBeInTheDocument();
  });

  it("asks main again each time it opens: the memory that is free has changed", async () => {
    const mock = createMockHertaBridge();
    const room = withRoom(mock.bridge);
    const page = (
      <HertaBridgeProvider bridge={mock.bridge}>
        <RoomSettingsPane />
      </HertaBridgeProvider>
    );
    const first = renderWithLocale(page, { locale: "en" });
    await screen.findByText("This PC draws: Touchable scene.");
    first.unmount();
    room.state.decision = {
      form: "rest",
      passed: [{ form: "live", why: "free_memory" }],
    };
    renderWithLocale(page, { locale: "en" });
    expect(
      await screen.findByText("This PC draws: Rest view."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Not Touchable scene: Too little memory is free at the moment. Please close other programs and try again.",
      ),
    ).toBeInTheDocument();
  });

  it("turns standby on or off and sets its wait", async () => {
    const { room } = setup();
    await screen.findByText("This PC draws: Touchable scene.");
    const standby = screen.getByRole("switch", { name: "Enter when idle" });
    expect(standby).toBeChecked();
    fireEvent.click(standby);
    await waitFor(() =>
      expect(room?.calls.setSettings).toEqual([
        { ...ROOM_SETTINGS_DEFAULT, standby: false },
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Wait" }));
    expect(
      screen.getAllByRole("option").map((o) => o.textContent?.trim()),
    ).toEqual(["5 minutes", "10 minutes", "15 minutes", "30 minutes"]);
    fireEvent.click(screen.getByRole("option", { name: "30 minutes" }));
    await waitFor(() =>
      expect(room?.calls.setSettings.at(-1)).toEqual({
        ...ROOM_SETTINGS_DEFAULT,
        standby: false,
        standbyMinutes: 30,
      }),
    );
  });

  it("shows standby as off, and out of reach, while the room is off", async () => {
    setup({ settings: { ...ROOM_SETTINGS_DEFAULT, on: false } });
    await screen.findByText("Off-screen is turned off.");
    const standby = screen.getByRole("switch", { name: "Enter when idle" });
    expect(standby).not.toBeChecked();
    expect(standby).toBeDisabled();
  });

  it("says when a change could not be saved, and puts the old value back", async () => {
    setup({ failSetSettings: true });
    await screen.findByText("This PC draws: Touchable scene.");
    fireEvent.click(screen.getByRole("switch", { name: "Turn on Off-screen" }));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Turn on Off-screen" }),
    ).toBeChecked();
  });

  it("says the room is not offered where the bridge has none", async () => {
    setup(null);
    await act(async () => {});
    expect(
      screen.getByRole("switch", { name: "Turn on Off-screen" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Off-screen is not offered on this PC."),
    ).toBeInTheDocument();
  });
});

describe("roomDecisionLines", () => {
  const t = makeT("zh");
  it("words every reason main gives, and never shows one raw", () => {
    const reasons = [
      "platform",
      "choice",
      "failed",
      "data",
      "no_adapter",
      "software_adapter",
      "features",
      "limits",
      "memory",
      "free_memory",
      "a_new_reason",
    ];
    const lines = roomDecisionLines(t, ROOM_SETTINGS_DEFAULT, {
      form: null,
      passed: reasons.map((why) => ({ form: "flat" as const, why })),
    });
    expect(lines[0]).toBe("本机不提供离屏。");
    expect(lines).toHaveLength(reasons.length + 1);
    for (const line of lines) expect(line).not.toMatch(/[a-z_]{4,}/);
    expect(lines.at(-1)).toBe("未采用仅图片：原因未能确定。");
  });

  it("says the room is off, or that the check is still running", () => {
    expect(
      roomDecisionLines(t, { ...ROOM_SETTINGS_DEFAULT, on: false }, null),
    ).toEqual(["离屏已关闭。"]);
    expect(roomDecisionLines(t, ROOM_SETTINGS_DEFAULT, null)).toEqual([
      "正在检查本机可绘制的形态。",
    ]);
  });
});
