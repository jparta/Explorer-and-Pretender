// The whole page's state: every slot's state as the server last gave it, and each slot's view.
import type { Role, SlotStateWithSession, SseEvent } from "@exhibition/shared/events";
import {
  advanceSlotView,
  applySessionEvent,
  emptySlotView,
  isIntermissionShownLongEnough,
  isWaitingForFirstText,
  type SlotView,
} from "./slot-view.ts";

export type PageState = { slotStates: SlotStateWithSession[]; slotViews: SlotView[] };
export const emptyPage: PageState = { slotStates: [], slotViews: [] };

export function applySseEvent(page: PageState, event: SseEvent): PageState {
  if (event.type === "slots") {
    return { slotStates: event.slots, slotViews: event.slots.map((_, slot) => page.slotViews[slot] ?? emptySlotView) };
  }
  const view = page.slotViews[event.slot];
  if (!view) return page;
  return { ...page, slotViews: page.slotViews.with(event.slot, applySessionEvent(view, event)) };
}

// Returns the page itself when nothing changes, so nothing is redrawn.
export function advancePage(page: PageState, elapsedMs: number, revealRateCharsPerSecond: Record<Role, number>): PageState {
  const slotViews = page.slotViews.map((view, slot) => {
    const state = page.slotStates[slot];
    const isCursorShown = state !== undefined && cardMode(state, view) === "waiting";
    return advanceSlotView(view, elapsedMs, revealRateCharsPerSecond, isCursorShown);
  });
  return slotViews.some((view, slot) => view !== page.slotViews[slot]) ? { ...page, slotViews } : page;
}

// What a slot's card shows: its Session while there is one to see, else the intermission,
// the sleeping notice or the waiting cursor.
export type CardMode = "session" | "waiting" | "sleeping" | "intermission";

export function cardMode(slot: SlotStateWithSession, view: SlotView): CardMode {
  const { session } = view;
  const hasFaded = session?.endingPhase === "black";
  // A sleeping ending doesn't fade; it stays until the day resets, when the slot is idle again.
  const hasSleepingEndingExpired = session?.ending === "sleeping" && session.endingPhase === "shown" && slot.state === "idle";
  // With no messages to keep, a sleeping ending is only the notice, centered as in a sleeping slot.
  const isSleepingWithoutMessages = session?.ending === "sleeping" && session.endingPhase === "shown" && session.messages.length === 0;
  if (isSleepingWithoutMessages && !hasSleepingEndingExpired) return "sleeping";
  if (session && !hasFaded && !hasSleepingEndingExpired) return isWaitingForFirstText(session) ? "waiting" : "session";
  const isNextSessionHeld = view.heldEvents.length > 0;
  if (!isNextSessionHeld && slot.state === "idle") return "waiting";
  if (!isNextSessionHeld && slot.state === "sleeping") return "sleeping";
  if (slot.state === "intermission") return "intermission";
  return hasFaded && !isIntermissionShownLongEnough(view) ? "intermission" : "waiting";
}
