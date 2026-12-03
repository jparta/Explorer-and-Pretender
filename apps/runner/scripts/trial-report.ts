// Figures from the trial runs, read from the runner's log (docs/phase-1/trial-runs.md):
//   bun run trial:report <log file>...
import type { Role } from "@exhibition/shared";

type LogLine = {
  time: string;
  msg: string;
  sessionId?: string;
  role?: Role;
  outcome?: string;
  wasCutOff?: boolean;
  durationMs?: number;
  answerChars?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  costDollars?: number;
  isCostEstimated?: boolean;
  ending?: string;
  pacingFactor?: number;
  revealRateCharsPerSecond?: Record<Role, number>;
};

export type Spread = { count: number; median: number; p95: number; max: number };

// The nearest-rank percentile: always one of the measured values.
function spreadOf(values: number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (share: number) => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
  return { count: sorted.length, median: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) ?? 0 };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const withoutUndefined = (values: (number | undefined)[]) => values.filter((value) => value !== undefined);

function parseLines(lines: string[]): LogLine[] {
  return lines.flatMap((line) => {
    if (!line.startsWith("{")) return [];
    try {
      return [JSON.parse(line) as LogLine];
    } catch {
      return []; // a line cut short, such as the last one of a copied log
    }
  });
}

const nonZeroCostsDollars = (calls: LogLine[]) => withoutUndefined(calls.map((call) => call.costDollars)).filter((costDollars) => costDollars > 0);

function summariseRoleCalls(calls: LogLine[]) {
  const answeredCalls = calls.filter((call) => call.outcome === "ok");
  const callsReportingReasoningTokens = calls.filter((call) => call.reasoningTokens !== undefined);
  const outputTokens = sum(withoutUndefined(callsReportingReasoningTokens.map((call) => call.outputTokens)));
  return {
    calls: calls.length,
    failedCalls: calls.length - answeredCalls.length,
    cutOffCalls: calls.filter((call) => call.wasCutOff).length,
    // D80's configured costs are set from reportedOnly (trial runs doc).
    costDollars: {
      reportedOnly: spreadOf(nonZeroCostsDollars(calls.filter((call) => !call.isCostEstimated))),
      withEstimates: spreadOf(nonZeroCostsDollars(calls)),
    },
    callSeconds: spreadOf(withoutUndefined(answeredCalls.map((call) => call.durationMs)).map((ms) => ms / 1000)),
    answerChars: spreadOf(withoutUndefined(answeredCalls.map((call) => call.answerChars))),
    inputTokens: spreadOf(withoutUndefined(calls.map((call) => call.inputTokens))),
    outputTokens: spreadOf(withoutUndefined(calls.map((call) => call.outputTokens))),
    reasoningShareOfOutput: outputTokens === 0 ? 0 : sum(withoutUndefined(callsReportingReasoningTokens.map((call) => call.reasoningTokens))) / outputTokens,
  };
}

export function makeTrialReport(lines: string[]) {
  const logLines = parseLines(lines);
  const calls = logLines.filter((line) => line.msg === "model call finished");

  const logLinesBySessionId = new Map<string, LogLine[]>();
  for (const line of logLines) {
    if (line.sessionId) logLinesBySessionId.set(line.sessionId, [...(logLinesBySessionId.get(line.sessionId) ?? []), line]);
  }

  // A viewer sees a pause when the next call takes longer than revealing the message
  // before it (architecture 7). Failed tries and their waits aren't counted.
  const pausesSeconds: number[] = [];
  const endings: Record<string, number> = {};
  const messagesPerSession: number[] = [];
  const messageCountsByEnding: Record<string, number[]> = {};
  const sessionCostsDollars: { reportedOnly: number; withEstimates: number }[] = [];
  let endedSessionsSeconds = 0;
  for (const sessionLines of logLinesBySessionId.values()) {
    const answeredCalls = sessionLines.filter((line) => line.msg === "model call finished" && line.outcome === "ok");
    const pacingLine = sessionLines.find((line) => line.msg === "Session pacing");
    for (const [index, call] of answeredCalls.entries()) {
      const previous = answeredCalls[index - 1];
      if (!previous?.role || !pacingLine?.pacingFactor || !pacingLine.revealRateCharsPerSecond) continue;
      const revealSeconds = (pacingLine.pacingFactor * (previous.answerChars ?? 0)) / pacingLine.revealRateCharsPerSecond[previous.role];
      pausesSeconds.push(Math.max(0, Math.round(((call.durationMs ?? 0) / 1000 - revealSeconds) * 1000) / 1000));
    }
    const start = sessionLines.find((line) => line.msg === "Session started");
    const end = sessionLines.find((line) => line.msg === "Session ended");
    // A Session that hasn't ended, or whose start isn't in the log, isn't whole.
    if (!start || !end?.ending) continue;
    const callsOfSession = sessionLines.filter((line) => line.msg === "model call finished");
    endings[end.ending] = (endings[end.ending] ?? 0) + 1;
    messagesPerSession.push(answeredCalls.length);
    sessionCostsDollars.push({
      reportedOnly: sum(nonZeroCostsDollars(callsOfSession.filter((call) => !call.isCostEstimated))),
      withEstimates: sum(nonZeroCostsDollars(callsOfSession)),
    });
    messageCountsByEnding[end.ending] = [...(messageCountsByEnding[end.ending] ?? []), answeredCalls.length];
    endedSessionsSeconds += (Date.parse(end.time) - Date.parse(start.time)) / 1000;
  }

  const reportedOnlyCostsDollars = sessionCostsDollars.map((cost) => cost.reportedOnly);
  const costsWithEstimatesDollars = sessionCostsDollars.map((cost) => cost.withEstimates);
  // One slot running without a break; intermissions would lower it.
  const dollarsPerRunningHourOf = (costsDollars: number[]) => (endedSessionsSeconds === 0 ? 0 : (sum(costsDollars) / endedSessionsSeconds) * 3600);

  return {
    roles: {
      explorer: summariseRoleCalls(calls.filter((call) => call.role === "explorer")),
      pretender: summariseRoleCalls(calls.filter((call) => call.role === "pretender")),
    },
    pauseSeconds: spreadOf(pausesSeconds),
    messagesWithAPause: pausesSeconds.filter((pauseSeconds) => pauseSeconds > 0).length,
    endings,
    messagesPerSession: spreadOf(messagesPerSession),
    messagesPerSessionByEnding: Object.fromEntries(Object.entries(messageCountsByEnding).map(([ending, counts]) => [ending, spreadOf(counts)])),
    costDollarsPerSession: { reportedOnly: spreadOf(reportedOnlyCostsDollars), withEstimates: spreadOf(costsWithEstimatesDollars) },
    dollarsPerRunningHour: { reportedOnly: dollarsPerRunningHourOf(reportedOnlyCostsDollars), withEstimates: dollarsPerRunningHourOf(costsWithEstimatesDollars) },
  };
}

if (import.meta.main) {
  const paths = Bun.argv.slice(2);
  if (paths.length === 0) {
    console.error("usage: bun run trial:report <log file>...");
    process.exit(1);
  }
  const lines = (await Promise.all(paths.map((path) => Bun.file(path).text()))).flatMap((text) => text.split(/\r?\n/));
  console.log(JSON.stringify(makeTrialReport(lines), null, 2));
}
