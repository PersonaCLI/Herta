import { describe, expect, it } from "vitest";
import { type GpuLike, probeRoomAdapter } from "./room-offer.js";

/** The adapter report main's form rule reads (ADR 0090 §2). */
describe("probeRoomAdapter", () => {
  it("asks for a low-power adapter and reports its fallback flag, features and limits, with no device", async () => {
    const asked: unknown[] = [];
    let devices = 0;
    // As WebIDL lays them out: enumerable getters on the prototype.
    const proto = Object.defineProperties(
      {},
      {
        maxBufferSize: { get: () => 1024, enumerable: true },
        maxBindGroups: { get: () => 4, enumerable: true },
      },
    );
    const gpu: GpuLike = {
      requestAdapter: async (opts) => {
        asked.push(opts);
        return {
          info: { isFallbackAdapter: false, vendor: "nvidia" },
          features: new Set(["float32-filterable", "timestamp-query"]),
          limits: Object.assign(Object.create(proto), {
            label: "not a number",
          }),
          requestDevice: async () => {
            devices += 1;
          },
        } as never;
      },
    };
    expect(await probeRoomAdapter(gpu)).toEqual({
      isFallback: false,
      features: ["float32-filterable", "timestamp-query"],
      limits: { maxBufferSize: 1024, maxBindGroups: 4 },
      vendor: "nvidia",
    });
    expect(asked).toEqual([{ powerPreference: "low-power" }]);
    expect(devices).toBe(0);
  });

  it("reads the fallback flag where the adapter itself carries it", async () => {
    const gpu: GpuLike = {
      requestAdapter: async () => ({
        isFallbackAdapter: true,
        features: [],
        limits: {},
      }),
    };
    const report = await probeRoomAdapter(gpu);
    expect(report?.isFallback).toBe(true);
    expect(report?.vendor).toBe("");
  });

  it("reports no adapter without WebGPU, without an adapter, or when the request throws", async () => {
    expect(await probeRoomAdapter(undefined)).toBeNull();
    expect(
      await probeRoomAdapter({ requestAdapter: async () => null }),
    ).toBeNull();
    expect(
      await probeRoomAdapter({
        requestAdapter: async () => {
          throw new Error("no GPU process");
        },
      }),
    ).toBeNull();
  });
});
