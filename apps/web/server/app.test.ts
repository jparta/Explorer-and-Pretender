// The web server's endpoints (web component doc, sections 2.3, 2.4 and 4), through HTTP
// requests to the app, against a throwaway Valkey with the cluster's user list, as the
// web user. Needs Docker.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { RedisClient } from "bun";
import {
  connectValkey,
  PRESENCE_KEY,
  type SessionEvent,
  type SlotStatesEvent,
  SLOT_STATES_KEY,
  sessionKey,
  toStreamFields,
  WATCHING_EXPIRE_SECONDS,
  watchingKey,
} from "@exhibition/shared";
import { startValkey, type TestValkey } from "@exhibition/shared/testing";
import { createApp, type WebApp } from "./app.ts";
import { ReaderLoop } from "./reader.ts";

const PRESENCE_EXPIRE_SECONDS = 30;
const quietLog = { info: () => {}, warn: () => {}, error: () => {} };

let valkey: TestValkey;
beforeAll(async () => {
  valkey = await startValkey();
}, 30_000);
afterAll(() => valkey?.stop());

let readerClient: RedisClient;
let commandsClient: RedisClient;
let reader: ReaderLoop;
let web: WebApp;
let clockMs = 0;
// Far above what the other tests need; the limit tests set their own.
const NO_PRACTICAL_LIMITS = { openConnectionsPerAddress: 1_000, requestsPerWindow: 1_000, requestWindowSeconds: 10 };
let limits = NO_PRACTICAL_LIMITS;

beforeEach(async () => {
  await valkey.adminClient.send("FLUSHALL", []);
  readerClient = connectValkey(valkey.urlFor("web"));
  commandsClient = connectValkey(valkey.urlFor("web"));
});
afterEach(async () => {
  web?.closeAllConnections();
  await reader?.stop();
  readerClient.close();
  commandsClient.close();
});

async function startServer(options: { commands?: RedisClient; startReader?: boolean } = {}) {
  reader = new ReaderLoop({ client: readerClient, log: quietLog, blockMs: 200, firstRetryPauseMs: 50, maxRetryPauseMs: 200 });
  if (options.startReader !== false) await reader.start();
  web = createApp({
    commandsClient: options.commands ?? commandsClient,
    reader,
    presenceExpireSeconds: PRESENCE_EXPIRE_SECONDS,
    keepAliveMs: 1_000,
    revealRateCharsPerSecond: { explorer: 30, pretender: 120 },
    log: quietLog,
    limits,
    clientAddressOf: (c) => c.req.header("x-test-address") ?? "10.0.0.1",
    nowMs: () => clockMs,
  });
}

// The runner's side, written as the admin user. Resolves with the entry's ID.
const write = async (key: string, event: SessionEvent | SlotStatesEvent) =>
  String(await valkey.adminClient.send("XADD", [key, "*", ...toStreamFields(event)]));
const writeSlotStates = (slots: SlotStatesEvent["slots"]) => write(SLOT_STATES_KEY, { type: "slots", slots });
const startSession = (sessionId: string, slot: number) =>
  write(sessionKey(sessionId), { type: "session-start", sessionId, slot, kind: "terminal" });
const message = (text: string): SessionEvent => ({ type: "message", role: "explorer", text });

// Opens /events and collects its SSE messages: each one's id and parsed data.
function openEvents(lastEventId?: string, path = "/events") {
  const messages: { id: string; data: unknown }[] = [];
  const done = (async () => {
    const response = await web.app.request(path, lastEventId ? { headers: { "Last-Event-ID": lastEventId } } : {});
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block.split("\n").find((line) => line.startsWith("data:"));
        const id = block.split("\n").find((line) => line.startsWith("id:"));
        if (data) messages.push({ id: id?.slice(3).trim() ?? "", data: JSON.parse(data.slice(5)) });
      }
    }
  })();
  const waitFor = async (count: number) => {
    for (let i = 0; i < 100 && messages.length < count; i++) await Bun.sleep(10);
    return messages.map((m) => m.data);
  };
  return { messages, waitFor, done };
}

describe("GET /events", () => {
  test("a new viewer gets every slot's state, then the Session's start and its latest message, not the earlier ones (S4.8)", async () => {
    await startSession("s1", 0);
    await write(sessionKey("s1"), message("first"));
    await write(sessionKey("s1"), message("latest"));
    await writeSlotStates([{ state: "running", sessionId: "s1" }, { state: "idle" }]);
    await startServer();
    const events = openEvents();
    expect(await events.waitFor(3)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "s1" }, { state: "idle" }] },
      { type: "session-start", sessionId: "s1", slot: 0, kind: "terminal" },
      { ...message("latest"), slot: 0 },
    ]);
    // Before any entry was sent, the slot states' cursor shows nothing for either slot.
    expect(events.messages[0]!.id).toBe("0:-;1:-");
  });

  test("then gets new entries live, each with the cursor naming the slot's Session and the last entry sent", async () => {
    await startSession("s1", 0);
    await writeSlotStates([{ state: "running", sessionId: "s1" }, { state: "idle" }]);
    await startServer();
    const events = openEvents();
    await events.waitFor(2);
    const id = await write(sessionKey("s1"), message("live"));
    expect((await events.waitFor(3))[2]).toEqual({ ...message("live"), slot: 0 });
    expect(events.messages[2]!.id).toBe(`0:s1@${id};1:-`);
  });

  test("a reloaded page that names its Session in the address from the first entry gets all of it (D92)", async () => {
    await startSession("s1", 0);
    await write(sessionKey("s1"), message("first"));
    await write(sessionKey("s1"), message("latest"));
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    const events = openEvents(undefined, `/events?cursor=${encodeURIComponent("0:s1@0-0")}`);
    expect(await events.waitFor(4)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "s1" }] },
      { type: "session-start", sessionId: "s1", slot: 0, kind: "terminal" },
      { ...message("first"), slot: 0 },
      { ...message("latest"), slot: 0 },
    ]);
  });

  test("a reconnect with a cursor gets exactly what it missed", async () => {
    await startSession("s1", 0);
    const seenId = await write(sessionKey("s1"), message("seen"));
    await write(sessionKey("s1"), message("missed"));
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    const events = openEvents(`0:s1@${seenId}`);
    await Bun.sleep(300);
    expect(await events.waitFor(2)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "s1" }] },
      { ...message("missed"), slot: 0 },
    ]);
  });

  test("a cursor whose Session has ended gets the rest of that Session, then the current one as for a new viewer", async () => {
    await startSession("old", 0);
    const seenId = await write(sessionKey("old"), message("seen"));
    await write(sessionKey("old"), { type: "session-end", ending: "found" });
    await startSession("new", 0);
    await writeSlotStates([{ state: "running", sessionId: "new" }]);
    await startServer();
    const events = openEvents(`0:old@${seenId}`);
    expect(await events.waitFor(3)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "new" }] },
      { type: "session-end", ending: "found", slot: 0 },
      { type: "session-start", sessionId: "new", slot: 0, kind: "terminal" },
    ]);
  });

  test("an unreadable cursor counts as none: the browser gets what a new viewer gets", async () => {
    await startSession("s1", 0);
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    const events = openEvents("not a cursor");
    expect((await events.waitFor(2))[1]).toEqual({ type: "session-start", sessionId: "s1", slot: 0, kind: "terminal" });
  });

  test("a cursor part for a slot that doesn't exist is ignored, and costs the server nothing extra", async () => {
    await startSession("s1", 0);
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    const startedAt = performance.now();
    const events = openEvents("50000000:-");
    const received = await events.waitFor(2);
    expect(received[1]).toEqual({ type: "session-start", sessionId: "s1", slot: 0, kind: "terminal" });
    expect(events.messages[0]!.id).toBe("0:-");
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  test("after slots were removed, the cursor's parts for the remaining slots still count: no repeats", async () => {
    await startSession("s1", 0);
    const seenId = await write(sessionKey("s1"), message("seen"));
    await write(sessionKey("s1"), message("missed"));
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    const events = openEvents(`0:s1@${seenId};1:gone@1-0`);
    await Bun.sleep(300);
    expect(await events.waitFor(2)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "s1" }] },
      { ...message("missed"), slot: 0 },
    ]);
  });

  test("a cursor with an ID too large for Valkey counts as none", async () => {
    await startSession("s1", 0);
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    await startServer();
    // 2^64, one more than either part of a stream ID can be.
    for (const id of ["18446744073709551616-0", "1-18446744073709551616", "18446744073709551615-18446744073709551615"]) {
      const events = openEvents(`0:s1@${id}`);
      expect((await events.waitFor(2))[1]).toEqual({ type: "session-start", sessionId: "s1", slot: 0, kind: "terminal" });
    }
  });

  test("an entry written during the catch-up read is sent once, with nothing missing", async () => {
    await startSession("s1", 0);
    const seenId = await write(sessionKey("s1"), message("seen"));
    await writeSlotStates([{ state: "running", sessionId: "s1" }]);
    // The catch-up read: the runner writes an entry just before it, after the handler subscribed.
    const commands = new Proxy(commandsClient, {
      get(target, property) {
        if (property === "xrange") {
          return async (...args: Parameters<RedisClient["xrange"]>) => {
            await write(sessionKey("s1"), message("during the catch-up"));
            await Bun.sleep(300); // the reader loop passes it on meanwhile
            return target.xrange(...args);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await startServer({ commands });
    const events = openEvents(`0:s1@${seenId}`);
    await Bun.sleep(800);
    expect(events.messages.map((m) => m.data)).toEqual([
      { type: "slots", slots: [{ state: "running", sessionId: "s1" }] },
      { ...message("during the catch-up"), slot: 0 },
    ]);
  });

  test("closing all connections, as on shutdown, ends each stream", async () => {
    await writeSlotStates([{ state: "idle" }]);
    await startServer();
    const events = openEvents();
    await events.waitFor(1);
    web.closeAllConnections();
    expect(await Promise.race([events.done.then(() => "ended"), Bun.sleep(1_000).then(() => "still open")])).toBe("ended");
  });
});

describe("POST /presence", () => {
  const post = (body: unknown) =>
    web.app.request("/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const ttlSeconds = async (key: string) => Number(await valkey.adminClient.send("TTL", [key]));

  test("sets presence and the focused slot's watching key, each with its expiry", async () => {
    await writeSlotStates([{ state: "idle" }, { state: "idle" }]);
    await startServer();
    expect((await post({ focusedSlot: 1 })).status).toBe(204);
    expect(await ttlSeconds(PRESENCE_KEY)).toBe(PRESENCE_EXPIRE_SECONDS);
    expect(await ttlSeconds(watchingKey(1))).toBe(WATCHING_EXPIRE_SECONDS);
    expect(await ttlSeconds(watchingKey(0))).toBe(-2); // no such key
  });

  test("refuses a body that doesn't match, or a slot index beyond the slot count", async () => {
    await writeSlotStates([{ state: "idle" }, { state: "idle" }]);
    await startServer();
    expect((await post({ focusedSlot: "one" })).status).toBe(400);
    expect((await post({ focusedSlot: 2 })).status).toBe(400);
    expect(await ttlSeconds(PRESENCE_KEY)).toBe(-2);
  });

  test("answers 503 before the slot count is known", async () => {
    await startServer();
    expect((await post({ focusedSlot: 0 })).status).toBe(503);
  });
});

describe("health checks", () => {
  test("/readyz answers 200 while Valkey answers; /livez answers 200", async () => {
    await startServer();
    expect((await web.app.request("/readyz")).status).toBe(200);
    expect((await web.app.request("/livez")).status).toBe(200);
  });

  test("/readyz answers 503 until the reader loop has started, though Valkey answers and /livez does too", async () => {
    await startServer({ startReader: false });
    expect((await web.app.request("/readyz")).status).toBe(503);
    expect((await web.app.request("/livez")).status).toBe(200);
    await reader.start();
    expect((await web.app.request("/readyz")).status).toBe(200);
  });

  test("/readyz answers 503 without sending a PING once the commands connection that answered before is down", async () => {
    let isConnected = true;
    let pingCount = 0;
    const commands = new Proxy(commandsClient, {
      get(target, property) {
        if (property === "connected") return isConnected;
        if (property === "ping") return () => { pingCount++; return target.ping(); };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await startServer({ commands });
    expect((await web.app.request("/readyz")).status).toBe(200);
    expect(pingCount).toBe(1);
    isConnected = false;
    expect((await web.app.request("/readyz")).status).toBe(503);
    expect(pingCount).toBe(1);
    isConnected = true;
    expect((await web.app.request("/readyz")).status).toBe(200);
  });

  test("/settings gives the page the reveal rates (D87)", async () => {
    await startServer();
    expect(await (await web.app.request("/settings")).json()).toEqual({ revealRateCharsPerSecond: { explorer: 30, pretender: 120 } });
  });
});

describe("limits per client address (D81)", () => {
  beforeEach(() => {
    limits = { openConnectionsPerAddress: 2, requestsPerWindow: 5, requestWindowSeconds: 10 };
  });
  afterEach(() => {
    limits = NO_PRACTICAL_LIMITS;
  });
  const get = (address: string, path = "/settings") => web.app.request(path, { headers: { "x-test-address": address } });

  test("refuses requests beyond the limit until the window has passed, for that address only", async () => {
    await startServer();
    for (let i = 0; i < 5; i++) expect((await get("a")).status).toBe(200);
    expect((await get("a")).status).toBe(429);
    expect((await get("b")).status).toBe(200);
    clockMs += 10_000;
    expect((await get("a")).status).toBe(200);
  });

  test("IPv6 addresses count per /64 block, the block one visitor usually holds; IPv4 addresses count one by one", async () => {
    await startServer();
    for (let i = 0; i < 5; i++) expect((await get(`2001:db8:1:2::${i + 1}`)).status).toBe(200);
    expect((await get("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).status).toBe(429);
    expect((await get("2001:db8:1:3::1")).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await get(`198.51.100.${i + 1}`)).status).toBe(200);
    expect((await get("198.51.100.6")).status).toBe(200);
  });

  test("the window slides: each request counts for one window's length from when it was made", async () => {
    await startServer();
    for (let i = 0; i < 3; i++) await get("e");
    clockMs += 9_000;
    for (let i = 0; i < 2; i++) await get("e");
    clockMs += 1_000;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await get("e")).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  test("never limits the health checks", async () => {
    await startServer();
    for (let i = 0; i < 8; i++) expect((await get("a", "/livez")).status).toBe(200);
  });

  test("a HEAD request for the events opens no connection, so it uses up none of the limit", async () => {
    await startServer();
    for (let i = 0; i < 3; i++) await web.app.request("/events", { method: "HEAD", headers: { "x-test-address": "d" } });
    expect((await get("d", "/events")).status).toBe(200);
  });

  test("refuses more open event connections than the limit, and allows one again once one closes", async () => {
    await startServer();
    const open = [await get("c", "/events"), await get("c", "/events")];
    expect(open.map((response) => response.status)).toEqual([200, 200]);
    expect((await get("c", "/events")).status).toBe(429);
    await open[0]!.body!.cancel();
    await Bun.sleep(50);
    expect((await get("c", "/events")).status).toBe(200);
  });
});
