import type { AgentEvent } from "@herta/core";
import { InMemoryEventBus } from "@herta/core";
import { describe, expect, it } from "vitest";
import { createLiveSpeech } from "./live-speech.js";
import { SessionEventProjector } from "./session-event-projector.js";

const delta = (
  text: string,
  layer: "actor" | "backend" = "actor",
): AgentEvent => ({
  type: "assistant.delta",
  layer,
  text,
});
const herta = (text: string) =>
  ({
    kind: "block",
    blockId: text,
    block: { kind: "herta", surface: "speech", text },
  }) as const;

// A window that reloads while she speaks shows her line where it stands
// (ADR 0085 amendment 2026-12-18): the session keeps it by the store's rules.
describe("createLiveSpeech", () => {
  it("grows with her deltas in a turn, and a committed line of hers clears it", () => {
    const s = createLiveSpeech();
    s.onTurn({ kind: "started", turnId: "t" });
    s.onAgent(delta("第1句，"));
    s.onAgent(delta("这一句"));
    expect(s.text()).toBe("第1句，这一句");
    s.onRecord(herta("第1句，这一句。"));
    expect(s.text()).toBeNull();
  });

  it("counts neither 板砖's tokens nor anything outside a turn", () => {
    const s = createLiveSpeech();
    s.onAgent(delta("迟到的尾巴"));
    expect(s.text()).toBeNull();
    s.onTurn({ kind: "started", turnId: "t" });
    s.onAgent(delta("正在检查。", "backend"));
    expect(s.text()).toBeNull();
  });

  it("a retract shows the retry, not the line being taken back; a second retract changes nothing", () => {
    const s = createLiveSpeech();
    s.onTurn({ kind: "started", turnId: "t" });
    s.onAgent(delta("被否掉的说法"));
    s.onSpeech({ kind: "retract" });
    expect(s.text()).toBeNull();
    s.onAgent(delta("换个"));
    s.onSpeech({ kind: "retractFloor", keepLen: 0 });
    s.onSpeech({ kind: "retract" });
    s.onAgent(delta("说法"));
    expect(s.text()).toBe("换个说法");
  });

  it("a user block or a system row leaves her line as it is", () => {
    const s = createLiveSpeech();
    s.onTurn({ kind: "started", turnId: "t" });
    s.onAgent(delta("说到一半"));
    s.onRecord({
      kind: "block",
      blockId: "u",
      block: { kind: "user", text: "插一句" },
    });
    expect(s.text()).toBe("说到一半");
  });

  it("ends with the turn, finished or failed, and a new turn starts empty", () => {
    for (const end of ["finished", "failed"] as const) {
      const s = createLiveSpeech();
      s.onTurn({ kind: "started", turnId: "t" });
      s.onAgent(delta("没说完"));
      s.onTurn(
        end === "finished"
          ? { kind: "finished", turnId: "t" }
          : {
              kind: "failed",
              turnId: "t",
              error: { code: "AbortError", message: "stop" },
            },
      );
      expect(s.text()).toBeNull();
      s.onAgent(delta("迟到的尾巴"));
      expect(s.text()).toBeNull();
    }
  });
});

describe("SessionEventProjector.liveSpeech", () => {
  it("follows the bus and the streams in the order they are dispatched", () => {
    const bus = new InMemoryEventBus<AgentEvent>();
    const projector = new SessionEventProjector({ bus });
    projector.emitTurnLifecycle({ kind: "started", turnId: "t" });
    bus.publish(delta("第1句，"));
    bus.publish(delta("这一句"));
    expect(projector.liveSpeech()).toBe("第1句，这一句");
    projector.emitRecord(herta("第1句，这一句。"));
    expect(projector.liveSpeech()).toBeNull();
    projector.close();
  });
});
