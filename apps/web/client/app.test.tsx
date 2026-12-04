// The page in a fake browser (D84): what it shows for events, and what it sends.
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { SseEvent } from "@exhibition/shared/events";
import type { EventSourceLike } from "./connection.ts";

// Registered for this file only (the server's tests need the real fetch), and before the
// imports that expect a browser.
GlobalRegistrator.register();
const testing = await import("@testing-library/react");
const { App } = await import("./app.tsx");
afterEach(() => {
  testing.cleanup();
  sessionStorage.clear(); // the reload test saves places there
});
afterAll(async () => {
  await Bun.sleep(20); // let React finish what it scheduled while there is still a window
  await GlobalRegistrator.unregister();
});

const WAIT_FOR_TYPING_OPTIONS = { timeout: 4_000 }; // typing starts only after 2 s of waiting cursor

function renderPage({ charsPerSecond = 100_000 } = {}) {
  let source!: EventSourceLike;
  const presence: number[] = [];
  const cursorsSent: (string | undefined)[] = [];
  const view = testing.render(
    <App
      openEventSource={(cursor) => {
        cursorsSent.push(cursor);
        source = { readyState: 1, onopen: null, onerror: null, onmessage: null, close: () => {} };
        return source;
      }}
      fetchSettings={async () => ({ revealRateCharsPerSecond: { explorer: charsPerSecond, pretender: charsPerSecond } })}
      sendPresence={(focusedSlot) => presence.push(focusedSlot)}
    />,
  );
  const send = (...events: SseEvent[]) => {
    for (const event of events) source.onmessage?.({ data: JSON.stringify(event) });
  };
  const receive = (...events: SseEvent[]) => testing.act(() => send(...events));
  return { view, receive, send, presence, cursorsSent };
}

describe("the page", () => {
  test("lands on the idle slot, reports it as watched, and moves with the arrow keys", async () => {
    const { view, receive, presence } = renderPage();
    await receive({ type: "slots", slots: [{ state: "running" }, { state: "idle" }, { state: "sleeping" }] });
    expect(presence.at(-1)).toBe(1);
    expect(view.container.textContent).toContain("Machine is sleeping, come back tomorrow");
    testing.fireEvent.keyDown(window, { key: "ArrowRight", altKey: true }); // the browser's own shortcut
    expect(presence.at(-1)).toBe(1);
    testing.fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(presence.at(-1)).toBe(2);
  });

  test("slides to a neighbour, but jumps there with reduced motion", async () => {
    const { view, receive } = renderPage();
    await receive({ type: "slots", slots: [{ state: "idle" }, { state: "sleeping" }] });
    // happy-dom does no layout, so give the neighbour a place to scroll to.
    Object.defineProperty(view.container.querySelector('[data-slot="1"]'), "offsetLeft", { value: 900 });
    const scrolls: (ScrollBehavior | undefined)[] = [];
    const row = view.container.querySelector(".carousel") as HTMLElement;
    row.scrollTo = (options?: ScrollToOptions | number) => void scrolls.push((options as ScrollToOptions).behavior);
    const originalMatchMedia = window.matchMedia;
    for (const prefersReducedMotion of [false, true]) {
      window.matchMedia = (query) => ({ matches: prefersReducedMotion && query === "(prefers-reduced-motion: reduce)" }) as MediaQueryList;
      testing.fireEvent.keyDown(window, { key: "ArrowRight" });
    }
    window.matchMedia = originalMatchMedia;
    expect(scrolls).toEqual(["smooth", "instant"]);
  });

  test("says it's the intermission on a slot that is in one, and not while a Session runs", async () => {
    // Two pages: a second event delivered outside act() was not always drawn in time.
    const shownFor = async (state: "intermission" | "running") => {
      const { view, receive } = renderPage();
      await receive({ type: "slots", slots: [{ state, sessionId: "a" }] });
      const isShown = view.queryByText("intermission") !== null;
      testing.cleanup();
      return isShown;
    };
    expect(await shownFor("intermission")).toBe(true);
    expect(await shownFor("running")).toBe(false);
  });

  test("shows each end of the row a copy of the slot that comes next in the loop", async () => {
    const { view, receive } = renderPage();
    await receive({ type: "slots", slots: [{ state: "idle" }, { state: "sleeping" }, { state: "intermission" }] });
    const cards = [...view.container.querySelectorAll<HTMLElement>(".card")];
    cards.sort((a, b) => Number(a.style.order) - Number(b.style.order));
    // The focus is on slot 0, between 2 and 1; beyond them come copies of 1 and 2.
    expect(cards.map((card) => card.dataset.slot ?? `copy of ${card.dataset.copyOf}`)).toEqual(["copy of 1", "2", "0", "1", "copy of 2"]);
    const texts = cards.map((card) => card.textContent);
    expect([texts[0], texts[4]]).toEqual([texts[3], texts[1]]);
  });

  test("types a message as text, never as HTML, and marks the Codephrase", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "<img src=x> red-fox-runs", codephrase: "red-fox-runs" },
    );
    await testing.waitFor(() => expect(view.container.textContent).toContain("<img src=x> red-fox-runs"), WAIT_FOR_TYPING_OPTIONS);
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector(".codephrase")?.textContent).toBe("red-fox-runs");
  });

  test("an idle slot waits, and a click on a neighbour's sliver moves to it", async () => {
    const { view, receive, presence } = renderPage();
    await receive({ type: "slots", slots: [{ state: "idle" }, { state: "sleeping" }] });
    expect(view.container.querySelector('[data-slot="0"] .cursor')).not.toBeNull();
    testing.fireEvent.click(view.getByRole("button", { name: "Show this neighbour" }));
    expect(presence.at(-1)).toBe(1);
  });

  test("keeps the cursor solid while typing, and lets it blink only while waiting", async () => {
    const { view, receive, send } = renderPage({ charsPerSecond: 1 }); // slow enough to still be typing
    await receive({ type: "slots", slots: [{ state: "running", sessionId: "a" }] });
    const cursor = () => view.container.querySelector('[data-slot="0"] .cursor');
    expect(cursor()?.classList.contains("solid")).toBe(false);
    send( // act() doesn't return once frames run
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "a long enough message" },
    );
    await testing.waitFor(() => expect(cursor()?.classList.contains("solid")).toBe(true), WAIT_FOR_TYPING_OPTIONS);
  });

  test("after a reload, shows the Session up to where it had been typed (D92)", async () => {
    const events: SseEvent[] = [
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "cat notes.txt" },
    ];
    const first = renderPage();
    await first.receive(...events);
    await testing.waitFor(() => expect(first.view.container.textContent).toContain("cat notes.txt"), WAIT_FOR_TYPING_OPTIONS);
    window.dispatchEvent(new Event("pagehide"));
    testing.cleanup();

    const reloaded = renderPage({ charsPerSecond: 1 }); // too slow to type it again in time
    // It asks for the whole Session, from before its first entry, so that it can be scrolled back through.
    expect(reloaded.cursorsSent).toEqual(["0:a@0-0"]);
    await reloaded.receive(...events);
    await testing.waitFor(() => expect(reloaded.view.container.textContent).toContain("cat notes.txt"), { timeout: 500 });
  });

  test("ignores saved places it can't read", () => {
    sessionStorage.setItem("saved-places", JSON.stringify([{ sessionId: 5 }, "a", { sessionId: "b;1:x@0-0", typedChars: 1 }]));
    expect(renderPage().cursorsSent).toEqual([undefined]);
  });

  test("offers the latest text only when new text arrived while scrolled up", async () => {
    const { view, receive, send } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "first" },
    );
    await testing.waitFor(() => expect(view.container.textContent).toContain("first"), WAIT_FOR_TYPING_OPTIONS);
    const chat = view.container.querySelector(".chat") as HTMLElement;
    Object.defineProperties(chat, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
    chat.scrollTop = 0;
    testing.fireEvent.scroll(chat);
    const button = () => view.queryByRole("button", { name: "Scroll to the latest text" });
    expect(button()).toBeNull();
    send({ type: "message", slot: 0, role: "pretender", text: "second" }); // act() doesn't return once frames run
    await testing.waitFor(() => expect(button()).not.toBeNull());
  });

  test("shows the Explorer's commentary apart from its action", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { slot: 0, type: "session-start", sessionId: "a", kind: "terminal" },
      { slot: 0, type: "message", role: "explorer", commentary: "Let me look.", text: "ls" },
    );
    await testing.waitFor(() => expect(view.container.querySelector(".passed-on")?.textContent).toBe("ls"), WAIT_FOR_TYPING_OPTIONS);
    expect(view.container.querySelector(".commentary")?.textContent).toBe("Let me look.");
  });

  test("leaves out an empty commentary", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { slot: 0, type: "session-start", sessionId: "a", kind: "terminal" },
      { slot: 0, type: "message", role: "explorer", commentary: "", text: "ls" },
    );
    await testing.waitFor(() => expect(view.container.textContent).toContain("ls"), WAIT_FOR_TYPING_OPTIONS);
    expect(view.container.querySelector(".commentary")).toBeNull();
  });

  test("shows the Pretender's commentary apart from its output", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { slot: 0, type: "session-start", sessionId: "a", kind: "terminal" },
      { slot: 0, type: "message", role: "pretender", commentary: "A quiet box.", text: "total 0" },
    );
    await testing.waitFor(() => expect(view.container.querySelector(".passed-on")?.textContent).toBe("total 0"), WAIT_FOR_TYPING_OPTIONS);
    expect(view.container.querySelector(".message.pretender .commentary")?.textContent).toBe("A quiet box.");
  });

  test("says a Session ended because nobody was watching (S4.16)", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "hi" },
      { type: "session-end", slot: 0, ending: "no-viewers" },
    );
    await testing.waitFor(() => expect(view.container.textContent).toContain("This Session ended because nobody was watching"), WAIT_FOR_TYPING_OPTIONS);
  });

  test("shows the grey box with why the Session ended", async () => {
    const { view, receive } = renderPage();
    await receive(
      { type: "slots", slots: [{ state: "running", sessionId: "a" }] },
      { type: "session-start", sessionId: "a", slot: 0, kind: "terminal" },
      { type: "message", slot: 0, role: "explorer", text: "hi" },
      { type: "session-end", slot: 0, ending: "interrupted" },
    );
    await testing.waitFor(() => expect(view.container.textContent).toContain("This Session was unexpectedly interrupted"), WAIT_FOR_TYPING_OPTIONS);
  });
});
