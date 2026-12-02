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
 *  prediction, or 板砖's runs. Herta and the prediction stay on DeepSeek
 *  until ADR 0088's steps 3 and 4. */
export type ModelRole = "herta" | "prediction" | "banzhuan";

export interface CatalogModel {
  readonly id: string;
  readonly provider: ProviderId;
  /** The name a picker shows. */
  readonly label: string;
  readonly roles: readonly ModelRole[];
  /** Whether it reads pictures: `view_image` mounts for it (ADR 0048 §5). */
  readonly vision: boolean;
}

const BANZHUAN: readonly ModelRole[] = ["banzhuan"];
const ALL: readonly ModelRole[] = ["herta", "prediction", "banzhuan"];

export const MODEL_CATALOG: readonly CatalogModel[] = [
  {
    id: "deepseek-v4-pro",
    provider: "deepseek",
    label: "DeepSeek Pro",
    roles: ALL,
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
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gpt-6.2-astra",
    provider: "openai",
    label: "GPT-6.2 Astra",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gpt-6.2-sol",
    provider: "openai",
    label: "GPT-6.2 Sol",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gpt-6.1-terra",
    provider: "openai",
    label: "GPT-6.1 Terra",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gemini-4-carbon",
    provider: "gemini",
    label: "Gemini 4 Carbon",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gemini-4-neon",
    provider: "gemini",
    label: "Gemini 4 Neon",
    roles: BANZHUAN,
    vision: true,
  },
  {
    id: "gemini-4-hydrogen",
    provider: "gemini",
    label: "Gemini 4 Hydrogen",
    roles: BANZHUAN,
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
