import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  normalizeRoomSettings,
  ROOM_SETTINGS_DEFAULT,
} from "../shared/room.js";
import { updateSettingsSection } from "./app-global-settings.js";
import { settingsForBackup, takeSettings } from "./backup-settings.js";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "herta-backup-settings-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Machine {
  readonly userData: string;
  readonly root: string;
}

async function machine(
  name: string,
  user?: unknown,
  app?: unknown,
): Promise<Machine> {
  const m = { userData: join(dir, name, "data"), root: join(dir, name) };
  await mkdir(m.userData, { recursive: true });
  await mkdir(join(m.root, ".herta"), { recursive: true });
  if (user !== undefined) {
    await writeFile(join(m.userData, "settings.json"), JSON.stringify(user));
  }
  if (app !== undefined) {
    await writeFile(
      join(m.root, ".herta", "settings.json"),
      JSON.stringify(app),
    );
  }
  return m;
}

const read = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8"));
const user = (m: Machine) => read(join(m.userData, "settings.json"));
const app = (m: Machine) => read(join(m.root, ".herta", "settings.json"));

const OLD_USER = {
  locale: "zh",
  theme: "dark",
  cleanVoice: true,
  flow: { enabled: true, topics: ["ai"] },
  windowState: {
    width: 900,
    height: 700,
    maximized: true,
    fullScreen: false,
  },
  minimaxVoice: {
    voiceId: "v",
    host: "https://api.minimaxi.com",
    clonedAt: "2026-12-01T00:00:00Z",
  },
};
const OLD_APP = {
  dream: { enabled: true },
  backend: { thinking: "max" },
  models: { actor: "gpt-6.3-sol", typed: [{ id: "gpt-6.3-sol" }] },
};

it("leaves out what belongs to the machine", async () => {
  const old = await machine("old", OLD_USER, { ...OLD_APP, other: 1 });
  expect(await settingsForBackup(old.userData, old.root)).toEqual({
    user: {
      locale: "zh",
      theme: "dark",
      cleanVoice: true,
      flow: { enabled: true, topics: ["ai"] },
    },
    app: OLD_APP,
  });
});

it("a new machine takes them all", async () => {
  const old = await machine("old", OLD_USER, OLD_APP);
  const fresh = await machine("fresh");
  const kept = await settingsForBackup(old.userData, old.root);
  expect(await takeSettings(kept, fresh.userData, fresh.root)).toBe(true);
  expect(await settingsForBackup(fresh.userData, fresh.root)).toEqual(kept);
  // A second time there is nothing left to take.
  expect(await takeSettings(kept, fresh.userData, fresh.root)).toBe(false);
});

it("a choice made on this machine stays", async () => {
  const here = await machine(
    "here",
    { theme: "light", closeToTray: false },
    { models: { backend: "deepseek-flash", typed: [{ id: "gpt-7" }] } },
  );
  const from = {
    user: { theme: "dark", closeToTray: true, keepAwake: false },
    app: OLD_APP,
  };
  expect(await takeSettings(from, here.userData, here.root)).toBe(true);
  expect(await user(here)).toEqual({
    theme: "light",
    closeToTray: false,
    keepAwake: false,
  });
  expect(await app(here)).toEqual({
    dream: { enabled: true },
    backend: { thinking: "max" },
    models: {
      actor: "gpt-6.3-sol",
      backend: "deepseek-flash",
      typed: [{ id: "gpt-7" }, { id: "gpt-6.3-sol" }],
    },
  });
});

it("closing to the tray is not taken where a tray cannot be counted on", async () => {
  const from = { user: { closeToTray: true, theme: "dark" } };
  const linux = await machine("linux");
  await takeSettings(from, linux.userData, linux.root, "linux");
  expect(await user(linux)).toEqual({ theme: "dark" });
  const mac = await machine("mac");
  await takeSettings(from, mac.userData, mac.root, "darwin");
  expect(await user(mac)).toEqual({ theme: "dark", closeToTray: true });
});

it("a section its host writes from memory before the restart keeps what was restored", async () => {
  const here = await machine("here");
  const room = {
    on: true,
    form: "rest",
    standby: false,
    standbyMinutes: 30,
    knowsWayBack: false,
  };
  await takeSettings({ user: { room } }, here.userData, here.root);
  // The room's host read none at its start. Leaving the room by the monitor
  // stores that the way back is known.
  const write = (m: Machine) =>
    updateSettingsSection(
      m.userData,
      "room",
      normalizeRoomSettings,
      ROOM_SETTINGS_DEFAULT,
      { ...ROOM_SETTINGS_DEFAULT, knowsWayBack: true },
    );
  await write(here);
  expect(await user(here)).toEqual({ room: { ...room, knowsWayBack: true } });
  // Where nothing was stored, the whole section is.
  const plain = await machine("plain", { theme: "dark" });
  await write(plain);
  expect(await user(plain)).toEqual({
    theme: "dark",
    room: { ...ROOM_SETTINGS_DEFAULT, knowsWayBack: true },
  });
});

it("a field that is wrong costs that field, and nothing else is taken", async () => {
  const here = await machine("here", { locale: "en" });
  const from = {
    user: {
      theme: "purple",
      notifications: "yes",
      keepAwake: true,
      windowState: { width: 1 },
      deepseekKey: "sk-x",
    },
    app: { dream: 5, models: { typed: [{}, null, "x"] }, permissions: {} },
  };
  await takeSettings(from, here.userData, here.root);
  expect(await user(here)).toEqual({ locale: "en", keepAwake: true });
  expect(await app(here)).toEqual({ models: { typed: [{}, null, "x"] } });
  for (const nothing of [null, 5, "x", [], { user: 1, app: null }]) {
    expect(await takeSettings(nothing, here.userData, here.root)).toBe(false);
  }
});
