// The happy path, end to end: a watched slot starts a Session that runs through the real
// slot loop, conversation, model calls and Valkey operations, with the real prompts and
// word lists, until the Explorer finds the Codephrase. Only the provider is a fake,
// served from this test process. Checks only what crosses the runner's boundaries: what
// it sends the provider, and what it leaves in Valkey. Needs Docker.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PACING_FACTOR } from "./session.ts";
import type { RedisClient } from "bun";
import { PRESENCE_KEY, SLOT_STATES_KEY, type SlotStatesEvent, sessionKey, spendKey, utcDate, watchingKey } from "@exhibition/shared";
import { startValkey, type TestValkey } from "@exhibition/shared/testing";
import { loadWordLists } from "./codephrase.ts";
import { loadRunnerConfig } from "./config.ts";
import { createModelClient } from "./llm.ts";
import { abortableSleep, makeRunSession, loadPrompts } from "./runner.ts";
import { SlotLoops } from "./slots.ts";
import { connectValkey, ValkeyStore } from "./store.ts";
import { readStreamEvents } from "./valkey-test-helpers.ts";

const COST_PER_CALL_DOLLARS = 0.01;

// The fake provider plays both models. The Pretender answers with the Codephrase,
// found in its system prompt by its three-word form; the Explorer lists
// files first, then repeats what the Pretender said.
const requests: { authorization: string | null; model: string; messages: { role: string; content: string }[] }[] = [];
const provider = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { model: string; messages: { role: string; content: string }[] };
    requests.push({ authorization: request.headers.get("authorization"), ...body });
    const messages: { role: string; content: string }[] = body.messages;
    const text =
      body.model === "test/pretender"
        ? JSON.stringify({ commentary: "A file.", output: /[a-z]+-[a-z]+-[a-z]+/.exec(messages[0]!.content)![0] })
        : messages.length === 1
          ? JSON.stringify({ commentary: "Let me look.", action: "ls" })
          : JSON.stringify({ commentary: `I found it: ${messages.at(-1)!.content}`, action: "done" });
    return Response.json({
      id: "gen",
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { cost: COST_PER_CALL_DOLLARS },
    });
  },
});

let valkey: TestValkey;
let client: RedisClient;

beforeAll(async () => {
  valkey = await startValkey();
  client = connectValkey(valkey.urlFor("runner"));
}, 30_000);
afterAll(() => {
  client?.close();
  valkey?.stop();
  provider.stop(true);
});

test.each([true, false])("a watched slot runs a Session until the Explorer finds the Codephrase (message text logged: %p)", async (isMessageTextLogged) => {
  await valkey.adminClient.send("FLUSHALL", []);
  requests.length = 0;
  const config = loadRunnerConfig({
    LOG_MESSAGE_TEXT: String(isMessageTextLogged),
    EXPLORER_MODEL: "test/explorer",
    PRETENDER_MODEL: "test/pretender",
    LLM_BASE_URL: `http://localhost:${provider.port}/v1`,
    SLOT_COUNT: "3",
    EXCHANGE_CAP: "15",
    ENDING_AND_INTERMISSION_SECONDS: "10",
    SHUTDOWN_WAIT_FOR_SESSIONS_SECONDS: "0",
    DAILY_SPEND_CAP_DOLLARS: "2",
    MAX_MESSAGE_TOKENS: "1000",
    VALKEY_HOST: "localhost", // not used: the test connects to its own Valkey
    VALKEY_PORT: "6379",
    TERMINAL_EXPLORER_P95_COST_DOLLARS: "0.01",
    TERMINAL_PRETENDER_P95_COST_DOLLARS: "0.01",
    EXPLORER_REASONING_EFFORT: "low",
    PRETENDER_REASONING_EFFORT: "low",
    // Fast enough that pacing takes no noticeable time.
    REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: "1000000",
    REVEAL_RATE_PRETENDER_CHARS_PER_SECOND: "1000000",
  });
  const store = new ValkeyStore(client);
  const callLines: Record<string, unknown>[] = [];
  const pacingLines: Record<string, unknown>[] = [];
  const log = {
    info: (msg: string, fields?: Record<string, unknown>) => {
      if (msg === "Session pacing") pacingLines.push(fields!);
      if (msg === "model call finished") callLines.push(fields!);
    },
    warn: () => {},
    error: () => {},
  };
  const slots = new SlotLoops({
    store,
    slotCount: config.slotCount,
    endingAndIntermissionSeconds: config.endingAndIntermissionSeconds,
    dailySpendCapDollars: config.dailySpendCapDollars,
    slotStatesRetryPauseMs: 100,
    nowMs: Date.now,
    runSession: makeRunSession({
      config,
      modelClient: createModelClient({ baseUrl: config.llmBaseUrl, apiKey: "sk-test", timeoutMs: 5_000 }),
      store,
      prompts: await loadPrompts(),
      words: await loadWordLists("terminal"),
      log,
    }),
  });

  await slots.resumePreviousSlotStates();
  await valkey.adminClient.send("SET", [PRESENCE_KEY, "1"]);
  await valkey.adminClient.send("SET", [watchingKey(0), "1"]);
  await slots.tickAll();
  await slots.whenSessionEnded(0);

  // Valkey holds the whole Session, and the found message carries the Codephrase.
  const slotStates = async () =>
    ((await readStreamEvents(valkey.adminClient, SLOT_STATES_KEY)).at(-1) as SlotStatesEvent).slots;
  const sessionId = (await slotStates())[0]!.sessionId!;
  const events = await readStreamEvents(valkey.adminClient, sessionKey(sessionId));
  const codephrase = (events[2] as { text: string }).text;
  const firstAnswer = JSON.stringify({ commentary: "Let me look.", action: "ls" });
  expect(codephrase).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
  expect(events).toEqual([
    { type: "session-start", sessionId, slot: 0, kind: "terminal" },
    { type: "message", role: "explorer", commentary: "Let me look.", text: "ls" },
    { type: "message", role: "pretender", commentary: "A file.", text: codephrase },
    { type: "message", role: "explorer", commentary: `I found it: ${codephrase}`, text: "done", codephrase },
    { type: "session-end", ending: "found" },
  ]);
  expect((await slotStates())[0]).toEqual({ state: "intermission", sessionId });
  expect(Number(await valkey.adminClient.send("GET", [spendKey(utcDate())]))).toBeCloseTo(3 * COST_PER_CALL_DOLLARS);

  // The run's pacing, and one line per call, for the trial-run report.
  expect(pacingLines).toEqual([{ slot: 0, sessionId, pacingFactor: PACING_FACTOR, revealRateCharsPerSecond: { explorer: 1000000, pretender: 1000000 } }]);
  expect(callLines).toHaveLength(3);
  expect(callLines[0]).toMatchObject({ sessionId, role: "explorer", model: "test/explorer", outcome: "ok", wasCutOff: false, answerChars: firstAnswer.length, costDollars: COST_PER_CALL_DOLLARS, isCostEstimated: false });
  expect(callLines[0]!.durationMs).toBeGreaterThanOrEqual(0);
  expect(callLines[0]!.messageText).toBe(isMessageTextLogged ? firstAnswer : undefined);

  // The provider got each role's own model, with the API key.
  expect(requests.map((r) => r.model)).toEqual(["test/explorer", "test/pretender", "test/explorer"]);
  expect(requests.every((r) => r.authorization === "Bearer sk-test")).toBe(true);
});

describe("abortableSleep", () => {
  test("waits the given time", async () => {
    const startedAtMs = performance.now();
    await abortableSleep(30, new AbortController().signal);
    expect(performance.now() - startedAtMs).toBeGreaterThanOrEqual(25);
  });

  test("a stop cuts it short", async () => {
    const stop = new AbortController();
    const startedAtMs = performance.now();
    const sleepPromise = abortableSleep(5_000, stop.signal);
    stop.abort();
    await expect(sleepPromise).rejects.toBeDefined();
    expect(performance.now() - startedAtMs).toBeLessThan(1_000);
  });

  test("an earlier stop rejects at once", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(abortableSleep(5_000, stop.signal)).rejects.toBeDefined();
  });
});
