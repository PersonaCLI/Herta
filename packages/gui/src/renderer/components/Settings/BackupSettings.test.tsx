import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BackupState } from "../../../shared/backup-state.js";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import type { HertaBridge } from "../../ipc/bridge-types.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import { BackupSettings, fileSize } from "./BackupSettings.js";

function pane(bridge: HertaBridge, locale: "zh" | "en" = "zh"): void {
  renderWithLocale(
    <HertaBridgeProvider bridge={bridge}>
      <BackupSettings />
    </HertaBridgeProvider>,
    { locale },
  );
}

const status = (): string => screen.getByTestId("backup-status").textContent;

async function shown(state: BackupState, locale: "zh" | "en" = "zh") {
  const mock = createMockHertaBridge();
  pane(mock.bridge, locale);
  await act(async () => mock.emitBackup(state));
  return mock;
}

describe("Settings → 备份 (ADR 0097)", () => {
  it("says what a backup holds and what it does not", () => {
    pane(createMockHertaBridge().bridge);
    expect(screen.getByText(/包含全部会话、附件/)).toBeTruthy();
    expect(
      screen.getByText(
        /API 密钥和你选择的项目文件夹（包括存放在其中的会话附件）不在/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/备份文件未加密/)).toBeTruthy();
  });

  it("asks main for a backup, shows how far it is, and can stop it", async () => {
    const mock = createMockHertaBridge();
    pane(mock.bridge);
    fireEvent.click(screen.getByRole("button", { name: "创建…" }));
    expect(mock.calls.backup).toEqual(["save"]);
    await act(async () =>
      mock.emitBackup({ phase: "saving", progress: 0.429 }),
    );
    expect(status()).toBe("正在备份 42%");
    expect(screen.getByRole("progressbar").ariaValueNow).toBe("42");
    // The other job waits its turn.
    expect(
      (screen.getByRole("button", { name: "选择文件…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(mock.calls.backup).toEqual(["save", "cancel"]);
    await act(async () =>
      mock.emitBackup({
        phase: "saved",
        sessions: 12,
        bytes: 1.5 * 1024 ** 3,
        leftOut: 2,
      }),
    );
    expect(status()).toBe(
      "备份已完成，包含 12 个会话，大小为 1.5 GB。有 2 个文件无法读取或为链接，未包含在内。",
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("restores a chosen file only after it was shown", async () => {
    const mock = createMockHertaBridge();
    pane(mock.bridge);
    fireEvent.click(screen.getByRole("button", { name: "选择文件…" }));
    expect(screen.queryByRole("button", { name: "恢复" })).toBeNull();
    await act(async () =>
      mock.emitBackup({
        phase: "chosen",
        createdAt: new Date(2026, 11, 26, 14, 5).toISOString(),
        sessions: 12,
        present: 3,
      }),
    );
    expect(screen.getByText("2026年12月26日 14:05 的备份")).toBeTruthy();
    expect(
      screen.getByText(
        "包含 12 个会话，其中 3 个已在本机。请仅恢复由本人保存的备份文件。",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    expect(mock.calls.backup).toEqual(["choose", "restore"]);
  });

  it("says everything that did not come along", async () => {
    await shown({
      phase: "restored",
      added: 9,
      present: 3,
      missing: 1,
      dreams: "kept",
      settings: true,
    });
    expect(status()).toBe(
      "恢复已完成，新增 9 个会话。另有 3 个会话已在本机，保持不变。有 1 个文件未能恢复。本机已有黑塔的入梦记忆，备份中的入梦记忆未加入。恢复的设置将在重启应用后生效。",
    );
  });

  it("and only that", async () => {
    await shown({
      phase: "restored",
      added: 9,
      present: 0,
      missing: 0,
      dreams: "restored",
      settings: false,
    });
    expect(status()).toBe("恢复已完成，新增 9 个会话。");
  });

  it("a failure names its reason, and what was restored by then", async () => {
    await shown(
      { phase: "failed", of: "restore", reason: "disk_full", added: 4 },
      "en",
    );
    expect(status()).toBe(
      "There is not enough disk space. Free some space, then restore again. Sessions restored so far are kept: 4. Restore the same backup again to continue.",
    );
    expect(screen.getByTestId("backup-status").className).toContain("is-error");
  });

  it("a job begun before the pane was opened is shown", async () => {
    pane(
      createMockHertaBridge({
        backupState: { phase: "restoring", progress: 0.5 },
      }).bridge,
    );
    await waitFor(() => expect(status()).toBe("正在恢复 50%"));
  });

  it("without the bridge's part it offers nothing", () => {
    const { bridge } = createMockHertaBridge();
    const { backup: _none, ...rest } = bridge;
    pane(rest as HertaBridge);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("此环境不支持备份")).toBeTruthy();
  });
});

it.each([
  [0, "0.0 KB"],
  [900, "0.9 KB"],
  [300 * 1024, "300 KB"],
  [1000 * 1024, "1.0 MB"],
  [42.4 * 1024 ** 2, "42 MB"],
  [1.44 * 1024 ** 4, "1.4 TB"],
])("a file of %d bytes is %s", (bytes, text) => {
  expect(fileSize(bytes)).toBe(text);
});
