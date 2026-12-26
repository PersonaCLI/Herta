import { isDeepStrictEqual } from "node:util";
import {
  defaultCloseToTray,
  type GlobalSettings,
  parseGlobalSettings,
  readGlobalSettings,
  updateGlobalSettings,
} from "./app-global-settings.js";
import {
  type AppSettings,
  readAppSettings,
  updateAppSettings,
} from "./app-settings.js";

/**
 * The settings a backup carries, and how a machine takes them over (ADR
 * 0097). Two files hold them: the user's own and the app folder's. Keys and
 * permission choices are in neither.
 */

/** Which of the user's settings go along. Every one is named, so a new one
 *  does not compile until somebody has decided. */
const USER_SETTINGS: Readonly<Record<keyof GlobalSettings, boolean>> = {
  locale: true,
  closeToTray: true,
  autoUpdate: true,
  theme: true,
  interactionLanguage: true,
  realtimeVoice: true,
  voiceEngine: true,
  cleanVoice: true,
  spokenEnglish: true,
  notifications: true,
  keepAwake: true,
  pdfPictureTranscripts: true,
  composerPredictions: true,
  flow: true,
  room: true,
  // This machine's screens.
  windowState: false,
  // The platform's own list finds the clone again once the key is entered.
  minimaxVoice: false,
};

/** The app folder's, by section: a new field of one goes along with it. */
const APP_SETTINGS: Readonly<Record<keyof AppSettings, true>> = {
  dream: true,
  backend: true,
  models: true,
};

type Section = Readonly<Record<string, unknown>>;

const section = (v: unknown): Section =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Section)
    : {};

const keysOf = <K extends string>(
  table: Readonly<Record<K, boolean>>,
): readonly K[] => (Object.keys(table) as K[]).filter((k) => table[k]);

function only(of: Section, keys: readonly string[]): Section {
  return Object.fromEntries(
    keys.filter((k) => of[k] !== undefined).map((k) => [k, of[k]]),
  );
}

/** What goes into a backup. */
export async function settingsForBackup(
  userData: string,
  root: string,
): Promise<unknown> {
  return {
    user: only(
      (await readGlobalSettings(userData)) as Section,
      keysOf(USER_SETTINGS),
    ),
    app: only((await readAppSettings(root)) as Section, keysOf(APP_SETTINGS)),
  };
}

/** The user's settings with what they lack of the backup's. */
function joinUserSettings(
  here: GlobalSettings,
  theirs: unknown,
  platform: NodeJS.Platform,
): GlobalSettings {
  const from = section(theirs);
  const added = keysOf(USER_SETTINGS)
    .filter((k) => here[k] === undefined && from[k] !== undefined)
    // Where a tray cannot be counted on, a window closed to it looks gone.
    .filter((k) => k !== "closeToTray" || defaultCloseToTray(platform))
    // Checked one by one: read as a file, a single bad field would lose the
    // rest.
    .map((k) => parseGlobalSettings({ [k]: from[k] }));
  return Object.assign({}, ...added, here) as GlobalSettings;
}

/** The app folder's, joined within each section. */
function joinAppSettings(here: AppSettings, theirs: unknown): AppSettings {
  const from = section(theirs);
  const joined: Record<string, unknown> = { ...here };
  for (const key of keysOf(APP_SETTINGS)) {
    const both = { ...section(from[key]), ...section(here[key]) };
    if (Object.keys(both).length > 0) joined[key] = both;
  }
  // The checked models of both (ADR 0088 amendment 2026-12-04), each once.
  const typed = new Map<unknown, unknown>();
  for (const list of [here.models?.typed, section(from.models).typed]) {
    for (const m of Array.isArray(list) ? list : []) {
      const { id } = section(m);
      if (typeof id === "string" && !typed.has(id)) typed.set(id, m);
    }
  }
  if (typed.size > 0) {
    joined.models = { ...section(joined.models), typed: [...typed.values()] };
  }
  return joined as AppSettings;
}

/** Take over what this machine has no choice of its own for. Resolves to
 *  whether there was anything; the app reads it at its next start. */
export async function takeSettings(
  from: unknown,
  userData: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const { user, app } = section(from);
  let taken = false;
  const noting =
    <T>(join: (here: T) => T) =>
    (here: T): T => {
      const next = join(here);
      if (!isDeepStrictEqual(next, here)) taken = true;
      return next;
    };
  await updateGlobalSettings(
    userData,
    noting((here) => joinUserSettings(here, user, platform)),
  );
  await updateAppSettings(
    root,
    noting((here) => joinAppSettings(here, app)),
  );
  return taken;
}
