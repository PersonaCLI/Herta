import type { MessageKey } from "../i18n/keys.js";

/** What this system calls the place a deleted file can come back from. */
export function binKey(platform: string): MessageKey {
  if (platform === "darwin") return "bin.mac";
  return platform === "win32" ? "bin.windows" : "bin.linux";
}
