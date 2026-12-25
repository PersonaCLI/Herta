import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The local voice's worker itself, run in this process: its port is a fake
 * and its engine a module that returns the same two seconds of a tone for
 * any text. Only what the worker does around the engine is under test.
 */
const RATE = 24000;
let root = "";
let post: (message: unknown) => void = () => undefined;
const replies: { type: string; id?: number; samples?: Int16Array }[] = [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "herta-tts-worker-"));
  mkdirSync(join(root, "frontend"));
  const engine = join(root, "engine.cjs");
  writeFileSync(
    engine,
    `exports.GenerationConfig = class {};
exports.OfflineTts = class {
  sampleRate = ${RATE};
  generate() {
    const samples = new Float32Array(${RATE} * 2);
    for (let i = 0; i < samples.length; i += 1)
      samples[i] = 0.3 * Math.sin((2 * Math.PI * 150 * i) / ${RATE});
    return { samples, sampleRate: ${RATE} };
  }
};`,
  );
  // The worker moves its own process to the model's folder; this one stays.
  vi.spyOn(process, "chdir").mockImplementation(() => undefined);
  (process as { parentPort?: unknown }).parentPort = {
    on: (_event: string, cb: (evt: { data: unknown }) => void) => {
      post = (data) => cb({ data });
    },
    postMessage: (m: (typeof replies)[number]) => replies.push(m),
  };
  createRequire(import.meta.url)("./tts-worker.cjs");
  post({
    type: "init",
    sherpaPath: engine,
    modelRoot: root,
    modelFile: "model.onnx",
    effect: "terminal_textured",
  });
});

afterAll(() => {
  delete (process as { parentPort?: unknown }).parentPort;
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const synth = async (id: number, extra: object = {}): Promise<Int16Array> => {
  post({
    type: "synth",
    id,
    utteranceId: "u1",
    seq: id,
    text: "第一句。",
    lang: "zh",
    ...extra,
  });
  await vi.waitFor(() => expect(replies.some((r) => r.id === id)).toBe(true));
  const r = replies.find((x) => x.id === id);
  expect(r?.type).toBe("audio");
  return r?.samples as Int16Array;
};

describe("the local voice's worker — 原声 (ADR 0042 amendment 2026-12-25)", () => {
  it("a clean unit is the engine's own audio; the units around it carry the terminal effect", async () => {
    expect(replies[0]?.type).toBe("ready");
    const treated = await synth(1);
    const clean = await synth(2, { clean: true });
    const again = await synth(3);
    expect(clean).toHaveLength(RATE * 2);
    // The engine's tone, to the sample.
    const tone = Int16Array.from({ length: 400 }, (_, i) => {
      const s = Math.fround(0.3 * Math.sin((2 * Math.PI * 150 * i) / RATE));
      return s < 0 ? s * 0x8000 : s * 0x7fff;
    });
    expect([...clean.slice(0, 400)]).toEqual([...tone]);
    expect(treated).toHaveLength(RATE * 2);
    expect([...treated.slice(0, 400)]).not.toEqual([...clean.slice(0, 400)]);
    expect([...again]).toEqual([...treated]);
  });
});
