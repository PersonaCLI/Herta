/**
 * What a text file that is not UTF-8 is called (ADR 0033 amendment
 * 2026-12-28): the name people use, `GBK`, `UTF-16`, `Big5`,
 * `Windows-1252`. The reader that decodes one (tools) names it, an
 * attachment's digest keeps the name, and its row shows it.
 */

/** The name to ask `iconv` for it by, for whoever reads the file in a shell.
 *  GB18030 is GBK and the characters added to it since, so a file in either
 *  converts. */
export function iconvNameOf(encoding: string): string {
  return encoding === "GBK" ? "GB18030" : encoding;
}
