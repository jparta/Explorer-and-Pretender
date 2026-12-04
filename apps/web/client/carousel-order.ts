// Which slots the carousel shows where (D83).
import type { SlotStateWithSession } from "@exhibition/shared/events";

// The slot indexes from left to right, with the slot in focus between its neighbours.
// Looping works by reordering around the focus, so every slot has one card only.
export function carouselOrder(slotCount: number, focusedSlot: number): number[] {
  const cardsBeforeFocus = Math.floor((slotCount - 1) / 2);
  return Array.from({ length: slotCount }, (_, position) => (focusedSlot - cardsBeforeFocus + position + slotCount) % slotCount);
}

// A new visitor lands on an idle slot if there is one, otherwise the first (S4.5).
export function initialFocusedSlot(slots: SlotStateWithSession[]): number {
  return Math.max(0, slots.findIndex((slot) => slot.state === "idle"));
}
