// The trial-run report, from the runner's log lines to its figures.
import { describe, expect, test } from "bun:test";
import { makeTrialReport } from "./trial-report.ts";

const isoTimeAfterSeconds = (seconds: number) => new Date(Date.UTC(2026, 11, 3, 10, 0, seconds)).toISOString();
const line = (seconds: number, msg: string, fields: object) => JSON.stringify({ time: isoTimeAfterSeconds(seconds), msg, ...fields });
const callLine = (role: "explorer" | "pretender", fields: object = {}) =>
  line(1, "model call finished", { sessionId: "a", role, outcome: "ok", wasCutOff: false, durationMs: 1_000, answerChars: 20, outputTokens: 40, reasoningTokens: 10, costDollars: 0.001, isCostEstimated: false, ...fields });

const pacingLine = line(0, "Session pacing", { sessionId: "a", pacingFactor: 1.1, revealRateCharsPerSecond: { explorer: 10, pretender: 100 } });

describe("makeTrialReport", () => {
  test("95th-percentile cost per role leaves out estimated and zero costs", () => {
    const lines = Array.from({ length: 20 }, (_, i) => callLine("explorer", { costDollars: (i + 1) / 1000 }));
    lines.push(callLine("explorer", { costDollars: 5, isCostEstimated: true }), callLine("explorer", { outcome: "failed", costDollars: 0 }));
    const { explorer } = makeTrialReport(lines).roles;
    expect(explorer.costDollars.reportedOnly).toMatchObject({ count: 20, p95: 0.019, max: 0.02 });
    expect(explorer.costDollars.withEstimates).toMatchObject({ count: 21, max: 5 });
    expect(explorer.calls).toBe(22);
  });

  test("counts failures, cut-off answers and reasoning's share of the output", () => {
    const { explorer } = makeTrialReport(
      [callLine("explorer"), callLine("explorer", { wasCutOff: true }), callLine("explorer", { outcome: "failed", outputTokens: 40, reasoningTokens: 40, answerChars: 0 })],
    ).roles;
    expect(explorer.failedCalls).toBe(1);
    expect(explorer.cutOffCalls).toBe(1);
    expect(explorer.reasoningShareOfOutput).toBeCloseTo(60 / 120);
  });

  test("a pause shows when generating takes longer than the other side's reveal", () => {
    // The Explorer's 20 characters at 10 per second take 2.2 s with the 10 % slack.
    const calls = [callLine("explorer"), callLine("pretender", { durationMs: 5_000 }), callLine("explorer", { durationMs: 100 })];
    // Without the run's own pacing in the log, no pause can be worked out.
    expect(makeTrialReport(calls).pauseSeconds.count).toBe(0);
    const report = makeTrialReport([pacingLine, ...calls]);
    expect(report.pauseSeconds).toMatchObject({ count: 2, max: 2.8 });
    expect(report.messagesWithAPause).toBe(1);
  });

  test("gives the endings, messages and cost per Session, and what a running hour costs", () => {
    const report = makeTrialReport(
      [
        line(0, "Session started", { sessionId: "a" }),
        callLine("explorer", { costDollars: 0.01 }),
        callLine("pretender", { costDollars: 0.02 }),
        line(36, "Session ended", { sessionId: "a", ending: "found" }),
        line(36, "Session started", { sessionId: "unfinished" }),
      ],
    );
    expect(report.endings).toEqual({ found: 1 });
    expect(report.messagesPerSession).toMatchObject({ count: 1, max: 2 });
    expect(report.costDollarsPerSession.reportedOnly.max).toBeCloseTo(0.03);
    expect(report.dollarsPerRunningHour.reportedOnly).toBeCloseTo(3);
  });

  test("gives messages per Session by ending, and costs with and without estimates", () => {
    const report = makeTrialReport(
      [
        line(0, "Session started", { sessionId: "a" }),
        callLine("explorer"),
        callLine("pretender", { outcome: "failed", costDollars: 0.01, isCostEstimated: true }),
        line(36, "Session ended", { sessionId: "a", ending: "interrupted" }),
      ],
    );
    expect(report.messagesPerSessionByEnding.interrupted).toMatchObject({ count: 1, max: 1 });
    expect(report.costDollarsPerSession.reportedOnly.max).toBeCloseTo(0.001);
    expect(report.costDollarsPerSession.withEstimates.max).toBeCloseTo(0.011);
    expect(report.dollarsPerRunningHour.reportedOnly).toBeCloseTo(0.1);
    expect(report.dollarsPerRunningHour.withEstimates).toBeCloseTo(1.1);
  });

  test("counts every line, also one that repeats", () => {
    expect(makeTrialReport([callLine("explorer"), callLine("explorer")]).roles.explorer.calls).toBe(2);
  });

  test("skips lines that aren't JSON, such as a watcher's own output", () => {
    expect(makeTrialReport(["bun --watch restarting", "", callLine("explorer")]).roles.explorer.calls).toBe(1);
  });
});
