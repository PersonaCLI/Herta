import {
  DEFAULT_BANZHUAN_MODEL,
  DEFAULT_DREAM_MODEL,
  DEFAULT_HERTA_MODEL,
  DEFAULT_PREDICTION_MODEL,
  MODEL_PREFIX,
  type ModelRole,
  modelsFor,
  PROVIDERS,
  type ProviderId,
  providerOf,
  type TypedModel,
  typedModelLabel,
  typedModelRoles,
} from "@herta/providers/catalog";
import type {
  ModelCatalog,
  ModelOption,
} from "../renderer/ipc/bridge-types.js";
import type { KeyedProviders } from "./app-settings.js";
import { readSecretPlain } from "./key-store.js";

/**
 * The keys for Claude, GPT and Gemini (ADR 0088 §20), beside DeepSeek's
 * required one. They live in the secure store (`key-store.ts`, Settings →
 * API 密钥); an unpackaged run also takes them from the env, over the store,
 * as it takes `HERTA_DEEPSEEK_BASE_URL` — an installed app never does.
 */
export type OtherProvider = "anthropic" | "openai" | "gemini";

export const OTHER_PROVIDERS: readonly OtherProvider[] = [
  "anthropic",
  "openai",
  "gemini",
];

export function isOtherProvider(v: unknown): v is OtherProvider {
  return (
    typeof v === "string" && (OTHER_PROVIDERS as readonly string[]).includes(v)
  );
}

/** Their keys; absent = none. */
export interface ProviderKeys {
  readonly anthropic?: string;
  readonly openai?: string;
  readonly gemini?: string;
}

/** A key as the app reads it: trimmed, and absent when blank. */
function present(
  provider: OtherProvider,
  value: string | null | undefined,
): ProviderKeys {
  const v = value?.trim() ?? "";
  return v.length > 0 ? { [provider]: v } : {};
}

/** The env names for those keys (ADR 0088 step 1). Read only in an
 *  unpackaged run. */
export function providerKeysFromEnv(env: NodeJS.ProcessEnv): ProviderKeys {
  return {
    ...present("anthropic", env.HERTA_ANTHROPIC_API_KEY),
    ...present("openai", env.HERTA_OPENAI_API_KEY),
    ...present("gemini", env.HERTA_GEMINI_API_KEY),
  };
}

/** The keys in the secure store (after `loadSecrets`). */
export function storedProviderKeys(): ProviderKeys {
  return {
    ...present("anthropic", readSecretPlain("anthropic")),
    ...present("openai", readSecretPlain("openai")),
    ...present("gemini", readSecretPlain("gemini")),
  };
}

/** The keys the app runs with: the store's, and in an unpackaged run the
 *  env's over them. */
export function liveProviderKeys(
  installed: boolean,
  env: NodeJS.ProcessEnv,
): ProviderKeys {
  return {
    ...storedProviderKeys(),
    ...(installed ? {} : providerKeysFromEnv(env)),
  };
}

/** Which providers those keys open. DeepSeek counts always (its key is
 *  required; the app asks for it before anything runs). */
export function keyedBy(keys: ProviderKeys): KeyedProviders {
  return (provider: ProviderId) =>
    provider === "deepseek" || (keys[provider] ?? "") !== "";
}

/** The model a role takes when its provider is picked and none of that
 *  provider's was chosen before. */
function preferredFor(role: ModelRole, provider: ProviderId): string {
  switch (role) {
    case "herta":
      return DEFAULT_HERTA_MODEL[provider];
    case "prediction":
      return DEFAULT_PREDICTION_MODEL[provider];
    case "banzhuan":
      return DEFAULT_BANZHUAN_MODEL[provider];
    case "dream":
      return DEFAULT_DREAM_MODEL[provider] ?? "";
  }
}

function optionsFor(
  role: ModelRole,
  typed: readonly TypedModel[],
): readonly ModelOption[] {
  return [
    ...modelsFor(role).map((m) => ({
      id: m.id,
      provider: m.provider,
      label: m.label,
      preferred: m.id === preferredFor(role, m.provider),
    })),
    // The owner's checked names (ADR 0088 amendment 2026-12-04), where
    // their family may serve the role, after the table's rows.
    ...typed
      .filter((m) => typedModelRoles(m).includes(role))
      .map((m) => ({
        id: m.id,
        provider: providerOf(m.id),
        label: typedModelLabel(m.id),
        preferred: false,
        typed: true as const,
      })),
  ];
}

/** What Settings → 模型 may offer (ADR 0088 §21): the catalog's rows per
 *  role and the checked typed models (amendment 2026-12-04), the providers
 *  with a key, and each provider's prefix for its 其他… field. */
export function modelCatalogFor(
  keyed: KeyedProviders,
  typed: readonly TypedModel[] = [],
): ModelCatalog {
  return {
    herta: optionsFor("herta", typed),
    prediction: optionsFor("prediction", typed),
    banzhuan: optionsFor("banzhuan", typed),
    dream: optionsFor("dream", typed),
    keyed: PROVIDERS.filter((p) => keyed(p)),
    prefixes: MODEL_PREFIX,
  };
}
