// The /events connection: EventSource reconnects by itself, except after an error answer (D86).
import { describe, expect, test } from "bun:test";
import { connectToEvents, type EventSourceLike } from "./connection.ts";

class FakeEventSource implements EventSourceLike {
  readyState = 0;
  isClosed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  close() { this.isClosed = true; }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
  fail(readyState: 0 | 2) { this.readyState = readyState; this.onerror?.(); }
}

function start() {
  const sources: FakeEventSource[] = [];
  const log: string[] = [];
  const retries: { run: () => void; pauseMs: number }[] = [];
  const stop = connectToEvents({
    openEventSource: () => { const source = new FakeEventSource(); sources.push(source); return source; },
    onEvent: (event) => log.push(event.type),
    onStartOver: () => log.push("start over"),
    onConnectedChange: (isConnected) => log.push(isConnected ? "connected" : "lost"),
    scheduleRetry: (run, pauseMs) => { retries.push({ run, pauseMs }); return () => {}; },
    warn: () => log.push("warning"),
  });
  return { sources, log, retries, stop };
}
const SLOTS = { type: "slots", slots: [] };

describe("connectToEvents", () => {
  test("passes on events, and skips one it can't read", () => {
    const { sources, log } = start();
    sources[0]!.open();
    sources[0]!.receive({ type: "nonsense" });
    sources[0]!.receive(SLOTS);
    expect(log).toEqual(["connected", "warning", "slots"]);
  });

  test("leaves a dropped connection to the browser, which resumes from its position", () => {
    const { sources, log, retries } = start();
    sources[0]!.open();
    sources[0]!.fail(0);
    expect(retries).toHaveLength(0);
    sources[0]!.open();
    sources[0]!.receive(SLOTS);
    expect(log).toEqual(["connected", "lost", "connected", "slots"]);
  });

  test("after an error answer, opens a new one with growing pauses and starts the page over", () => {
    const { sources, log, retries } = start();
    sources[0]!.fail(2);
    retries[0]!.run();
    sources[1]!.fail(2);
    expect(retries[1]!.pauseMs).toBeGreaterThan(retries[0]!.pauseMs);
    retries[1]!.run();
    sources[2]!.open();
    sources[2]!.receive(SLOTS);
    sources[2]!.receive(SLOTS);
    expect(log.slice(-4)).toEqual(["connected", "start over", "slots", "slots"]);
  });

  test("stopping closes the connection", () => {
    const { sources, stop } = start();
    stop();
    expect(sources[0]!.isClosed).toBe(true);
  });
});
