# Trial runs

Phase 1 leaves some values open until real Sessions have been watched ([spec §7](spec.md#7-configuration)). This is how to collect those Sessions, what to read from them, and where the figures can mislead. Prompts and models are the author's to change ([changes guidance](../changes.md)).

## Collecting

Save the runner's log to a file while watching, since a replaced pod takes its log with it, and a change to the runner's code or config replaces it or restarts the process:

```bash
kubectl logs -n exhibition deploy/runner -f > trial-1.log
```

Then:

```bash
bun run trial:report trial-1.log
```

Use a new file name each time you run the first command: `>` overwrites the file, and `kubectl logs` starts again from the beginning of the pod's log, so appending would count lines twice. If you collect one setup into several files, check that they don't overlap.

Keep one file per setup (models, reasoning efforts, prompts): the report can't tell setups apart, and mixing them gives figures that describe neither. Write down the setup next to the file.

## What each figure decides

The report (`apps/runner/scripts/trial-report.ts`) reads the "model call finished", "Session started", "Session pacing" and "Session ended" lines.

| Question | Figure | How to read it | Where it misleads |
|---|---|---|---|
| Maximum message length (S5.3) | `outputTokens`, `answerChars`, `cutOffCalls`, `reasoningShareOfOutput` per role | The cap counts reasoning and visible text together. Set it well above the largest normal `outputTokens`, then check that the longest messages are still pleasant to watch being typed | A cap that was already low hides how long messages wanted to be: measure with a high cap |
| Reasoning effort | `reasoningShareOfOutput`, `callSeconds`, `costDollars`, and the conversations themselves | Compare setups: more reasoning should buy visibly better play to be worth its cost and waiting | Not every provider reports reasoning tokens; a share of 0 can mean "not reported" |
| Pacing ([architecture §7](architecture.md#7-pacing)) | `pauseSeconds`, `messagesWithAPause` | A pause here is time a call took beyond the runner's own pacing, so beyond the short gap every message has. Look at how often and how long | Failed tries and their waits aren't counted, so it understates pauses on a bad day. It uses the reveal rates and pacing factor each Session logged, so a Session whose "Session pacing" line is missing gives none |
| Model call timeout | `callSeconds`, the maximum (answered calls only) | A timeout needs room above the slowest good call | The slowest calls are rare: a short run has probably not seen them |
| Configured costs (D80) | `costDollars.reportedOnly.p95` per role | `reportedOnly` goes into the runner's config; `withEstimates` shows what the estimates add. Zero costs are left out of both | With fewer than a few hundred calls (`costDollars.reportedOnly.count`), the 95th percentile rests on a handful of them |
| Exchange cap | `endings`, `messagesPerSessionByEnding` | Mostly *ran its course* suggests the cap is short or the Pretender strong; mostly *found* within a few messages, the opposite | *Interrupted* includes Sessions stopped because everyone left, which says nothing about play. A message counts once the model answers, even if the Session stops before writing it |
| Daily spend cap | `costDollarsPerSession`, `dollarsPerRunningHour` | The cap divided by (hourly cost times the slots running at once) is roughly how long a day's money lasts | A running hour is Session time only; intermissions lower the real rate. Each comes as `reportedOnly`, which misses calls billed without a reported cost, and `withEstimates`, which is what the daily cap counts |

**Cost grows within a Session,** since every call sends the whole history. Compare `inputTokens.median` with its maximum: a longer exchange cap raises cost faster than in proportion.

## What the figures can't tell

Watch whole Sessions in the browser and note, with the Session's Codephrase from the log:

- does the Pretender stay in character, also when pushed;
- does the Pretender give the Codephrase away too readily, or never;
- does the Explorer vary its approach, or repeat itself;
- is each message readable at the reveal rate, and is the rate comfortable;
- does anything shown seem unsuitable for an audience.

To judge these afterwards, set `LOG_MESSAGE_TEXT=true` in `deploy/base/runner/kustomization.yaml` before the run: each "model call finished" line then holds the message's text. Set it back to `false` before committing. Otherwise note them while watching, since a Session's stream expires soon after it ends.

## One change at a time

Change one thing between runs. Models answer differently every time, so compare several Sessions per setup before believing a difference.
