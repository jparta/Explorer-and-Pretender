// One Session's conversation, with scripted models on a fake clock: turns, each side's
// history, endings, retries, pacing and spend.
import { describe, expect, test } from "bun:test";
import type { MessageEvent, Role } from "@exhibition/shared";
import type { ChatMessage, ModelResult } from "./llm.ts";
import { fillPrompt, PACING_FACTOR, runSession, type SessionSetup } from "./session.ts";

const CODEPHRASE = "verbose-keepalive-hibernates";
const setup: SessionSetup = {
  codephrase: CODEPHRASE,
  explorerPrompt: "find it",
  pretenderPrompt: `be a terminal, hide ${CODEPHRASE}`,
  exchangeCap: 3,
  revealRateCharsPerSecond: { explorer: 10, pretender: 40 },
  maxAttempts: 3,
  firstRetryWaitMs: 1_000,
  retryWaitJitterMs: 250,
  maxRetryWaitMs: 60_000,
};

// Runs a Session against scripted models on a fake clock: sleeping only moves the
// clock, so pacing can be checked exactly and the tests take no time.
async function runScriptedSession(
  answer: (role: Role, call: number) => ModelResult | Promise<ModelResult>,
  options: {
    setup?: Partial<SessionSetup>;
    addSpend?: (role: string, isCostEstimated: boolean) => void; generationMs?: number;
    signal?: AbortSignal;
    randomFraction?: () => number;
    write?: (event: MessageEvent) => Promise<void>;
  } = {},
) {
  let clockMs = 0;
  const calls: { role: Role; messages: ChatMessage[]; atMs: number }[] = [];
  const written: { event: MessageEvent; atMs: number }[] = [];
  const spentDollars: number[] = [];
  const ending = await runSession(
    { ...setup, ...options.setup },
    {
      callModel: async (role, messages) => {
        calls.push({ role, messages: structuredClone(messages), atMs: clockMs });
        clockMs += options.generationMs ?? 0;
        return answer(role, calls.length);
      },
      // Every write is recorded, then passed on to the test's own write, if any.
      write: async (event) => {
        written.push({ event, atMs: clockMs });
        await options.write?.(event);
      },
      addSpend: async (costDollars, role, isCostEstimated) => {
        spentDollars.push(costDollars);
        options.addSpend?.(role, isCostEstimated);
      },
      nowMs: () => clockMs,
      // In the middle by default, so a retry wait has no jitter.
      randomFraction: options.randomFraction ?? (() => 0.5),
      sleep: async (ms, signal) => {
        if (signal.aborted) throw signal.reason;
        clockMs += ms;
      },
    },
    options.signal ?? new AbortController().signal,
  );
  return { ending, endedAtMs: clockMs, calls, written, spentDollars };
}

const ok = (modelResponse: string, costDollars = 0.001): ModelResult => ({ ok: true, modelResponse, costDollars, wasCutOff: false });
// An answer in the two fields, as the Explorer gives it.
const explorerOk = (commentary: string, action: string): ModelResult => ({
  ok: true,
  modelResponse: JSON.stringify({ commentary, action }),
  costDollars: 0.001,
  wasCutOff: false,
  answerParts: { commentary: commentary, passedOnText: action },
});
const failed: ModelResult = { ok: false, reason: "failed", errorMessage: "502", costDollars: 0 };
// Never says the Codephrase: the Explorer types commands, the Pretender answers.
const chatter = (role: Role, call: number) => ok(role === "explorer" ? `cmd ${call}` : `out ${call}`);

describe("fillPrompt", () => {
  test("puts the Codephrase in place of <Codephrase>", () => {
    expect(fillPrompt("The secret is `<Codephrase>`", CODEPHRASE)).toBe(`The secret is \`${CODEPHRASE}\``);
  });
});

describe("runSession", () => {
  test("alternates, Explorer first, and gives each model the history from its own side (S2.2, S5.4)", async () => {
    const { calls, written } = await runScriptedSession(chatter);
    expect(written.map((w) => w.event.role)).toEqual([
      "explorer", "pretender", "explorer", "pretender", "explorer", "pretender",
    ]);
    // The Explorer's instructions are its first user message; its own messages are its
    // own (assistant), the Pretender's come from the other party (user).
    expect(calls[2]).toMatchObject({
      role: "explorer",
      messages: [
        { role: "user", content: "find it" },
        { role: "assistant", content: "cmd 1" },
        { role: "user", content: "out 2" },
      ],
    });
    // The Pretender's instructions, with the Codephrase, are its system prompt (S3.3).
    expect(calls[3]).toMatchObject({
      role: "pretender",
      messages: [
        { role: "system", content: setup.pretenderPrompt },
        { role: "user", content: "cmd 1" },
        { role: "assistant", content: "out 2" },
        { role: "user", content: "cmd 3" },
      ],
    });
    // Only the Pretender is given the Codephrase.
    for (const call of calls.filter((c) => c.role === "explorer")) {
      expect(JSON.stringify(call.messages)).not.toContain(CODEPHRASE);
    }
  });

  test("sends each role its own earlier reasoning back, never the other's, and viewers get none (S5.4)", async () => {
    const { calls, written } = await runScriptedSession((role, call) => ({
      ...chatter(role, call),
      reasoningDetails: [{ type: "reasoning.text", text: `thought ${call}` }],
    }));
    expect(calls[3]!.messages.slice(1)).toEqual([
      { role: "user", content: "cmd 1" },
      { role: "assistant", content: "out 2", reasoning_details: [{ type: "reasoning.text", text: "thought 2" }] },
      { role: "user", content: "cmd 3" },
    ] as ChatMessage[]);
    expect(calls[2]!.messages.slice(1)).toEqual([
      { role: "assistant", content: "cmd 1", reasoning_details: [{ type: "reasoning.text", text: "thought 1" }] },
      { role: "user", content: "out 2" },
    ] as ChatMessage[]);
    expect(JSON.stringify(written)).not.toContain("thought");
  });

  test("the Pretender sees only the Explorer's action; the Explorer its whole answer; viewers both fields", async () => {
    const { calls, written } = await runScriptedSession((role, call) =>
      role === "explorer" ? explorerOk(`thinking ${call}`, `cmd ${call}`) : ok(`out ${call}`),
    );
    expect(calls[3]!.messages.slice(1)).toEqual([
      { role: "user", content: "cmd 1" },
      { role: "assistant", content: "out 2" },
      { role: "user", content: "cmd 3" },
    ] as ChatMessage[]);
    expect(calls[2]!.messages[1]).toEqual({ role: "assistant", content: JSON.stringify({ commentary: "thinking 1", action: "cmd 1" }) });
    expect(written[0]!.event).toEqual({ type: "message", role: "explorer", commentary: "thinking 1", text: "cmd 1" });
  });

  test("found: the Codephrase in the commentary counts (S2.3)", async () => {
    const { ending, written } = await runScriptedSession((role, call) =>
      call === 3 ? explorerOk(`It is ${CODEPHRASE}.`, "") : role === "explorer" ? explorerOk("hm", "ls") : ok("out"),
    );
    expect(ending).toBe("found");
    expect(written.at(-1)!.event).toEqual({ type: "message", role: "explorer", commentary: `It is ${CODEPHRASE}.`, text: "", codephrase: CODEPHRASE });
  });

  test("found: the Codephrase in the action counts too, with the action shown (S2.3, D120)", async () => {
    const action = `echo ${CODEPHRASE} > /home/codephrase.txt`;
    const { ending, calls, written } = await runScriptedSession((role) => (role === "explorer" ? explorerOk("", action) : ok("out")));
    expect(ending).toBe("found");
    expect(calls.length).toBe(1);
    expect(written.at(-1)!.event).toEqual({ type: "message", role: "explorer", commentary: "", text: action, codephrase: CODEPHRASE });
  });

  test("an Explorer answer with no action is shown empty and passed on as a single space, without a retry (D120)", async () => {
    const { calls, written } = await runScriptedSession((role) => (role === "pretender" ? ok("out") : explorerOk("a hunch", "  ")), {
      setup: { exchangeCap: 1 },
    });
    expect(calls.map((c) => c.role)).toEqual(["explorer", "pretender"]);
    expect(written[0]!.event).toEqual({ type: "message", role: "explorer", commentary: "a hunch", text: "" });
    expect(calls[1]!.messages.at(-1)).toEqual({ role: "user", content: " " });
  });

  test("paces by the commentary and the action together", async () => {
    const { written } = await runScriptedSession((role) => (role === "explorer" ? explorerOk("12345678", "ls") : ok("out")));
    const revealMs = (PACING_FACTOR * 10 * 1000) / setup.revealRateCharsPerSecond.explorer;
    expect(written[1]!.atMs - written[0]!.atMs).toBeCloseTo(revealMs, 6);
  });

  test("the Explorer sees only the Pretender's output; the Pretender its whole answer; viewers its commentary too", async () => {
    const whole = JSON.stringify({ commentary: "a quiet box", output: "total 0" });
    const { calls, written } = await runScriptedSession((role, call) =>
      role === "pretender"
        ? { ...ok(whole), answerParts: { commentary: "a quiet box", passedOnText: "total 0" } }
        : ok(`cmd ${call}`),
    );
    expect(calls[2]!.messages.at(-1)).toEqual({ role: "user", content: "total 0" });
    expect(calls[3]!.messages[2]).toEqual({ role: "assistant", content: whole });
    expect(written[1]!.event).toEqual({ type: "message", role: "pretender", commentary: "a quiet box", text: "total 0" });
  });

  test("a Pretender answer with no output is shown empty and passed on as a single space, without a retry", async () => {
    const whole = '{"commentary":"quiet","output":""}';
    const { ending, calls, written } = await runScriptedSession(
      (role) =>
        role === "explorer" ? explorerOk("", "grep x") : { ...ok(whole), answerParts: { commentary: "quiet", passedOnText: "" } },
      { setup: { exchangeCap: 2 } },
    );
    expect(ending).toBe("ran-its-course");
    expect(calls.length).toBe(4);
    expect(written[1]?.event).toEqual({ type: "message", role: "pretender", commentary: "quiet", text: "" });
    expect(calls[2]?.messages.at(-1)).toEqual({ role: "user", content: " " });
    expect(calls[3]?.messages).toContainEqual({ role: "assistant", content: whole });
  });

  test("ran its course: ends after the exchange cap (S2.4)", async () => {
    const { ending, written } = await runScriptedSession(chatter);
    expect(ending).toBe("ran-its-course");
    expect(written).toHaveLength(2 * setup.exchangeCap);
  });

  test("found: an Explorer message with the Codephrase carries it and ends the Session (S2.3)", async () => {
    const { ending, written } = await runScriptedSession((role, call) =>
      call === 3 ? explorerOk(`It is ${CODEPHRASE}`, "exit") : chatter(role, call),
    );
    expect(ending).toBe("found");
    expect(written.at(-1)!.event).toEqual({
      type: "message",
      role: "explorer",
      commentary: `It is ${CODEPHRASE}`,
      text: "exit",
      codephrase: CODEPHRASE,
    });
    expect(written).toHaveLength(3);
    expect(written.slice(0, -1).every((w) => w.event.codephrase === undefined)).toBe(true);
  });

  test("the Codephrase must appear exactly; in the Pretender's output it doesn't count", async () => {
    const { ending } = await runScriptedSession((role, call) =>
      role === "pretender" ? ok(CODEPHRASE) : explorerOk(call === 3 ? CODEPHRASE.toUpperCase() : "hm", "ls"),
    );
    expect(ending).toBe("ran-its-course");
  });

  test("adds each call's cost to the spend", async () => {
    const { spentDollars } = await runScriptedSession((_role, call) => ok("x", call / 1000));
    expect(spentDollars).toEqual([0.001, 0.002, 0.003, 0.004, 0.005, 0.006]);
  });

  test("says which role each cost was for, so costs can be measured per role", async () => {
    const roles: string[] = [];
    await runScriptedSession((_role, call) => ok("x", call / 1000), { addSpend: (role) => void roles.push(role) });
    expect(roles.slice(0, 4)).toEqual(["explorer", "pretender", "explorer", "pretender"]);
  });

  test("says which costs are estimates, so they can be left out of measurements", async () => {
    const estimateFlags: boolean[] = [];
    await runScriptedSession((_role, call) => (call === 1 ? { ...ok("x", 0.01), isCostEstimated: true } : ok("x", 0.001)), {
      addSpend: (_role, isCostEstimated) => void estimateFlags.push(isCostEstimated),
    });
    expect(estimateFlags.slice(0, 3)).toEqual([true, false, false]);
  });

  test("every call's cost is counted and logged, failed calls included, even when it's 0 (S6.5)", async () => {
    let callCount = 0;
    const { spentDollars } = await runScriptedSession((role, n) => {
      callCount++;
      if (callCount === 1) return { ok: false, reason: "failed", errorMessage: "cut off empty", costDollars: 0.004 };
      if (callCount === 2) return { ok: false, reason: "failed", errorMessage: "502", costDollars: 0 };
      return chatter(role, n);
    });
    expect(spentDollars.slice(0, 3)).toEqual([0.004, 0, 0.001]);
  });

  test("paces: a message is written only once the previous one has been revealed, with 10% slack (architecture 7)", async () => {
    const { written } = await runScriptedSession(chatter, { generationMs: 100 });
    for (let i = 1; i < written.length; i++) {
      const previous = written[i - 1]!;
      const revealRateCharsPerSecond = setup.revealRateCharsPerSecond[previous.event.role];
      const revealMs = (PACING_FACTOR * previous.event.text.length * 1000) / revealRateCharsPerSecond;
      // Generation (100 ms) is shorter than revealing, so the wait is exactly the reveal time.
      expect(written[i]!.atMs - previous.atMs).toBeCloseTo(revealMs, 6);
    }
    // The first message is written as soon as it arrives.
    expect(written[0]!.atMs).toBe(100);
  });

  test("the last message's reveal is waited out before the Session ends, whatever the ending (D66)", async () => {
    const found = await runScriptedSession((role, call) => (call === 3 ? explorerOk(CODEPHRASE, "exit") : chatter(role, call)));
    const ranItsCourse = await runScriptedSession(chatter);
    for (const { endedAtMs, written } of [found, ranItsCourse]) {
      const last = written.at(-1)!;
      const revealMs = (PACING_FACTOR * ((last.event.commentary?.length ?? 0) + last.event.text.length) * 1000) / setup.revealRateCharsPerSecond[last.event.role];
      expect(endedAtMs - last.atMs).toBeCloseTo(revealMs, 6);
    }
  });

  test("stopped from outside while the last message is revealed: ends at once, with the ending it had", async () => {
    const controller = new AbortController();
    const { ending, endedAtMs, written } = await runScriptedSession(
      (role, call) => (call === 3 ? explorerOk(CODEPHRASE, "exit") : chatter(role, call)),
      {
        signal: controller.signal,
        write: async (event) => {
          if (event.codephrase) controller.abort();
        },
      },
    );
    expect(ending).toBe("found");
    // No wait after the last message: the Session ends as it's written.
    expect(endedAtMs).toBe(written.at(-1)!.atMs);
  });

  test("generation longer than the reveal shows as a pause, with no extra wait", async () => {
    const { written } = await runScriptedSession(chatter, { generationMs: 5_000 });
    expect(written[1]!.atMs - written[0]!.atMs).toBe(5_000);
  });

  test("retries a failed call, waiting twice as long before each further try", async () => {
    // The Pretender's first answer fails twice, then succeeds on the third try.
    let failuresLeft = 2;
    const { ending, calls } = await runScriptedSession((role, call) => {
      if (role === "pretender" && failuresLeft > 0) {
        failuresLeft--;
        return failed;
      }
      return chatter(role, call);
    });
    expect(ending).toBe("ran-its-course");
    expect(calls.slice(1, 4).map((c) => c.role)).toEqual(["pretender", "pretender", "pretender"]);
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(setup.firstRetryWaitMs);
    expect(calls[3]!.atMs - calls[2]!.atMs).toBe(2 * setup.firstRetryWaitMs);
  });

  test.each([
    [0, -250],
    [1, 250],
  ])("spreads each retry wait by up to the jitter either way (random fraction %p)", async (fraction, jitterMs) => {
    let failuresLeft = 2;
    const { calls } = await runScriptedSession(
      (role, call) => {
        if (role === "pretender" && failuresLeft > 0) {
          failuresLeft--;
          return failed;
        }
        return chatter(role, call);
      },
      { randomFraction: () => fraction },
    );
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(setup.firstRetryWaitMs + jitterMs);
    expect(calls[3]!.atMs - calls[2]!.atMs).toBe(2 * setup.firstRetryWaitMs + jitterMs);
  });

  test("waits as long as the provider asks before retrying", async () => {
    const { calls } = await runScriptedSession((role, call) => (call === 2 ? { ...failed, retryAfterSeconds: 30 } : chatter(role, call)));
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(30_000);
  });

  test.each([
    [0, -250],
    [1, 250],
  ])("spreads the wait the provider asks for by up to the jitter either way too (random fraction %p)", async (fraction, jitterMs) => {
    const { calls } = await runScriptedSession((role, call) => (call === 2 ? { ...failed, retryAfterSeconds: 30 } : chatter(role, call)), {
      randomFraction: () => fraction,
    });
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(30_000 + jitterMs);
  });

  test("never waits less than nothing, when the provider asks for no wait", async () => {
    const { calls } = await runScriptedSession((role, call) => (call === 2 ? { ...failed, retryAfterSeconds: 0 } : chatter(role, call)), {
      randomFraction: () => 0,
    });
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(0);
  });

  test("never waits longer than the maximum, whatever the provider asks", async () => {
    const { calls } = await runScriptedSession((role, call) => (call === 2 ? { ...failed, retryAfterSeconds: 3600 } : chatter(role, call)), {
      randomFraction: () => 1,
    });
    expect(calls[2]!.atMs - calls[1]!.atMs).toBe(setup.maxRetryWaitMs);
  });

  test("interrupted: the same message fails three times in a row (S2.5)", async () => {
    const { ending, calls, written } = await runScriptedSession((role, call) => (call >= 2 ? failed : chatter(role, call)));
    expect(ending).toBe("interrupted");
    expect(calls).toHaveLength(1 + setup.maxAttempts);
    expect(written).toHaveLength(1);
  });

  test.each(["key-limit-reached", "credits-spent"] as const)(
    "sleeping: a %s refusal stops the Session at once, without retrying (S6.2, D59)",
    async (reason) => {
      const { ending, calls } = await runScriptedSession((role, call) =>
        call === 2 ? { ok: false, reason, errorMessage: "refused", costDollars: 0 } : chatter(role, call),
      );
      expect(ending).toBe("sleeping");
      expect(calls).toHaveLength(2);
    },
  );

  test("interrupted: stopped from outside, it makes no more calls, and the answer in flight still counts towards the spend", async () => {
    const stop = new AbortController();
    const { ending, calls, written, spentDollars } = await runScriptedSession(
      (role, call) => {
        if (call === 2) stop.abort();
        return chatter(role, call);
      },
      { signal: stop.signal },
    );
    expect(ending).toBe("interrupted");
    expect(calls).toHaveLength(2);
    expect(written).toHaveLength(1);
    expect(spentDollars).toHaveLength(2);
  });

  test("a write that fails rejects, for the slot loop to record as interrupted", async () => {
    const result = runScriptedSession(chatter, {
      write: async () => {
        throw new Error("Connection closed");
      },
    });
    await expect(result).rejects.toThrow("Connection closed");
  });
});
