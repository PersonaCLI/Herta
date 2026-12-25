/**
 * The locale a shell reads its lines by (ADR 0040 amendment 2026-12-24).
 *
 * bash looks for the end of a word letter by letter, and the locale says
 * which bytes are one letter. In Shift-JIS, GBK or Big5 the second byte of
 * one may be a `\` or a `|`: after `LC_ALL=ja_JP.SJIS` a line that the harness
 * reads as one `echo ă\; rm -rf src` is two commands to bash.
 */

/** What decides it, the first that is set. */
export const LOCALE_NAMES = ["LC_ALL", "LC_CTYPE", "LANG"] as const;

const READ_ALIKE = /^(?:|C|POSIX|(?:[\w-]+\.)?utf-?8(?:@\w+)?)$/i;

/** Whether bash cuts a line under this locale where the harness does: no
 *  letter of it holds a byte that means something on its own. */
export const readsAlike = (locale: string): boolean => READ_ALIKE.test(locale);

/** One that does, on every system. Where it is not there bash stays with
 *  letters of one byte. */
const PLAIN = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";

/** An environment whose locale is such a one. What the user's terminal says
 *  (`LANG=zh_CN.GBK`) reached the shell before; the harness reads its output
 *  as UTF-8 anyway. */
export function withPlainLocale(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const others = LOCALE_NAMES.filter((name) => !readsAlike(env[name] ?? ""));
  return { ...env, ...Object.fromEntries(others.map((n) => [n, PLAIN])) };
}
