/** How long stopping a read is waited for. A stopped read ends in
 *  milliseconds; this is for one that hangs on a disk that does not answer,
 *  and nothing it does after it was stopped is written. */
const STOP_CAP_MS = 5_000;

/** Wait for `work`, at most `ms`. */
export async function within(
  work: Promise<unknown>,
  ms: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work, cap]);
  } finally {
    clearTimeout(timer);
  }
}

interface Running {
  readonly stop: AbortController;
  /** Resolves when the read has let go of the disk. Never rejects. */
  readonly ended: Promise<void>;
}

/**
 * The files being read right now, by session (ADR 0033 amendment
 * 2026-12-29). Reading a document takes seconds, and a long PDF with its
 * pictures tens of them. The user may open another session meanwhile: the
 * read goes on, and what it brings goes into the session it belongs to, open
 * or not. It stops when that session is deleted — it used to write the text,
 * and a session file with no header, after the delete — and when the app
 * quits.
 *
 * The host holds one for all its sessions, since a read outlives the session
 * object it began on.
 */
export class AttachReads {
  private readonly running = new Map<string, Set<Running>>();

  /** Run a read of this session's, so that it can be stopped. */
  async run<T>(
    sessionId: string,
    read: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const stop = new AbortController();
    const work = read(stop.signal);
    const entry: Running = {
      stop,
      ended: work.then(
        () => undefined,
        () => undefined,
      ),
    };
    const reads = this.running.get(sessionId) ?? new Set();
    reads.add(entry);
    this.running.set(sessionId, reads);
    try {
      return await work;
    } finally {
      reads.delete(entry);
      if (reads.size === 0) this.running.delete(sessionId);
    }
  }

  /** Stop a session's reads, and wait until they write nothing more. */
  async stop(sessionId: string): Promise<void> {
    const reads = [...(this.running.get(sessionId) ?? [])];
    if (reads.length === 0) return;
    for (const { stop } of reads) stop.abort();
    await within(Promise.all(reads.map((r) => r.ended)), STOP_CAP_MS);
  }

  /** Stop every session's: the app quits. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)));
  }
}
