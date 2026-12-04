// A slot's view: server events and elapsed time in, what the card shows out.
import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@exhibition/shared";
import { advanceSlotView, applySessionEvent, emptySlotView, type SlotView } from "./slot-view.ts";

const RATES_CHARS_PER_SECOND = { explorer: 10, pretender: 100 };
const start = (sessionId: string): SessionEvent => ({ type: "session-start", sessionId, slot: 0, kind: "terminal" });
const explorer = (text: string): SessionEvent => ({ type: "message", role: "explorer", text });
const pretender = (text: string): SessionEvent => ({ type: "message", role: "pretender", text });
const end = (ending: "found" | "sleeping"): SessionEvent => ({ type: "session-end", ending });

// Time passes in steps of 100 ms, as frames would.
function after(view: SlotView, ms: number): SlotView {
  let next = view;
  for (let passedMs = 0; passedMs < ms; passedMs += 100) next = advanceSlotView(next, 100, RATES_CHARS_PER_SECOND);
  return next;
}
// Onto a card that has already shown its waiting cursor long enough to start typing at once.
const applyAfterCursorWait = (...events: SessionEvent[]) => events.reduce(applySessionEvent, after(emptySlotView, 2_000));
const shownTexts = (view: SlotView) => view.session?.messages.map((message) => message.text.slice(0, message.shownChars));

describe("typing", () => {
  test("types each message at its role's rate, one after the other", () => {
    const view = applyAfterCursorWait(start("a"), explorer("hello"), pretender("0123456789abcdefghij"));
    expect(shownTexts(after(view, 300))).toEqual(["hel", ""]);
    expect(shownTexts(after(view, 600))).toEqual(["hello", "0123456789"]);
  });

  test("never hurries: one long gap between frames types no more than 100 ms' worth", () => {
    const view = advanceSlotView(applyAfterCursorWait(start("a"), explorer("hello")), 60_000, RATES_CHARS_PER_SECOND);
    expect(shownTexts(view)).toEqual(["h"]);
  });

  test("keeps fractions of a character between short frames", () => {
    let view = applyAfterCursorWait(start("a"), explorer("hello"));
    for (let frame = 0; frame < 10; frame++) view = advanceSlotView(view, 20, RATES_CHARS_PER_SECOND);
    expect(shownTexts(view)).toEqual(["he"]);
  });
});

describe("endings", () => {
  const found = applyAfterCursorWait(start("a"), explorer("hi"), end("found"));

  test("the ending waits until the text is typed", () => {
    expect(after(found, 100).session?.endingPhase).toBeUndefined();
    expect(after(found, 200).session?.endingPhase).toBe("shown");
  });

  test("stays 5 s, fades for 2 s, then is black", () => {
    expect(after(found, 5_100).session?.endingPhase).toBe("shown");
    expect(after(found, 5_300).session?.endingPhase).toBe("fading");
    expect(after(found, 7_300).session?.endingPhase).toBe("black");
  });

  test("a sleeping ending stays and does not fade", () => {
    const view = after(applyAfterCursorWait(start("a"), explorer("hi"), end("sleeping")), 60_000);
    expect(view.session?.endingPhase).toBe("shown");
  });
});

describe("the waiting cursor before a Session's first message", () => {
  const events = [start("a"), explorer("hello")];

  test("shows for at least 2 s before anything is typed", () => {
    const view = events.reduce(applySessionEvent, emptySlotView);
    expect(shownTexts(after(view, 2_000))).toEqual([""]);
    expect(shownTexts(after(view, 2_300))).toEqual(["hel"]);
  });

  test("counts the time it showed before the Session arrived", () => {
    expect(shownTexts(after(applyAfterCursorWait(...events), 100))).toEqual(["h"]);
  });
});

describe("the next Session", () => {
  const events = [start("a"), explorer("hi"), end("found"), start("b"), explorer("yo")];
  // "a" is typed by 0.2 s and black by 7.2 s; the intermission then shows until 12.2 s.

  test("waits for the fade and 5 s of intermission, then 2 s of cursor, losing nothing", () => {
    const view = applyAfterCursorWait(...events);
    expect(after(view, 12_000).session?.sessionId).toBe("a");
    expect(after(view, 12_500).session?.sessionId).toBe("b");
    expect(shownTexts(after(view, 14_100))).toEqual([""]);
    expect(shownTexts(after(view, 14_700))).toEqual(["yo"]);
  });

  test("holds several Sessions and shows each in turn", () => {
    const view = applyAfterCursorWait(...events, end("found"), start("c"), explorer("ok"));
    expect(after(view, 14_700).session?.sessionId).toBe("b");
    expect(shownTexts(after(view, 29_200))).toEqual(["ok"]);
  });

  test("gets no intermission after a sleeping ending: it takes the card once that is on screen", () => {
    const view = applyAfterCursorWait(start("a"), explorer("hello"), end("sleeping"), start("b"), explorer("yo"));
    expect(after(view, 300).session?.sessionId).toBe("a");
    expect(after(view, 900).session?.sessionId).toBe("b");
    expect(shownTexts(after(view, 3_000))).toEqual(["yo"]);
  });

  test("waits out the intermission even if it arrives after the fade", () => {
    const black = after(applyAfterCursorWait(...events.slice(0, 3)), 8_000);
    const view = applySessionEvent(black, start("b"));
    expect(view.session?.sessionId).toBe("a");
    expect(after(view, 4_500).session?.sessionId).toBe("b");
  });

  test("takes the card at once if the intermission is already over", () => {
    const view = applySessionEvent(after(applyAfterCursorWait(...events.slice(0, 3)), 13_000), start("b"));
    expect(view.session?.sessionId).toBe("b");
  });

  test("a session-start for the Session already shown changes nothing", () => {
    const view = after(applyAfterCursorWait(start("a"), explorer("hello")), 300);
    expect(applySessionEvent(view, start("a"))).toEqual(view);
  });
});
