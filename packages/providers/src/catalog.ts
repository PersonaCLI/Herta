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
 *  23–29: DeepSeek Pro, GPT-6.3 Astra and GPT-6.2 Sol, Gemini 4 Carbon,
 *  Neon and Hydrogen; no Claude, item 25; not Flash or Terra). Sonnet 5.5 is not offered for Herta (ADR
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
    id: "gpt-6.3-astra",
    provider: "openai",
    label: "GPT-6.3 Astra",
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
  "gpt-6-astra": "gpt-6.3-astra",
  "gpt-6.2-astra": "gpt-6.3-astra",
  "gpt-6-sol": "gpt-6.2-sol",
  "gpt-6.1-sol": "gpt-6.2-sol",
};

export function catalogModel(id: string): CatalogModel | undefined {
  return MODEL_CATALOG.find((m) => m.id === id);
}

/**
 * A family of models, by the word its ids share ("opus", "sol", "pro"), and
 * the roles a name of it may serve when the table does not list it yet
 * (ADR 0088 amendment 2026-12-04): a provider ships "GPT-6.3 Sol" before
 * the app knows it, and Settings → 模型's 其他… takes it by name. The roles
 * are the family's rows', so the bans go with the family: no Sonnet for
 * Herta (item 12), no Claude for the dream pass (item 25), no Flash or
 * Terra for it either. `catalog.test.ts` holds every row to its family.
 */
export interface ModelSeries {
  readonly provider: ProviderId;
  /** The word of the id that names the family. */
  readonly key: string;
  readonly roles: readonly ModelRole[];
}

export const MODEL_SERIES: readonly ModelSeries[] = [
  { provider: "deepseek", key: "pro", roles: ALL_AND_DREAM },
  { provider: "deepseek", key: "flash", roles: ALL },
  { provider: "anthropic", key: "fable", roles: ALL },
  { provider: "anthropic", key: "opus", roles: ALL },
  { provider: "anthropic", key: "sonnet", roles: PREDICTION_BANZHUAN },
  { provider: "openai", key: "astra", roles: ALL_AND_DREAM },
  { provider: "openai", key: "sol", roles: ALL_AND_DREAM },
  { provider: "openai", key: "terra", roles: ALL },
  { provider: "gemini", key: "carbon", roles: ALL_AND_DREAM },
  { provider: "gemini", key: "neon", roles: ALL_AND_DREAM },
  { provider: "gemini", key: "hydrogen", roles: ALL_AND_DREAM },
];

/** What a name of a family the table does not know may serve. On Claude
 *  not Herta: she takes a new Claude only of the two families her refusal
 *  test passed (owner 2026-12-04: "Opus and Fable only"), and the dream
 *  pass takes none (item 25). Elsewhere every role but the dream pass,
 *  whose families are the ones its lab measured. */
const UNKNOWN_SERIES_ROLES: Readonly<Record<ProviderId, readonly ModelRole[]>> =
  {
    deepseek: ALL,
    anthropic: PREDICTION_BANZHUAN,
    openai: ALL,
    gemini: ALL,
  };

/** The prefix every id of a provider starts with: `providerOf` routes a
 *  name the table does not list by it, so a typed name must carry it. */
export const MODEL_PREFIX: Readonly<Record<ProviderId, string>> = {
  deepseek: "deepseek-",
  anthropic: "claude-",
  openai: "gpt-",
  gemini: "gemini-",
};

/** The family a name belongs to, if the table knows it. */
export function seriesOf(model: string): ModelSeries | undefined {
  const provider = providerOf(model);
  const words = model.split("-");
  return MODEL_SERIES.find(
    (s) => s.provider === provider && words.includes(s.key),
  );
}

/** A model the owner named in Settings → 模型 and the app checked (ADR
 *  0088 amendment 2026-12-04). Kept beside the picks, in the app's own
 *  settings file. */
export interface TypedModel {
  readonly id: string;
  /** DeepSeek only: whether its completion mode took the name. Herta and
   *  the prediction run there on DeepSeek, and it takes only the names it
   *  lists (a 400 for any other, 2026-09-10). */
  readonly completion?: boolean;
}

/** The roles a typed model may serve: its family's, or for a family the
 *  table does not know its provider's rule — and on DeepSeek neither
 *  Herta nor the prediction unless its completion mode took the name. */
export function typedModelRoles(model: TypedModel): readonly ModelRole[] {
  const provider = providerOf(model.id);
  const roles = seriesOf(model.id)?.roles ?? UNKNOWN_SERIES_ROLES[provider];
  if (provider === "deepseek" && model.completion !== true) {
    return roles.filter((r) => r !== "herta" && r !== "prediction");
  }
  return roles;
}

export type TypedModelName =
  | { readonly ok: true; readonly id: string }
  | {
      readonly ok: false;
      readonly reason: "empty" | "invalid" | "wrong_provider";
    };

const MODEL_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const MODEL_ID_MAX = 64;

/**
 * What the owner typed under a provider's 其他… as the id the API is
 * called with: lower case, spaces as hyphens, the provider's prefix added
 * when it is left out ("6.3 Sol" under GPT is `gpt-6.3-sol`, "V5 Pro" under
 * DeepSeek `deepseek-v5-pro`), and on Claude a version's dots as hyphens
 * ("Opus 5.5" is `claude-opus-5-5`). Letters, digits and single dots,
 * hyphens or underscores between them, 64 characters at most. A name with
 * another provider's prefix is refused: `providerOf` would send it there.
 */
export function typedModelId(
  provider: ProviderId,
  text: string,
): TypedModelName {
  let id = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  const prefix = MODEL_PREFIX[provider];
  if (id === "" || id === prefix.slice(0, -1)) {
    return { ok: false, reason: "empty" };
  }
  if (!id.startsWith(prefix)) {
    if (PROVIDERS.some((p) => p !== provider && id.startsWith(MODEL_PREFIX[p])))
      return { ok: false, reason: "wrong_provider" };
    id = prefix + id;
  }
  if (provider === "anthropic") id = id.replace(/\./g, "-");
  if (id.length > MODEL_ID_MAX || !MODEL_ID.test(id)) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, id };
}

/** A settings file's typed models as the app reads them: each a name
 *  `typedModelId` would give, not one the table lists (a later version
 *  that lists it, or its successor, takes it over), each once. Anything a
 *  hand put there that is not such a name is left out. */
export function typedModels(value: unknown): readonly TypedModel[] {
  if (!Array.isArray(value)) return [];
  const out: TypedModel[] = [];
  for (const v of value) {
    if (typeof v !== "object" || v === null) continue;
    const { id, completion } = v as { id?: unknown; completion?: unknown };
    if (typeof id !== "string") continue;
    const named = typedModelId(providerOf(id), id);
    if (!named.ok || named.id !== id) continue;
    if (catalogModel(id) !== undefined || SUCCESSORS[id] !== undefined)
      continue;
    if (out.some((m) => m.id === id)) continue;
    out.push(completion === true ? { id, completion: true } : { id });
  }
  return out;
}

const PROVIDER_WORD: Readonly<Record<ProviderId, string>> = {
  deepseek: "DeepSeek",
  anthropic: "Claude",
  openai: "GPT",
  gemini: "Gemini",
};

/** The name a picker shows for a typed model, spelled as the table spells
 *  its rows: `gpt-6.3-sol` "GPT-6.3 Sol", `claude-opus-6-1` "Claude Opus
 *  6.1" (a date in the id stays apart), `gemini-5-neon` "Gemini 5 Neon",
 *  `deepseek-v5-pro` "DeepSeek V5 Pro". */
export function typedModelLabel(id: string): string {
  const provider = providerOf(id);
  const rest = id.startsWith(MODEL_PREFIX[provider])
    ? id.slice(MODEL_PREFIX[provider].length)
    : id;
  const words: string[] = [];
  for (const w of rest.split("-")) {
    if (w === "") continue;
    const prev = words[words.length - 1];
    if (
      provider === "anthropic" &&
      prev !== undefined &&
      /^\d{1,2}$/.test(w) &&
      /^\d{1,2}(?:\.\d{1,2})*$/.test(prev)
    ) {
      words[words.length - 1] = `${prev}.${w}`;
      continue;
    }
    words.push(w.charAt(0).toUpperCase() + w.slice(1));
  }
  const [first, ...others] = words;
  if (provider === "openai" && first !== undefined && /^\d/.test(first)) {
    return [`GPT-${first}`, ...others].join(" ");
  }
  return [PROVIDER_WORD[provider], ...words].join(" ");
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

/**
 * What one request to a provider's models may carry, in the provider's own
 * tokens, and how many of them one token of the harness's estimate comes to
 * at most (ADR 0088 amendment 2026-12-12). The estimate is DeepSeek's count
 * (ADR 0068 §9); the others count the same text higher. Measured 2026-12-12
 * on each provider's own model lookup and token counter, over Herta's bio
 * and guide in both languages: Claude 1.63–1.64 in Chinese and 1.37–1.42 in
 * English, GPT 1.20–1.21 and 0.90–0.95, Gemini 1.07–1.08 and 0.93–1.01.
 * Every model of a provider has its provider's window — Claude Opus 5.5,
 * Fable 5.2 and Sonnet 5.5 read 1 000 000; GPT-6.3 Astra, 6.2 Sol and 6.1
 * Terra take 922 000 of a 1 050 000 context; Gemini 4 Carbon, Neon and
 * Hydrogen 1 048 576 — so a name typed under 其他… is held to its
 * provider's.
 */
export const PROVIDER_WINDOWS: Readonly<
  Record<
    ProviderId,
    { readonly inputTokens: number; readonly perEstimatedToken: number }
  >
> = {
  deepseek: { inputTokens: 1_000_000, perEstimatedToken: 1 },
  anthropic: { inputTokens: 1_000_000, perEstimatedToken: 1.65 },
  openai: { inputTokens: 922_000, perEstimatedToken: 1.25 },
  gemini: { inputTokens: 1_048_576, perEstimatedToken: 1.1 },
};

/** `model`'s window in the harness's estimated tokens: the line a prompt's
 *  estimate is held to before it is sent. The rate is the higher language's,
 *  rounded up, so an English prompt is held a little short of what would
 *  fit: refused here, with words for it, rather than by the provider. */
export function estimatedWindowOf(model: string): number {
  const w = PROVIDER_WINDOWS[providerOf(model)];
  return Math.floor(w.inputTokens / w.perEstimatedToken);
}

/** A persisted or typed model name as the app should read it for a role: a
 *  current name as is, a retired one as its successor, a model the owner
 *  typed and the app checked (`typed`, from `typedModels`) while its family
 *  may serve the role, anything else (or a model the role does not take)
 *  `undefined`, for the caller's default. */
export function normalizeModel(
  value: unknown,
  role: ModelRole,
  typed: readonly TypedModel[] = [],
): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = catalogModel(value) !== undefined ? value : SUCCESSORS[value];
  if (id !== undefined) {
    return catalogModel(id)?.roles.includes(role) === true ? id : undefined;
  }
  const own = typed.find((m) => m.id === value);
  return own !== undefined && typedModelRoles(own).includes(role)
    ? own.id
    : undefined;
}

/** A name the table lists, or a retired name of one: its current id. */
export function listedModel(name: string): string | undefined {
  return catalogModel(name) !== undefined ? name : SUCCESSORS[name];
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
    // By the family, so a typed Carbon stops at "high" too.
    return seriesOf(model)?.key === "carbon" ? "high" : "xhigh";
  }
  return "high";
}
