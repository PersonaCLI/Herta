import { describe, expect, it } from "vitest";
import {
  decideRoomForm,
  formBelow,
  LIVE_FREE_MEMORY_OWN_BYTES,
  LIVE_FREE_MEMORY_SHARED_BYTES,
  LIVE_MIN_MEMORY_BYTES,
  type RoomAdapterReport,
  type RoomFormFacts,
} from "./room-form.js";

const GIB = 1024 ** 3;

const NEEDS = {
  rest: { features: [], limits: {} },
  live: {
    features: ["float32-filterable"],
    limits: { maxStorageBufferBindingSize: 1_073_741_824 },
  },
} as const;

const GOOD: RoomAdapterReport = {
  isFallback: false,
  features: ["float32-filterable", "timestamp-query"],
  limits: { maxStorageBufferBindingSize: 2_147_483_644 },
  vendor: "nvidia",
};

function facts(over: Partial<RoomFormFacts> = {}): RoomFormFacts {
  return {
    platform: "win32",
    totalMemoryBytes: 32 * GIB,
    freeMemoryBytes: 16 * GIB,
    adapter: GOOD,
    needs: NEEDS,
    data: { flat: true, rest: true, live: true },
    choice: "live",
    failed: [],
    ...over,
  };
}

describe("decideRoomForm", () => {
  it("gives the touchable scene to a PC that meets every line", () => {
    expect(decideRoomForm(facts())).toEqual({ form: "live", passed: [] });
  });

  it("gives the picture when there is no adapter", () => {
    const d = decideRoomForm(facts({ adapter: null }));
    expect(d.form).toBe("flat");
    expect(d.passed).toEqual([
      { form: "live", why: "no_adapter" },
      { form: "rest", why: "no_adapter" },
    ]);
  });

  it("gives the picture on a software adapter", () => {
    const d = decideRoomForm(facts({ adapter: { ...GOOD, isFallback: true } }));
    expect(d.form).toBe("flat");
    expect(d.passed[0]?.why).toBe("software_adapter");
  });

  it("gives the rest view when the adapter lacks a feature of the scene", () => {
    const d = decideRoomForm(
      facts({ adapter: { ...GOOD, features: ["timestamp-query"] } }),
    );
    expect(d).toEqual({
      form: "rest",
      passed: [{ form: "live", why: "features" }],
    });
  });

  it("gives the rest view when a limit is under the scene's", () => {
    const d = decideRoomForm(
      facts({
        adapter: {
          ...GOOD,
          limits: { maxStorageBufferBindingSize: 134_217_728 },
        },
      }),
    );
    expect(d).toEqual({
      form: "rest",
      passed: [{ form: "live", why: "limits" }],
    });
  });

  it("reads a limit the adapter does not report as one it does not meet", () => {
    const d = decideRoomForm(facts({ adapter: { ...GOOD, limits: {} } }));
    expect(d.form).toBe("rest");
  });

  it("gives the picture when the rest view's own limits are not met", () => {
    const d = decideRoomForm(
      facts({
        needs: {
          rest: { features: [], limits: { maxTextureDimension2D: 16384 } },
          live: NEEDS.live,
        },
        adapter: { ...GOOD, limits: { maxTextureDimension2D: 8192 } },
      }),
    );
    expect(d.form).toBe("flat");
    expect(d.passed).toEqual([
      { form: "live", why: "limits" },
      { form: "rest", why: "limits" },
    ]);
  });

  it("keeps the touchable scene from a PC under the memory line", () => {
    const d = decideRoomForm(
      facts({ totalMemoryBytes: LIVE_MIN_MEMORY_BYTES - 1 }),
    );
    expect(d).toEqual({
      form: "rest",
      passed: [{ form: "live", why: "memory" }],
    });
  });

  it.each([
    [
      "an NVIDIA card, whose memory is its own",
      "nvidia",
      LIVE_FREE_MEMORY_OWN_BYTES,
    ],
    [
      "any other adapter, taken for an integrated one",
      "amd",
      LIVE_FREE_MEMORY_SHARED_BYTES,
    ],
    ["an adapter that names no maker", "", LIVE_FREE_MEMORY_SHARED_BYTES],
  ])("shows the rest view while too little memory is free, on %s", (_, vendor, line) => {
    const adapter = { ...GOOD, vendor };
    expect(decideRoomForm(facts({ adapter, freeMemoryBytes: line })).form).toBe(
      "live",
    );
    expect(
      decideRoomForm(facts({ adapter, freeMemoryBytes: line - 1 })),
    ).toEqual({ form: "rest", passed: [{ form: "live", why: "free_memory" }] });
  });

  it("counts a PC sold with 16 GB as having 16 GB", () => {
    // 16 GB installed, about 0.6 GiB kept by the firmware and the GPU.
    expect(decideRoomForm(facts({ totalMemoryBytes: 15.4 * GIB })).form).toBe(
      "live",
    );
    // 8 GB installed.
    expect(decideRoomForm(facts({ totalMemoryBytes: 7.7 * GIB })).form).toBe(
      "rest",
    );
  });

  it("lets Settings choose a lower form, never a higher one", () => {
    expect(decideRoomForm(facts({ choice: "rest" })).form).toBe("rest");
    expect(decideRoomForm(facts({ choice: "flat" })).form).toBe("flat");
    // The choice is a ceiling: it does not raise what the PC can draw.
    expect(decideRoomForm(facts({ choice: "live", adapter: null })).form).toBe(
      "flat",
    );
  });

  it("offers no room when Settings turns it off", () => {
    const d = decideRoomForm(facts({ choice: "off" }));
    expect(d.form).toBeNull();
    expect(d.passed.map((p) => p.why)).toEqual(["choice", "choice", "choice"]);
  });

  it("puts the room one form lower after a failure, for the run", () => {
    expect(decideRoomForm(facts({ failed: ["live"] })).form).toBe("rest");
    // A failed rest view takes the touchable scene with it: one device.
    const d = decideRoomForm(facts({ failed: ["rest"] }));
    expect(d.form).toBe("flat");
    expect(d.passed).toEqual([
      { form: "live", why: "failed" },
      { form: "rest", why: "failed" },
    ]);
    expect(decideRoomForm(facts({ failed: ["flat"] })).form).toBeNull();
  });

  it("takes the highest form whose data all match", () => {
    expect(
      decideRoomForm(facts({ data: { flat: true, rest: true, live: false } }))
        .form,
    ).toBe("rest");
    expect(
      decideRoomForm(facts({ data: { flat: true, rest: false, live: true } }))
        .form,
    ).toBe("flat");
  });

  it("offers no room when the picture's own files do not match", () => {
    const d = decideRoomForm(
      facts({ data: { flat: false, rest: true, live: true } }),
    );
    expect(d.form).toBeNull();
    expect(d.passed.map((p) => p.why)).toEqual(["data", "data", "data"]);
  });

  it("offers the room on Windows only, until the other systems are looked at", () => {
    expect(decideRoomForm(facts({ platform: "darwin" })).form).toBeNull();
    expect(decideRoomForm(facts({ platform: "linux" })).form).toBeNull();
    expect(decideRoomForm(facts({ platform: "win32" })).form).toBe("live");
  });
});

describe("formBelow", () => {
  it("names the form a failure leaves", () => {
    expect(formBelow("live")).toBe("rest");
    expect(formBelow("rest")).toBe("flat");
    expect(formBelow("flat")).toBeNull();
  });
});
