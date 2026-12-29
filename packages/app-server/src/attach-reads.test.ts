import { afterEach, describe, expect, it, vi } from "vitest";
import { AttachReads } from "./attach-reads.js";

afterEach(() => vi.useRealTimers());

/** A read that ends when it is told to, or `after` ms after it is stopped. */
function readUntilStopped(after = 0) {
  return (signal: AbortSignal): Promise<string> =>
    new Promise((resolve) => {
      signal.addEventListener("abort", () =>
        setTimeout(() => resolve("stopped"), after),
      );
    });
}

describe("AttachReads (ADR 0033 amendment 2026-12-29)", () => {
  it("stops one session's reads and leaves another's alone", async () => {
    const reads = new AttachReads();
    const a = reads.run("a", readUntilStopped());
    const a2 = reads.run("a", readUntilStopped());
    let b: string | null = null;
    void reads.run("b", readUntilStopped()).then((r) => {
      b = r;
    });
    await reads.stop("a");
    expect([await a, await a2]).toEqual(["stopped", "stopped"]);
    expect(b).toBeNull();
    await reads.stopAll();
    expect(b).toBe("stopped");
  });

  it("waits for a stopped read to let go, but not for ever", async () => {
    vi.useFakeTimers();
    const reads = new AttachReads();
    void reads.run("slow", readUntilStopped(1_000));
    void reads.run("stuck", () => new Promise(() => {}));
    const settled: string[] = [];
    void reads.stop("slow").then(() => settled.push("slow"));
    void reads.stop("stuck").then(() => settled.push("stuck"));
    await vi.advanceTimersByTimeAsync(900);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toEqual(["slow"]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(settled).toEqual(["slow", "stuck"]);
  });

  it("a session with nothing being read has nothing to wait for, and a failed read is let go of too", async () => {
    const reads = new AttachReads();
    await reads.stop("a");
    await expect(
      reads.run("a", async () => {
        throw new Error("the disk is gone");
      }),
    ).rejects.toThrow("the disk is gone");
    await reads.stopAll();
  });
});
