// Puts the parts of a Session together: a new Codephrase, the prompts, the model calls,
// the stream writes and the spend. The slot loop calls the function this returns to run
// each Session. Tested end to end in runner.test.ts.
import { setTimeout as sleepUnlessAborted } from "node:timers/promises";
import type OpenAI from "openai";
import { type Logger, PretenderKind, type Role, utcDate } from "@exhibition/shared";
import { makeCodephrase, type WordLists } from "./codephrase.ts";
import type { RunnerConfig } from "./config.ts";
import { type AnswerFieldNames, callModel } from "./llm.ts";
import { log as defaultLog } from "./log.ts";
import { fillPrompt, PACING_FACTOR, runSession } from "./session.ts";
import type { RunSession } from "./slots.ts";
import type { ValkeyStore } from "./store.ts";

const MAX_ATTEMPTS = 3; // tries per message before the Session is interrupted (S2.5)
const FIRST_RETRY_WAIT_MS = 2_000; // long enough for a brief provider hiccup to pass, short enough not to show
const RETRY_WAIT_JITTER_MS = 250; // so Sessions that failed together, as on a rate limit, don't all retry at once
const MAX_RETRY_WAIT_MS = 60_000; // so a long Retry-After can't freeze a watched slot

// The two fields each role answers in; the prompts name them too.
const ANSWER_FIELDS: Record<Role, AnswerFieldNames> = {
  explorer: { commentaryField: "commentary", passedOnField: "action" },
  pretender: { commentaryField: "commentary", passedOnField: "output" },
};

const promptsDir = new URL("../prompts/", import.meta.url);

// The Explorer's prompt and each kind of Pretender's, with <Codephrase> where the
// Codephrase goes (architecture 12).
export type Prompts = { explorer: string } & Record<PretenderKind, string>;

export async function loadPrompts(dir: URL = promptsDir): Promise<Prompts> {
  const readPrompt = (name: string) => Bun.file(new URL(`${name}.md`, dir)).text();
  const kindPrompts = await Promise.all(PretenderKind.options.map(async (kind) => [kind, await readPrompt(kind)]));
  return { explorer: await readPrompt("explorer"), ...(Object.fromEntries(kindPrompts) as Record<PretenderKind, string>) };
}

export function makeRunSession(options: {
  config: RunnerConfig;
  modelClient: OpenAI;
  store: ValkeyStore;
  prompts: Prompts;
  words: WordLists;
  log?: Logger;
}): RunSession {
  const { config, modelClient, store, prompts, words } = options;
  const log = options.log ?? defaultLog;

  return (slotIndex, sessionId, signal) => {
    const codephrase = makeCodephrase(words);
    // Logged for debugging, such as checking why a Session did or didn't end as found.
    log.info("Codephrase chosen", { slot: slotIndex, sessionId, codephrase });
    // For the trial-run report: pauses are worked out from the run's own pacing.
    log.info("Session pacing", { slot: slotIndex, sessionId, pacingFactor: PACING_FACTOR, revealRateCharsPerSecond: config.sharedSettings.revealRateCharsPerSecond });
    return runSession(
      {
        codephrase,
        explorerPrompt: prompts.explorer,
        pretenderPrompt: fillPrompt(prompts.terminal, codephrase),
        exchangeCap: config.exchangeCap,
        revealRateCharsPerSecond: config.sharedSettings.revealRateCharsPerSecond,
        maxAttempts: MAX_ATTEMPTS,
        firstRetryWaitMs: FIRST_RETRY_WAIT_MS,
        retryWaitJitterMs: RETRY_WAIT_JITTER_MS,
        maxRetryWaitMs: MAX_RETRY_WAIT_MS,
      },
      {
        callModel: async (role, messages, signal) => {
          const startedAtMs = Date.now();
          const result = await callModel({
            client: modelClient,
            model: config.model[role],
            maxTokens: config.maxMessageTokens,
            reasoningEffort: config.reasoningEffort[role],
            messages,
            answerFields: ANSWER_FIELDS[role],
            signal,
            costDollarsIfUnknown: config.p95CostDollars.terminal[role],
          });
          if (!result.ok && !signal.aborted) {
            log.warn("model call failed", {
              slot: slotIndex,
              sessionId,
              role,
              reason: result.reason,
              error: result.errorMessage,
              ...(result.modelRefusalReason === undefined ? {} : { modelRefusalReason: result.modelRefusalReason }),
              ...(result.refusalDetails === undefined ? {} : { refusalDetails: result.refusalDetails }),
              ...(result.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: result.retryAfterSeconds }),
            });
          }
          if (result.ok && result.wasCutOff) log.info("message cut off at the length cap", { slot: slotIndex, sessionId, role });
          // Everything the trial-run report needs about one call, on one line.
          const { inputTokens, outputTokens, reasoningTokens, costDollars, isCostEstimated = false } = result;
          log.info("model call finished", {
            slot: slotIndex,
            sessionId,
            role,
            model: config.model[role],
            outcome: result.ok ? "ok" : result.reason,
            wasCutOff: result.wasCutOff ?? false,
            durationMs: Date.now() - startedAtMs,
            answerChars: result.ok ? result.modelResponse.length : 0,
            inputTokens,
            outputTokens,
            reasoningTokens,
            costDollars,
            isCostEstimated,
            ...(config.isMessageTextLogged && result.ok ? { messageText: result.modelResponse } : {}),
          });
          return result;
        },
        write: (event) => store.writeEvent(sessionId, event),
        // Each call's cost and the day's total go to the logs (S6.5).
        addSpend: async (costDollars, role, isCostEstimated) => {
          const spendTodayDollars = await store.addSpend(utcDate(), costDollars);
          log.info("call cost", { slot: slotIndex, sessionId, role, costDollars, isCostEstimated, spendTodayDollars });
        },
        nowMs: Date.now,
        randomFraction: Math.random,
        sleep: abortableSleep,
      },
      signal,
    );
  };
}

// A sleep that a stopped Session cuts short: it rejects as soon as the signal is aborted.
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return sleepUnlessAborted(ms, undefined, { signal });
}
