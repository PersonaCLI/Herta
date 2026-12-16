import type { ProviderId } from "../ipc/bridge-types.js";
import type { MessageKey } from "./keys.js";

/** What each provider is called wherever the interface names one. */
export const PROVIDER_NAME: Readonly<Record<ProviderId, MessageKey>> = {
  deepseek: "keys.provider.deepseek",
  anthropic: "keys.provider.anthropic",
  openai: "keys.provider.openai",
  gemini: "keys.provider.gemini",
};
