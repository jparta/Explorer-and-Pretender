// Model calls against a fake provider served from this test process: requests, cost,
// cut-off messages, OpenRouter's limit refusals, failures, timeouts and stopping.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { type AnswerFieldNames, callModel, createModelClient } from "./llm.ts";
import type { Logger } from "@exhibition/shared";

// A fake for the provider: answers each request with the response a test sets.
let requests: { headers: Headers; body: Record<string, unknown> }[] = [];
let respond: () => Response | Promise<Response> = () => new Response("not set", { status: 500 });
const provider = Bun.serve({
  port: 0,
  async fetch(request) {
    requests.push({ headers: request.headers, body: (await request.json()) as Record<string, unknown> });
    return respond();
  },
});
afterAll(() => provider.stop(true));
let warnings: { msg: string; fields?: Record<string, unknown> }[] = [];
const log: Logger = { info: () => {}, warn: (msg, fields) => warnings.push({ msg, fields }), error: () => {} };
beforeEach(() => {
  requests = [];
  warnings = [];
});

const EXPLORER_FIELDS = { commentaryField: "commentary", passedOnField: "action" };
const makeClient = (timeoutMs = 2_000) =>
  createModelClient({ baseUrl: `http://localhost:${provider.port}/api/v1`, apiKey: "sk-test", timeoutMs });

const call = (options: { timeoutMs?: number; signal?: AbortSignal; answerFields?: AnswerFieldNames } = {}) =>
  callModel({
    client: makeClient(options.timeoutMs),
    model: "vendor/model",
    maxTokens: 200,
    reasoningEffort: "low",
    answerFields: options.answerFields,
    messages: [{ role: "user", content: "hello" }],
    signal: options.signal ?? new AbortController().signal,
    costDollarsIfUnknown: 0.05,
    log,
  });

const answer = (content: string | null, finishReason = "stop", usage: object = { cost: 0.0012 }) =>
  Response.json({
    id: "gen-1",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finishReason }],
    usage,
  });

const refusal = (status: number, limitSource: string) =>
  Response.json({ error: { code: status, message: "refused", metadata: { limit_source: limitSource } } }, { status });

describe("callModel", () => {
  test("sends a chat completion and returns the text and cost", async () => {
    respond = () => answer("ls -la");
    expect(await call()).toEqual({ ok: true, modelResponse: "ls -la", costDollars: 0.0012, wasCutOff: false });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer sk-test");
    expect(requests[0]!.body).toMatchObject({
      model: "vendor/model",
      max_tokens: 200,
      messages: [{ role: "user", content: "hello" }],
      reasoning: { effort: "low" },
    });
  });

  test("asks for commentary and action as a strict JSON schema, and reads them from the answer", async () => {
    const content = JSON.stringify({ commentary: "Let me look.", action: "ls" });
    respond = () => answer(content);
    expect(await call({ answerFields: EXPLORER_FIELDS })).toMatchObject({
      ok: true,
      modelResponse: content,
      answerParts: { commentary: "Let me look.", passedOnText: "ls" },
    });
    expect(requests[0]!.body.response_format).toEqual({
      type: "json_schema",
      json_schema: {
        name: "commentary_and_action",
        strict: true,
        schema: {
          type: "object",
          properties: { commentary: { type: "string" }, action: { type: "string" } },
          required: ["commentary", "action"],
          additionalProperties: false,
        },
      },
    });
  });

  test("asks for and reads whichever two fields it's given the names of", async () => {
    const content = JSON.stringify({ commentary: "A quiet box.", output: "$ " });
    respond = () => answer(content);
    expect(await call({ answerFields: { commentaryField: "commentary", passedOnField: "output" } })).toMatchObject({
      answerParts: { commentary: "A quiet box.", passedOnText: "$ " },
    });
    expect(requests[0]!.body.response_format).toMatchObject({
      json_schema: { name: "commentary_and_output", schema: { required: ["commentary", "output"] } },
    });
  });

  test("asks OpenRouter to repair a malformed JSON answer, since a provider can break the schema anyway", async () => {
    respond = () => answer(JSON.stringify({ commentary: "", action: "ls" }));
    await call({ answerFields: EXPLORER_FIELDS });
    expect(requests[0]!.body.plugins).toEqual([{ id: "response-healing" }]);
  });

  test("asks for no format otherwise, and no repair", async () => {
    respond = () => answer("ls");
    await call();
    expect(requests[0]!.body.response_format).toBeUndefined();
    expect(requests[0]!.body.plugins).toBeUndefined();
  });

  test.each([
    ['{"commentary":"no action"}', { commentary: "no action", passedOnText: "" }],
    ['{"action":"ls"}', { commentary: "", passedOnText: "ls" }],
  ])("reads a field missing from %p as empty, since a provider can leave one out despite the schema (D120)", async (content, answerParts) => {
    respond = () => answer(content);
    expect(await call({ answerFields: EXPLORER_FIELDS })).toMatchObject({ ok: true, answerParts });
  });

  test.each(["not JSON", '{"commentary":"cut of', '{"commentary":5,"action":"ls"}', "null", "{}", '["ls"]'])(
    "fails, with the cost counted, when commentary and action can't be read from %p",
    async (content) => {
      respond = () => answer(content);
      expect(await call({ answerFields: EXPLORER_FIELDS })).toMatchObject({ ok: false, reason: "failed", costDollars: 0.0012 });
    },
  );

  test("counts the configured cost when the answer reports none, and warns (D80)", async () => {
    respond = () => answer("pwd", "stop", {});
    expect(await call()).toMatchObject({ ok: true, costDollars: 0.05, isCostEstimated: true });
    expect(warnings).toEqual([{ msg: "model call reported no cost", fields: { model: "vendor/model" } }]);
  });

  test("a reported cost gives no warning", async () => {
    respond = () => answer("pwd");
    await call();
    expect(warnings).toEqual([]);
  });

  test("an answer whose choice has no message is a failure to retry", async () => {
    respond = () => Response.json({ id: "gen-1", choices: [{ index: 0, finish_reason: "error" }], usage: { cost: 0.0012 } });
    expect(await call()).toMatchObject({ ok: false, reason: "failed", costDollars: 0.0012 });
  });

  test("an answer that ended with an error is a failure, even with some text", async () => {
    respond = () => answer("ls -l", "error");
    expect(await call()).toMatchObject({ ok: false, reason: "failed", errorMessage: "the provider ended the answer with an error (finish_reason error)", costDollars: 0.0012 });
  });

  test("a message cut off at the length cap is kept, and marked", async () => {
    respond = () => answer("ls -la /ho", "length");
    expect(await call()).toEqual({ ok: true, modelResponse: "ls -la /ho", costDollars: 0.0012, wasCutOff: true });
  });

  test("an empty message cut off at the cap is a failure that still cost money", async () => {
    // A reasoning model can spend the whole cap on reasoning.
    respond = () => answer("", "length");
    expect(await call()).toMatchObject({ ok: false, reason: "failed", costDollars: 0.0012, wasCutOff: true });
  });

  test.each([402, 403])("the key's own limit, under status %d, is recognized by OpenRouter's limit_source", async (status) => {
    respond = () => refusal(status, "openrouter_key_limit");
    expect(await call()).toMatchObject({ ok: false, reason: "key-limit-reached", costDollars: 0 });
  });

  test.each([402, 403])("spent prepaid credit, under status %d, is recognized (D59)", async (status) => {
    respond = () => refusal(status, "openrouter_credits");

    expect(await call()).toMatchObject({ ok: false, reason: "credits-spent" });
  });

  test("other refusals and errors are failures, reporting the HTTP status", async () => {
    for (const [response, status] of [
      [() => new Response("bad gateway", { status: 502 }), "502"],
      [() => refusal(402, "openrouter_in_flight_budget"), "402"],
      [() => Response.json({ error: { message: "slow down" } }, { status: 429 }), "429"],
    ] as const) {
      respond = response;
      const result = await call();
      // A refused call is probably not billed, so it counts nothing (D80).
      expect(result).toMatchObject({ ok: false, reason: "failed", costDollars: 0 });
      expect(!result.ok && result.errorMessage).toContain(status);
    }
  });

  test("an answer without choices, as some provider errors arrive, is a failure to retry", async () => {
    respond = () => Response.json({ id: "gen-1", object: "chat.completion", error: { message: "upstream error" } });
    expect(await call()).toMatchObject({ ok: false, reason: "failed" });
  });

  test("an empty answer is a failure", async () => {

    respond = () => answer("");
    expect(await call()).toMatchObject({ ok: false, reason: "failed" });
  });

  test("a refused answer gives the provider's reason in a field of its own", async () => {
    respond = () =>
      Response.json({
        id: "gen-1",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: null, refusal: "This request was blocked." }, finish_reason: "content_filter" }],
        usage: { cost: 0.001 },
      });
    const result = await call();
    expect(result).toMatchObject({ ok: false, reason: "failed", modelRefusalReason: "This request was blocked." });
    expect(!result.ok && result.errorMessage).not.toContain("This request was blocked.");
  });

  test("a refused answer keeps the generation id and every detail field the provider sent, but not the answer's text", async () => {
    respond = () =>
      Response.json({
        id: "gen-7",
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "half an answer", refusal: "Generic text.", reasoning: "some reasoning" },
            finish_reason: "content_filter",
            native_finish_reason: "refusal",
            stop_details: { type: "refusal", category: "reasoning_extraction", explanation: "Looks like reasoning." },
          },
        ],
        usage: { cost: 0.001 },
      });
    const result = await call({ answerFields: { commentaryField: "commentary", passedOnField: "output" } });
    expect(result).toMatchObject({ ok: false, refusalDetails: { generationId: "gen-7", nativeFinishReason: "refusal" } });
    const providerFieldsJson = (!result.ok && result.refusalDetails?.providerFieldsJson) || "";
    expect(providerFieldsJson).toContain("reasoning_extraction");
    expect(providerFieldsJson).toContain("Looks like reasoning.");
    expect(providerFieldsJson).not.toContain("half an answer");
    expect(providerFieldsJson).not.toContain("some reasoning");
  });

  test("an answer that wasn't refused has no refusal details", async () => {
    respond = () => answer("");
    const result = await call();
    expect(!result.ok && result.refusalDetails).toBeFalsy();
  });

  test("passes on how long a refusal asks to wait before retrying", async () => {
    respond = () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } });
    expect(await call()).toMatchObject({ ok: false, reason: "failed", retryAfterSeconds: 30 });
  });

  test.each([undefined, "", "soon", "Thu, 03 Dec 2026 12:00:00 GMT"])("asks for no particular wait when Retry-After is %p", async (header) => {
    respond = () => new Response("unavailable", { status: 503, headers: header === undefined ? {} : { "retry-after": header } });
    expect(await call()).not.toHaveProperty("retryAfterSeconds");
  });

  test("counts the configured cost when the answer can't be read: it may have been billed (D80)", async () => {
    respond = () => new Response('{"id": "gen-1", "cho', { headers: { "content-type": "application/json" } });
    expect(await call()).toMatchObject({ ok: false, reason: "failed", costDollars: 0.05, isCostEstimated: true });
  });

  test.each(["", "null"])("an answer with the body %p is a failure that counts the configured cost (D80)", async (body) => {
    respond = () => new Response(body, { headers: { "content-type": "application/json" } });
    expect(await call()).toMatchObject({ ok: false, reason: "failed", costDollars: 0.05, isCostEstimated: true });
  });

  test("passes on the answer's reasoning, to be sent back on a later turn", async () => {
    const reasoningDetails = [{ type: "reasoning.text", text: "hide it in /etc", signature: "abc" }];
    respond = () =>
      Response.json({
        id: "gen",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "pwd", reasoning_details: reasoningDetails }, finish_reason: "stop" }],
        usage: { cost: 0.001 },
      });
    expect(await call()).toMatchObject({ ok: true, reasoningDetails });
  });

  test("passes on the token counts the provider reports", async () => {
    respond = () => answer("pwd", "stop", { cost: 0.001, prompt_tokens: 90, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 25 } });
    expect(await call()).toMatchObject({ inputTokens: 90, outputTokens: 40, reasoningTokens: 25 });
  });

  test("an empty answer keeps its token counts, to show what it was spent on", async () => {
    respond = () => answer("", "length", { cost: 0.001, prompt_tokens: 90, completion_tokens: 200 });
    expect(await call()).toMatchObject({ ok: false, outputTokens: 200 });
  });

  test("never retries by itself: the runner does its own retries", async () => {
    respond = () => new Response("unavailable", { status: 503 });
    await call();
    expect(requests).toHaveLength(1);
  });

  test("gives up on a call that takes too long", async () => {
    respond = async () => {
      await Bun.sleep(500);
      return answer("late");
    };
    expect(await call({ timeoutMs: 50 })).toMatchObject({ ok: false, reason: "failed", costDollars: 0.05 });
  });

  test("gives up on an answer that starts and then stalls", async () => {
    respond = () =>
      new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{"id": "gen-1",')) }), {
        headers: { "content-type": "application/json" },
      });
    expect(await call({ timeoutMs: 100 })).toMatchObject({ ok: false, reason: "failed", costDollars: 0.05, isCostEstimated: true });
  }, 3_000);

  test("stops when the Session is stopped", async () => {
    respond = async () => {
      await Bun.sleep(500);
      return answer("late");
    };
    const stop = new AbortController();
    const result = call({ signal: stop.signal });
    await Bun.sleep(50);
    stop.abort();
    expect(await result).toMatchObject({ ok: false, reason: "failed", costDollars: 0.05 });
  });

  test("counts nothing when the connection to the provider fails (D80)", async () => {
    const result = await callModel({
      client: createModelClient({ baseUrl: "http://localhost:1", apiKey: "test", timeoutMs: 5_000 }),
      model: "test-model",
      maxTokens: 10,
      reasoningEffort: "none",
      messages: [],
      signal: new AbortController().signal,
      costDollarsIfUnknown: 0.05,
    });
    expect(result).toMatchObject({ ok: false, costDollars: 0 });
  });
});
