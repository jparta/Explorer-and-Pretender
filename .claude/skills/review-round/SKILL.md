---
name: review-round
description: Prepare a review round for the author. A fresh reviewer subagent, not the implementing session, lists the round's decisions and assumptions, gives each a risk tier, orders the changes into a reading tour, reads the tests as a spec, does spot checks and writes a quiz; the result is published as a review page where the author ticks items and leaves notes. Use when a round is committed locally and its checks pass, before handing it to the author.
---

# Review round

**Preliminary.** On trial, starting with web round 2. AGENTS.md's [Review](../../../AGENTS.md#review) section still holds the rules; this skill is how a round's review is prepared. Once it has settled, AGENTS.md will point here.

## Why a fresh subagent

The implementing session made the decisions and believes them, so a list of decisions it writes itself misses what it never noticed it assumed, and that is where the bugs in agent code tend to be. A subagent started fresh reads only the diff, the repository and the brief: it hasn't seen the conversation, so it has to find the decisions and assumptions in the code. Comparing its list with the implementing session's own list shows what one side missed, and those items are where the author looks first.

Its limit: it's the same model, so it shares blind spots that come from the model rather than from the conversation. The author's spot checks and the quiz cover some of that; nothing here replaces reading the code that matters most.

## What stays as it is

`bun run check:all`, `/code-review` and the consistency review still run every round, before this skill: they find bugs and broken rules. This skill prepares the author's own review. At the end of a component, `/simplify` and `/security-review` run as before.

## Steps

1. **The implementing session writes the brief** to `.review/<round>/brief.md`, with:
   - the commit range;
   - what the author prescribed for this round: their requests, quoted, and the decisions in `docs/decisions.md` that the round implements (by number);
   - the checks run, as commands, each with the end of its output (the "proof it works"): commands the author or the reviewer can rerun;
   - **not** its own list of decisions. Keep that list in this session and write it to no file: the reviewer's tools can read any file in the repository, and an instruction not to read one is not a barrier. It goes to the reviewer in step 3, as the text of a message.
2. **Start the reviewer.** Agent tool, `subagent_type: "general-purpose"`, never `"fork"` (a fork would carry this conversation, which is what we're avoiding). The prompt is [reviewer-prompt.md](reviewer-prompt.md) with the round's folder filled in. The reviewer writes `.review/<round>/review.json`.
3. **Compare.** First check the reviewer's transcript (its output file, parsed as JSON lines, listing only the tool calls that read files) for reads of anything outside the brief and the repository's own files. Then send it the implementing session's list as the text of a message (SendMessage to the same agent, so it keeps what it read): it marks which of its items the list also has, adds items it agrees it missed, and reads in full every hunk behind an item only one side found. Those items get `foundBy: "reviewer"` or `"implementer"`; items both found get `"both"`.
4. **Make the page.** `python .claude/skills/review-round/review-page.py .review/<round>/review.json .review/<round>/review.html`, then publish it with the Artifact tool, with the `db` capability so the author's ticks, notes and quiz answers are saved where the next session can read them. Give the link in chat, with the items marked `read` listed with their links.
5. **Before the next round,** read the author's ticks, notes and quiz answers back (ArtifactData, collection `notes`), grade the quiz, and act on the notes.

## The reviewer's output

`review.json`, described in [reviewer-prompt.md](reviewer-prompt.md#the-output). In short:

- **tour:** the changes in reading order, foundations first, as layers, each with a short summary and the line ranges it covers. Changes no layer covers are shown apart, under "Not in the tour".
- **items:** decisions and assumptions, and deviations from `docs/decisions.md` or AGENTS.md. Each has where it is, who decided it (the author, a decision number, or the agent), what breaks if it's wrong, and a **tier**:
  - `read`: costly if wrong (contracts between components, Kubernetes and security config, concurrency, data that persists); the author reads the code;
  - `skim`: internals that tests cover; the author reads the item and glances at the code;
  - `skip`: mechanical changes a tool has verified (a rename the type check covers); listed, not read.
- **tests as a spec:** each test's name and what it asserts, grouped by layer, and behaviours the reviewer thinks have no test.
- **spot checks:** hunks the reviewer read in full though no item points to them, and what it found.
- **proof:** the brief's commands, rerun by the reviewer, with their output.
- **quiz:** five questions on this round's changes, about consequences, not trivia.
