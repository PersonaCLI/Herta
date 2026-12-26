import { memo, useId, useLayoutEffect, useRef } from "react";
import { FIND_QUERY_MAX, type FindRow } from "../../../shared/chat-find.js";
import { useLocale, useT } from "../../i18n/LocaleProvider.js";
import { getNowMs } from "../../lib/now-tick.js";
import { Tooltip } from "../Tooltip/Tooltip.js";
import { Field, IconButton } from "../ui/index.js";
import { formatBubbleTime } from "./format-time.js";
import { type ChatFindOpts, useChatFind } from "./useChatFind.js";

const Glyph = (props: { readonly d: string }): JSX.Element => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d={props.d} />
  </svg>
);

/** A press on the card's own keys leaves the focus where it is: in the field,
 *  with the list out — or in the chat, which the list then does not cover. */
const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault();

/**
 * Find in the open session (ADR 0096): Ctrl+F, or a search result opened from
 * the sidebar. A field with the count and the keys at the chat's top right;
 * under it, while the focus is here, the matches, newest first. Next is down
 * the list, the older one.
 *
 * Memoised, on props that stand still while a reply streams: the chat renders
 * with every character of it.
 */
export const ChatFind = memo(function ChatFind(
  props: ChatFindOpts,
): JSX.Element | null {
  const t = useT();
  const find = useChatFind(props);
  const listId = useId();
  if (!find.mounted) return null;
  const { found } = find;
  const indices = found?.answer.indices ?? [];
  const rows = found?.answer.rows ?? [];
  const listed = find.focused && rows.length > 0;
  const current = found?.current ?? null;
  const label = t("shortcut.findInChat");
  const count = find.failed
    ? t("find.failed")
    : found === null
      ? ""
      : indices.length === 0
        ? t("find.none")
        : `${current === null ? 0 : indices.indexOf(current) + 1} / ${indices.length}`;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the card only watches its own controls' focus and their Escape
    <div
      ref={find.cardRef}
      className={`chat-find${find.shown ? " is-open" : ""}`}
      onFocus={() => find.setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) find.setFocused(false);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== "Escape") return;
        // Answered here: it neither stops a run nor reaches an approval.
        e.preventDefault();
        e.stopPropagation();
        find.close();
      }}
    >
      <div className="chat-find__bar">
        <Field
          ref={find.fieldRef}
          size="sm"
          className="chat-find__field"
          value={find.query}
          maxLength={FIND_QUERY_MAX}
          placeholder={label}
          aria-label={label}
          spellCheck={false}
          role="combobox"
          aria-expanded={listed}
          aria-controls={listId}
          {...(listed && current !== null
            ? { "aria-activedescendant": `${listId}-${current}` }
            : {})}
          onChange={(e) => find.type(e.target.value)}
          onCompositionStart={(e) => find.compose(true, e.currentTarget.value)}
          onCompositionEnd={(e) => find.compose(false, e.currentTarget.value)}
          onKeyDown={(e) => {
            // Enter picks a candidate mid-composition; keyCode 229 covers a
            // keydown that lands after its end.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" || (e.key === "Enter" && !e.shiftKey))
              find.step(1);
            else if (e.key === "ArrowUp" || e.key === "Enter") find.step(-1);
            else return;
            e.preventDefault();
          }}
        />
        <span className="chat-find__count" aria-live="polite">
          {count}
        </span>
        <Tooltip label={t("find.previous")} portal>
          <IconButton
            size="sm"
            label={t("find.previous")}
            disabled={indices.length === 0}
            onMouseDown={keepFocus}
            onClick={() => find.step(-1)}
          >
            <Glyph d="m6 15 6-6 6 6" />
          </IconButton>
        </Tooltip>
        <Tooltip label={t("find.next")} portal>
          <IconButton
            size="sm"
            label={t("find.next")}
            disabled={indices.length === 0}
            onMouseDown={keepFocus}
            onClick={() => find.step(1)}
          >
            <Glyph d="m6 9 6 6 6-6" />
          </IconButton>
        </Tooltip>
        <Tooltip label={t("find.close")} portal>
          <IconButton
            size="sm"
            label={t("find.close")}
            onMouseDown={keepFocus}
            onClick={find.close}
          >
            <Glyph d="M6 18 18 6M6 6l12 12" />
          </IconButton>
        </Tooltip>
      </div>
      {listed && (
        <FindList
          id={listId}
          rows={rows}
          total={indices.length}
          current={current}
          onPick={find.go}
        />
      )}
    </div>
  );
});

function FindList(props: {
  readonly id: string;
  readonly rows: readonly FindRow[];
  readonly total: number;
  readonly current: number | null;
  readonly onPick: (index: number) => void;
}): JSX.Element {
  const { id, rows, current } = props;
  const t = useT();
  const { locale } = useLocale();
  const listRef = useRef<HTMLDivElement>(null);
  // The match the reader is at stays in the list's view. By hand:
  // `scrollIntoView` moves every scroller round it too.
  useLayoutEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list === null || row === null || row === undefined) return;
    const foot = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (foot > list.scrollTop + list.clientHeight)
      list.scrollTop = foot - list.clientHeight;
  });
  return (
    <div className="chat-find__list" ref={listRef}>
      <div id={id} role="listbox" aria-label={t("find.matches")}>
        {rows.map((row) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the field's arrows move through the options (aria-activedescendant)
          <div
            key={row.index}
            id={`${id}-${row.index}`}
            role="option"
            aria-selected={row.index === current}
            tabIndex={-1}
            className="chat-find__row"
            onMouseDown={keepFocus}
            onClick={() => props.onPick(row.index)}
          >
            <span className="chat-find__who">
              {t(row.who === "herta" ? "export.herta" : "export.user")}
              {row.at !== undefined && (
                <span className="chat-find__time">
                  {formatBubbleTime(row.at, getNowMs(), locale, t)}
                </span>
              )}
            </span>
            <span className="chat-find__line">
              {row.before}
              <mark className="chat-find__hit">{row.hit}</mark>
              {row.after}
            </span>
          </div>
        ))}
      </div>
      {props.total > rows.length && (
        <p className="chat-find__more">{t("find.older", { n: rows.length })}</p>
      )}
    </div>
  );
}
