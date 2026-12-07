# Runner

The runner runs the Sessions ([architecture §1](../architecture.md#1-overview)): it decides when each slot starts one, has the Explorer and the Pretender take turns through the model provider, paces their messages, and writes every event and slot state to Valkey. It is the only writer of Sessions and slot state. One pod runs every slot (D24); how many there are is the runner's setting (D65).

What a Session does, step by step, is in the architecture ([§6](../architecture.md#6-a-sessions-life), [§7](../architecture.md#7-pacing), [§8](../architecture.md#8-spend-and-sleeping)). This doc covers how the runner is built and run. Terms such as *Codephrase*, *present* and *watching* are as the [glossary](../../glossary.md) defines them.

## 1. What runs

| Object | Name | What it is for |
|---|---|---|
| Deployment | `runner` | One pod, replaced with the Recreate strategy (D24), from the Alpine variant of Bun's image (D56) |
| ConfigMap | `settings-<hash>` | The settings several components read ([shared component doc §4](shared.md#4-settings)) |
| ConfigMap | `runner-config-<hash>` | The runner's own settings (§5) |
| Secret | `llm-api` | The API key, created by Tilt from `.env` (D27, D48) |
| Secret | `valkey-passwords` | Only its `runner` entry is mounted ([Valkey component doc §6.1](valkey.md#61-where-the-passwords-come-from)) |
| NetworkPolicy | `runner` | No other pod may connect in, though the kubelet's probes still get in; it may connect out only to DNS, to Valkey, and to port 443 on public addresses (§6.3, D57) |

The code is in `apps/runner/`, the manifests in `deploy/base/runner/`. Each source file starts with a comment saying what it holds.

## 2. How it works

`slots.ts` and `session.ts` don't touch the network themselves: they get Valkey, the model and the clock passed in. That's what lets the tests run them against fake Sessions, a scripted model and a fake clock (§8).

### 2.1 The slot loops

Each slot has its own loop. Once a second, the loop checks its slot and moves it on if needed; the code calls one such check a *tick*. What each tick does is in [architecture §6.2](../architecture.md#62-one-session-step-by-step). With a loop per slot, one slot's slow Valkey command doesn't hold up the others.

The state of each slot is kept in the runner's memory, and written to Valkey on every change. Since only one runner exists at a time (D24), its memory is the truth; Valkey's copy is for the web server, and for the next runner after a restart.

**A Session runs alongside its loop.** Starting one launches the conversation in the background, and the loop keeps ticking meanwhile: when nobody is present, or presence can't be checked ([§2.5](#25-when-valkey-is-away)), it stops the Session through an *abort signal*, a standard JavaScript object that the conversation, its waits and its in-flight call all listen to. The conversation then returns *interrupted* at once.

**Every ending is written in one place.** The conversation only writes messages. When it returns its ending, the slot loop writes `session-end`, sets the stream to expire, and moves the slot on:

- to idle, if the Session was stopped because nobody was present;
- to sleeping, if the machine now sleeps: the daily spend cap is reached, or the provider refused a call because the key's daily limit or the prepaid credit is spent (S6.2, D59);
- otherwise to the intermission.

If writing the ending fails, the slot waits in its intermission and later ticks try again, so the stream still gets its `session-end` and its expiry.

**Start-up:**

1. **Waits for Valkey.** Until Valkey answers, commands wait in the client's offline queue (§2.5), so start-up sends `PING` and gives it a few seconds; while there's no answer, it logs that it's waiting and tries again. A `PING` that Valkey refuses, such as one with a wrong password, is tried again after a pause of a few seconds, so the log doesn't fill with refusals (`startup.ts`). If reading the previous states or ending a previous Session fails, for example because Valkey went away again, it waits a few seconds and starts over from here. Writing the new slot states isn't a step that fails: the writer tries again until it succeeds (§2.4), and start-up waits for it.
2. **Reads the previous slot states,** the last entry of the `slots` stream. For a slot beyond a lowered count, it ends a Session left running as interrupted, as in step 3, so its stream doesn't stay open forever; the slot itself just drops out of the list. It ends every Session left running before it changes any slot state, so if ending one fails, the retry still reads the previous states as they were.
3. **Each slot's previous state:**
   - `running`: only a crash leaves a slot running, since a clean shutdown moves it to its intermission. Unless the stream already ends with `session-end` (a runner can die between writing it and moving the slot on), the runner ends the Session as interrupted, then starts the slot's intermission.
   - `intermission`: starts a fresh intermission.
   - `sleeping` or `idle`: kept as it is.
   - Nothing at all: set to idle.

**Shutdown (D104):** on SIGTERM, the runner starts no new Sessions (one still being announced is stopped: its conversation never starts) and waits up to `SHUTDOWN_WAIT_FOR_SESSIONS_SECONDS` for the running ones to end. The slot loops keep ticking meanwhile, so a Session nobody is present for still stops, and liveness still passes. Slots whose intermission runs out stay in it until the next runner starts. Sessions still running when the wait is over end as interrupted ([architecture §9](../architecture.md#9-when-things-fail)). The runner then waits until each ending and the last slot states are written, and exits. The Deployment's grace period is the wait plus 30 s, for those last writes; `manifests.test.ts` checks that the two agree.

**Consequences:** a runner deploy takes up to the wait, and since only one runner runs at a time (Recreate, D24), no new Session starts until the new runner is up. Locally the wait is 0, so a change doesn't wait for Sessions. While Valkey is down, the writes wait in the offline queue, and a slot-state write that keeps failing keeps being tried (§2.4), so shutdown waits until Kubernetes kills the pod at the end of its grace period; the next runner's start-up then ends those Sessions. A shutdown that lasts the whole grace period is therefore expected during a Valkey outage, not a bug. Running Sessions as Jobs, in Phase 3, replaces the wait.

### 2.2 A Session's conversation

As in [architecture §6.2](../architecture.md#62-one-session-step-by-step):

- **Turns:** the Explorer goes first. Each turn sends the role's model its instructions and the whole history, with its own messages as `assistant` and the other's as `user`. Each role also gets back the reasoning of its own earlier messages (`reasoning_details`, [OpenRouter: reasoning tokens](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)), unchanged, so it can build on what it thought before. It counts as input, so calls get costlier as a Session goes on. Neither gets the other's reasoning, and it's never written to Valkey (S5.4). A turn on which the model didn't reason carries nothing.
- **Pacing ([architecture §7](../architecture.md#7-pacing)):** a message is written only once the previous one has been revealed in browsers, with 10% slack (`PACING_FACTOR`). The next call starts as soon as a message is written, so generating overlaps with revealing. The first message is written as soon as it arrives. The ending waits the same way for the last message to be revealed (D66), so the intermission and the next Session don't start while it's still typing; a Session stopped from outside ends at once, since nobody is there to see it.
- **Found:** an Explorer message that contains the Codephrase exactly, case included, in its commentary or its action (D120). The Codephrase in a Pretender message doesn't count. A wrong guess is fine: the Session goes on.
- **Retries:** a failed call is tried again after a short wait, twice as long before each further try and moved randomly a little either way, so that Sessions that failed together, as on a rate limit (HTTP 429), don't all try again at the same moment. Or, if the provider's answer has a `Retry-After` header giving seconds (OpenRouter may send one with 429 and 503), after that long, moved randomly the same way, up to a maximum, so that a long wait can't freeze a watched slot; the third failure in a row for the same message ends the Session as interrupted (S2.5). A failed call's log line gives the provider's refusal reason and `Retry-After`, when there are any, as fields of their own. A refusal by the provider's content filter (`finish_reason` `content_filter`) also logs `refusalDetails`: the generation id, to look the call up in OpenRouter, the provider's own finish reason, and the response's other fields as JSON, without the answer's text and reasoning. Through OpenRouter the refusal reason is a generic sentence, so the category of Anthropic's safety classifiers (`stop_details`), if OpenRouter passes it on, can only be found there. An empty action or output isn't retried: viewers see it empty, and the other role is given a single space, since the provider rejects an empty message (D120).
- **Spend:** every call's cost is added to the day's spend: failed calls too, since some still cost money (a reported cost of 0 adds nothing), and calls answered after the Session was stopped. The cost and the day's total go to the log (S6.5). A call that may be billed but whose cost is unknown counts as the configured cost for its kind of Pretender and role (D80, [section 2.3](#23-calling-the-model-provider)).

**The Codephrase** is an adjective, a noun and a verb, drawn at random from the word lists of the Pretender's kind, in `apps/runner/words/<kind>/`, such as `verbose-keepalive-hibernates` (D63). The author chooses and checks the lists, which is how offensive words are kept out (S3.2), and themes them per kind. An empty list stops the runner at start-up, rather than failing later when a Codephrase is drawn. The Pretender's prompt has `<Codephrase>` where the Codephrase goes.

### 2.3 Calling the model provider

`llm.ts` calls the chat completions API through the `openai` package, with its base URL set to `LLM_BASE_URL` (D13), so any OpenAI-compatible API works (S5.2). The package gives request and response types and error classes.

- **No retries of its own:** the package retries some failures twice more by default; that's turned off, since the runner retries on its own (§2.2) and the two would multiply.
- **Timeout:** several times the slowest answer seen in the measured Sessions, so only a stuck call times out. A call that times out may still be billed, and the runner never learns its cost, so it counts as the configured cost (see **Cost**). The longest a Session can stand still before it ends as interrupted is three timed-out tries plus the waits between them (a provider asking for a wait can lengthen those, up to the maximum in §2.2), a frozen screen of a few minutes.
- **Cost:** OpenRouter puts each call's cost in `usage.cost`. The package keeps the field but its types don't know it, so `llm.ts` has a small type for it (D13). When the cost is unknown, the call counts as the 95th percentile of earlier costs for its kind of Pretender and role, set in the runner's config, so that the daily cap isn't overshot (D80): an answer without a cost (also logged as a warning), a timed-out call, a call cancelled because its Session was stopped, and an answer that can't be read. A call the provider answers with an error status, a gateway error included, counts as nothing, and so does a failed connection. A connection that drops after the provider got the request, before the answer starts, can't be told apart from one that never opened, so such a call counts as nothing even if billed. A call cancelled before it reached the provider is still counted, so the total can err upwards. They are measured again after a model or prompt change ([changes guidance](../../changes.md#model-changes)).
- **Cut-off messages:** `max_tokens` caps a message's length (S5.3). Every answer is asked for as JSON with two fields, with OpenRouter's response repair (`response-healing`) on: a provider can still break the schema, writing text around the JSON or the JSON twice, and OpenRouter then repairs the JSON before it reaches the runner (D119). A field left out reads as empty (D120). An answer still unreadable after that, not a JSON object of text fields, is a failure to retry. So an answer that reached the cap (`finish_reason` `length`) ends mid-JSON, can't be read, and is a failure to retry; it is logged. An empty one is a failure to retry too: a reasoning model can spend the whole cap on reasoning and answer nothing. So is an answer without a message, or one the provider ended with an error (`finish_reason` `error`), whatever text came before it.
- **Limit refusals:** OpenRouter names the limit in `error.metadata.limit_source`. `openrouter_key_limit` (the key's daily limit, S6.3) and `openrouter_credits` (prepaid credit spent, D59) aren't retried: the Session ends as *sleeping*, and the runner sets `sleeping:{date}`. OpenRouter's docs disagree on whether the status is 402 or 403, so only the name is used; the tests check both.
- **Everything else** is a failure to retry, logged with its HTTP status when there is one.

### 2.4 Reading and writing Valkey

Every command is in `store.ts`. The runner's Valkey user allows exactly the commands it uses ([Valkey component doc §6](valkey.md#6-users-and-permissions)), and the tests log in as that user, so a missing permission fails them.

- **Slot states:** every change leads to a write of every slot's state, from memory, as one entry on the `slots` stream (D65, [architecture §4.2](../architecture.md#42-slot-state)). Memory changes first, then a single writer (`slot-states-writer.ts`) writes the states as they are when its write starts. Only one write is ever under way, so writes can't land out of order:
  - **Changes during a write** go out together in the next write, so when two slots change at once, the last entry has both.
  - **A failed write** is logged and tried again after a pause, for as long as it takes; the writer never gives up on a change.
  - **Starting a Session waits** until Valkey shows the slot running, and the conversation starts after that, so nobody can be told about a Session that then doesn't happen. While Valkey refuses, that slot's loop waits too; after 10 s liveness fails, and about 40 s in the runner is restarted, as in any Valkey outage (§2.5). Start-up and shutdown wait for their writes too. Other changes don't, so a write that keeps failing doesn't hold up stopping a Session nobody watches, or recording an ending.
  - **Shutdown** waits until the last states are written.
- **Stream lengths** are capped with `MAXLEN ~`, which lets Valkey trim in whole blocks, cheaper than trimming exactly. The limits are only a safety net.
- **Unreadable data:** a stream entry or slot state that doesn't match its schema reads as nothing, with a warning in the log, so a schema mismatch or corrupted data shows up instead of being skipped silently.

### 2.5 When Valkey is away

**How the client behaves.** The runner talks to Valkey through Bun's Valkey client. When the connection drops, the client tries to reconnect, over and over, waiting a little longer between tries, up to 2 s. Meanwhile it doesn't fail the runner's commands: it keeps them in its *offline queue*, a waiting list it sends once the connection is back. So a command sent during an outage doesn't fail; it just doesn't finish until Valkey is back.

**A short outage,** such as a Valkey restart of a few seconds: the waiting commands go out once the client has reconnected, and everything continues. Nothing is lost; viewers see a short stall.

**A long outage.** The runner's ticks wait too, since each tick sends commands. Once no tick has finished for 10 s, the liveness endpoint fails, and after three failed probes Kubernetes restarts the runner's container (§4), about 40 s into the outage. The new runner starts by waiting for Valkey (§2.1), and once Valkey is back, it ends the Sessions left running as interrupted. Tested in the cluster by stopping Valkey for 50 s.

What waits on what during an outage: a command waits in the client's queue, and so does the code that awaits it.

```mermaid
sequenceDiagram
  participant Slot as Slot loop (one per slot)
  participant Conv as Session conversation
  participant Client as Valkey client (queue)
  participant Valkey
  participant Prov as Model provider
  Note over Client,Valkey: Valkey unreachable, commands queue in the client
  Slot->>Client: tick: is anyone present?
  Note over Slot: blocked, tick never finishes
  Conv->>Prov: model call (not via Valkey)
  Prov-->>Conv: answer
  Conv->>Client: write the message
  Note over Conv: blocked too
  alt Valkey back within about 40 s
    Client->>Valkey: queued commands sent in order
    Valkey-->>Client: replies
    Client-->>Slot: tick result
    Client-->>Conv: write confirmed
  else No finished tick for about 40 s
    Note over Slot,Client: liveness probe fails, container restarts
    Note over Client: queue lost, the write is never sent
  end
```

**Why the client is set never to give up.** By default, Bun's client stops trying after 20 attempts, about 30 s. After that, it fails every command at once, for good, even when Valkey is back (tested with a 45-second outage). The runner would then be stuck: its ticks would finish quickly, with errors, so the liveness probe would keep passing and nothing would restart it. `connectValkey` sets the limit to the highest number of attempts Bun accepts, which at 2 s per attempt is about 270 years. In practice, the restart above comes long before.

**Why not exit instead.** The alternative is to make the runner exit as soon as Valkey is gone, and let Kubernetes restart it. Two problems: the client reports every lost connection the same way, so a lasting failure can't be told apart from a short drop that would heal by itself; and a container that keeps exiting while Valkey stays down goes into *CrashLoopBackOff*, where Kubernetes waits longer and longer between restarts, up to 5 minutes, so the runner could come back minutes after Valkey does.

**Presence during an outage.** A running slot checks presence ([glossary](../../glossary.md)) on every tick. During an outage, that check waits like any other command. If it fails with an error instead, the runner stops the Session at once and logs the error: without knowing that anyone is watching, it doesn't keep spending.

## 3. Logs

One JSON object per line on stdout (D47), with `slot` and `sessionId` where they apply. What gets logged: start-up, each slot state change, each Session start, pacing, Codephrase and ending, each call's cost with the day's total, one line per model call with its outcome, duration, length and token counts (for the [trial-run report](../trial-runs.md)), failed calls with their HTTP status, cut-off messages, unreadable data, and errors. Errors caught at the top level (a failed start-up, a failed tick, a failed Session, an ending that couldn't be written, a failed write of the slot states) are logged with their stack, so a failure can be traced from the logs alone. The start-up wait for Valkey is the exception: it repeats every few seconds while Valkey is away, so it logs only a short message, without a stack.

Each Session's Codephrase is logged when it's chosen, which helps when checking why a Session did or didn't end as *found*. Message text isn't logged by default: messages can be long and come every few seconds, so they would swamp the log, and while a Session lasts its stream holds them anyway. `LOG_MESSAGE_TEXT=true` adds each answered call's text to its line, for trial runs.

## 4. Health check

`GET /livez` answers 200 while every slot loop has finished a tick recently, and 503 otherwise (D29). A tick that fails with an error still counts: the probe asks whether the loop is alive, not whether Valkey is. A tick that *waits*, as during a Valkey outage (§2.5), doesn't finish, so a long outage does restart the runner.

A stuck loop is restarted after about 40 s: the endpoint fails once a loop hasn't ticked for 10 s, then Kubernetes restarts the runner's container after three failed probes, 10 s apart. The pod itself stays: it keeps its name, and its restart count goes up. During start-up, before the loops run, the endpoint answers 200. When they start, each counts as having just ticked, so a slow first tick doesn't fail the probe.

The runner has no readiness probe, since nothing sends it traffic (D29).

## 5. Settings

| Setting | Environment variable | |
|---|---|---|
| Slot count | `SLOT_COUNT` | D65 |
| Exchange cap | `EXCHANGE_CAP` | S2.4 |
| Ending, fade and intermission together, in seconds | `ENDING_AND_INTERMISSION_SECONDS` | S2.8, D90 |
| How long a stopping runner waits for its running Sessions, in seconds | `SHUTDOWN_WAIT_FOR_SESSIONS_SECONDS` | D104. 0 locally (`deploy/overlays/local/`), so a change doesn't wait for Sessions |
| Daily spend cap, in dollars | `DAILY_SPEND_CAP_DOLLARS` | S6.1 |
| Cost counted for a call of unknown cost, per kind of Pretender and role, in dollars | `<KIND>_<ROLE>_P95_COST_DOLLARS` | D80 |
| Maximum message length, in tokens | `MAX_MESSAGE_TOKENS` | S5.3. Well above the longest answer measured, so it cuts only a runaway one; it also bounds the reasoning budget (see **Reasoning effort** below) |
| Provider endpoint | `LLM_BASE_URL` | S5.2 |
| Explorer's model | `EXPLORER_MODEL` | S5.1 |
| Pretender's model | `PRETENDER_MODEL` | S5.1 |
| Reasoning effort, per role | `EXPLORER_REASONING_EFFORT`, `PRETENDER_REASONING_EFFORT` | Spec §7. Sent to OpenRouter as `reasoning.effort`; for Claude models OpenRouter turns it into a share of `MAX_MESSAGE_TOKENS` for reasoning, and `none` turns reasoning off. Claude needs `MAX_MESSAGE_TOKENS` above that budget, which is at least 1,024 tokens, so a low maximum with reasoning on makes every call fail ([OpenRouter: reasoning tokens](https://openrouter.ai/docs/use-cases/reasoning-tokens), checked November 2026) |
| Whether the log holds message text | `LOG_MESSAGE_TEXT` | For trial runs ([§3](#3-logs)) |
| Valkey's address | `VALKEY_HOST`, `VALKEY_PORT` | The Valkey Service's name and port |

The values are in `runner-config`, in `deploy/base/runner/kustomization.yaml`, plus the shared settings ([shared component doc §4](shared.md#4-settings)). The runner checks its own and the shared ones together, so an invalid or missing value stops it at start-up with one error naming every bad variable.

**No setting has a default in the code.** The values live only in the ConfigMaps, so there's one place to read and change them. If one is missing, the runner stops at start-up with an error naming it, rather than starting with a value nobody chose.

**Constants** ([shared component doc §4.1](shared.md#41-setting-or-constant) says which is which) are in `main.ts`, `runner.ts` and `session.ts`, each with a comment saying why. The pacing factor and the retry wait may be tuned after trial runs.

## 6. Kubernetes

### 6.1 Image

`apps/runner/Dockerfile` is built with the repository root as its build context (`docker build -f apps/runner/Dockerfile .`), because the runner needs `packages/shared` next to it. Bun runs TypeScript as it is, so there's no build step.

### 6.2 Secrets

Each Secret is mounted as a directory with only the runner's own entry, read once at start-up (D37). A missing or empty file stops the runner with an error naming the file, never the value.

### 6.3 NetworkPolicy

`deploy/base/runner/networkpolicy.yaml` sets both directions for the runner's pod (D57):

- **In:** no other pod may connect. The kubelet's probes still get in, because Kubernetes lets traffic from a pod's own node through; tested on k3s.
- **Out:** the cluster's DNS, Valkey, and port 443 on any address outside the reserved ranges: the private networks, link-local and carrier-grade NAT. The cluster's own pods and Services are inside the private ranges.

A NetworkPolicy matches addresses, not names, so "only OpenRouter" can't be written: the rule opens port 443 to any public address. D57 explains the choice. Allowing only one name would need a network plugin with name-based policies, such as Cilium, in place of k3s's own; that's an idea for later ([roadmap](../../../ROADMAP.md#ideas-not-promises)), and its own decision if it comes.

**Consequence:** a model server on the local network (S5.2 allows a local provider) is blocked, since it has a private address. Running one would need a rule for its address.

### 6.4 Development

Tilt builds the image and deploys it (`Tiltfile`). In development the container runs `bun --watch`. Tilt copies changed files from `apps/runner/` and `packages/shared/src/` into the running container, and Bun restarts the process. Every change therefore interrupts running Sessions, which in development is fine.

**A start-up error doesn't restart the container in development.** `bun --watch` doesn't exit when the program fails; it waits for the next file change. The pod stays *Running*, and the error is in its log and in Tilt. With the image's own command, as outside development, the process exits and Kubernetes restarts the container.

## 7. Failure behaviour

| What fails | What the runner does |
|---|---|
| A model call | Retries, then ends the Session as interrupted (§2.2) |
| The key's daily limit, or the prepaid credit | Ends the Session as sleeping, sets `sleeping:{date}`, and every slot sleeps until midnight UTC |
| Valkey restarts | Commands wait while the client reconnects, and everything continues |
| Valkey is away for more than about 40 s | Liveness fails and the runner is restarted (§4); once Valkey is back, the new runner ends the Sessions left running as interrupted (§2.5) |
| Valkey is away at start-up | Waits, logging every few seconds |
| A slot loop gets stuck | Liveness fails, and Kubernetes restarts the container after about 40 s (§4) |
| The runner is stopped (deploy, `kubectl delete pod`) | Starts no new Sessions and waits for the running ones to end; those still running after the wait end as interrupted, and their slots start their intermission. During a Valkey outage, waits until it's killed at the end of its grace period (§2.1) |
| The runner crashes | The next runner ends the Sessions left running as interrupted |
| A setting or Secret is missing or invalid | Stops at start-up with an error naming it, never a Secret's value. The container restarts, with the error in its logs; in development it stays running with the error in its log (§6.4) |
| Recording an ending fails | Logged with its stack. The slot waits in its intermission, later ticks write the ending, and then the intermission ends as normal |

## 8. Running and testing

From the repository root:

```bash
bun test apps/runner
```

The tests need Docker: those touching Valkey start a throwaway Valkey container from the cluster's image, with the cluster's user list (`@exhibition/shared/testing`), and log in as the runner's own user. They take a few seconds. Each test file starts with a comment saying what it covers. In short:

- **Each part on its own:** settings and Secret files, Codephrases and their word lists, the health check.
- **Model calls,** against a fake provider: the request, cost, cut-off messages, OpenRouter's limit refusals under either status, a content filter's refusal and its details, failures with their status, timeouts and stopping, and which of these count the configured cost.
- **Kinds of Pretender:** every kind has a prompt, word lists and, in the deployed config, a cost per role.
- **A Session,** with scripted models on a fake clock, where sleeping only moves the clock, so pacing is checked exactly and the tests take no time.
- **The trial-run report:** its figures from log lines.
- **Valkey operations:** every read and write, expiry times and the fallbacks for unreadable data included.
- **Slot loops,** with fake Sessions that end or fail when the test says.
- **The happy path, end to end** (`runner.test.ts`): a watched slot runs a whole Session through the real slot loop, conversation, model calls and Valkey operations, with the real prompts and word lists, until the Explorer finds the Codephrase. It checks only what crosses the runner's boundaries: what it sends the provider and what it leaves in Valkey.

The fake provider runs inside the test process, on this machine, outside the cluster and its NetworkPolicy; that's why it can be reached at a local address that the runner's pod couldn't.

`main.ts` has no tests of its own: it only starts and stops the parts. Its wait for Valkey is in `startup.ts`, which has. Running it in the cluster checks it (below).

**The live test** (`bun run test:live`, `apps/runner/scripts/live-session.ts`) runs one Session through the runner's own code against the real provider, with the API key from `.env`, the settings from both ConfigMaps, and a throwaway Valkey. It has a short exchange cap (`SHORT_EXCHANGE_CAP` in the script), or the full one with `--full`, and no pacing. It checks the shape (session-start, messages, session-end, an ending that isn't interrupted or sleeping) and prints the conversation. It's run by hand, never in `check:all`, since it costs money, its answers vary, and it needs the real key. First run: ran its course, 4 messages, $0.0012.

**Checked in the cluster with real models:** one full-length Session in slot 0 ran its course in 15 exchanges (30 calls), took about 6 minutes and cost $0.0144. Its `session-end` was written and the stream got its expiry (D19).

**Checked in the cluster** with a placeholder key, which makes every call fail, so nothing is spent:

- Setting `presence` and `watching:1` through the `admin` user, as a viewer would, starts a Session in slot 1; after three failed calls it ends as interrupted and the slot goes to its intermission.
- Deleting the pod while a Session runs: the log shows "shutting down", the Session ends as interrupted, and the new pod picks up the intermission.
- Scaling Valkey to 0 for 50 s: the liveness probe fails, Kubernetes restarts the runner, and it starts once Valkey is back.
- The NetworkPolicy, from inside the runner's pod: `openrouter.ai:443` and `valkey:6379` connect. The Kubernetes API (`10.43.0.1:443`) and a private address are refused, and so is `openrouter.ai:80`, since only port 443 is open. From a throwaway pod, connecting to the runner's health port is refused. The liveness probe keeps passing.
- Missing models and an empty API key file each stop the runner at start-up with an error naming them, never the key's value. In development the pod then stays running with the error in its log (§6.4).
- Lowering `SLOT_COUNT` from 3 to 2 removed `slot:2` and rewrote `slot-count`; raising it back recreated the slot as idle. Checked before D65; since then the slot loop tests cover it (a shorter list, then a new idle slot), and it's still to recheck in the cluster.
- Starting the runner while Valkey is down: it logs that it's waiting every 5 s, and starts as soon as Valkey answers.
- The NetworkPolicy's reserved ranges: a link-local address (`169.254.169.254`, where cloud metadata services answer) and a carrier-grade NAT address are refused too.

To see the runner's logs:

```bash
kubectl logs -n exhibition deploy/runner -f
```

## Sources

- [OpenRouter: errors](https://openrouter.ai/docs/api-reference/errors), [OpenRouter: reasoning tokens](https://openrouter.ai/docs/use-cases/reasoning-tokens), [OpenRouter: usage accounting](https://openrouter.ai/docs/use-cases/usage-accounting), [OpenRouter: limits](https://openrouter.ai/docs/api_reference/limits.md) (checked November 2026)
- [openai on npm](https://www.npmjs.com/package/openai), version 7.62.0 (checked November 2026)
- [Bun: Valkey client](https://bun.com/docs/runtime/redis), [Bun: Docker images](https://hub.docker.com/r/oven/bun) (checked November 2026)
- [Kubernetes: NetworkPolicies](https://kubernetes.io/docs/concepts/services-networking/network-policies/), [Kubernetes: liveness probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/), [Kubernetes: CrashLoopBackOff](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#container-restarts) (checked November 2026)
- [Tilt: live update](https://docs.tilt.dev/live_update_reference.html) (checked November 2026)
