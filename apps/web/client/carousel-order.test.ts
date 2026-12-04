// Which slots the carousel shows where.
import { describe, expect, test } from "bun:test";
import { carouselOrder, initialFocusedSlot } from "./carousel-order.ts";

describe("carouselOrder", () => {
  test("puts the slot in focus between its neighbours, looping", () => {
    expect(carouselOrder(3, 0)).toEqual([2, 0, 1]);
    expect(carouselOrder(3, 2)).toEqual([1, 2, 0]);
    expect(carouselOrder(4, 3)).toEqual([2, 3, 0, 1]);
    expect(carouselOrder(1, 0)).toEqual([0]);
  });

  test("a new visitor lands on an idle slot, otherwise the first (S4.5)", () => {
    expect(initialFocusedSlot([{ state: "running" }, { state: "idle" }])).toBe(1);
    expect(initialFocusedSlot([{ state: "running" }, { state: "running" }])).toBe(0);
  });
});
