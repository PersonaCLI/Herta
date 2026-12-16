import type { PromptLang } from "@herta/herta";
import { type ProviderFailure, providerFailureOf } from "@herta/providers";
import {
  DEFAULT_BANZHUAN_MODEL,
  DEFAULT_HERTA_MODEL,
  DEFAULT_PREDICTION_MODEL,
  type ProviderId,
  providerOf,
} from "@herta/providers/catalog";

/**
 * Refusals and stand-down (ADR 0088 §18, §19). A provider's refusal ends
 * that call and is never retried as it was. Two refusals in a row for a
 * role, or three in a session, stand that role down from the provider: it
 * runs on DeepSeek for the rest of the session, and the record says so. A
 * 403 that says the model is suspended stands down every role on that
 * provider at once. This is what would have stopped the bake-off of
 * 2026-11-29 after two calls, before Anthropic suspended the organization.
 *
 * Deterministic harness code, per session, in memory: a new session starts
 * on the owner's choice again.
 *
 * The composer's prediction is a role too (§17): it runs after every turn
 * with no one asking for it, so a refusing provider would be asked again
 * and again. It stands down silently: it is user-side chrome that never
 * enters the record (D7), so no note names it.
 */
export type StandDownRole = "herta" | "prediction" | "banzhuan";

/** The roles a `→ 系统` note may name: hers and 板砖's. */
export type NotedRole = Exclude<StandDownRole, "prediction">;

const ROLES: readonly StandDownRole[] = ["herta", "prediction", "banzhuan"];

/** The roles of `roles` a note names, in order. */
export function notedRoles(
  roles: readonly StandDownRole[],
): readonly NotedRole[] {
  return roles.filter((r): r is NotedRole => r !== "prediction");
}

/**
 * What a turn that a provider declined carries to the desktop as its
 * `providerCode` (types.ts, `failed`): the provider would decline the same
 * request again, or the conversation has gone to DeepSeek, where it can
 * answer.
 */
export type DeclinedCode = "refusal" | "stood-down";

// Where a provider error's meaning is read: `@herta/providers`, since the
// dream pass's transport (knowledge) reads it too.
export { type ProviderFailure, providerFailureOf };

const NAMES: Record<Exclude<ProviderId, "deepseek">, string> = {
  anthropic: "Claude",
  openai: "GPT",
  gemini: "Gemini",
};

/** The `→ 系统` note for what happened, in the session's language. */
export function standDownNote(
  lang: PromptLang,
  e:
    | {
        readonly kind: "refused";
        readonly role: NotedRole;
        readonly provider: ProviderId;
      }
    | {
        readonly kind: "stood-down";
        readonly roles: readonly NotedRole[];
        readonly provider: ProviderId;
        readonly suspended: boolean;
      },
): string {
  const name = e.provider === "deepseek" ? "DeepSeek" : NAMES[e.provider];
  if (e.kind === "refused") {
    if (lang === "en") {
      return e.role === "herta"
        ? `${name} declined this request; there is no reply this turn.`
        : `${name} declined this request; 板砖's run stopped.`;
    }
    return e.role === "herta"
      ? `${name} 拒绝了本次请求，本轮没有回复。`
      : `${name} 拒绝了本次请求，板砖的本次运行已停止。`;
  }
  const who =
    lang === "en"
      ? e.roles
          .map((r) => (r === "herta" ? "the conversation" : "板砖"))
          .join(" and ")
      : e.roles.map((r) => (r === "herta" ? "对话" : "板砖")).join("与");
  if (lang === "en") {
    return e.suspended
      ? `${name} has suspended this account's access to the model; ${who} ${e.roles.length > 1 ? "run" : "runs"} on DeepSeek for the rest of this session.`
      : `${name} declined repeatedly; ${who} ${e.roles.length > 1 ? "run" : "runs"} on DeepSeek for the rest of this session.`;
  }
  return e.suspended
    ? `${name} 已暂停此账户的模型访问权限。本次会话中，${who}将改用 DeepSeek。`
    : `${name} 多次拒绝请求。本次会话中，${who}将改用 DeepSeek。`;
}

export class ProviderStandDown {
  private readonly inRow = new Map<string, number>();
  private readonly total = new Map<string, number>();
  private readonly down = new Set<string>();

  /** Count a failure of `role` on `provider`. Returns the roles stood down
   *  by it (empty when none). */
  failed(
    role: StandDownRole,
    provider: ProviderId,
    failure: ProviderFailure,
  ): readonly StandDownRole[] {
    if (provider === "deepseek") return [];
    if (failure === "suspended") {
      const roles = ROLES.filter((r) => !this.down.has(key(r, provider)));
      for (const r of roles) this.down.add(key(r, provider));
      return roles;
    }
    const k = key(role, provider);
    const row = (this.inRow.get(k) ?? 0) + 1;
    const all = (this.total.get(k) ?? 0) + 1;
    this.inRow.set(k, row);
    this.total.set(k, all);
    if ((row >= 2 || all >= 3) && !this.down.has(k)) {
      this.down.add(k);
      return [role];
    }
    return [];
  }

  /** A call of `role` on `provider` answered: the run of refusals breaks. */
  answered(role: StandDownRole, provider: ProviderId): void {
    this.inRow.delete(key(role, provider));
  }

  isDown(role: StandDownRole, provider: ProviderId): boolean {
    return this.down.has(key(role, provider));
  }

  /** The model `role` runs on: the chosen one, or DeepSeek's default for
   *  the role while it is stood down from the chosen one's provider. */
  modelFor(role: StandDownRole, model: string): string {
    if (!this.isDown(role, providerOf(model))) return model;
    switch (role) {
      case "herta":
        return DEFAULT_HERTA_MODEL.deepseek;
      case "prediction":
        return DEFAULT_PREDICTION_MODEL.deepseek;
      case "banzhuan":
        return DEFAULT_BANZHUAN_MODEL.deepseek;
    }
  }
}

function key(role: StandDownRole, provider: ProviderId): string {
  return `${role}|${provider}`;
}
