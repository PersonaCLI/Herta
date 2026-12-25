import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  type AgentEvent,
  BackgroundHost,
  InMemoryEventBus,
  NoopMemoryManager,
  ReadLedger,
  RulePermissionEngine,
  type RunCommandData,
} from "@herta/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkTmpWorkspace, type TmpWorkspace } from "../testing/tmp-workspace.js";
import { findBash } from "./find-bash.js";

// Real bash processes: comfortably over the 5 s default when the suite runs
// alongside the runner/spawn tests.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

import {
  bashTool,
  makeBashRule,
  registerBashRule,
  SHELL_BG_ID,
  testRunnerExit,
} from "./index.js";
import { PersistentShell } from "./persistent-shell.js";
import { bashJsonSchema, bashZodJsonSchema } from "./schema.js";
import { shellPathsFor } from "./shell-paths.js";

const BASH = findBash();
const d = describe.skipIf(BASH === null);

let ws: TmpWorkspace;
afterEach(async () => {
  if (ws) await ws.cleanup();
});
const noopProgress = () => {};
function ctxFor(workspaceRoot: string) {
  return {
    sessionId: "s",
    signal: new AbortController().signal,
    workspaceRoot,
    reads: new ReadLedger(),
    bg: new BackgroundHost(),
    bus: new InMemoryEventBus<AgentEvent>(),
    memory: new NoopMemoryManager(),
  };
}
const call = (command: string, id = "c1") => ({
  id,
  tool: "bash",
  input: { command },
});

d("the receipt of a long command (live run 2026-11-06)", () => {
  it("bounds the command, not the cd in front of it", async () => {
    ws = await mkTmpWorkspace({ "a.txt": "hello\n" });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const here = ws.root.replaceAll("\\", "/");
    const cd = `cd "${here}" && `;
    const ran = `cat a.txt && echo ${"y".repeat(60)} && node --version`;
    const r = await tool.run(call(`${cd}${ran}`), ctx, noopProgress);
    expect(r.summary).toContain(ran);
    await ctx.bg.stopAll();
  });
});

describe("bash schema", () => {
  it("the hand-written wire schema and the zod schema agree on shape", () => {
    expect(bashJsonSchema.required).toEqual(["command"]);
    expect(Object.keys(bashJsonSchema.properties)).toEqual(["command"]);
    const zod = bashZodJsonSchema as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(Object.keys(zod.properties ?? {})).toEqual(["command"]);
    expect(zod.required).toEqual(["command"]);
  });
});

d("bash tool (real bash)", () => {
  it("runs a command: model sees plain output, harness gets RunCommandData, log persisted, shell registered internal", async () => {
    ws = await mkTmpWorkspace({ "a.txt": "hello\n" });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const r = await tool.run(call("cat a.txt; echo done"), ctx, noopProgress);
    expect(r.ok).toBe(true);
    expect(r.modelText).toBe("hello\ndone\n");
    const data = r.data as RunCommandData;
    expect(data.exitCode).toBe(0);
    expect(data.stdout).toBe("hello\ndone\n");
    expect(data.argv).toEqual(["cat a.txt; echo done"]);
    expect(existsSync(join(ws.root, data.logPath))).toBe(true);
    expect(r.summary).toMatch(/^ran `cat a\.txt; echo done` \(exit 0/);
    // The shell is the brief's one kept process: reaped by stopAll.
    expect(ctx.bg.get(SHELL_BG_ID)).toBeInstanceOf(PersistentShell);
    await ctx.bg.stopAll();
    expect((ctx.bg.get(SHELL_BG_ID) as PersistentShell).isRunning()).toBe(
      false,
    );
  });

  it("streams the command's output to the live view — whole lines, redacted, no protocol lines — on the first call of a fresh shell and after (ADR 0073)", async () => {
    ws = await mkTmpWorkspace({});
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const chunks: string[] = [];
    const r = await tool.run(
      call(
        "echo one; sleep 0.2; echo two; echo API_TOKEN=sk-abcdefghijklmnopqrst; printf 'tail-no-newline'",
      ),
      ctx,
      noopProgress,
      (chunk) => chunks.push(chunk),
    );
    expect(r.ok).toBe(true);
    const seen = chunks.join("");
    // (The wrapper's marker opens on a newline of its own, which ends an
    // unterminated last line — a display tail does not mind.)
    expect(seen).toBe(
      "one\ntwo\nAPI_TOKEN=[REDACTED:env_secret]\ntail-no-newline\n",
    );
    // Nothing of the shell's own protocol reaches the view.
    expect(seen).not.toContain("__HERTA_");
    // Streamed, not handed over at the end: the lines before the sleep came
    // in a chunk of their own.
    expect(chunks.length).toBeGreaterThan(1);
    // A second call on the same shell streams too, and only its own output.
    const second: string[] = [];
    await tool.run(call("echo three", "c2"), ctx, noopProgress, (c) =>
      second.push(c),
    );
    expect(second.join("")).toBe("three\n");
    await ctx.bg.stopAll();
  });

  it("says whether the command was of a class that changes nothing — what undo leaves out of its note (ADR 0074 §2)", async () => {
    ws = await mkTmpWorkspace({ "a.txt": "x\n" });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const readOnly = async (command: string, id: string) =>
      (
        (await tool.run(call(command, id), ctx, noopProgress)).data as
          | RunCommandData
          | undefined
      )?.readOnly;
    expect(await readOnly("cat a.txt", "c1")).toBe(true);
    expect(await readOnly("git status", "c2")).toBe(true);
    expect(await readOnly("mkdir made-here", "c3")).toBe(false);
    // They ask, and as reads (review 2026-12-24).
    expect(
      await readOnly("find . -name '*.txt' -exec grep -l x {} \\;", "c4"),
    ).toBe(true);
    expect(await readOnly("git --no-pager status", "c5")).toBe(true);
    expect(await readOnly("git --no-pager status; mkdir two", "c6")).toBe(
      false,
    );
    await ctx.bg.stopAll();
  });

  it("a redirected write is captured for undo, named in the result, and a command that is nothing else says so (ADR 0074 amendment, 2026-10-08)", async () => {
    // 板砖 on this contract writes files with `cat > f <<'EOF'` and
    // `printf … > f`, never through an editor: undo saw none of it, so the
    // 撤销 chip never came.
    ws = await mkTmpWorkspace({ "notes.md": "one\n" });
    const captured: { path: string; before: Buffer | null; after: string }[] =
      [];
    const ctx = {
      ...ctxFor(ws.root),
      undo: {
        captureWrite: async (w: {
          path: string;
          before: Buffer | null;
          after: string;
        }) => {
          captured.push(w);
        },
      },
    };
    const tool = bashTool({ bashPath: BASH as string });
    const run = async (command: string, id: string) =>
      (await tool.run(call(command, id), ctx, noopProgress))
        .data as RunCommandData;
    const sha = (t: string) => createHash("sha256").update(t).digest("hex");

    const over = await run("cat > notes.md <<'EOF'\nONE\nEOF", "c1");
    expect(over.redirectWrites).toEqual([
      { relPath: "notes.md", created: false, added: 1, removed: 1 },
    ]);
    expect(over.writesAccounted).toBe(true);
    expect(captured).toEqual([
      {
        path: realpathSync(join(ws.root, "notes.md")),
        before: Buffer.from("one\n"),
        after: sha("ONE\n"),
      },
    ]);

    const made = await run(
      "mkdir -p src && cat > src/new.mjs <<'EOF'\nexport const n = 1;\nEOF",
      "c2",
    );
    expect(made.redirectWrites).toEqual([
      { relPath: "src/new.mjs", created: true, added: 1, removed: 0 },
    ]);
    expect(made.writesAccounted).toBe(true);
    expect(captured[1]?.before).toBeNull();
    expect(readFileSync(join(ws.root, "src", "new.mjs"), "utf8")).toBe(
      "export const n = 1;\n",
    );

    // Something else that writes rides along: the write is still captured,
    // but the command is not only that.
    const mixed = await run("cat > a.txt <<'EOF'\nx\nEOF\ntouch b.txt", "c3");
    expect(mixed.redirectWrites?.map((w) => w.relPath)).toEqual(["a.txt"]);
    expect(mixed.writesAccounted).toBe(false);

    // A write that never happened is no write.
    const none = await run("false && cat > c.txt <<'EOF'\nx\nEOF", "c4");
    expect(none.redirectWrites).toBeUndefined();
    expect(captured).toHaveLength(3);

    // The live check's line (2026-10-08): no heredoc at all.
    const printed = await run("printf 'alpha\\nbeta\\n' > notes.md", "c5");
    expect(printed.redirectWrites).toEqual([
      { relPath: "notes.md", created: false, added: 2, removed: 1 },
    ]);
    expect(printed.writesAccounted).toBe(true);
    expect(captured[3]?.before?.toString()).toBe("ONE\n");
    expect(readFileSync(join(ws.root, "notes.md"), "utf8")).toBe(
      "alpha\nbeta\n",
    );
    await ctx.bg.stopAll();
  });

  it("non-zero exit is appended the trained way; state persists across calls in one brief", async () => {
    ws = await mkTmpWorkspace({});
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    await tool.run(
      call("export MARK=42; mkdir sub; cd sub", "c1"),
      ctx,
      noopProgress,
    );
    const r = await tool.run(
      call("echo $MARK; ls nope 2>&1; false", "c2"),
      ctx,
      noopProgress,
    );
    expect(r.ok).toBe(true);
    expect(r.modelText).toMatch(/^42\n/);
    expect(r.modelText).toMatch(/\[exit code: 1\]$/);
    expect((r.data as RunCommandData).exitCode).toBe(1);
    await ctx.bg.stopAll();
  });

  it("test evidence: a `node --test` segment yields a testRun the report can cite", async () => {
    ws = await mkTmpWorkspace({
      "t.test.mjs": "import test from 'node:test'; test('ok', () => {});\n",
    });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const r = await tool.run(call("node --test t.test.mjs"), ctx, noopProgress);
    expect(r.ok).toBe(true);
    const data = r.data as RunCommandData;
    expect(data.testRun?.status).toBe("passed");
    expect(data.testRun?.command).toBe("node --test t.test.mjs");
    await ctx.bg.stopAll();
  });

  it("a lint or typecheck that passed says so by its own exit, and a stage that failed ahead of a pipe is named (review 2026-12-24)", async () => {
    ws = await mkTmpWorkspace({
      "package.json": JSON.stringify({
        name: "x",
        scripts: { lint: "node ok.js", typecheck: "node red.js" },
      }),
      "ok.js": "process.exit(0);\n",
      "red.js": "process.exit(2);\n",
    });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const data = async (command: string, id: string) =>
      (await tool.run(call(command, id), ctx, noopProgress))
        .data as RunCommandData;
    const green = await data("npm run lint 2>&1 | tail -3", "c1");
    expect(green).toMatchObject({
      exitCode: 0,
      readOnly: true,
      checkPassed: true,
    });
    expect(green).not.toHaveProperty("stageFailed");
    const red = await data("npm run typecheck 2>&1 | tail -3", "c2");
    expect(red).toMatchObject({ exitCode: 0, stageFailed: true });
    expect(red).not.toHaveProperty("checkPassed");
    // A reader that had enough closes the pipe: nothing failed.
    const enough = await data("seq 1 200000 | head -1", "c3");
    expect(enough).toMatchObject({ exitCode: 0 });
    expect(enough).not.toHaveProperty("stageFailed");
    expect(enough).not.toHaveProperty("checkPassed");
    await ctx.bg.stopAll();
  });

  // Real run 2026-11-12: `npm test 2>&1 | tee before.log`, two of three
  // tests red, and the record said `tests: passed (exit 0)`.
  it("a test run piped into another command is judged by the runner's own exit, not the pipe's last command's", async () => {
    ws = await mkTmpWorkspace({
      "red.test.mjs":
        "import test from 'node:test'; import assert from 'node:assert'; test('no', () => { assert.equal(1, 2); });\n",
      "green.test.mjs": "import test from 'node:test'; test('ok', () => {});\n",
    });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });

    const red = await tool.run(
      call("node --test red.test.mjs 2>&1 | tee before.log"),
      ctx,
      noopProgress,
    );
    const redData = red.data as RunCommandData;
    // The line itself exited 0: that is bash, and it is still what is said.
    expect(redData.exitCode).toBe(0);
    expect(red.summary).toContain("exit 0");
    // The tests did not pass.
    expect(redData.testRun?.status).toBe("failed");
    expect(redData.testRun?.summary).toMatch(/^exit 1, /);
    expect(redData.testRun?.command).toBe("node --test red.test.mjs");
    // What failed, by the runner's own line, TAP or spec reporter alike.
    expect(redData.testRun?.failing?.lines.join("\n")).toMatch(/\bno\b/);
    // And the model is told, since no `[exit code: N]` line says so.
    expect(red.modelText).toContain(
      "[the test runner exited 1; the line's exit code 0 is the last command of its pipe]",
    );

    const green = await tool.run(
      call("node --test green.test.mjs 2>&1 | tail -20", "c2"),
      ctx,
      noopProgress,
    );
    const greenData = green.data as RunCommandData;
    expect(greenData.testRun?.status).toBe("passed");
    expect(greenData.testRun?.failing).toBeUndefined();
    expect(green.modelText).not.toContain("the test runner exited");

    // Behind a `cd`, with a third stage.
    const chained = await tool.run(
      call("cd . && node --test red.test.mjs 2>&1 | tee a.log | tail -5", "c3"),
      ctx,
      noopProgress,
    );
    expect((chained.data as RunCommandData).testRun?.status).toBe("failed");
    await ctx.bg.stopAll();
  });

  it("a test run whose own status is not in hand is no test evidence: the line keeps its exit row, and the model is told", async () => {
    ws = await mkTmpWorkspace({
      "red.test.mjs":
        "import test from 'node:test'; import assert from 'node:assert'; test('no', () => { assert.equal(1, 2); });\n",
      "green.test.mjs": "import test from 'node:test'; test('ok', () => {});\n",
    });
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    // It read `tests: passed (exit 0)` until 2026-11-12: the exit is echo's.
    const after = await tool.run(
      call("node --test red.test.mjs 2>&1 | tee log.txt; echo done"),
      ctx,
      noopProgress,
    );
    const afterData = after.data as RunCommandData;
    expect(afterData.testRun).toBeUndefined();
    expect(afterData.exitCode).toBe(0);
    expect(after.ok).toBe(true);
    expect(after.modelText).toContain("[test result not recorded:");
    // The line is still a test run to the dispatch: it ran tests.
    expect(
      tool.runsTests?.({
        command: "node --test red.test.mjs 2>&1 | tee log.txt; echo done",
      }),
    ).toBe(true);
    // A GREEN run of that shape loses its row too: nothing proves the pass.
    const green = await tool.run(
      call("node --test green.test.mjs; echo done", "c2"),
      ctx,
      noopProgress,
    );
    expect((green.data as RunCommandData).testRun).toBeUndefined();
    // `|| true` hides the status on purpose.
    const swallowed = await tool.run(
      call("node --test red.test.mjs || true", "c3"),
      ctx,
      noopProgress,
    );
    expect((swallowed.data as RunCommandData).testRun).toBeUndefined();
    // An unpiped run on its own was always read right, and still is.
    const plain = await tool.run(
      call("node --test red.test.mjs", "c4"),
      ctx,
      noopProgress,
    );
    expect((plain.data as RunCommandData).testRun?.status).toBe("failed");
    expect(plain.modelText).toContain("[exit code: 1]");
    expect(plain.modelText).not.toContain("test result not recorded");
    expect(plain.modelText).not.toContain("the test runner exited");
    // `&&` after a green run proves the pass.
    const chained = await tool.run(
      call("node --test green.test.mjs && echo ok", "c5"),
      ctx,
      noopProgress,
    );
    expect((chained.data as RunCommandData).testRun?.status).toBe("passed");
    await ctx.bg.stopAll();
  }, 60_000);

  it("the rule: allow-listed reads pass, writes/unknowns ask, catastrophes deny; the effective cwd follows the shell", async () => {
    ws = await mkTmpWorkspace({ "a.txt": "x\n", "sub/b.txt": "y\n" });
    const ctx = ctxFor(ws.root);
    const engine = new RulePermissionEngine({
      ask: { present: async () => "allow" },
    });
    registerBashRule(engine, { bashPath: BASH });
    expect((await engine.check(call("cat a.txt"), ctx)).kind).toBe("allow");
    expect((await engine.check(call("echo x > a.txt"), ctx)).kind).toBe("ask");
    // The ask carries the effective argv (the approval cache scope) when
    // the line runs ONE program — even behind the model's
    // `cd <workspace> &&` prefix — and nothing otherwise.
    const wsShell = new PersistentShell({
      bashPath: BASH as string,
      workspaceRoot: ws.root,
    }).workspaceShellPath;
    const single = await engine.check(
      call(`cd ${wsShell} && git commit -m x`),
      ctx,
    );
    expect(single.kind).toBe("ask");
    if (single.kind === "ask") {
      expect(single.request.argv).toEqual(["git", "commit", "-m", "x"]);
    }
    const multi = await engine.check(
      call("git add -A && git commit -m x"),
      ctx,
    );
    expect(multi.kind).toBe("ask");
    if (multi.kind === "ask") {
      // No single argv (rules can't pin a chained line) …
      expect(multi.request.argv).toBeUndefined();
      // … but the task cache can still scope it by its one program.
      expect(multi.request.programs).toEqual(["git"]);
    }
    // An interpreter line still carries argv; the cache keys only its
    // script-pinned shape.
    const interp = await engine.check(call("node scripts/x.mjs"), ctx);
    expect(interp.kind).toBe("ask");
    if (interp.kind === "ask") {
      expect(interp.request.argv).toEqual(["node", "scripts/x.mjs"]);
      expect(interp.request.code).toBe("command_ask_interpreter");
    }
    // A chained line carries every ask class it triggered, top first
    // (2026-08-17): the card labels by the first and names the rest.
    // (A loopback curl is a local smoke test and allows since ADR 0064 L1,
    // so the network half of this line has to reach a real host.)
    const chained = await engine.check(
      call("kill 574; sleep 0.5; curl -s https://example.com/health"),
      ctx,
    );
    expect(chained.kind).toBe("ask");
    if (chained.kind === "ask") {
      expect(chained.request.code).toBe("command_ask_network");
      expect(chained.request.codes).toEqual([
        "command_ask_network",
        "command_ask_process",
      ]);
    }
    const blocked = await engine.check(call("rm -rf /"), ctx);
    expect(blocked.kind).toBe("deny");
    // After the shell has cd'd into sub/, a relative read resolves there.
    const tool = bashTool({ bashPath: BASH as string });
    await tool.run(call("cd sub", "c9"), ctx, noopProgress);
    expect((await engine.check(call("cat b.txt"), ctx)).kind).toBe("allow");
    // …and a `..` read from there is still a workspace read (allowed by
    // realpath), while escaping the workspace asks.
    expect((await engine.check(call("cat ../a.txt"), ctx)).kind).toBe("ask");
    await ctx.bg.stopAll();
  });

  it("the rule and the tool let a read-only command reach an ATTACHMENT (ADR 0033) and the harness evidence, and nothing else under .herta (large-document lab 2026-08-23)", async () => {
    ws = await mkTmpWorkspace({
      ".herta/attachments/sid/report-ab12cd34.pdf.txt":
        "第1篇 · 甲\n正文甲\n第2篇 · 乙\n正文乙\n",
      ".herta/logs/run-1.log": "exit 0\n",
      ".herta/tool-results/t/c.json": "{}\n",
      ".herta/keys/deepseek": "sk-secret",
      ".herta/attachments/sid/id_rsa": "PRIVATE KEY",
    });
    const ctx = ctxFor(ws.root);
    const engine = new RulePermissionEngine({
      ask: { present: async () => "allow" },
    });
    registerBashRule(engine, { bashPath: BASH });
    const doc = ".herta/attachments/sid/report-ab12cd34.pdf.txt";
    // The whole reader toolkit a long document needs, allow-tier, no ask:
    for (const cmd of [
      `cat ${doc}`,
      `sed -n '1,2p' ${doc}`,
      `grep -n '^第[0-9]*篇' ${doc}`,
      `wc -l ${doc}`,
      `head -n 2 ${doc}`,
      "cat .herta/logs/run-1.log",
      "cat .herta/tool-results/t/c.json",
    ]) {
      expect((await engine.check(call(cmd), ctx)).kind, cmd).toBe("allow");
    }
    // …and the tool actually runs it (the execution-time backstop agrees).
    const tool = bashTool({ bashPath: BASH as string });
    const res = await tool.run(
      call(`grep -n '^第' ${doc}`, "c2"),
      ctx,
      noopProgress,
    );
    expect(res.ok).toBe(true);
    expect(res.modelText).toContain("1:第1篇 · 甲");
    expect(res.modelText).toContain("3:第2篇 · 乙");
    // The carve-out skips ONLY the structural `.herta` denial. The harness's
    // own key dir is not a carve-out, so it stays a hard deny; a
    // credential-shaped name planted inside the attachment dir is caught by
    // the textual guard first (ask — the user sees the real target), and the
    // realpath guard behind it would deny by basename regardless.
    const keys = await engine.check(call("cat .herta/keys/deepseek"), ctx);
    expect(keys.kind).toBe("deny");
    const planted = await engine.check(
      call("cat .herta/attachments/sid/id_rsa"),
      ctx,
    );
    expect(planted.kind).not.toBe("allow");
    await ctx.bg.stopAll();
  });

  it("the execution-time reader backstop peels the command head like the rule does — `time cat` through an escaping link is refused, not run", async () => {
    // The rule's allow and the tool's run are two moments; the second look
    // exists for a link that appears between them. It kept the un-peeled
    // spelling the rule gave up on 2026-08-24, so `time`, `command`, `!` in
    // front of a reader switched it off. The tool is called DIRECTLY here —
    // that is the window (the rule has already said yes).
    ws = await mkTmpWorkspace({ "a.txt": "inside\n" });
    const outside = `${ws.root}-sneak`;
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
    const ctx = ctxFor(ws.root);
    try {
      try {
        // "junction" needs no admin on Windows; ignored on POSIX.
        symlinkSync(outside, join(ws.root, "escape"), "junction");
      } catch {
        return; // environment cannot create directory links; skip
      }
      const tool = bashTool({ bashPath: BASH as string });
      // Anti-vacuous: the fixture really is an escape the bare guard sees.
      const bare = await tool.run(
        call("cat escape/secret.txt", "c1"),
        ctx,
        noopProgress,
      );
      expect(bare.ok).toBe(false);
      for (const [i, cmd] of [
        "time cat escape/secret.txt",
        "command cat escape/secret.txt",
        "! cat escape/secret.txt",
      ].entries()) {
        const r = await tool.run(call(cmd, `p${i}`), ctx, noopProgress);
        expect(r.ok, cmd).toBe(false);
        expect(r.error?.code, cmd).toBe("path_outside_workspace");
        expect(r.modelText ?? "", cmd).not.toContain("OUTSIDE-SECRET");
      }
    } finally {
      await ctx.bg.stopAll();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("the rule previews a heredoc file write like a file write: diff + files on the ask, code command_ask_write, patch.preview on the bus", async () => {
    ws = await mkTmpWorkspace({ "notes.md": "one\n" });
    const ctx = ctxFor(ws.root);
    const previews: Array<{ diff: string; files: readonly string[] }> = [];
    ctx.bus.on("patch.preview", (e) => {
      previews.push(e);
    });
    const engine = new RulePermissionEngine({
      ask: { present: async () => "allow" },
    });
    registerBashRule(engine, { bashPath: BASH, bus: ctx.bus });
    const cmd = [
      "mkdir -p src && cat > src/server.mjs <<'EOF'",
      "import http from 'node:http';",
      "console.log('mini-status');",
      "EOF",
    ].join("\n");
    const d = await engine.check(call(cmd), ctx);
    expect(d.kind).toBe("ask");
    if (d.kind === "ask") {
      // Was 「未识别的命令」 (mkdir won the tie) with the whole file inline as
      // the command; now the write it is, with the content as a diff.
      expect(d.request.code).toBe("command_ask_write");
      expect(d.request.files).toEqual(["src/server.mjs"]);
      expect(d.request.diff).toContain("+++ b/src/server.mjs");
      expect(d.request.diff).toContain("+console.log('mini-status');");
      expect(d.request.reason).toContain("creates src/server.mjs (2 lines)");
      expect(d.request.shownByDiff).toEqual([{ start: 1, end: 3 }]);
    }
    expect(previews).toHaveLength(1);
    expect(previews[0]?.files).toEqual(["src/server.mjs"]);
    // An append against the existing file diffs against it; a redirect
    // WITHOUT a heredoc keeps the plain redirect ask (no preview claimed).
    const app = await engine.check(
      call("cat >> notes.md <<'EOF'\ntwo\nEOF"),
      ctx,
    );
    if (app.kind === "ask") {
      expect(app.request.diff).toContain(" one");
      expect(app.request.diff).toContain("+two");
    }
    // The card folds these lines away, so none of them may be a command.
    const two = await engine.check(
      call(
        "cat > a.txt <<'A'; cat > b.txt <<'B'\nx\nA\ny\nB\necho '<<true'\nnode -e 'x()'\ntrue",
      ),
      ctx,
    );
    // A body that changes nothing is in no diff.
    const same = await engine.check(
      call("cat > notes.md <<'A'; cat > b.txt <<'B'\none\nA\ny\nB"),
      ctx,
    );
    expect(two.kind === "ask" && two.request.shownByDiff).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
    ]);
    expect(same.kind === "ask" && same.request.shownByDiff).toEqual([
      { start: 3, end: 4 },
    ]);
    const plain = await engine.check(call("echo hi > notes.md"), ctx);
    expect(plain.kind).toBe("ask");
    if (plain.kind === "ask") {
      expect(plain.request.diff).toBeUndefined();
      expect(plain.request.shownByDiff).toBeUndefined();
      expect(plain.request.code).toBe("command_ask_write");
    }
    await ctx.bg.stopAll();
  });

  it("the rule marks a line undoable only when everything it changes is a file undo keeps, or a folder (ADR 0064 amendment 2026-10-10)", async () => {
    ws = await mkTmpWorkspace({ "notes.md": "one\n" });
    const ctx = ctxFor(ws.root);
    const engine = new RulePermissionEngine({
      ask: { present: async () => "allow" },
    });
    registerBashRule(engine, { bashPath: BASH, bus: ctx.bus });
    const undoable = async (cmd: string): Promise<boolean | undefined> => {
      const d = await engine.check(call(cmd), ctx);
      expect(d.kind, cmd).toBe("ask");
      return d.kind === "ask" ? d.request.undoable : undefined;
    };
    // The contract's file writes, and a folder made for them.
    for (const cmd of [
      "mkdir -p src && cat > src/server.mjs <<'EOF'\nx\nEOF",
      "cat >> notes.md <<'EOF'\ntwo\nEOF",
      "echo hi > notes.md",
      "printf 'a\\nb\\n' > notes.md && cat notes.md",
      "mkdir -p build/out",
    ]) {
      expect(await undoable(cmd), cmd).toBe(true);
    }
    // Everything trust let through that undo cannot put back, or that runs
    // a program: the reviewer's now.
    for (const cmd of [
      "rm notes.md",
      "cp notes.md b.md",
      "mv notes.md b.md",
      "sed -i 's/one/two/' notes.md",
      "find src -name '*.md' -exec wc -l {} +",
      "node gen.mjs > out.txt",
      "cat > notes.md <<EOF\n$(rm b.txt)\nEOF",
      "git add -A && git commit -m x",
      "echo x > notes.md && rm notes.md",
    ]) {
      expect(await undoable(cmd), cmd).toBeUndefined();
    }
    await ctx.bg.stopAll();
  });

  it("an ask carries the directory the line runs in — the shell's own, after a cd (ADR 0075: a review reads relative paths against it)", async () => {
    ws = await mkTmpWorkspace({ "sub/a.txt": "x\n" });
    const ctx = ctxFor(ws.root);
    const engine = new RulePermissionEngine({
      ask: { present: async () => "allow" },
    });
    registerBashRule(engine, { bashPath: BASH, bus: ctx.bus });
    const cwdOf = async (cmd: string): Promise<string | undefined> => {
      const d = await engine.check(call(cmd), ctx);
      expect(d.kind, cmd).toBe("ask");
      return d.kind === "ask" ? d.request.cwd : undefined;
    };
    // No shell yet: the line starts at the root.
    expect(await cwdOf("rm -rf build")).toBe(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    expect((await tool.run(call("cd sub"), ctx, noopProgress)).ok).toBe(true);
    expect(await cwdOf("rm -rf build")).toBe(join(ws.root, "sub"));
    await ctx.bg.stopAll();
  });

  it("summarize: the record header drops the model's `cd <workspace> &&` in the SHELL's own spelling (MSYS `/tmp/…` under %TEMP%), which the loop cannot derive", async () => {
    ws = await mkTmpWorkspace({});
    const tool = bashTool({ bashPath: BASH as string });
    const wsShell = new PersistentShell({
      bashPath: BASH as string,
      workspaceRoot: ws.root,
    }).workspaceShellPath;
    const ctx = { workspaceRoot: ws.root };
    expect(
      tool.summarize?.(
        { command: `cd ${wsShell} && git add -A && git commit -m x` },
        ctx,
      ),
    ).toBe("git add -A && git commit -m x");
    // Paths inside the workspace, shell-spelled, relativize too.
    expect(
      tool.summarize?.({ command: `sed -n 1,5p ${wsShell}/a.txt` }, ctx),
    ).toBe("sed -n 1,5p ./a.txt");
    // A cd into a subdirectory is information and stays.
    expect(
      tool.summarize?.({ command: `cd ${wsShell} && cd sub && ls` }, ctx),
    ).toBe("cd sub && ls");
    // Not a command → the loop's generic form takes over.
    expect(tool.summarize?.({ nope: 1 }, ctx)).toBeUndefined();
  });

  it("refuses `set -n` before it reaches the shell, which keeps its state (review 2026-11-10)", async () => {
    ws = await mkTmpWorkspace({});
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    await tool.run(call("export MARK=7", "c1"), ctx, noopProgress);
    const t0 = Date.now();
    const r = await tool.run(call("echo hi; set -n", "c2"), ctx, noopProgress);
    // At once, not after the call's timeout.
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("bash_noexec");
    expect(r.suggestion).toContain("bash -n");
    expect(r.modelText).toContain("set -n");
    const after = await tool.run(call("echo $MARK", "c3"), ctx, noopProgress);
    expect(after.modelText).toBe("7\n");
    await ctx.bg.stopAll();
  });

  it("refuses an exec that takes the shell over, and an unfinished line, before either reaches it (2026-11-19)", async () => {
    ws = await mkTmpWorkspace({});
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    await tool.run(call("export MARK=9", "c1"), ctx, noopProgress);
    const t0 = Date.now();
    const cases: Array<[string, string]> = [
      ["exec sleep 30", "bash_exec"],
      ["exec >out.txt", "bash_exec"],
      ['echo "never closed', "bash_unfinished"],
      ["cat <<EOF\nno terminator", "bash_unfinished"],
    ];
    // A line that is not refused holds its call. Say which, instead of
    // the test running out of time with no word of it (0.2.0's first
    // mac-build: under macOS's bash 3.2, one of the four).
    const soon = <T>(run: Promise<T>, line: string): Promise<T> =>
      Promise.race([
        run,
        new Promise<never>((_, reject) => {
          setTimeout(
            () => reject(new Error(`not refused within 8 s: ${line}`)),
            8_000,
          ).unref();
        }),
      ]);
    try {
      for (const [line, code] of cases) {
        const r = await soon(
          tool.run(call(line, "c2"), ctx, noopProgress),
          line,
        );
        expect(r.ok, line).toBe(false);
        expect(r.error?.code, line).toBe(code);
        expect(r.suggestion, line).toBeTruthy();
      }
      // All four at once, not after a timeout, and the shell kept its state.
      expect(Date.now() - t0).toBeLessThan(10_000);
      const after = await tool.run(call("echo $MARK", "c3"), ctx, noopProgress);
      expect(after.modelText).toBe("9\n");
      // What looked unfinished to the cheap look but is whole still runs.
      const whole = await tool.run(
        call('echo "a <<EOF"', "c4"),
        ctx,
        noopProgress,
      );
      expect(whole.modelText).toBe("a <<EOF\n");
    } finally {
      await ctx.bg.stopAll();
    }
  });

  it("a workspace that is not there is named, where the shell only said it had exited (review 2026-12-24)", async () => {
    ws = await mkTmpWorkspace({});
    const moved = join(ws.root, "project");
    const ctx = ctxFor(moved);
    const r = await bashTool({ bashPath: BASH as string }).run(
      call("echo hi"),
      ctx,
      noopProgress,
    );
    expect(r).toMatchObject({
      ok: false,
      error: { code: "workspace_missing", retryable: false },
    });
    expect(r.modelText).toContain("The user has to set the workspace again");
    expect(existsSync(moved)).toBe(false);
    await ctx.bg.stopAll();
  });

  it("refuses an empty command with a model-facing message and no shell spawn", async () => {
    ws = await mkTmpWorkspace({});
    const ctx = ctxFor(ws.root);
    const tool = bashTool({ bashPath: BASH as string });
    const r = await tool.run(
      { id: "c1", tool: "bash", input: { command: "" } },
      ctx,
      noopProgress,
    );
    expect(r.ok).toBe(false);
    expect(r.modelText).toContain("Parameter `command` is required");
    expect(ctx.bg.get(SHELL_BG_ID)).toBeUndefined();
  });
});

describe("testRunnerExit: whose exit status speaks for a test run, if any does", () => {
  const read = (exit: number | null) => ({ read: true, exit });
  const UNREAD = { read: false };

  it("the runner's own stage, when it is a stage of the line's last pipeline", () => {
    expect(testRunnerExit("npm test 2>&1 | tee log", 0, [1, 0])).toEqual(
      read(1),
    );
    expect(testRunnerExit("cd pkg && npm test | tail -40", 0, [2, 0])).toEqual(
      read(2),
    );
    expect(
      testRunnerExit("npx vitest run | tee a | tail", 0, [1, 0, 0]),
    ).toEqual(read(1));
    // A green run is green.
    expect(testRunnerExit("npm test | tee log", 0, [0, 0])).toEqual(read(0));
  });

  it("the line's exit code, when the runner is the last thing the line ran", () => {
    expect(testRunnerExit("npm test", 1, [1])).toEqual(read(1));
    expect(testRunnerExit("cd pkg && npm test", 0, [0])).toEqual(read(0));
    expect(testRunnerExit("cd a; npm test", 2, [2])).toEqual(read(2));
    // The runner as the last stage of a pipe: the line's exit is its own,
    // whatever the shell did or did not report.
    expect(testRunnerExit("cat names | npm test", 3, [0, 3])).toEqual(read(3));
    expect(testRunnerExit("cat names | npm test", 3, undefined)).toEqual(
      read(3),
    );
  });

  it("the line's exit code, when only `&&` joins follow the runner: zero proves the pass, non-zero claims none", () => {
    expect(testRunnerExit("npm test && echo ok", 0, [0])).toEqual(read(0));
    expect(testRunnerExit("npm test && npm run build", 1, [1])).toEqual(
      read(1),
    );
    expect(testRunnerExit("cd a && npm test && echo ok", 0, [0])).toEqual(
      read(0),
    );
  });

  it("not read: a command after the runner that the exit code may be", () => {
    expect(testRunnerExit("npm test; echo done", 0, [0])).toEqual(UNREAD);
    expect(testRunnerExit("npm test\necho done", 0, [0])).toEqual(UNREAD);
    expect(testRunnerExit("npm test || true", 0, [0])).toEqual(UNREAD);
    expect(testRunnerExit("npm test | tee log; echo done", 0, [0])).toEqual(
      UNREAD,
    );
    // A pipe after the runner hides its status from the `&&`.
    expect(testRunnerExit("npm test | tee log && echo ok", 0, [0])).toEqual(
      UNREAD,
    );
    // `&&` then `;`: the last join decides nothing about the first.
    expect(testRunnerExit("npm test && echo a; echo b", 0, [0])).toEqual(
      UNREAD,
    );
    // Two test runs: the first names the run, and it is not the last word.
    expect(
      testRunnerExit("npm test; npx vitest run | tail", 0, [1, 0]),
    ).toEqual(UNREAD);
  });

  it("not read: a `||` before the runner — it may not have run", () => {
    expect(testRunnerExit("true || npm test", 0, [0])).toEqual(UNREAD);
    expect(testRunnerExit("npm ci || npm test | tail", 0, [0, 0])).toEqual(
      UNREAD,
    );
  });

  it("not read: an earlier stage whose status the shell did not report stage for stage", () => {
    expect(testRunnerExit("npm test | tee log", 0, [0])).toEqual(UNREAD);
    expect(testRunnerExit("npm test | tee log", 0, [1, 0, 0])).toEqual(UNREAD);
    expect(testRunnerExit("npm test | tee log", 0, undefined)).toEqual(UNREAD);
  });

  it("a line the reader does not model is read only when the test run is its last segment", () => {
    // A comment after an unpiped run: the run is the last segment.
    expect(testRunnerExit("npm test # the suite", 1, [1])).toEqual(read(1));
    expect(testRunnerExit("npm test | tail -5 # the tail", 0, [1, 0])).toEqual(
      UNREAD,
    );
    expect(testRunnerExit("npm test | tee $(date +%s).log", 0, [1, 0])).toEqual(
      UNREAD,
    );
    expect(testRunnerExit("(cd a && npm test)", 1, [1])).toEqual(read(1));
  });

  it("not read: the exit of one test run where the line holds another", () => {
    // Recorded as `npm test: passed` though the first had failed.
    for (const line of [
      "(cd a && npm test); (cd b && npm test)",
      "{ npm test; }; pytest",
      "if [ -d a ]; then npm test; fi; pytest",
      "npm test && npx vitest run | tail -5",
    ])
      expect(testRunnerExit(line, 0, [0]), line).toEqual(UNREAD);
    // Behind `&&` zero is the pass of both.
    expect(testRunnerExit("npm test && npx vitest run", 0, [0])).toEqual(
      read(0),
    );
  });

  it("not read: a shell of its own with a trap, which may end it with another status (2026-12-25)", () => {
    // Recorded as `npm test: passed` whatever the tests did.
    for (const line of [
      "(trap 'exit 0' EXIT; npm test)",
      "(trap 'exit 0' ERR; npm test)",
      "(cd . && trap 'exit 0' EXIT && npm test)",
      "{ trap 'exit 0' EXIT; npm test; }",
      "(\\trap 'exit 0' EXIT; npm test)",
      "(builtin trap 'exit 0' EXIT; npm test)",
    ])
      expect(testRunnerExit(line, 0, [0]), line).toEqual(UNREAD);
    // The line's own shell goes on, so it has the runner's status.
    expect(testRunnerExit("trap 'echo bye' EXIT; npm test", 1, [1])).toEqual(
      read(1),
    );
  });

  it("no exit code at all — a timeout, a dead shell — is the runner's failure, as before", () => {
    expect(testRunnerExit("npm test | tee log", null, undefined)).toEqual(
      read(null),
    );
    expect(testRunnerExit("npm test; echo done", null, undefined)).toEqual(
      read(null),
    );
  });
});

describe("bash runsTests (ADR 0073 amendment 2026-10-08)", () => {
  // No shell: the hook reads the input, never runs it.
  const tool = bashTool({ bashPath: "bash" });

  it("recognises a test run anywhere in the line — past the 80-char record header too", () => {
    // The live lab's line: the test run sat beyond the header's cap, so the
    // trace card read it as 修改 until its test row landed.
    const long =
      "mkdir -p /tmp/negcheck && cp test_hello.py /tmp/negcheck/ && cd /tmp/negcheck && sed -i 's/hello/bye/' hello.py && python -m unittest test_hello";
    expect(long.length).toBeGreaterThan(80);
    expect(tool.runsTests?.({ command: long })).toBe(true);
    expect(tool.runsTests?.({ command: "cd sub && npm test" })).toBe(true);
  });

  it("says no to what the result's test row would not name", () => {
    expect(tool.runsTests?.({ command: "ls -la && cat a.txt" })).toBe(false);
    // Structural only: a script named like a test is just a script.
    expect(tool.runsTests?.({ command: "node test-server.mjs" })).toBe(false);
    expect(tool.runsTests?.({ nope: 1 })).toBe(false);
    expect(tool.runsTests?.(null)).toBe(false);
  });
});

describe("what an allowed line reads is realpath-ed: input redirects, substitutions, loop items, a cd before it (Mac findings 2026-10-24, item 4)", () => {
  // `cat notes` was refused when `notes` led out of the workspace, and each
  // line below read the same file with no card: the tokenizer keeps a `<`
  // target out of the words, and the check re-walked the raw line, so it
  // never saw a substitution's body, a loop item or the directory a `cd`
  // moved to.
  const READS = [
    "cat < escape/secret.txt",
    "sort <escape/secret.txt",
    "wc -l 0< escape/secret.txt",
    'echo "$(cat escape/secret.txt)"',
    "echo $(cat < escape/secret.txt)",
    "cd sub && cat out/secret.txt",
    "cd sub; cat < out/secret.txt",
    "for f in escape/secret.txt; do cat $f; done",
    // A pattern bash expands to the link (review 2026-10-30): the literal
    // never exists, and the check skipped it.
    "cat esc?pe/secret.txt",
    "cat < esc*/secret.txt",
    "head e[s]cape/secret.txt",
  ];

  it("the rule refuses each, and still allows the same reads inside", async () => {
    ws = await mkTmpWorkspace({ "a.txt": "inside\n", "sub/b.txt": "b\n" });
    const outside = `${ws.root}-sneak`;
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
    try {
      try {
        symlinkSync(outside, join(ws.root, "escape"), "junction");
        symlinkSync(outside, join(ws.root, "sub", "out"), "junction");
      } catch {
        return; // environment cannot create directory links; skip
      }
      const rule = makeBashRule({ bashPath: null });
      const ctx = ctxFor(ws.root);
      // Anti-vacuous: the operand form was already refused.
      expect((await rule(call("cat escape/secret.txt"), ctx)).kind).toBe(
        "deny",
      );
      for (const cmd of READS) {
        const v = await rule(call(cmd), ctx);
        expect(v.kind, cmd).toBe("deny");
        expect(v.kind === "deny" ? v.code : "", cmd).toBe(
          "path_outside_workspace",
        );
      }
      for (const cmd of [
        "cat < a.txt",
        "wc -l < a.txt",
        'echo "$(cat a.txt)"',
        "for f in a.txt; do cat $f; done",
        "cat *.txt",
        "cat ?.txt",
      ]) {
        expect((await rule(call(cmd), ctx)).kind, cmd).toBe("allow");
      }
      // A path the line computes cannot be checked before it runs: a card.
      expect(
        (await rule(call("cat < $(echo escape/secret.txt)"), ctx)).kind,
      ).toBe("ask");
      expect((await rule(call("cat < `echo a.txt`"), ctx)).kind).toBe("ask");
      // A cd through the link leaves the workspace, whatever the line does
      // there; alone it ran with no card (2026-12-24).
      for (const cmd of [
        "cd escape",
        "cd escape && cat secret.txt",
        "cd escape; cat < secret.txt",
        "cd sub/../escape && ls",
      ]) {
        const v = await rule(call(cmd), ctx);
        expect(v, cmd).toMatchObject({
          kind: "ask",
          code: "command_ask_cwd_escape",
          reason: expect.stringContaining("through a link"),
        });
      }
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

d(
  "the run-time read check sees what the rule sees (Mac findings 2026-10-24, item 4)",
  () => {
    it("`cat < link` and `cd sub && cat link` are refused at run time too, not run", async () => {
      ws = await mkTmpWorkspace({ "a.txt": "inside\n", "sub/b.txt": "b\n" });
      const outside = `${ws.root}-sneak`;
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
      const ctx = ctxFor(ws.root);
      try {
        try {
          symlinkSync(outside, join(ws.root, "escape"), "junction");
          symlinkSync(outside, join(ws.root, "sub", "out"), "junction");
        } catch {
          return;
        }
        const tool = bashTool({ bashPath: BASH as string });
        for (const [i, cmd] of [
          "cat < escape/secret.txt",
          "cd sub && cat out/secret.txt",
          'echo "$(cat escape/secret.txt)"',
        ].entries()) {
          const r = await tool.run(call(cmd, `r${i}`), ctx, noopProgress);
          expect(r.ok, cmd).toBe(false);
          expect(r.error?.code, cmd).toBe("path_outside_workspace");
          expect(r.modelText ?? "", cmd).not.toContain("OUTSIDE-SECRET");
        }
      } finally {
        await ctx.bg.stopAll();
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it("the shell's own spelling of a path is checked as the path (review 2026-10-30)", async () => {
      ws = await mkTmpWorkspace({ "a.txt": "inside\n" });
      const outside = `${ws.root}-sneak`;
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
      const ctx = ctxFor(ws.root);
      try {
        try {
          symlinkSync(outside, join(ws.root, "escape"), "junction");
        } catch {
          return;
        }
        // Git Bash prints `/c/Users/…`, and the model writes what pwd says.
        const spelled = shellPathsFor(BASH as string).toShell(
          join(ws.root, "escape", "secret.txt"),
        );
        const rule = makeBashRule({ bashPath: BASH as string });
        for (const cmd of [`cat ${spelled}`, `cat < ${spelled}`]) {
          const v = await rule(call(cmd), ctx);
          expect(v.kind, cmd).toBe("deny");
        }
      } finally {
        await ctx.bg.stopAll();
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it("a line the owner approved on its card reads what the card showed (review 2026-10-30)", async () => {
      ws = await mkTmpWorkspace({ "a.txt": "inside\n" });
      const outside = `${ws.root}-sneak`;
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
      const ctx = ctxFor(ws.root);
      try {
        // The native spelling (`C:/…` on Windows), which the old check read.
        const cmd = `wc -l < ${join(outside, "secret.txt").replace(/\\/g, "/")}`;
        // The rule asks — the card names the path outside —
        const v = await makeBashRule({ bashPath: BASH as string })(
          call(cmd),
          ctx,
        );
        expect(v.kind).toBe("ask");
        // — and once approved, the line runs; it was refused here.
        const r = await bashTool({ bashPath: BASH as string }).run(
          call(cmd, "r1"),
          ctx,
          noopProgress,
        );
        expect(r.ok, r.error?.message).toBe(true);
        expect(r.modelText ?? "").toContain("1");
      } finally {
        await ctx.bg.stopAll();
        rmSync(outside, { recursive: true, force: true });
      }
    });
  },
);
