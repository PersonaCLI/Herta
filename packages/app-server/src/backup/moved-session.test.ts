import { expect, it } from "vitest";
import { movedSession } from "./moved-session.js";

const HEADER =
  '{"_kind":"session_meta","version":1,"sessionId":"s","workspaceRoot":"/old","backendWorkspace":"/old/ws","lang":"zh"}';
const BLOCK =
  '{"kind":"user","text":"说说 \\"_kind\\":\\"workspace_set\\" 和 /old"}';
const SET = '{"_kind":"workspace_set","path":"/old/b","at":"x"}';
const DAMAGED = '{"_kind":"workspace_set","path":"/old/';

const move = (p: string): string => p.replace(/^\/old/, "/new");

async function through(text: string, step: number): Promise<string> {
  const bytes = Buffer.from(text, "utf8");
  const out: Buffer[] = [];
  const source = (async function* () {
    for (let i = 0; i < bytes.length; i += step) {
      yield bytes.subarray(i, i + step);
    }
  })();
  for await (const chunk of movedSession(source, move)) out.push(chunk);
  return Buffer.concat(out).toString("utf8");
}

it.each([
  1, 7, 64, 100_000,
])("moves the paths and nothing else, read %i bytes at a time", async (step) => {
  const file = `${HEADER}\n${BLOCK}\n${SET}\r\n${DAMAGED}\n\n${BLOCK}`;
  expect(await through(file, step)).toBe(
    file
      .replace('"workspaceRoot":"/old"', '"workspaceRoot":"/new"')
      .replace('"backendWorkspace":"/old/ws"', '"backendWorkspace":"/new/ws"')
      .replace(
        `${SET}\r`,
        '{"_kind":"workspace_set","path":"/new/b","at":"x"}',
      ),
  );
});

it("a line whose paths did not move keeps its bytes", async () => {
  const file = `${HEADER.replaceAll("/old", "/elsewhere").replace('"lang":"zh"', '"lang": "zh"')}\n`;
  expect(await through(file, 50)).toBe(file);
});
