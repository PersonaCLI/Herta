/**
 * The models the app can run, as one table (ADR 0088 §3). A provider renames
 * a model every few months, so this is data, not a type: a persisted name the
 * table no longer has folds to its successor (`normalizeModel`), and a role
 * offers only the models listed for it.
 *
 * Dependency-free on purpose: the desktop's renderer imports it
 * (`@herta/providers/catalog`) to draw the model pickers, and must not pull in
 * an SDK or a transport.
 */

export type ProviderId = "deepseek" | "anthropic" | "openai" | "gemini";

/** What a model may be chosen for: Herta's own replies, the composer's
 *  prediction, 板砖's runs, or the dream pass (ADR 0088 amendment items
 *  23–29: DeepSeek Pro, GPT-6.2 Astra and Sol, Gemini 4 Carbon, Neon and
 *  Hydrogen; no Claude, item 25; not Flash or Terra). Sonnet 5.5 is not offered for Herta (ADR
 *  0088 §12: it refused a plain dispatch with nothing about her thought in
 *  its prompt); it is offered for the prediction, whose prompt carries none
 *  of her prefix, and which its guarded test answered with no refusal
 *  (step 5, owner 2026-12-03). */
export type ModelRole = "herta" | "prediction" | "banzhuan" | "dream";

export interface CatalogModel {
  readonly id: string;
  readonly provider: ProviderId;
  /** The name a picker shows. */
  readonly label: string;
  readonly roles: readonly ModelRole[];
  /** Whether it reads pictures: `view_image` mounts for it (ADR 0048 §5). */
  readonly vision: boolean;
}

const PREDICTION_BANZHUAN: readonly ModelRole[] = ["prediction", "banzhuan"];
const ALL: readonly ModelRole[] = ["herta", "prediction", "banzhuan"];
const ALL_AND_DREAM: readonly ModelRole[] = [...ALL, "dream"];

export const MODEL_CATALOG: readonly CatalogModel[] = [
  {
    id: "deepseek-v4-pro",
    provider: "deepseek",
    label: "DeepSeek Pro",
    roles: ALL_AND_DREAM,
    vision: false,
  },
  {
    id: "deepseek-flash",
    provider: "deepseek",
    label: "DeepSeek Flash",
    roles: ALL,
    vision: true,
  },
  {
    id: "claude-fable-5-2",
    provider: "anthropic",
    label: "Claude Fable 5.2",
    roles: ALL,
    vision: true,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    roles: ALL,
    vision: true,
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    roles: PREDICTION_BANZHUAN,
    vision: true,
  },
  {
    id: "gpt-6.2-astra",
    provider: "openai",
    label: "GPT-6.2 Astra",
    roles: ALL_AND_DREAM,
    vision: true,
  },
  {
    id: "gpt-6.2-sol",
    provider: "openai",
    label: "GPT-6.2 Sol",
    roles: ALL_AND_DREAM,
    vision: true,
  },
  {
    id: "gpt-6.1-terra",
    provider: "openai",
    label: "GPT-6.1 Terra",
    roles: ALL,
    vision: true,
  },
  {
    id: "gemini-4-carbon",
    provider: "gemini",
    label: "Gemini 4 Carbon",
    roles: ALL_AND_DREAM,
    vision: true,
  },
  {
    id: "gemini-4-neon",
    provider: "gemini",
    label: "Gemini 4 Neon",
    roles: ALL_AND_DREAM,
    vision: true,
  },
  {
    id: "gemini-4-hydrogen",
    provider: "gemini",
    label: "Gemini 4 Hydrogen",
    roles: ALL_AND_DREAM,
    vision: true,
  },
];

/** The provider order every list follows. DeepSeek first: its key is the one
 *  the app requires (ADR 0088 §2). */
export const PROVIDERS: readonly ProviderId[] = [
  "deepseek",
  "anthropic",
  "openai",
  "gemini",
];

/** The model a role takes when its provider is picked and no model of that
 *  provider was chosen before: for 板砖, the one each provider was checked
 *  on (ADR 0088, "Step 1 as built"). */
export const DEFAULT_BANZHUAN_MODEL: Readonly<Record<ProviderId, string>> = {
  deepseek: "deepseek-flash",
  anthropic: "claude-opus-5-5",
  openai: "gpt-6.2-sol",
  gemini: "gemini-4-hydrogen",
};

/** The model Herta takes when her provider is picked and no model of it
 *  was chosen before: the bake-off's cheapest passing row per provider
 *  (ADR 0088, "What was measured"), Pro on DeepSeek (the default since
 *  2026-08-17). */
export const DEFAULT_HERTA_MODEL: Readonly<Record<ProviderId, string>> = {
  deepseek: "deepseek-v4-pro",
  anthropic: "claude-opus-5-5",
  openai: "gpt-6.2-sol",
  gemini: "gemini-4-hydrogen",
};

/** The model the composer's prediction takes (ADR 0088 §17): DeepSeek Pro,
 *  the model it was built and checked on (ADR 0076); on GPT and Gemini the
 *  ones Herta starts on, checked live in step 3; on Claude Sonnet 5.5, the
 *  cheapest of the three its guarded test answered (step 5). */
export const DEFAULT_PREDICTION_MODEL: Readonly<Record<ProviderId, string>> = {
  deepseek: "deepseek-v4-pro",
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-6.2-sol",
  gemini: "gemini-4-hydrogen",
};

/** The model the dream pass takes when its provider is picked and no model
 *  of it was chosen before (ADR 0088 amendment item 23): DeepSeek Pro, as
 *  the pass always ran; on GPT and Gemini the two the dream lab measured
 *  best (Sol kept all seven real occasions, Hydrogen six; "Step 6a as
 *  measured"). No Claude (item 25). */
export const DEFAULT_DREAM_MODEL: Readonly<
  Partial<Record<ProviderId, string>>
> = {
  deepseek: "deepseek-v4-pro",
  openai: "gpt-6.2-sol",
  gemini: "gemini-4-hydrogen",
};

/**
 * How Herta's record is completed on a model (ADR 0088 §11, §12):
 * - `completion`: DeepSeek's completion mode, her thought and her speech
 *   as two calls — the default;
 * - `one-reply`: a chat model writes her thought and then her speech in a
 *   single reply (GPT, Gemini);
 * - `speech-only`: a chat model writes her speech alone, and nothing in its
 *   prompt asks for a thought (Claude: Anthropic's classifier refused the
 *   written thought, and repeated refusals suspended the organization).
 */
export type ActorForm = "completion" | "one-reply" | "speech-only";

export function actorFormOf(model: string): ActorForm {
  switch (providerOf(model)) {
    case "deepseek":
      return "completion";
    case "anthropic":
      return "speech-only";
    case "openai":
    case "gemini":
      return "one-reply";
  }
}

/** Names a settings file may still carry, and what each means today. */
const SUCCESSORS: Readonly<Record<string, string>> = {
  "deepseek-v4-flash": "deepseek-flash",
  "deepseek-v4-flash-vision-exp": "deepseek-flash",
  "claude-fable-5-1": "claude-fable-5-2",
  "claude-opus-5": "claude-opus-5-5",
  "claude-sonnet-5": "claude-sonnet-5-5",
  "gpt-6-astra": "gpt-6.2-astra",
  "gpt-6-sol": "gpt-6.2-sol",
  "gpt-6.1-sol": "gpt-6.2-sol",
};

export function catalogModel(id: string): CatalogModel | undefined {
  return MODEL_CATALOG.find((m) => m.id === id);
}

/** Whose API serves a model: the table's word, else the name's prefix (an
 *  env override may name a model the table does not list yet). */
export function providerOf(model: string): ProviderId {
  const known = catalogModel(model);
  if (known !== undefined) return known.provider;
  if (model.startsWith("claude-")) return "anthropic";
  if (model.startsWith("gpt-")) return "openai";
  if (model.startsWith("gemini-")) return "gemini";
  return "deepseek";
}

/** A persisted or typed model name as the app should read it for a role: a
 *  current name as is, a retired one as its successor, anything else (or a
 *  model the role does not take) `undefined`, for the caller's default. */
export function normalizeModel(
  value: unknown,
  role: ModelRole,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = catalogModel(value) !== undefined ? value : SUCCESSORS[value];
  if (id === undefined) return undefined;
  return catalogModel(id)?.roles.includes(role) === true ? id : undefined;
}

/** The models a role may run, in table order, optionally of one provider. */
export function modelsFor(
  role: ModelRole,
  provider?: ProviderId,
): readonly CatalogModel[] {
  return MODEL_CATALOG.filter(
    (m) =>
      m.roles.includes(role) &&
      (provider === undefined || m.provider === provider),
  );
}

/** Whether a model reads pictures. A name the table does not list keeps the
 *  older rule: DeepSeek's flash and its retired vision name. */
export function readsImages(model: string): boolean {
  const known = catalogModel(model);
  if (known !== undefined) return known.vision;
  if (providerOf(model) !== "deepseek") return true;
  return model === "deepseek-flash" || model.includes("vision");
}

/** ADR 0081's effort setting, as one provider's knob takes it. */
export type BackendEffort = "low" | "high" | "max" | "off" | false | undefined;

/** Claude (`output_config.effort`): its models cannot turn thinking off, so
 *  "off" is the lowest effort; nothing chosen is "high". */
export function claudeEffort(thinking: BackendEffort): "low" | "high" | "max" {
  if (thinking === "off" || thinking === false || thinking === "low") {
    return "low";
  }
  return thinking ?? "high";
}

/** GPT (`reasoning.effort`): as for Claude ("none" is refused on Astra and
 *  Sol). */
export function gptEffort(thinking: BackendEffort): "low" | "high" | "max" {
  return claudeEffort(thinking);
}

/** Gemini (`thinking_level`): thinking cannot be turned off; "max" is the
 *  highest the model has (Carbon stops at "high", Neon and Hydrogen go to
 *  "xhigh"). */
export function geminiThinkingLevel(
  model: string,
  thinking: BackendEffort,
): "low" | "high" | "xhigh" {
  if (thinking === "off" || thinking === false || thinking === "low") {
    return "low";
  }
  if (thinking === "max") {
    return model.startsWith("gemini-4-carbon") ? "high" : "xhigh";
  }
  return "high";
}
