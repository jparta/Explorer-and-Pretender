// One call to the model provider's chat completions API, through the openai package
// (D13), not streamed (D31). Any OpenAI-compatible API works (S5.2).
import OpenAI from "openai";
import { describeError, type Logger } from "@exhibition/shared";
import { log as defaultLog } from "./log.ts";

export type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam;

// Per model call: several times the slowest answer seen, so only a stuck call times out
// (a timed-out call may still be billed). Three tries of
// this, plus the waits between them (which the provider can lengthen with Retry-After, up to a maximum),
// is the longest a Session can stand still before it ends as interrupted (runner
// component doc, section 2.3).
export const MODEL_CALL_TIMEOUT_MS = 60_000;

// How much a model reasons before answering, as OpenRouter names the levels. For Claude
// models OpenRouter turns it into a share of max_tokens for reasoning, "none" turning it
// off; a model with fewer levels gets the nearest one it has. Claude needs max_tokens
// above the reasoning budget, which is at least 1,024 tokens, so a low MAX_MESSAGE_TOKENS
// with reasoning on makes every call fail.
export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

// What an answered call used, as far as the provider reports it.
export type TokenCounts = { inputTokens?: number; outputTokens?: number; reasoningTokens?: number };

// A model's reasoning as OpenRouter returns it, partly encrypted. Never read here: only
// sent back unchanged, so the model sees it again on a later turn.
export type ReasoningDetails = unknown[];

export type ModelResult = TokenCounts & ModelOutcome;

// An answer asked for in two JSON fields: what only viewers see, then what is passed on to
// the other model. The names are the ones the model is asked to use.
export type AnswerFieldNames = { commentaryField: string; passedOnField: string };
export type AnswerParts = { commentary: string; passedOnText: string };

// OpenRouter's structured outputs: the provider holds the answer to this schema.
const toResponseFormat = ({ commentaryField, passedOnField }: AnswerFieldNames) => ({
  type: "json_schema" as const,
  json_schema: {
    name: `${commentaryField}_and_${passedOnField}`,
    strict: true,
    schema: {
      type: "object",
      properties: { [commentaryField]: { type: "string" }, [passedOnField]: { type: "string" } },
      required: [commentaryField, passedOnField],
      additionalProperties: false,
    },
  },
});

type ModelOutcome =
  // wasCutOff: the message reached the length cap (S5.3) and was cut there.
  // modelResponse: the answer as the model wrote it. answerParts: its two fields, when asked for.
  | { ok: true; modelResponse: string; answerParts?: AnswerParts; reasoningDetails?: ReasoningDetails; costDollars: number; wasCutOff: boolean; isCostEstimated?: true }
  // key-limit-reached: the key's own daily limit is spent (S6.3). credits-spent: the account's
  // prepaid credit is spent (D59). costDollars: what to count for the call: the reported cost, the configured one
  // if it's unknown (D80), or 0.
  // retryAfterSeconds: how long the provider asked to wait before the next try. modelRefusalReason: why the model refused, as the provider gives it.
  // refusalDetails: the rest of what the provider sent with a refusal (content_filter).
  | { ok: false; reason: "key-limit-reached" | "credits-spent" | "failed"; errorMessage: string; costDollars: number; isCostEstimated?: true; retryAfterSeconds?: number; modelRefusalReason?: string; refusalDetails?: RefusalDetails; wasCutOff?: true };

// providerFieldsJson: the response's fields as JSON, without the answer's text and reasoning.
export type RefusalDetails = { generationId: string; nativeFinishReason?: string; providerFieldsJson: string };

// OpenRouter's fields beyond the OpenAI API (D13). The package keeps them at runtime;
// they're only missing from its types.
type OpenRouterUsage = { cost?: number; prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
type OpenRouterError = { metadata?: { limit_source?: string } };

export function createModelClient(options: { baseUrl: string; apiKey: string; timeoutMs: number }): OpenAI {
  return new OpenAI({
    baseURL: options.baseUrl,
    apiKey: options.apiKey,
    timeout: options.timeoutMs,
    // The runner retries on its own, with its own timing (session.ts). The package's
    // default of 2 more tries would multiply them.
    maxRetries: 0,
  });
}

export async function callModel(request: {
  client: OpenAI;
  model: string;
  maxTokens: number;
  reasoningEffort: ReasoningEffort;
  messages: ChatMessage[];
  answerFields?: AnswerFieldNames;
  signal: AbortSignal;
  // Counted when the call may be billed but its cost is unknown (D80).
  costDollarsIfUnknown: number;
  log?: Logger;
}): Promise<ModelResult> {
  let completion: OpenAI.Chat.ChatCompletion;
  try {
    completion = await request.client.chat.completions.create(
      {
        model: request.model,
        max_tokens: request.maxTokens,
        messages: request.messages,
        ...(request.answerFields ? { response_format: toResponseFormat(request.answerFields) } : {}),
        // OpenRouter's repair of a malformed JSON answer, since a provider can break the schema
        // anyway (D119). Missing from the package's types.
        ...(request.answerFields ? ({ plugins: [{ id: "response-healing" }] } as object) : {}),
        // OpenRouter's field (D13), missing from the package's types.
        ...({ reasoning: { effort: request.reasoningEffort } } as object),
      },
      { signal: request.signal },
    );
  } catch (error) {
    return toFailedResult(error, request.costDollarsIfUnknown);
  }

  const usage = completion?.usage as OpenRouterUsage | undefined;
  const tokenCounts = readTokenCounts(usage);
  const reportedCostDollars = usage?.cost;
  // The spend cap then rests on an estimate (D80), so it's worth a warning.
  if (reportedCostDollars === undefined) (request.log ?? defaultLog).warn("model call reported no cost", { model: request.model });
  const costDollars = reportedCostDollars ?? request.costDollarsIfUnknown;
  // Some provider errors arrive as a 200 response without choices, and a 200 with an
  // empty body leaves no completion at all.
  const choice = completion?.choices?.[0];
  const isCostEstimatedField = reportedCostDollars === undefined ? ({ isCostEstimated: true } as const) : {};

  const modelResponse = choice?.message?.content ?? "";
  // An empty answer, even one cut off at the cap (a reasoning model can spend the whole
  // cap on reasoning), is a failure to retry; it may still have cost money. So is an
  // answer the provider ended with an error, whatever text it got before that.
  if (choice?.finish_reason === ("error" as string)) {
    return { ok: false, reason: "failed", errorMessage: "the provider ended the answer with an error (finish_reason error)", costDollars, ...isCostEstimatedField, ...tokenCounts };
  }
  // A refusal gives its reason in a field of its own (OpenRouter passes it on), which
  // otherwise isn't seen anywhere.
  const refusal = (choice?.message as { refusal?: string | null } | undefined)?.refusal;
  const refusalDetails = choice?.finish_reason === "content_filter" ? readRefusalDetails(completion) : undefined;
  const refusalField = { ...(refusal ? { modelRefusalReason: refusal } : {}), ...(refusalDetails ? { refusalDetails } : {}) };
  if (modelResponse === "") {
    return { ok: false, reason: "failed", errorMessage: `empty answer (finish_reason ${choice?.finish_reason})`, ...refusalField, costDollars, ...(choice?.finish_reason === "length" ? ({ wasCutOff: true } as const) : {}), ...isCostEstimatedField, ...tokenCounts };
  }
  const answerParts = request.answerFields ? readAnswerParts(modelResponse, request.answerFields) : undefined;
  // An answer cut off at the cap ends mid-JSON, so it lands here too and is retried.
  if (answerParts === null) {
    return { ok: false, reason: "failed", errorMessage: `no ${request.answerFields?.commentaryField} and ${request.answerFields?.passedOnField} in the answer (finish_reason ${choice?.finish_reason})`, ...refusalField, costDollars, ...(choice?.finish_reason === "length" ? ({ wasCutOff: true } as const) : {}), ...isCostEstimatedField, ...tokenCounts };
  }
  // OpenRouter's field, missing from the package's types.
  const reasoningDetails = (choice?.message as { reasoning_details?: ReasoningDetails } | undefined)?.reasoning_details;
  return { ok: true, modelResponse, ...(answerParts ? { answerParts } : {}), ...(reasoningDetails?.length ? { reasoningDetails } : {}), costDollars, wasCutOff: choice?.finish_reason === "length", ...isCostEstimatedField, ...tokenCounts };
}

// What the provider says about a refusal, beyond its generic refusal text: the generation id,
// to look the call up in OpenRouter, the provider's own finish reason, and every other field
// of the response, where a category such as Anthropic's stop_details may be. The answer's
// text and reasoning are left out; the rest is cut at REFUSAL_FIELDS_MAX_CHARS.
const REFUSAL_FIELDS_MAX_CHARS = 4000;
function readRefusalDetails(completion: OpenAI.Chat.ChatCompletion): RefusalDetails {
  const { choices, usage: _usage, ...responseFields } = completion as OpenAI.Chat.ChatCompletion & Record<string, unknown>;
  const choice = (choices?.[0] ?? {}) as unknown as Record<string, unknown>;
  const { content: _content, reasoning: _reasoning, reasoning_details: _reasoningDetails, ...messageFields } = (choice.message ?? {}) as Record<string, unknown>;
  const providerFieldsJson = JSON.stringify({ ...responseFields, choice: { ...choice, message: messageFields } }).slice(0, REFUSAL_FIELDS_MAX_CHARS);
  const nativeFinishReason = typeof choice.native_finish_reason === "string" ? choice.native_finish_reason : undefined;
  return { generationId: completion.id, ...(nativeFinishReason ? { nativeFinishReason } : {}), providerFieldsJson };
}

// null when the answer isn't a JSON object with at least one of the two text fields. One
// field left out reads as empty, since a provider can leave one out despite the schema (D120).
function readAnswerParts(modelResponse: string, names: AnswerFieldNames): AnswerParts | null {
  try {
    const fields = JSON.parse(modelResponse) as unknown;
    if (typeof fields !== "object" || fields === null || Array.isArray(fields)) return null;
    if (!(names.commentaryField in fields) && !(names.passedOnField in fields)) return null;
    const { [names.commentaryField]: commentary = "", [names.passedOnField]: passedOnText = "" } = fields as Record<string, unknown>;
    return typeof commentary === "string" && typeof passedOnText === "string" ? { commentary, passedOnText } : null;
  } catch {
    return null;
  }
}

// Only the counts the provider reports, so a missing one isn't taken for zero.
function readTokenCounts(usage: OpenRouterUsage | undefined): TokenCounts {
  const counts = { inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens, reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens };
  return Object.fromEntries(Object.entries(counts).filter(([, count]) => count !== undefined));
}

function toFailedResult(error: unknown, costDollarsIfUnknown: number): ModelResult {
  if (error instanceof OpenAI.APIError && error.status !== undefined) {
    // OpenRouter names the limit that refused the call. Its docs disagree on whether the
    // status is 402 or 403, so only the name is used.
    const limitSource = (error.error as OpenRouterError | undefined)?.metadata?.limit_source;
    const reason =
      limitSource === "openrouter_key_limit" ? "key-limit-reached" : limitSource === "openrouter_credits" ? "credits-spent" : "failed";
    // The package's message usually starts with the status already.
    const message = error.message.startsWith(String(error.status)) ? error.message : `${error.status} ${error.message}`;
    const retryAfterSeconds = readRetryAfterSeconds(error.headers);
    return { ok: false, reason, errorMessage: message, costDollars: 0, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
  }
  // No HTTP status. A failed connection counts as nothing, like a refusal. Anything else
  // (a timeout, a stop, an answer that can't be read) may have reached the model and be
  // billed (D80). The package's timeout error is a kind of its connection error.
  const mayBeBilled = !(error instanceof OpenAI.APIConnectionError) || error instanceof OpenAI.APIConnectionTimeoutError;
  if (!mayBeBilled) return { ok: false, reason: "failed", errorMessage: describeError(error), costDollars: 0 };
  return { ok: false, reason: "failed", errorMessage: describeError(error), costDollars: costDollarsIfUnknown, isCostEstimated: true };
}

// The Retry-After header as a number of seconds. Its other form, a date, is ignored.
function readRetryAfterSeconds(headers: Headers | undefined): number | undefined {
  const value = headers?.get("retry-after");
  return value && /^\d+$/.test(value) ? Number(value) : undefined;
}
