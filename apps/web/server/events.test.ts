// A connection handler's ordering, with a fake reader loop and a fake Valkey, so the test
// can make an entry arrive at an exact moment. app.test.ts covers it against Valkey.
import { expect, test } from "bun:test";
import type { RedisClient } from "bun";
import { type SessionEvent, type SlotStatesEvent, sessionKey, toStreamFields } from "@exhibition/shared";
import { ConnectionHandler } from "./events.ts";
import type { LiveEntry, Listener, ReaderLoop } from "./reader.ts";

const quietLog = { info: () => {}, warn: () => {}, error: () => {} };
const message = (text: string): SessionEvent => ({ type: "message", role: "explorer", text });
const entry = (id: string, text: string): LiveEntry => ({ streamKey: sessionKey("s1"), id, event: message(text) });

test("an entry that arrives while the held entries are being sent is sent after them, and none is lost", async () => {
  let listener: Listener = () => {};
  const subscribe = (newListener: Listener) => {
    listener = newListener;
    return () => {};
  };
  const reader = { subscribe } as unknown as ReaderLoop;
  const slots: SlotStatesEvent = { type: "slots", slots: [{ state: "running", sessionId: "s1" }] };
  const commandsClient = {
    // The slot states, read in step 2; meanwhile two entries arrive and are held.
    xrevrange: async () => {
      listener(entry("2-0", "m1"));
      listener(entry("3-0", "m2"));
      return [["1-0", toStreamFields(slots)]];
    },
    xrange: async () => [],
  } as unknown as RedisClient;
  const sent: string[] = [];
  const handler = new ConnectionHandler({
    commandsClient,
    reader,
    log: quietLog,
    send: async ({ data }) => {
      const event = JSON.parse(data);
      sent.push(event.text ?? event.type);
      // While m1 is being sent, the next entry arrives.
      if (event.text === "m1") listener(entry("4-0", "m3"));
      await Bun.sleep(5);
    },
  });
  await handler.start(undefined);
  await Bun.sleep(50);
  expect(sent).toEqual(["slots", "m1", "m2", "m3"]);
});

test("a reconnect that finds nothing new keeps the browser's cursor, so another reconnect resumes from the same place", async () => {
  const slots: SlotStatesEvent = { type: "slots", slots: [{ state: "running", sessionId: "s1" }] };
  const reads: string[] = [];
  const commandsClient = {
    xrevrange: async () => [["9-0", toStreamFields(slots)]],
    xrange: async (key: string, start: string) => {
      reads.push(`${key} ${start}`);
      return [];
    },
  } as unknown as RedisClient;
  const reader = { subscribe: () => () => {} } as unknown as ReaderLoop;

  // Connects as a browser that sends lastEventId, and returns the ids of the messages sent to it.
  async function reconnect(lastEventId: string) {
    const ids: string[] = [];
    const handler = new ConnectionHandler({ commandsClient, reader, log: quietLog, send: async ({ id }) => void ids.push(id) });
    await handler.start(lastEventId);
    return ids;
  }

  // The browser has seen s1 up to entry 2-0; nothing newer exists.
  const ids = await reconnect("0:s1@2-0");
  expect(ids).toEqual(["0:s1@2-0"]);
  // The connection drops again at once: the browser sends the last id it got.
  reads.length = 0;
  await reconnect(ids.at(-1)!);
  expect(reads).toEqual([`${sessionKey("s1")} (2-0`]);
});
