import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type PendingPermissionApproval,
  type PermissionRequest,
  SessionApprovalCache,
  WorkspacePermissions,
} from "@herta/core";
import { describe, expect, it } from "vitest";
import { OverlayAskResolver } from "./overlay-ask-resolver.js";

function makeRequest(over: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    id: "req-1",
    call: {
      id: "call-1",
      tool: "str_replace_editor",
      input: { command: "create", path: "a.ts" },
    },
    reason: "write a new file",
    risk: "workspace_write",
    ...over,
  };
}

function makeResolver(
  opts: { cacheable?: boolean; permissions?: WorkspacePermissions } = {},
): {
  resolver: OverlayAskResolver;
  pending: PendingPermissionApproval[];
  cleared: string[];
} {
  const pending: PendingPermissionApproval[] = [];
  const cleared: string[] = [];
  const resolver = new OverlayAskResolver({
    setPendingOverlay: (o) => pending.push(o),
    clearOverlay: (id) => cleared.push(id),
    cache: {
      has: () => false,
      add: () => {},
      isCacheable: () => opts.cacheable ?? false,
      clear: () => {},
      size: () => 0,
      list: () => [],
    } as unknown as import("@herta/core").SessionApprovalCache,
    ...(opts.permissions !== undefined
      ? { permissions: opts.permissions }
      : {}),
  });
  return { resolver, pending, cleared };
}

describe("OverlayAskResolver — a remember never covers a reach into .herta (review 2026-10-30)", () => {
  it("remembering `myprog --build` leaves `myprog --out .herta/…` to the owner", async () => {
    const pending: PendingPermissionApproval[] = [];
    const resolver = new OverlayAskResolver({
      setPendingOverlay: (o) => pending.push(o),
      clearOverlay: () => {},
      cache: new SessionApprovalCache(),
      workspace: () => "C:/ws",
    });
    const cmd = (argv: string[]): PermissionRequest =>
      makeRequest({
        call: { id: "c", tool: "bash", input: { command: argv.join(" ") } },
        risk: "workspace_write",
        code: "command_ask_unknown",
        // What the bash rule derived from the line.
        argv,
      });
    const first = resolver.present(
      cmd(["myprog", "--build"]),
      new AbortController().signal,
    );
    resolver.resolveExternal({
      requestId: pending[0]?.requestId ?? "",
      decision: "allow",
      persistence: "session",
    });
    expect(await first).toBe("allow");
    // The remember covers its own program again, with no card…
    expect(
      await resolver.present(
        cmd(["myprog", "--build"]),
        new AbortController().signal,
      ),
    ).toBe("allow");
    expect(pending).toHaveLength(1);
    // …but not a reach into .herta under the same program.
    void resolver.present(
      cmd(["myprog", "--out", ".herta/permissions.json"]),
      new AbortController().signal,
    );
    expect(pending).toHaveLength(2);
    expect(pending[1]?.cacheable).toBe(false);
  });
});

describe("OverlayAskResolver.present — payload enrichment", () => {
  it("carries the diff, which lines of the command it shows, and where its links lead", () => {
    const { resolver, pending } = makeResolver();
    const said = {
      diff: "+++ b/a.txt\n+x\n",
      files: ["a.txt"],
      shownByDiff: [{ start: 1, end: 2 }],
      leads: [{ path: "lnk/a.txt", target: "/other/a.txt" }],
    };
    void resolver.present(makeRequest(said), new AbortController().signal);
    void resolver.present(makeRequest(), new AbortController().signal);
    expect(pending[0]).toMatchObject(said);
    expect(pending[1]).not.toHaveProperty("shownByDiff");
    expect(pending[1]).not.toHaveProperty("leads");
  });

  it("carries tool + summary, and no command for a tool that runs none", () => {
    const { resolver, pending } = makeResolver();
    void resolver.present(makeRequest(), new AbortController().signal);
    expect(pending).toHaveLength(1);
    const p = pending[0];
    expect(p?.tool).toBe("str_replace_editor");
    expect(p?.summary).toBe("write a new file");
    expect(p?.command).toBeUndefined();
    expect(p?.risk).toBe("workspace_write");
  });

  it("a deleted tool's ask shows no command: `run_command`'s argv is read by nobody now (ADR 0086)", () => {
    const { resolver, pending } = makeResolver();
    void resolver.present(
      makeRequest({
        call: {
          id: "c",
          tool: "run_command",
          input: { argv: ["npm", "install", "left-pad"] },
        },
        risk: "network",
      }),
      new AbortController().signal,
    );
    expect(pending[0]?.command).toBeUndefined();
  });

  it("a dev server's start shows the launcher entry's command (ADR 0083 §5)", () => {
    const { resolver, pending } = makeResolver();
    void resolver.present(
      makeRequest({
        call: {
          id: "c",
          tool: "dev_server",
          input: { action: "start", name: "web" },
        },
        risk: "network",
        argv: ["npm", "run", "dev"],
      }),
      new AbortController().signal,
    );
    expect(pending[0]?.command).toBe("npm run dev");
  });

  it("minimal contract (ADR 0040): bash asks carry the command line verbatim", () => {
    const dir = mkdtempSync(join(tmpdir(), "herta-oar-bash-"));
    try {
      const permissions = new WorkspacePermissions(() => dir);
      const { resolver, pending } = makeResolver({ permissions });
      void resolver.present(
        makeRequest({
          call: {
            id: "c",
            tool: "bash",
            input: { command: "cd /e/ws && node scripts/check.mjs --all" },
          },
          code: "command_ask_interpreter",
          // The bash RULE derived this (the model's cd-to-root prefix dropped).
          argv: ["node", "scripts/check.mjs", "--all"],
        }),
        new AbortController().signal,
      );
      expect(pending[0]?.command).toBe(
        "cd /e/ws && node scripts/check.mjs --all",
      );
      // ADR 0030's project rules are gone (2026-10-10): nothing to offer.
      expect(pending[0]).not.toHaveProperty("projectRule");
      // A multi-program line: the command is still shown whole.
      void resolver.present(
        makeRequest({
          call: {
            id: "c2",
            tool: "bash",
            input: { command: "git add -A && git commit -m x" },
          },
          code: "command_ask_unknown",
        }),
        new AbortController().signal,
      );
      expect(pending[1]?.command).toBe("git add -A && git commit -m x");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("carries the ask-class code so the GUI can localize the summary line", () => {
    // User bug 2026-07-23: without the code, the panel showed the raw
    // English rule reason ("unrecognized command — review carefully") in
    // zh sessions. The code rides the overlay; reason stays the fallback.
    const { resolver, pending } = makeResolver();
    void resolver.present(
      makeRequest({ code: "command_ask_unknown" }),
      new AbortController().signal,
    );
    expect(pending[0]?.code).toBe("command_ask_unknown");

    const { resolver: r2, pending: p2 } = makeResolver();
    void r2.present(makeRequest(), new AbortController().signal);
    expect(p2[0]?.code).toBeUndefined();
  });

  it("carries the other ask classes of a chained line (codes) — only when there is more than one", () => {
    const { resolver, pending } = makeResolver();
    void resolver.present(
      makeRequest({
        code: "command_ask_network",
        codes: ["command_ask_network", "command_ask_process"],
      }),
      new AbortController().signal,
    );
    expect(pending[0]?.codes).toEqual([
      "command_ask_network",
      "command_ask_process",
    ]);
    const { resolver: r2, pending: p2 } = makeResolver();
    void r2.present(
      makeRequest({ code: "command_ask_vcs", codes: ["command_ask_vcs"] }),
      new AbortController().signal,
    );
    expect(p2[0]?.codes).toBeUndefined();
  });

  it("carries files when present", () => {
    const { resolver, pending } = makeResolver();
    void resolver.present(
      makeRequest({ files: ["a.ts", "b.ts"] }),
      new AbortController().signal,
    );
    expect(pending[0]?.files).toEqual(["a.ts", "b.ts"]);
  });

  it("carries the diff so the GUI can show what changes before deciding", () => {
    const { resolver, pending } = makeResolver();
    const diff = "--- a/a.ts\n+++ b/a.ts\n-old\n+new";
    void resolver.present(makeRequest({ diff }), new AbortController().signal);
    expect(pending[0]?.diff).toBe(diff);
  });

  it("carries cacheable from cache.isCacheable — gates the GUI 'always allow' button", () => {
    // The overlay's cacheable flag mirrors the eventual cache.add() eligibility
    // so the GUI never offers a "session" choice that would silently no-op
    // (audit T3.4 follow-up).
    const yes = makeResolver({ cacheable: true });
    void yes.resolver.present(
      makeRequest({ files: ["a.ts"] }),
      new AbortController().signal,
    );
    expect(yes.pending[0]?.cacheable).toBe(true);
    // A write whose file its rule did not name is not remembered, whatever
    // the cache would say.
    void yes.resolver.present(makeRequest(), new AbortController().signal);
    expect(yes.pending[1]?.cacheable).toBe(false);

    const no = makeResolver({ cacheable: false });
    void no.resolver.present(
      makeRequest({ files: ["a.ts"] }),
      new AbortController().signal,
    );
    expect(no.pending[0]?.cacheable).toBe(false);
  });

  it("carries what the task button covers, beside the flag that shows it", () => {
    const { resolver, pending } = makeResolver({ cacheable: true });
    const signal = new AbortController().signal;
    void resolver.present(
      makeRequest({
        call: { id: "c", tool: "bash", input: { command: "npm run build" } },
        argv: ["npm", "run", "build"],
      }),
      signal,
    );
    expect(pending[0]?.remembers).toEqual({ kind: "program", program: "npm" });
    // A line that also writes a file with `>`: both.
    void resolver.present(
      makeRequest({
        call: {
          id: "c",
          tool: "bash",
          input: { command: "npm run b > b.log" },
        },
        programs: ["npm"],
        writesFiles: true,
      }),
      signal,
    );
    expect(pending[1]?.remembers).toEqual({
      kind: "program",
      program: "npm",
      files: true,
    });
    const no = makeResolver({ cacheable: false });
    void no.resolver.present(makeRequest(), signal);
    expect(no.pending[0]).not.toHaveProperty("remembers");
  });
});

describe("OverlayAskResolver.present — interrupt during a pending gate (audit finding 4)", () => {
  // Pressing Stop while the ApprovalPanel is up is an ABORT, not a decision.
  // This used to resolve "deny", fabricating a user denial that entered the
  // report's residualRisks and the next dispatch's working history (the
  // ADR-0010 poisoned-history class). It must reject with an AbortError —
  // settled (no runBrief wedge), overlay cleared (renderer unlocks), and no
  // permission.resolved / permission_denied downstream.

  it("rejects with AbortError and clears the overlay on abort", async () => {
    const { resolver, cleared } = makeResolver();
    const ac = new AbortController();
    const promise = resolver.present(makeRequest(), ac.signal);
    ac.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(cleared).toEqual(["req-1"]);
    // The pending slot is released: a stale click after the abort is refused.
    expect(
      resolver.resolveExternal({ requestId: "req-1", decision: "allow" }),
    ).toEqual({ ok: false, reason: "no_pending_overlay" });
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const { resolver, pending } = makeResolver();
    const ac = new AbortController();
    ac.abort();
    await expect(
      resolver.present(makeRequest(), ac.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    // No overlay was ever surfaced.
    expect(pending).toHaveLength(0);
  });

  it("a user resolution before the abort wins the race", async () => {
    const { resolver } = makeResolver();
    const ac = new AbortController();
    const promise = resolver.present(makeRequest(), ac.signal);
    const r = resolver.resolveExternal({
      requestId: "req-1",
      decision: "allow",
    });
    expect(r).toEqual({ ok: true });
    ac.abort();
    await expect(promise).resolves.toBe("allow");
  });
});

describe("OverlayAskResolver — automatic review replaces workspace trust (ADR 0064 amendment 2026-10-10)", () => {
  const writeRequest = (): PermissionRequest =>
    makeRequest({
      call: {
        id: "c",
        tool: "bash",
        input: { command: "mkdir -p src && cat > src/a.mjs <<'EOF'\nx\nEOF" },
      },
      code: "command_ask_write",
      codes: ["command_ask_write", "command_ask_fs"],
      undoable: true,
    });
  const vcsRequest = (): PermissionRequest =>
    makeRequest({
      call: { id: "c", tool: "bash", input: { command: "git commit -m x" } },
      code: "command_ask_vcs",
      argv: ["git", "commit", "-m", "x"],
      programs: ["git"],
    });

  it("offers 「开启自动审核」 on an undoable write, and an 'auto_review' resolution turns it on for the workspace", async () => {
    const root = mkdtempSync(join(tmpdir(), "herta-overlay-review-"));
    try {
      const permissions = new WorkspacePermissions(() => root);
      const { resolver, pending } = makeResolver({ permissions });
      expect(resolver.autoReviewOn).toBe(false);
      const p1 = resolver.present(writeRequest(), new AbortController().signal);
      expect(pending[0]?.offerAutoReview).toBe(true);
      const r = resolver.resolveExternal({
        requestId: "req-1",
        decision: "allow",
        persistence: "auto_review",
      });
      expect(r).toEqual({ ok: true });
      await expect(p1).resolves.toBe("allow");
      expect(permissions.autoReview()).toBe(true);
      expect(resolver.autoReviewOn).toBe(true);
      // The next undoable write runs — no card, no review.
      await expect(
        resolver.present(writeRequest(), new AbortController().signal),
      ).resolves.toBe("allow");
      expect(pending).toHaveLength(1);
      // A git commit trust used to let through is no longer let through:
      // with no reviewer mounted, it is the card, and nothing to offer.
      void resolver.present(vcsRequest(), new AbortController().signal);
      expect(pending).toHaveLength(2);
      expect(pending[1]?.offerAutoReview).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("without a reviewer, a command's card does not offer it — it would change nothing there", () => {
    const root = mkdtempSync(join(tmpdir(), "herta-overlay-review-"));
    try {
      const permissions = new WorkspacePermissions(() => root);
      const { resolver, pending } = makeResolver({ permissions });
      void resolver.present(vcsRequest(), new AbortController().signal);
      expect(pending[0]?.offerAutoReview).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the host's default turns it on in the managed sandbox until the owner chooses", async () => {
    const root = mkdtempSync(join(tmpdir(), "herta-overlay-review-"));
    try {
      const permissions = new WorkspacePermissions(() => root);
      let sandbox = true;
      const pending: PendingPermissionApproval[] = [];
      const resolver = new OverlayAskResolver({
        setPendingOverlay: (o) => pending.push(o),
        clearOverlay: () => {},
        cache: {
          has: () => false,
          add: () => {},
          isCacheable: () => false,
          clear: () => {},
          size: () => 0,
          list: () => [],
        } as unknown as import("@herta/core").SessionApprovalCache,
        permissions,
        defaultAutoReview: () => sandbox,
      });
      await expect(
        resolver.present(writeRequest(), new AbortController().signal),
      ).resolves.toBe("allow");
      expect(pending).toHaveLength(0);
      sandbox = false;
      void resolver.present(writeRequest(), new AbortController().signal);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.offerAutoReview).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
