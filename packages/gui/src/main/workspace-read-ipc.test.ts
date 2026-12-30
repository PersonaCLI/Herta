import type { Session, SessionHost } from "@herta/app-server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CMD } from "../preload/channels.js";
import { countsAsUserActivity } from "./session-service.js";
import { registerWorkspaceReadHandlers } from "./workspace-read-ipc.js";

const MEMORY = { ownFolder: true, facts: [] };
const workspaceMemory = vi.fn(async () => MEMORY);
const forgetWorkspaceFact = vi.fn(async (_key: string) => undefined);
/** The one session the window shows. */
let active: Partial<Session> | null;
beforeEach(() => {
  workspaceMemory.mockClear();
  forgetWorkspaceFact.mockClear();
  active = { sessionId: "s1", workspaceMemory, forgetWorkspaceFact };
});

const handlers = new Map<string, (...args: unknown[]) => unknown>();
registerWorkspaceReadHandlers({
  handle: ((channel: string, fn: (...args: unknown[]) => unknown) => {
    handlers.set(channel, fn);
  }) as never,
  host: () => ({ activeSession: active }) as SessionHost,
});
const call = (channel: string, ...args: unknown[]): unknown =>
  handlers.get(channel)?.({}, ...args);

describe("the list of what 板砖 keeps, over IPC (ADR 0077 amendment 2026-12-30)", () => {
  it("answers for the session the window shows, and for no other", async () => {
    expect(await call(CMD.readWorkspaceMemory, "s1")).toBe(MEMORY);
    expect(await call(CMD.readWorkspaceMemory, "s2")).toBeNull();
    expect(await call(CMD.forgetWorkspaceFact, "s1", "k")).toBe(true);
    expect(await call(CMD.forgetWorkspaceFact, "s2", "k")).toBe(false);
    active = null;
    expect(await call(CMD.readWorkspaceMemory, "s1")).toBeNull();
    expect(await call(CMD.forgetWorkspaceFact, "s1", "k")).toBe(false);
    expect(workspaceMemory).toHaveBeenCalledTimes(1);
    expect(forgetWorkspaceFact.mock.calls).toEqual([["k"]]);
  });

  it("a key that is no string names no fact, and never reaches the session", async () => {
    expect(await call(CMD.forgetWorkspaceFact, "s1", { a: 1 })).toBe(false);
    expect(await call(CMD.forgetWorkspaceFact, "s1")).toBe(false);
    expect(forgetWorkspaceFact).not.toHaveBeenCalled();
  });

  it("a store that cannot be read or written rejects, so the window can say so", async () => {
    workspaceMemory.mockRejectedValueOnce(new Error("EACCES"));
    await expect(call(CMD.readWorkspaceMemory, "s1")).rejects.toThrow("EACCES");
    forgetWorkspaceFact.mockRejectedValueOnce(new Error("EACCES"));
    await expect(call(CMD.forgetWorkspaceFact, "s1", "k")).rejects.toThrow(
      "EACCES",
    );
  });

  it("reading it is the window's own doing; taking a fact out is the user's", () => {
    expect(countsAsUserActivity(CMD.readWorkspaceMemory)).toBe(false);
    expect(countsAsUserActivity(CMD.forgetWorkspaceFact)).toBe(true);
  });
});
