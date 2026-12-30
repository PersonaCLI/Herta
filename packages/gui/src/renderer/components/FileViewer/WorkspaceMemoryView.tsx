import type { WorkspaceMemory, WorkspaceMemoryFact } from "@herta/app-server";
import { useEffect, useId, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import {
  type TransitionRow,
  useListTransitions,
} from "../../hooks/useListTransitions.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useSessionSelector } from "../../hooks/useSessionSelector.js";
import { useLocale, useT } from "../../i18n/LocaleProvider.js";
import { cardRowMotion, rowPhaseClass } from "../UtilityRail/card-motion.js";
import { Button, ButtonLabels, Chip } from "../ui/index.js";
import { formatBubbleTime } from "../Workspace/format-time.js";

/**
 * What 板砖 keeps of the folder it works in (ADR 0077 amendment 2026-12-30),
 * opened from its card's ⋯ menu: each fact with its reason and when it was
 * last saved, and a way to take it out. The facts are the folder's, so the
 * tab says who has them: this session alone in its own folder, every session
 * there in a project.
 */
export function WorkspaceMemoryView(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const sessionId = useSessionSelector((s) => s.sessionId);
  const folder = useSessionSelector((s) => s.backendWorkspace);
  const recordEnd = useSessionSelector((s) => s.recordStart + s.record.length);
  const [memory, setMemory] = useState<WorkspaceMemory | "failed" | null>(null);
  const [removals, setRemovals] = useState(0);

  // Read again as the record grows, since 板砖 may have saved one: a small
  // file, read only while the tab is on screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `folder`, `recordEnd` and `removals` are what makes it read again
  useEffect(() => {
    if (sessionId === null) return;
    let latest = true;
    void bridge.readWorkspaceMemory?.(sessionId).then(
      (found) => {
        if (latest) setMemory(found ?? "failed");
      },
      () => {
        if (latest) setMemory("failed");
      },
    );
    return () => {
      latest = false;
    };
  }, [bridge, sessionId, folder, recordEnd, removals]);

  /** Whether the fact is gone. */
  const remove = async (key: string): Promise<boolean> => {
    const gone =
      sessionId !== null &&
      (await bridge
        .forgetWorkspaceFact?.(sessionId, key)
        .catch(() => false)) === true;
    if (gone) setRemovals((n) => n + 1);
    return gone;
  };

  return (
    <div className="file-viewer__body">
      {memory !== null && (
        <div
          className="file-viewer__scroll commit-view"
          data-testid="memory-view"
        >
          {memory === "failed" ? (
            <p className="memory-view__say" role="alert">
              {t("memory.unreadable")}
            </p>
          ) : (
            <Facts memory={memory} remove={remove} />
          )}
        </div>
      )}
    </div>
  );
}

const keyOf = (fact: WorkspaceMemoryFact): string => fact.key;

/** The facts a run is given first, then those that no longer fit. Mounted
 *  once they are read, so only what changes after that moves. */
function Facts(props: {
  readonly memory: WorkspaceMemory;
  readonly remove: (key: string) => Promise<boolean>;
}): JSX.Element {
  const t = useT();
  const { ownFolder, facts } = props.memory;
  const rows = useListTransitions(
    facts,
    keyOf,
    cardRowMotion(useReducedMotion(), true),
  );
  if (rows.length === 0) {
    return <p className="memory-view__say">{t("memory.empty")}</p>;
  }
  const list = (some: readonly TransitionRow<WorkspaceMemoryFact>[]) =>
    some.length > 0 && (
      <ul className="memory-view__list">
        {some.map((r) => (
          <Fact
            key={r.key}
            row={r}
            shared={!ownFolder}
            remove={() => props.remove(r.key)}
          />
        ))}
      </ul>
    );
  const older = rows.filter((r) => !r.item.recalled);
  return (
    <>
      <p className="memory-view__say">
        {t(ownFolder ? "memory.ofSession" : "memory.ofProject")}
      </p>
      {list(rows.filter((r) => r.item.recalled))}
      {older.length > 0 && (
        <p className="memory-view__say memory-view__say--older">
          {t("memory.older")}
        </p>
      )}
      {list(older)}
    </>
  );
}

/** How long a removal waits for its second press. */
const ARMED_MS = 4000;

function Fact(props: {
  readonly row: TransitionRow<WorkspaceMemoryFact>;
  /** Other sessions have the fact too: it says when it is this one's. */
  readonly shared: boolean;
  readonly remove: () => Promise<boolean>;
}): JSX.Element {
  const t = useT();
  const { locale } = useLocale();
  const textId = useId();
  const { phase, item } = props.row;
  const own = props.shared && item.ownSession;
  // Gone for good, so the first press arms the button and the second one
  // removes; a press elsewhere, Escape or a few seconds take it back.
  const [state, setState] = useState<"idle" | "armed" | "busy" | "failed">(
    "idle",
  );
  useEffect(() => {
    if (state !== "armed") return;
    const timer = window.setTimeout(() => setState("idle"), ARMED_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  // Read again and still here: 板砖 saved it anew after it was taken out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `item` is a new read of the list
  useEffect(() => {
    setState((s) => (s === "busy" ? "idle" : s));
  }, [item]);
  return (
    <li
      className={`memory-view__fact${rowPhaseClass(phase)}`}
      aria-hidden={phase === "leave" || undefined}
    >
      <div className="memory-view__row">
        <div className="memory-view__said">
          <p className="memory-view__text" id={textId}>
            {item.text}
          </p>
          {item.why !== null && (
            <p className="memory-view__why">
              {t("memory.why", { why: item.why })}
            </p>
          )}
          {(item.savedAt !== null || own) && (
            <p className="commit-view__meta memory-view__meta">
              {item.savedAt !== null &&
                t("memory.savedAt", {
                  when: formatBubbleTime(item.savedAt, Date.now(), locale, t),
                })}
              {own && <Chip>{t("memory.thisSession")}</Chip>}
            </p>
          )}
          {state === "failed" && (
            <p className="memory-view__failed" role="alert">
              {t("memory.removeFailed")}
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant={state === "armed" ? "danger" : "quiet"}
          aria-describedby={textId}
          aria-disabled={state === "busy" || undefined}
          onBlur={() => setState((s) => (s === "armed" ? "idle" : s))}
          onKeyDown={(e) => {
            // This Escape takes the press back; it does not close the viewer.
            if (e.key !== "Escape" || state !== "armed") return;
            e.preventDefault();
            setState("idle");
          }}
          onClick={(e) => {
            if (state === "busy") return;
            if (state !== "armed") {
              setState("armed");
              return;
            }
            setState("busy");
            const button = e.currentTarget;
            void props.remove().then((gone) => {
              if (!gone) {
                setState("failed");
                return;
              }
              // The button goes with its row, so the panel takes the focus
              // from it: the next Escape is still the viewer's.
              if (document.activeElement !== button) return;
              button
                .closest<HTMLElement>(".file-viewer")
                ?.focus({ preventScroll: true });
            });
          }}
        >
          <ButtonLabels
            of={["memory.remove", "memory.removeConfirm"]}
            shown={
              state === "armed" || state === "busy"
                ? "memory.removeConfirm"
                : "memory.remove"
            }
            text={t}
          />
        </Button>
      </div>
    </li>
  );
}
