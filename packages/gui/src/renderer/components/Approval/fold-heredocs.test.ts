import { describe, expect, it } from "vitest";
import { foldHeredocs } from "./fold-heredocs.js";

const marker = (n: number) => `⋯ ${n} ⋯`;
const lines = (...all: string[]) => all.join("\n");

describe("foldHeredocs", () => {
  it("puts a marker in the place of each body", () => {
    const command = lines(
      "cat > a <<'A'",
      "1",
      "2",
      "A",
      "cat > b <<'B'",
      "3",
      "B",
      "echo done",
    );
    const bodies = [
      { start: 1, end: 3 },
      { start: 5, end: 6 },
    ];
    const folded = lines(
      "cat > a <<'A'",
      "⋯ 2 ⋯",
      "A",
      "cat > b <<'B'",
      "⋯ 1 ⋯",
      "B",
      "echo done",
    );
    expect(foldHeredocs(command, bodies, marker)).toBe(folded);
    expect(foldHeredocs(command, [...bodies].reverse(), marker)).toBe(folded);
  });

  it("leaves everything else alone: an empty body, and what only looks like one", () => {
    const empty = lines("cat > a <<'E'", "E");
    expect(foldHeredocs(empty, [{ start: 1, end: 1 }], marker)).toBe(empty);
    const quoted = lines("echo '<<true'", "node -e x", "true");
    expect(foldHeredocs(quoted, [], marker)).toBe(quoted);
  });
});
