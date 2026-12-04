// The ending box's torn edge.
import { describe, expect, test } from "bun:test";
import { tornOutline } from "./torn-edge.ts";

describe("tornOutline", () => {
  test("stays within 5 px of the box's edges, with a point every 3 px", () => {
    let calls = 0;
    const points = tornOutline(30, 12, () => (calls++ % 3) / 2);
    expect(points).toHaveLength(2 * (30 / 3) + 2 * (12 / 3));
    for (const [x, y] of points) {
      expect(Math.min(x, 30 - x, y, 12 - y)).toBeGreaterThanOrEqual(0);
      expect(Math.min(x, 30 - x, y, 12 - y)).toBeLessThanOrEqual(5);
    }
  });
});
