// The whole page's state: SSE events and time in, what each card should show out.
import { describe, expect, test } from "bun:test";
import type { SlotState, SseEvent } from "@exhibition/shared/events";
import { advancePage, applySseEvent, cardMode, emptyPage, type PageState, pageResumingAt, placesToSave, resumeCursor } from "./page-state.ts";
import { parseCursor } from "@exhibition/shared/cursor";

const RATES_CHARS_PER_SECOND = { explorer: 1000, pretender: 1000 };
const slots = (...states: SlotState[]): SseEvent => ({ type: "slots", slots: states.map((state) => ({ state })) });
const start: SseEvent = { type: "session-start", sessionId: "a", slot: 1, kind: "terminal" };
const message: SseEvent = { type: "message", slot: 1, role: "explorer", text: "hi" };
const end = (ending: "found" | "sleeping"): SseEvent => ({ type: "session-end", slot: 1, ending });

const apply = (...events: SseEvent[]) => events.reduce(applySseEvent, emptyPage);
function after(page: PageState, ms: number): PageState {
  let next = page;
  for (let passedMs = 0; passedMs < ms; passedMs += 100) next = advancePage(next, 100, RATES_CHARS_PER_SECOND);
  return next;
}
const modeOf = (page: PageState, slot: number) => cardMode(page.slotStates[slot]!, page.slotViews[slot]!);

describe("page state", () => {
  test("a Session event goes to its slot's view", () => {
    const page = apply(slots("idle", "running"), start, message);
    expect(page.slotViews[0]!.session).toBeUndefined();
    expect(page.slotViews[1]!.session?.messages[0]?.text).toBe("hi");
  });

  test("a card shows what its slot's state says while it has no Session", () => {
    const page = apply(slots("idle", "sleeping", "intermission", "running"));
    expect([0, 1, 2, 3].map((slot) => modeOf(page, slot))).toEqual(["waiting", "sleeping", "intermission", "waiting"]);
  });

  test("a Session stays on its card until it has faded, whatever the slot does", () => {
    const page = apply(slots("idle", "running"), start, message, end("found"), slots("idle", "idle"));
    expect(modeOf(after(page, 3_000), 1)).toBe("session");
    expect(modeOf(after(page, 10_000), 1)).toBe("waiting");
  });

  test("after a fade the intermission shows for at least 5 s, then the waiting cursor until text is typed", () => {
    // The next Session already runs. Typed at about 2 s, black at about 9 s, 5 s more of intermission.
    const page = apply(slots("idle", "running"), start, message, end("found"), slots("idle", "running"));
    expect(modeOf(after(page, 13_500), 1)).toBe("intermission");
    expect(modeOf(after(page, 14_500), 1)).toBe("waiting");
    const next = applySseEvent(after(page, 14_500), { ...start, sessionId: "b" });
    expect(modeOf(applySseEvent(next, message), 1)).toBe("waiting");
    expect(modeOf(after(applySseEvent(next, message), 2_500), 1)).toBe("session");
  });

  test("counts the cursor's time only while the cursor is on screen", () => {
    const nextStart: SseEvent = { ...start, sessionId: "b" };
    for (const before of [
      apply(slots("idle", "intermission")),
      apply(slots("idle", "running"), start, message, end("sleeping"), slots("idle", "sleeping")),
    ]) {
      const page = [slots("idle", "running"), nextStart, message].reduce(applySseEvent, after(before, 20_000));
      expect(modeOf(after(page, 1_900), 1)).toBe("waiting");
      expect(modeOf(after(page, 2_300), 1)).toBe("session");
    }
  });

  test("a Session that ends as sleeping before any message shows the sleeping notice as a sleeping slot does", () => {
    const page = after(apply(slots("idle", "running"), start, end("sleeping"), slots("idle", "sleeping")), 20_000);
    expect(modeOf(page, 1)).toBe("sleeping");
  });

  test("a sleeping ending keeps its messages while the slot sleeps, until the slot is idle again", () => {
    const page = after(apply(slots("idle", "running"), start, message, end("sleeping"), slots("idle", "sleeping")), 20_000);
    expect(modeOf(page, 1)).toBe("session");
    expect(modeOf(applySseEvent(page, slots("idle", "idle")), 1)).toBe("waiting");
  });

  test("a shorter slot list drops the extra slots", () => {
    expect(apply(slots("idle", "idle"), slots("idle")).slotViews).toHaveLength(1);
  });

  test("time that changes nothing returns the same state, so nothing is redrawn", () => {
    for (const ending of ["found", "sleeping"] as const) {
      const done = after(apply(slots("idle", "running"), start, message, end(ending)), 20_000);
      expect(advancePage(done, 100, RATES_CHARS_PER_SECOND)).toBe(done);
    }
  });

  describe("a reload keeps your place (D92)", () => {
    const shown = (page: PageState, slot: number) => page.slotViews[slot]!.session?.messages.map((m) => m.text.slice(0, m.shownChars));
    const hello: SseEvent = { type: "message", slot: 1, role: "explorer", text: "hello" };
    const world: SseEvent = { type: "message", slot: 1, role: "pretender", text: "world" };

    test("says how far each slot's Session has been typed", () => {
      const page = after(apply(slots("idle", "running"), start, hello, world), 3_000);
      expect(placesToSave(page)).toEqual([null, { sessionId: "a", typedChars: 10 }]);
    });

    test("shows the same Session up to the saved place at once, without the waiting cursor, then types on", () => {
      const page = [slots("idle", "running"), start, hello, world].reduce(applySseEvent, pageResumingAt([null, { sessionId: "a", typedChars: 7 }]));
      expect(shown(page, 1)).toEqual(["hello", "wo"]);
      expect(modeOf(page, 1)).toBe("session");
      expect(shown(after(page, 100), 1)).toEqual(["hello", "world"]);
    });

    test("asks for each saved Session from its start, in a cursor the server reads", () => {
      const cursorText = resumeCursor(pageResumingAt([null, { sessionId: "a", typedChars: 7 }]));
      expect(parseCursor(cursorText ?? "", 2)).toEqual([undefined, { sessionId: "a", lastId: "0-0" }]);
    });

    test("starts a different Session from its beginning", () => {
      const page = [slots("idle", "running"), start, hello].reduce(applySseEvent, pageResumingAt([null, { sessionId: "b", typedChars: 7 }]));
      expect(shown(page, 1)).toEqual([""]);
    });
  });
});
