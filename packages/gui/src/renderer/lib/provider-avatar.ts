import anthropic from "../assets/llm-avatar-anthropic.png";
import deepseek from "../assets/llm-avatar-deepseek.png";
import gemini from "../assets/llm-avatar-gemini.png";
import openai from "../assets/llm-avatar-openai.png";
import type { ProviderId } from "../ipc/bridge-types.js";

/**
 * Each provider's avatar (ADR 0088 item 21, amended 2026-12-03): a head cut
 * from the owner's character sheet for it, drawn beside a model in Settings
 * → 模型's menus and beside a provider's key in Settings → API 密钥. Only
 * this window's drawing: it never reaches the record, a prompt or main.
 * How they were cut: `reference_UX_design/llm-avatars/README.md`.
 */
export const PROVIDER_AVATARS: Readonly<Record<ProviderId, string>> = {
  deepseek,
  anthropic,
  openai,
  gemini,
};
