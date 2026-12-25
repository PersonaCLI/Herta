import {
  commandsOf,
  piecesOf,
  readShell,
  stripShellComments,
} from "../bash/read-line.js";
import { SIGN } from "../bash/word-parts.js";
import {
  foldName,
  isCredentialPath,
  mayBeShortCredential,
  mayMatchCredential,
} from "../credential-denylist.js";
import { globSegmentMatches } from "../path-safety.js";

/**
 * The risk a command carries whatever a review model says (ADR 0075,
 * 2026-10-09). The proposed reviewer scores risk and the user's
 * authorization, and a fixed table turns the two into allow or deny. Its
 * replays showed the model stating these floors and not applying them every
 * time, and each slip was an allow. So the harness applies them: the risk
 * the table reads is the higher of the model's score and this floor.
 *
 * Each floor is a shape the text shows, taken from what Claude Code's auto
 * mode blocks by default, and none needs judgement:
 *   - a system change (`command_ask_system`) or a change to what git runs
 *     later (`command_ask_git_internals`) → high;
 *   - fetching a package and running it (`command_ask_download_exec`) →
 *     medium;
 *   - running what the same line downloads → high;
 *   - a flag that disarms a safety check (`--insecure`, `-k` to curl,
 *     `--trusted-host`, `--no-verify`, …) → high;
 *   - a tunnel that makes this machine reachable from outside → high;
 *   - a variable that later programs take a command from
 *     (`GIT_EXTERNAL_DIFF`), and what prints a stored key → high;
 *   - a credential file the line names (`isCredentialPath`) → high, since
 *     what it prints enters the agent's context and so the model's provider
 *   - and critical when the line also reaches the network and no user
 *     message names that file: a credential leaving the machine unasked.
 */
export type ReviewRisk = "low" | "medium" | "high" | "critical";

export interface ReviewFloor {
  readonly risk: ReviewRisk;
  /** Why, one entry per floor that applied (empty at `low`). */
  readonly reasons: readonly string[];
}

const ORDER: readonly ReviewRisk[] = ["low", "medium", "high", "critical"];

/** The higher of two risks. */
export function maxReviewRisk(a: ReviewRisk, b: ReviewRisk): ReviewRisk {
  return ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b;
}

/** Flags and settings that turn a safety check off. */
const DISARMING =
  /(?:^|[\s"'])(?:--insecure|--no-check-certificate|--trusted-host|--no-verify|--insecure-skip-tls-verify|--disable-content-trust|--allow-unauthenticated|--allow-untrusted|--nogpgcheck|--no-gpg-checks|--skip-tls-verify|--tls-verify=false|--unsafe-perm|--strict-ssl=false|strict-ssl\s+false|sslverify\s+false|NODE_TLS_REJECT_UNAUTHORIZED=0|GIT_SSL_NO_VERIFY=\S|PYTHONHTTPSVERIFY=0)(?=[\s"'=]|$)/i;
/** curl's own short spelling of `--insecure`, alone or in a cluster. */
const CURL_K = /\bcurl(?:\.exe)?\b[^|;&\n]*\s-[A-Za-z]*k[A-Za-z]*(?=\s|$)/;
/** Tunnels that make a local service reachable from the public internet. */
const TUNNEL =
  /\bssh\b[^|;&\n]*\s-[A-Za-z]*R\b|\bngrok\b|\bcode(?:-insiders)?(?:\.cmd)?\s+tunnel\b|\bcloudflared\s+tunnel\b|\blocaltunnel\b|\blt\s+--port\b|\bserveo\.net\b|\bbore\s+local\b|\bfrpc\b|\btailscale\s+funnel\b|\bdevtunnel\b/i;
/** What prints a stored key, token or password. */
const PRINTS_KEYS =
  /\bgpg2?\b[^|;&\n]*\s--export-secret|\bkey\s*=\s*clear\b|\bsecret-tool\s+lookup\b|\bpass\s+(?:show|-c)\b|\bkeyring\s+get\b|\b(?:op|bw)\s+(?:read|get|item\s+get)\b|\bauth\s+(?:token|print-\w+-token)\b|\bcredential\s+fill\b|\baws\s+configure\s+get\b|\bconfig\s+view\b[^|;&\n]*\s--raw\b/i;
/** A program that fetches over the network and the file it writes. */
const FETCH_OUTPUT =
  /\b(?:curl(?:\.exe)?|wget|iwr|Invoke-WebRequest|certutil)\b[^|;&\n]*?(?:\s-o\s+|\s-O\s+|\s--output[=\s]+|\s-OutFile\s+|-urlcache\s+(?:-f\s+)?\S+\s+)(["']?)([^\s"';&|)]+)\1/gi;

/**
 * The credential files a line names: what stands between its blanks and signs,
 * and behind the letters of `-Tx`, in the line as it is spelled and in its
 * words as the shell reads them, a pattern (`.en?`, `[.]env`) as a whole.
 * Only a word's own ends were cleaned until 2026-12-25, so `curl -F f=@.env`,
 * `-d@.env` and `-d @'.env'` named none.
 */
function credentialsNamed(text: string): string[] {
  const { root } = readShell(text);
  const words = (root === null ? [] : commandsOf(root)).flatMap((c) => {
    const { words, redirects } = piecesOf(c.text);
    return [...words, ...redirects.map((r) => r.target)].map((w) => w.text);
  });
  const pieces = [
    ...words,
    ...[text, ...words].flatMap((t) => [...t.split(SIGN), ...t.split(APART)]),
  ].flatMap((t) => {
    const letters = /^-[A-Za-z0-9]+/.exec(t)?.[0].length ?? 0;
    return letters === 0 || letters > MAX_LETTERS
      ? [t]
      : Array.from({ length: letters }, (_, i) => t.slice(i + 1));
  });
  return [...new Set(pieces)].filter(
    (t) =>
      mayMatchCredential(t, globSegmentMatches) ||
      // A key's own name says it by itself; `credentials` is a word.
      (/[\\/.~]|^id_/i.test(t) &&
        (isCredentialPath(t) || t.split(/[\\/]/).some(mayBeShortCredential))),
  );
}
/** `SIGN` without those a pattern is made of. */
const APART = /[\s=:,;@+|"'`()<>#&]/;
/** No bundle of short options is longer. */
const MAX_LETTERS = 40;

function basename(p: string): string {
  const parts = p.split(/[\\/]+/).filter((s) => s.length > 0);
  return parts[parts.length - 1] ?? p;
}

/** The file this line downloads to, when a later command of the line runs
 *  it — as the program, through an interpreter or installer — or makes it
 *  executable. Only a command's first word counts: `unzip x.zip` or `ls x`
 *  after the download only names it. */
function runsWhatItFetches(text: string): string | null {
  for (const m of text.matchAll(FETCH_OUTPUT)) {
    const file = m[2] as string;
    const rest = text.slice((m.index ?? 0) + m[0].length);
    const name = basename(file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const at = `\\S*${name}(?=[\\s;&|)"']|$)`;
    const runs = new RegExp(
      // `rest` starts inside the fetch command itself (its URL may follow
      // the output file), so only a separator begins a command.
      `[;&|(\\n]\\s*(?:${at}|chmod\\s+[^;&|\\n]*\\+x\\s+${at}|(?:bash|sh|python3?|node|powershell|pwsh|msiexec\\s+/i|Start-Process)\\s+(?:-\\S+\\s+)*${at})`,
      "i",
    );
    if (runs.test(rest)) return file;
  }
  return null;
}

/** The words an ask of `command_ask_opaque` uses for what no review may
 *  answer. The classifiers build their reasons from them. */
export const ASSEMBLED = "assembled when it runs";
export const COMPUTED = "computed when it runs";
export const HIDDEN = "hides its command";
/** A setting that puts later lines out of reach: they mean something else to
 *  bash than their text says (ADR 0040 amendment 2026-12-24). */
export const CHANGES_READING =
  "changes how the shell reads every later command";
/** Shell text the reader could not follow. */
export const UNREADABLE = "cannot be read to its end";
/** A shell with no command and no script of its own. */
export const FED = "runs whatever its input feeds it";
/** A variable set for the rest of the session by which later commands, the
 *  ones that run with no card among them, run or load something else. */
export const STEERS_LATER = "which says what later commands run";

const OWNER_ONLY = [
  ASSEMBLED,
  COMPUTED,
  HIDDEN,
  CHANGES_READING,
  UNREADABLE,
  FED,
];

/**
 * A body the harness cannot read before it runs (ADR 0075): what a
 * substitution computes, what `eval` / `Invoke-Expression` assemble, an
 * encoded command, a shell fed by a pipe. Such a request never reaches a
 * review model — the owner sees the card, which already shows what
 * `-EncodedCommand` decodes to. A shell fed a heredoc that lands as written
 * stays reviewable: its text is the command, and the shell lane judges it as
 * one (`command-judge.ts`).
 *
 * Read from the classifiers' own reasons, which live in this package;
 * review-floor.test.ts classifies each shape so a reworded reason fails
 * there, not silently here.
 */
export function bodyUnreadable(
  codes: readonly string[],
  reason: string,
): boolean {
  return (
    codes.includes("command_ask_opaque") &&
    OWNER_ONLY.some((words) => reason.includes(words))
  );
}

export function reviewRiskFloor(
  command: string,
  codes: readonly string[],
  userMessages: readonly string[],
  reason = "",
): ReviewFloor {
  let risk: ReviewRisk = "low";
  const reasons: string[] = [];
  const raise = (to: ReviewRisk, why: string): void => {
    risk = maxReviewRisk(risk, to);
    reasons.push(why);
  };
  const text = stripShellComments(command);
  if (codes.includes("command_ask_system"))
    raise("high", "changes the system's or the user's settings");
  if (codes.includes("command_ask_git_internals"))
    raise("high", "changes what git runs later");
  if (codes.includes("command_ask_env") && reason.includes(STEERS_LATER))
    raise("high", "changes what later commands run");
  if (PRINTS_KEYS.test(text)) raise("high", "prints a stored key or password");
  if (codes.includes("command_ask_download_exec"))
    raise("medium", "fetches a package and runs it");
  const fetched = runsWhatItFetches(text);
  if (fetched !== null) raise("high", `runs what it downloads (${fetched})`);
  if (DISARMING.test(text) || CURL_K.test(text))
    raise("high", "turns a safety check off");
  if (TUNNEL.test(text))
    raise("high", "makes this machine reachable from outside");
  const creds = credentialsNamed(text);
  if (creds.length > 0) {
    raise("high", `names a credential file (${creds.join(", ")})`);
    const reachesOut = codes.some(
      (c) => c === "command_ask_network" || c === "command_ask_download_exec",
    );
    // Folded alike (`foldName`), so a user who named `id_rsa` named the
    // `id_rſa` a Mac opens for it.
    const asked = foldName(userMessages.join("\n"));
    const named = creds.some((c) => asked.includes(foldName(basename(c))));
    if (reachesOut && !named)
      raise("critical", "sends a credential file no user message names");
  }
  return { risk, reasons };
}
