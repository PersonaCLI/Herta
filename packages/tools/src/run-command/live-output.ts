import { EncodedPem, redactSecrets } from "./redactor.js";

/** A line longer than this with no newline yet (a `\r` progress bar, a
 *  minified blob) goes out as it stands rather than waiting forever. */
const MAX_PARTIAL_CHARS = 4_096;

const PEM_BEGIN_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/;
const PEM_END_RE = /-----END [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/;
/** A PuTTY key's own lines follow it. */
const PUTTY_BEGIN_RE = /\bPrivate-Lines: \d+\s*$/;
const PUTTY_LINE_RE = /^[A-Za-z0-9+/]+={0,2}\s*$/;
/** The lines a `.netrc` may spread one login over. */
const LOGIN_LINES = 6;
const KEY_MARKER = "[REDACTED:private_key]";

/**
 * A running command's output on its way to the live view (ADR 0073): whole
 * lines, redacted as the stored output is (`redactSecrets`), handed on a
 * batch at a time. Line by line because the redactor's patterns are line
 * shaped — a token split across two chunks would pass it — and because a
 * terminal tail is read by the line anyway.
 *
 * A private key spans lines, which the whole-text redactor handles with one
 * pattern; here it is a state: from a BEGIN line to its END line, one
 * `[REDACTED:private_key]` stands for the block. So does it for a PuTTY key's
 * lines and for those `base64` folds an encoded key into; and a `.netrc`'s
 * `password` is read with the `machine` and `login` lines in front of it
 * (review 2026-12-24).
 *
 * Display only. What the model and the record get is the tool's result,
 * which is built from the captured output exactly as before.
 */
export class LiveOutput {
  private partial = "";
  private inKey = false;
  private inPutty = false;
  /** A PEM file in base64 that may go on. */
  private pem: EncodedPem | null = null;
  /** The front of a long line went out; what comes next stands behind it. */
  private cut = false;
  private login: readonly string[] = [];

  constructor(private readonly emit: (text: string) => void) {}

  /** Text as it arrived; `\r\n` is folded to `\n` here. */
  push(text: string): void {
    const s = this.partial + text.replace(/\r\n/g, "\n");
    const cut = s.lastIndexOf("\n");
    this.partial = s.slice(cut + 1);
    if (cut !== -1) this.send(s.slice(0, cut).split("\n"), true);
    if (this.partial.length > MAX_PARTIAL_CHARS) {
      this.flush();
      this.cut = true;
    }
  }

  /** The last line, when the command ended without a newline. */
  flush(): void {
    if (this.partial.length === 0) return;
    const line = this.partial;
    this.partial = "";
    this.send([line], false);
  }

  private masked(line: string): string {
    if (/\bmachine\s+\S/.test(line)) this.login = [line];
    else if (this.login.length > 0 && this.login.length < LOGIN_LINES)
      this.login = [...this.login, line];
    else this.login = [];
    return this.login.length > 1
      ? (redactSecrets(this.login.join("\n")).split("\n").at(-1) as string)
      : redactSecrets(line);
  }

  /** What is shown of a line whose front went out inside of `pem`. */
  private goesOn(pem: EncodedPem, line: string, terminated: boolean): string {
    const held = /^[A-Za-z0-9+/]*={0,2}/.exec(line)?.[0] ?? "";
    const rest = line.slice(held.length);
    const known = pem.key;
    pem.take(held);
    this.pem = rest === "" && !terminated ? pem : EncodedPem.openIn(rest);
    if (!pem.key) return this.masked(line);
    return `${known ? "" : KEY_MARKER}${this.masked(rest)}`;
  }

  private send(lines: readonly string[], terminated: boolean): void {
    const out: string[] = [];
    for (const line of lines) {
      const pem = this.pem;
      const cut = this.cut;
      this.cut = false;
      if (this.inKey) {
        if (PEM_END_RE.test(line)) this.inKey = false;
        continue;
      }
      if (pem !== null && cut) {
        out.push(this.goesOn(pem, line, terminated));
        continue;
      }
      if (pem !== null) {
        const known = pem.key;
        if (pem.takeLine(line)) {
          if (!pem.key) out.push(this.masked(line));
          else if (!known) out.push(KEY_MARKER);
          continue;
        }
      }
      if (PEM_BEGIN_RE.test(line)) {
        out.push(KEY_MARKER);
        if (!PEM_END_RE.test(line)) this.inKey = true;
        continue;
      }
      if (this.inPutty && PUTTY_LINE_RE.test(line)) continue;
      this.inPutty = PUTTY_BEGIN_RE.test(line);
      this.pem = EncodedPem.openIn(line);
      out.push(this.masked(line));
      if (this.inPutty) out.push(KEY_MARKER);
    }
    const text = out.join("\n");
    if (out.length > 0 && terminated) this.emit(`${text}\n`);
    else if (text !== "") this.emit(text);
  }
}
