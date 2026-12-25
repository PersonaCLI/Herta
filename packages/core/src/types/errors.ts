export type AgentErrorKind =
  | "interrupted"
  | "provider_failed"
  | "tool_failed"
  | "permission_denied"
  | "invalid_tool_call"
  /** The run reached its step limit (MAX_TURN_ITERATIONS): it ends where it
   *  stands, like an interruption, and can be continued (2026-09-29). */
  | "step_limit"
  /** The run's model could not be reached for longer than the retries last
   *  (`BackendRetryState`): it ends where it stands and can be continued
   *  (ADR 0071 amendment 2026-12-25). A key, a balance or a refusal is
   *  `provider_failed`: the same call would only fail again. */
  | "provider_unreachable"
  | "internal";

export interface AgentError {
  kind: AgentErrorKind;
  message: string;
  cause?: unknown;
}
