// The reader loop (web component doc, section 2.2), against a throwaway Valkey with the
// cluster's user list, reading as the web user. Needs Docker.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { RedisClient } from "bun";
import { connectValkey, type SessionEvent, type SlotStatesEvent, sessionKey, SLOT_STATES_KEY, toStreamFields } from "@exhibition/shared";
import { startValkey, type TestValkey } from "@exhibition/shared/testing";
import { type LiveEntry, ReaderLoop } from "./reader.ts";

let valkey: TestValkey;
beforeAll(async () => {
  valkey = await startValkey();
}, 30_000);
afterAll(() => valkey?.stop());

let readerClient: RedisClient;
let reader: ReaderLoop;
let received: LiveEntry[];
const quietLog = { info: () => {}, warn: () => {}, error: () => {} };

beforeEach(async () => {
  await valkey.adminClient.send("FLUSHALL", []);
  received = [];
  readerClient = connectValkey(valkey.urlFor("web"));
});
afterEach(async () => {
  await reader?.stop();
  readerClient.close();
});

// The runner's side, written as the admin user.
const write = (key: string, event: SessionEvent | SlotStatesEvent) =>
  valkey.adminClient.send("XADD", [key, "*", ...toStreamFields(event)]);
const writeSlotStates = (slots: SlotStatesEvent["slots"]) => write(SLOT_STATES_KEY, { type: "slots", slots });
const startSession = (sessionId: string, slot: number) =>
  write(sessionKey(sessionId), { type: "session-start", sessionId, slot, kind: "terminal" });
const message = (text: string): SessionEvent => ({ type: "message", role: "explorer", text });

async function startReader() {
  reader = new ReaderLoop({ client: readerClient, log: quietLog, blockMs: 200, firstRetryPauseMs: 50, maxRetryPauseMs: 200 });
  await reader.start();
  reader.subscribe((entry) => received.push(entry));
}
// Waits until the listener has received count entries, or fails after a second.
async function receivedCount(count: number) {
  for (let i = 0; i < 100 && received.length < count; i++) await Bun.sleep(10);
  return received.map((entry) => [entry.streamKey, entry.event.type]);
}

test("passes on new entries of the slots stream and of each Session a slot shows, and nothing older", async () => {
  await startSession("s1", 0);
  await write(sessionKey("s1"), message("before"));
  await writeSlotStates([{ state: "running", sessionId: "s1" }, { state: "idle" }]);
  await startReader();
  await write(sessionKey("s1"), message("after"));
  expect(await receivedCount(1)).toEqual([[sessionKey("s1"), "message"]]);
  expect(received[0]!.event).toEqual(message("after"));
  expect(reader.latestSlotStates()).toEqual([{ state: "running", sessionId: "s1" }, { state: "idle" }]);
});

test("follows a new Session from its session-start, after the slot states that show it", async () => {
  await writeSlotStates([{ state: "idle" }]);
  await startReader();
  await startSession("s2", 0);
  await writeSlotStates([{ state: "running", sessionId: "s2" }]);
  await write(sessionKey("s2"), message("hello"));
  expect(await receivedCount(3)).toEqual([
    [SLOT_STATES_KEY, "slots"],
    [sessionKey("s2"), "session-start"],
    [sessionKey("s2"), "message"],
  ]);
});

test("stops following a Session once no slot shows it and its session-end has been passed on", async () => {
  await startSession("s1", 0);
  await writeSlotStates([{ state: "running", sessionId: "s1" }]);
  await startReader();
  await write(sessionKey("s1"), { type: "session-end", ending: "found" });
  await writeSlotStates([{ state: "intermission", sessionId: "s1" }]);
  await writeSlotStates([{ state: "idle" }]);
  await receivedCount(3);
  await write(sessionKey("s1"), message("late"));
  await writeSlotStates([{ state: "sleeping" }]);
  expect(await receivedCount(4)).toEqual([
    [sessionKey("s1"), "session-end"],
    [SLOT_STATES_KEY, "slots"],
    [SLOT_STATES_KEY, "slots"],
    [SLOT_STATES_KEY, "slots"],
  ]);
});

test("a Session that had already ended when it started is dropped once no slot shows it", async () => {
  await startSession("s1", 0);
  await write(sessionKey("s1"), { type: "session-end", ending: "found" });
  await writeSlotStates([{ state: "intermission", sessionId: "s1" }]);
  await startReader();
  await writeSlotStates([{ state: "idle" }]);
  await receivedCount(1);
  await write(sessionKey("s1"), message("late"));
  await writeSlotStates([{ state: "sleeping" }]);
  expect(await receivedCount(2)).toEqual([
    [SLOT_STATES_KEY, "slots"],
    [SLOT_STATES_KEY, "slots"],
  ]);
});

test("entries of different streams written in the same millisecond reach the listeners with the slots stream first", async () => {
  // Chosen IDs make the tie certain: both entries are milliseconds 5, with sequence 0 in each stream.
  await valkey.adminClient.send("XADD", [SLOT_STATES_KEY, "1-0", ...toStreamFields({ type: "slots", slots: [{ state: "running", sessionId: "s1" }] })]);
  await startReader();
  const slotsFields = toStreamFields({ type: "slots", slots: [{ state: "running", sessionId: "s1" }] });
  const messageFields = toStreamFields(message("same millisecond"));
  // One script, so both entries are there when the loop's blocked read returns.
  await valkey.adminClient.send("EVAL", [
    "local n = tonumber(ARGV[1]); redis.call('XADD', KEYS[1], '5-0', unpack(ARGV, 2, n + 1)); redis.call('XADD', KEYS[2], '5-0', unpack(ARGV, n + 2))",
    "2",
    SLOT_STATES_KEY,
    sessionKey("s1"),
    String(slotsFields.length),
    ...slotsFields,
    ...messageFields,
  ]);
  expect(await receivedCount(2)).toEqual([
    [SLOT_STATES_KEY, "slots"],
    [sessionKey("s1"), "message"],
  ]);
});

test("when its connection drops, it reads again from where it was, with nothing missed", async () => {
  await startSession("s1", 0);
  await writeSlotStates([{ state: "running", sessionId: "s1" }]);
  await startReader();
  await Bun.sleep(50);
  await valkey.adminClient.send("CLIENT", ["KILL", "USER", "web"]);
  await write(sessionKey("s1"), message("during the reconnect"));
  expect(await receivedCount(1)).toEqual([[sessionKey("s1"), "message"]]);
});

test("waits longer after each failed read in a row, up to a maximum", async () => {
  const readTimesMs: number[] = [];
  const fakeFailingClient = {
    xrevrange: async () => [],
    send: async () => {
      readTimesMs.push(performance.now());
      throw new Error("ERR refused");
    },
    close: () => {},
  } as unknown as RedisClient;
  reader = new ReaderLoop({ client: fakeFailingClient, log: quietLog, blockMs: 200, firstRetryPauseMs: 40, maxRetryPauseMs: 160 });
  await reader.start();
  await Bun.sleep(700);
  await reader.stop();
  const gapsMs = readTimesMs.slice(1).map((timeMs, i) => timeMs - readTimesMs[i]!);
  expect(gapsMs[1]!).toBeGreaterThan(70);
  expect(gapsMs[2]!).toBeGreaterThan(140);
  expect(gapsMs[3]!).toBeLessThan(280);
});

test("stop() returns although a read is stuck waiting for Valkey, because it closes the reader's connection", async () => {
  // A connection that has lost Valkey: its read waits, and fails only once the connection is closed.
  let failStuckRead = () => {};
  const fakeClientWithStuckRead = {
    xrevrange: async () => [],
    send: () => new Promise((_, reject) => { failStuckRead = () => reject(new Error("Connection closed")); }),
    close: () => failStuckRead(),
  } as unknown as RedisClient;
  reader = new ReaderLoop({ client: fakeClientWithStuckRead, log: quietLog, blockMs: 200, firstRetryPauseMs: 50, maxRetryPauseMs: 200 });
  await reader.start();
  await Bun.sleep(20);
  const stopped = await Promise.race([reader.stop().then(() => "stopped"), Bun.sleep(1000).then(() => "still waiting")]);
  expect(stopped).toBe("stopped");
});

test("a stop() while start() still waits for Valkey ends that start without an error, and nothing counts as started", async () => {
  const clientWithoutValkey = connectValkey("valkey://web:unused@127.0.0.1:1"); // nothing listens on port 1
  reader = new ReaderLoop({ client: clientWithoutValkey, log: quietLog, blockMs: 200, firstRetryPauseMs: 50, maxRetryPauseMs: 200 });
  const startOutcome = reader.start().then(() => "ended", (error) => `failed: ${error.message}`);
  await Bun.sleep(100);
  await reader.stop();
  expect(await startOutcome).toBe("ended");
  expect(reader.hasStarted()).toBe(false);
});

test("hasStarted is false until start() has read where each stream stands", async () => {
  reader = new ReaderLoop({ client: readerClient, log: quietLog, blockMs: 200, firstRetryPauseMs: 50, maxRetryPauseMs: 200 });
  expect(reader.hasStarted()).toBe(false);
  await reader.start();
  expect(reader.hasStarted()).toBe(true);
});
