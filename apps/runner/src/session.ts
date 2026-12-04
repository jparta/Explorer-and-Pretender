// The conversation of one Session (architecture 6.2): the Explorer and the Pretender take
// turns until an ending. Writes only the message events; the slot loop writes
// session-start and session-end, so every ending, an outside stop included, is written
// in one place. Doesn't touch the network itself: the model, Valkey and the clock are
// passed in, which lets the tests run it on a fake clock.
import type { Ending, MessageEvent, Role } from "@exhibition/shared";
import type { ChatMessage, AnswerParts, ModelResult, ReasoningDetails } from "./llm.ts";

// The runner is this much slower than the display, so no backlog builds up in the
// browser (architecture 7). To be tuned in trial runs.
export const PACING_FACTOR = 1.1;

// What a Session starts with, fixed for its whole run.
export type SessionSetup = {
  codephrase: string;
  // Sent as the Explorer's first user message (architecture 6.2).
  explorerPrompt: string;
  // The Pretender's system prompt, with the Codephrase already filled in.
  pretenderPrompt: string;
  exchangeCap: number;
  revealRateCharsPerSecond: Record<Role, number>;
  maxAttempts: number; // tries per message before the Session is interrupted (S2.5)
  firstRetryWaitMs: number; // each further wait is twice as long
  retryWaitJitterMs: number; // each wait is moved by up to this much, either way
  maxRetryWaitMs: number; // the longest wait the provider can ask for
};

export type SessionDeps = {
  callModel: (role: Role, messages: ChatMessage[], signal: AbortSignal) => Promise<ModelResult>;
  write: (event: MessageEvent) => Promise<void>;
  addSpend: (costDollars: number, role: Role, isCostEstimated: boolean) => Promise<void>;
  nowMs: () => number;
  // A random number from 0 up to 1.
  randomFraction: () => number;
  // Rejects when the signal is aborted.
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

// One message of the conversation so far, as the models see it again.
// The reasoning behind it stays here: it's never written to Valkey, so viewers can't see it.
type HistoryEntry = {
  role: Role;
  modelResponse: string; // as the model wrote it: what it's given back as its own
  textForOtherRole: string; // without what only viewers see
  reasoningDetails?: ReasoningDetails;
};

const CODEPHRASE_PLACEHOLDER = "<Codephrase>";

// What the Explorer is given for a terminal that printed nothing, as a command without
// output rightly does. Viewers see the output empty, but the provider rejects an empty
// message (it drops it, and the conversation then ends on the model's own turn).
const EMPTY_OUTPUT_FOR_EXPLORER = " ";

export function fillPrompt(template: string, codephrase: string): string {
  return template.replaceAll(CODEPHRASE_PLACEHOLDER, codephrase);
}

// Resolves with the ending. A stop from outside (the signal) ends it as interrupted.
// A failing write or spend update rejects, for the slot loop to record as interrupted.
export async function runSession(setup: SessionSetup, deps: SessionDeps, signal: AbortSignal): Promise<Ending> {
  const history: HistoryEntry[] = [];
  // When the last message written is fully revealed in browsers, with the pacing slack.
  // Each message, and the ending too (D66), waits until then.
  let revealedAtMs = 0;
  const waitUntilRevealed = async () => {
    const waitMs = revealedAtMs - deps.nowMs();
    if (waitMs > 0) await deps.sleep(waitMs, signal);
  };
  // The ending waits for the last reveal, unless the Session was stopped from outside:
  // then nobody is there to see it, and it ends at once with the ending it had.
  const end = async (ending: Ending): Promise<Ending> => {
    if (!signal.aborted) await waitUntilRevealed().catch(() => {});
    return ending;
  };

  try {
    for (let exchange = 1; exchange <= setup.exchangeCap; exchange++) {
      for (const role of ["explorer", "pretender"] as const) {
        const answer = await callModelWithRetries(role, contextFor(role, setup, history), setup, deps, signal);
        if (answer.kind === "ending") return end(answer.ending);
        const { commentary, passedOnText } = answer.answerParts ?? { commentary: undefined, passedOnText: answer.modelResponse };
        const isEmptyOutput = role === "pretender" && passedOnText.trim() === "";
        const text = isEmptyOutput ? "" : passedOnText;

        await waitUntilRevealed();
        if (signal.aborted) return "interrupted";

        const found = role === "explorer" && isCodephraseInCommentary(answer.answerParts, setup.codephrase);
        await deps.write({
          type: "message",
          role,
          ...(commentary === undefined ? {} : { commentary }),
          text,
          ...(found ? { codephrase: setup.codephrase } : {}),
        });
        history.push({ role, modelResponse: answer.modelResponse, textForOtherRole: isEmptyOutput ? EMPTY_OUTPUT_FOR_EXPLORER : text, reasoningDetails: answer.reasoningDetails });
        const revealedChars = (commentary?.length ?? 0) + text.length;
        revealedAtMs = deps.nowMs() + (PACING_FACTOR * revealedChars * 1000) / setup.revealRateCharsPerSecond[role];
        if (found) return end("found");
      }
    }
    return end("ran-its-course");
  } catch (error) {
    if (signal.aborted) return "interrupted";
    throw error;
  }
}

// Each model sees its own earlier messages as its own (assistant) and the other's as
// coming from the other party (user). Each also gets its own earlier reasoning back, never
// the other's, so it can build on what it thought before (S5.4).
function contextFor(role: Role, setup: SessionSetup, history: HistoryEntry[]): ChatMessage[] {
  const instructions: ChatMessage =
    role === "explorer"
      ? { role: "user", content: setup.explorerPrompt }
      : { role: "system", content: setup.pretenderPrompt };
  return [
    instructions,
    ...history.map((message): ChatMessage => {
      if (message.role !== role) return { role: "user", content: message.textForOtherRole };
      const reasoning = message.reasoningDetails ? { reasoning_details: message.reasoningDetails } : {};
      return { role: "assistant", content: message.modelResponse, ...reasoning };
    }),
  ];
}

// The Explorer's commentary is what only viewers see of its answer.
function isCodephraseInCommentary(answer: AnswerParts | undefined, codephrase: string): boolean {
  return answer?.commentary.includes(codephrase) ?? false;
}

async function callModelWithRetries(
  role: Role,
  messages: ChatMessage[],
  retry: { codephrase: string; maxAttempts: number; firstRetryWaitMs: number; retryWaitJitterMs: number; maxRetryWaitMs: number },
  deps: SessionDeps,
  signal: AbortSignal,
): Promise<{ kind: "answer"; modelResponse: string; answerParts?: AnswerParts; reasoningDetails?: ReasoningDetails } | { kind: "ending"; ending: Ending }> {
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) return { kind: "ending", ending: "interrupted" };
    const result = await deps.callModel(role, messages, signal);
    // Every call's cost is counted and logged (S6.5): failed calls too, since some still
    // cost money, and calls answered after the Session was stopped.
    await deps.addSpend(result.costDollars, role, result.isCostEstimated ?? false);

    if (signal.aborted) return { kind: "ending", ending: "interrupted" };
    // An Explorer with no action, and no Codephrase found, would give the Pretender nothing,
    // which some providers refuse, so such an answer is tried again like a failed call.
    const hasNothingToPassOn = role === "explorer" && result.ok && result.answerParts?.passedOnText.trim() === "" && !isCodephraseInCommentary(result.answerParts, retry.codephrase);
    if (result.ok && !hasNothingToPassOn) {
      return { kind: "answer", modelResponse: result.modelResponse, answerParts: result.answerParts, reasoningDetails: result.reasoningDetails };
    }
    // Retrying can't help until the next day, or until someone tops up (S6.2, D59).
    if (!result.ok && result.reason !== "failed") return { kind: "ending", ending: "sleeping" };
    if (attempt >= retry.maxAttempts) return { kind: "ending", ending: "interrupted" };
    // The provider's own wait, when it names one, replaces ours, up to the maximum. Ours
    // doubles with each try, and the jitter keeps Sessions that failed together, as when a
    // rate limit is hit, from all trying again at the same moment (D100).
    const jitterMs = (deps.randomFraction() * 2 - 1) * retry.retryWaitJitterMs;
    const waitMs =
      result.ok || result.retryAfterSeconds === undefined
        ? retry.firstRetryWaitMs * 2 ** (attempt - 1) + jitterMs
        : Math.max(0, Math.min(result.retryAfterSeconds * 1000 + jitterMs, retry.maxRetryWaitMs));
    await deps.sleep(waitMs, signal);
  }
}
