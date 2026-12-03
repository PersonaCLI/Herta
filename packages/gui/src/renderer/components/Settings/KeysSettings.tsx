import { useEffect, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import type { HertaBridge, OtherProvider } from "../../ipc/bridge-types.js";
import { PROVIDER_AVATARS } from "../../lib/provider-avatar.js";
import { DeepSeekSettings } from "./DeepSeekSettings.js";
import { KeyRow } from "./KeyRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

const OTHERS: readonly OtherProvider[] = ["anthropic", "openai", "gemini"];

const NAME: Record<OtherProvider, MessageKey> = {
  anthropic: "keys.provider.anthropic",
  openai: "keys.provider.openai",
  gemini: "keys.provider.gemini",
};

const DESC: Record<OtherProvider, MessageKey> = {
  anthropic: "keys.desc.anthropic",
  openai: "keys.desc.openai",
  gemini: "keys.desc.gemini",
};

/** Where each provider's console is, kept in its emphasized style. */
const HOST: Record<OtherProvider, string> = {
  anthropic: "console.anthropic.com",
  openai: "platform.openai.com",
  gemini: "aistudio.google.com",
};

const PLACEHOLDER: Record<OtherProvider, string> = {
  anthropic: "sk-ant-…",
  openai: "sk-…",
  gemini: "AIza…",
};

/** One optional provider's key (ADR 0088 §20), on the shared key row. */
function ProviderKey(props: {
  readonly provider: OtherProvider;
  readonly bridge: HertaBridge;
}): JSX.Element {
  const t = useT();
  const { provider, bridge } = props;
  const [status, setStatus] = useRememberedSetting(
    bridge,
    `keys.${provider}`,
    null,
  );
  // A key saved while its provider could not be reached reads 未核对 until
  // a later save proves it; main keeps no such flag, so it lives here.
  const [unverified, setUnverified] = useState(false);
  useEffect(() => {
    let alive = true;
    bridge.getProviderKeyStatus?.(provider).then(
      (s) => {
        if (alive) setStatus(s);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [bridge, provider, setStatus]);
  const { setProviderKey: setKey, clearProviderKey: clearKey } = bridge;
  const name = t(NAME[provider]);
  const descParts = t(DESC[provider]).split(HOST[provider]);
  return (
    <KeyRow
      title={name}
      avatar={PROVIDER_AVATARS[provider]}
      description={
        <>
          {descParts[0]}
          <span className="settings-key-host">{HOST[provider]}</span>
          {descParts[1] ?? ""}
        </>
      }
      placeholder={PLACEHOLDER[provider]}
      ariaLabel={t("keys.aria", { provider: name })}
      status={status}
      unchecked={unverified}
      rejectedNote={t("keys.rejected", { provider: name })}
      save={setKey && ((key) => setKey(provider, key))}
      clear={clearKey && (() => clearKey(provider))}
      onStatus={setStatus}
      onUnverified={setUnverified}
    />
  );
}

/**
 * Settings → API 密钥 (ADR 0088 §20): DeepSeek's key — the one the app
 * requires — as it always was, then Claude's, GPT's and Gemini's, each
 * optional, each in its own sealed file. A key saved here opens that
 * provider's models in Settings → 模型. A host without the three (the
 * website demo) shows DeepSeek's alone.
 */
export function KeysSettings(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const others = bridge.getProviderKeyStatus !== undefined;
  return (
    <>
      <DeepSeekSettings />
      {others && (
        <p className="settings-intro settings-models-intro">
          {t("keys.others")}
        </p>
      )}
      <div className="settings-rows">
        {others &&
          OTHERS.map((p) => (
            <ProviderKey key={p} provider={p} bridge={bridge} />
          ))}
      </div>
    </>
  );
}
