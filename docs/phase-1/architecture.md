# Phase 1 — Architecture

How Phase 1 is built: the components, the contracts between them, the life of one Session and the layout of the Kubernetes manifests. What must be true is in the [spec](spec.md); terms are as the [glossary](../glossary.md) defines them; choices and their reasons are in the [decision log](../decisions.md). **Decision needed** marks a choice the author still has to make.

## 1. Overview

Three components run in the local cluster (D3):

- **runner** runs the Sessions: it calls the models, paces their output and writes each Session's events and each slot's state to Valkey.
- **web** serves the page, streams events and slot states to browsers over SSE, and records which viewers are present.
- **valkey** holds everything the other two share (D18).

```mermaid
flowchart LR
  browser["Browser<br/>(React page)"]
  subgraph cluster["Local cluster (k3d)"]
    web["web<br/>Bun + Hono"]
    valkey[("valkey")]
    runner["runner<br/>Bun"]
  end
  openrouter["OpenRouter"]

  browser -- "GET /, GET /events (SSE)" --> web
  browser -- "POST /presence" --> web
  web -- "reads Session streams and slot state,<br/>writes presence keys" --> valkey
  runner -- "writes Session streams and slot state,<br/>reads presence keys" --> valkey
  runner -- "chat completions" --> openrouter
```

**Principles**

- **Valkey holds the only copy of shared state.** The web pod keeps nothing that can't be rebuilt from Valkey. It can be replaced at any moment: browsers reconnect, and the new pod picks up where the old one stopped (D19).
- **The runner is the only writer of Sessions and slot state.** The web server only reads them; the only thing it writes is presence.
- **Viewing is read-only (S4.7).** Nothing from the browser reaches a Session. The only thing it sends is presence.

## 2. Repository layout

One repository with workspaces (D9), managed by `bun install` (D17):

```
apps/
  web/            Hono server (server/) and React front end (client/)
  runner/         Session loop, prompts, word lists
packages/
  shared/         event types, Valkey key names, settings, helpers
deploy/
  base/           Kustomize base: one folder per component
  overlays/local/ the local cluster
Tiltfile
cluster.yaml    the local cluster and its image registry (ctlptl)
```

The front end lives inside `apps/web`, because the web server serves it (D20) and Bun's dev server works by the server importing the page (D16). `packages/shared` holds whatever both sides of a contract must agree on, and the server, runner and front end all import it.

## 3. Valkey contract

| Key | Type | Written by | Read by | Content | Lifetime |
|---|---|---|---|---|---|
| `session:{id}` | Stream | runner | web | The Session's events (§4.1), in order | Expires 1 minute after the Session ends (D19), or a day after it starts if its ending is never written (D68). Limited to 10,000 entries as a safety net |
| `slots` | Stream | runner | web | Every slot's state, one entry each time one changes (§4.2). The last entry is the current state of every slot (D65) | Trimmed to the last 1,000 entries |
| `presence` | String | web | runner | Exists as long as any viewer is present | Expires 30 s after the last heartbeat (S2.7) |
| `watching:{n}` | String | web | runner | Exists as long as someone watches the slot whose index is *n* | Expires 10 s after the last heartbeat |
| `spend:{date}` | String (number) | runner | runner | The day's spend in dollars (D11), with the date in UTC | Expires after 2 days |
| `sleeping:{date}` | String | runner | runner | Set when the provider refuses a call because the key's daily limit (S6.2) or the prepaid credit (D59) is spent | Expires after 2 days |

Key names, expiry times and limits are in `packages/shared`: constants, apart from `presence`'s lifetime, which is a setting of the web server.

**The slot count** is the runner's setting, and it reaches the web server and the page as the length of the slot states list (§4.2), so the two can't disagree (D65). A lowered count is a shorter list.

**Slot indexes** start from 0, everywhere: in keys such as `watching:{n}`, in events and in the SSE cursor (§5.1). A slot's index is then also its position in a list of slots. Viewers never see them (S4.3).

**Who may do what:** the runner and the web server each log in to Valkey as their own user, allowed only the keys and commands this table gives them (D46). The users are defined in the [Valkey component doc](components/valkey.md#6-users-and-permissions).

**Why expiring keys for presence:** a web pod that dies can't undo what it wrote. A counter of viewers would stay wrong forever, while a key it stops refreshing expires by itself (D21).

## 4. Events

All event types live in `packages/shared` as TypeScript types. They are *discriminated unions*: the `type` field says which event it is, and the compiler then knows which other fields come with it, so both sides must handle every kind.

### 4.1 Session events

The runner writes these to `session:{id}`, in this order:

```ts
type Role = "explorer" | "pretender";

type SessionEvent =
  | { type: "session-start"; sessionId: string; slot: number; kind: "terminal" }
  | { type: "message"; role: Role; text: string; commentary?: string; codephrase?: string }  // codephrase: see §6.3
  | { type: "session-end"; ending: Ending };

type Ending = "found" | "ran-its-course" | "interrupted" | "no-viewers" | "sleeping";
```

Each `message` event holds one whole message (D31). `commentary` holds either role's commentary, and `text` the action or the output. The browser opens a message box for the role and types the text into it (§7).

`found`, `ran-its-course`, `interrupted` and `no-viewers` are the glossary's four endings. `sleeping` means the provider's key limit, or the prepaid credit running out (D59), stopped the Session partway through; the slot shows the sleeping notice below its last message (S6.2).

### 4.2 Slot state

Whenever a slot's state changes, and at start-up, the runner writes every slot's state as one `SlotStatesEvent` to `slots` (D65). A slot's position in the list is its index:

```ts
type SlotState = "idle" | "running" | "intermission" | "sleeping";

type SlotStatesEvent = {
  type: "slots";
  slots: { state: SlotState; sessionId?: string }[];  // sessionId: while running and during the intermission
};
```

The stream's last entry is therefore the current state of every slot, written in one command, so no reader sees a mix of old and new states.

- `idle`: the slot shows that it is waiting for someone to watch (S4.6).
- `running`: a Session is running.
- `intermission`: the time between Sessions: the 7 seconds of the ending and fade, then at most 10 seconds of intermission on screen (S2.8, D90). A page that is behind still shows a short one (S2.8). The fade to black (S4.17) is triggered by the Session's `session-end` event, not by this state; the state tells a viewer who arrives meanwhile that a Session has just ended and the slot isn't idle.
- `sleeping`: the slot shows "Machine is sleeping, come back tomorrow" (S6.2).

### 4.3 What the browser receives

The browser receives both kinds over one SSE connection: Session events tagged with their slot, and every slot's state as it is:

```ts
type SseEvent = ({ slot: number } & SessionEvent) | SlotStatesEvent;  // D55, D65
```

## 5. HTTP endpoints

The web component serves all of these (D14, D20, D88).

| Endpoint | Purpose |
|---|---|
| `GET /` and static files | The page and its built assets, served by Bun itself (D88) |
| `GET /events` | One SSE connection per page, carrying all slots (D21) |
| `GET /settings` | The settings the page needs, as JSON: the reveal rates. The page asks at start and every 30 s (D87) |
| `POST /presence` | Body `{ focusedSlot: number }`. Sent when focus or tab visibility changes, and every 5 s while the tab is active. Refreshes `presence` and `watching:{focusedSlot}` |

The web server limits each client address's requests and open event connections, and answers `429` beyond them (D81).

A hidden tab stops sending heartbeats but keeps `/events` open, so it receives everything and shows it later (S4.9, D89).

### 5.1 The SSE stream

Each SSE message carries one `SseEvent` as JSON in its `data:` field. Its `id:` field is the connection's **cursor**. For each slot, the cursor gives the Session the slot is showing and the last stream entry sent, for example `0:9f2c@1763045000000-0;1:a71b@1763045012345-3;2:-`. A slot with nothing running is `-`.

When the connection drops, the browser reconnects by itself and sends the last cursor back as `Last-Event-ID`. One connection carries three Session streams, so the cursor has to name a position in each.

A reloaded page can't set `Last-Event-ID`, so it sends a cursor in the address instead, `GET /events?cursor=…`, naming each Session it was showing from before its first entry (`@0-0`). It then gets each of those Sessions whole, to scroll back through, and shows them at once up to where it had typed (D92, D101). The header wins when both are sent.

On every connection, the web server first sends the `slots` stream's last entry, every slot's current state. Then, per slot:

- **The same Session is still running:** the entries after the cursor's position. This is the *catch-up read*.
- **The cursor's Session has ended but its stream hasn't expired:** the rest of that stream, so the viewer sees the ending. Then the slot's current Session, sent as for a new viewer.
- **No position in the slot's current Session:** a page opened while the Session is already running, or a reconnect whose cursor points to a Session that has since ended and expired. The web server sends the Session's `session-start` entry, then its latest `message` entry and anything after it. The latest message is the one browsers are revealing, so the viewer sees it from its start (S4.8); earlier messages aren't shown (spec §8: no recap for late joiners). A viewer who is already connected when a Session starts receives it from `session-start` onwards, live.

The web server's component doc describes how it merges the catch-up read with the live flow without gaps or repeats.

## 6. A Session's life

### 6.1 Slot states

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> running: someone watches the slot
  running --> intermission: Session ends
  intermission --> running: intermission over, someone watches
  intermission --> idle: intermission over, nobody watches
  running --> idle: nobody present for 30 s
  idle --> sleeping: spend cap reached
  intermission --> sleeping: spend cap reached
  running --> sleeping: Session ends after the cap was reached, or the key limit or credit stops it
  sleeping --> idle: midnight UTC
```

When the spend cap is reached, running Sessions finish first (S6.2). Their slots then go straight to `sleeping` rather than to an intermission that would suggest another Session is coming.

### 6.2 One Session, step by step

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as web
  participant V as valkey
  participant R as runner
  participant O as OpenRouter

  B->>W: POST /presence {focusedSlot: 2}
  W->>V: refresh presence, watching:2
  R->>V: slot 2 idle and watched?
  R->>V: XADD session:{id} session-start
  R->>V: XADD slots (slot 2 running)
  V-->>W: new slot state (blocking read)
  W-->>B: slot 2 running, session-start
  loop each message, until an ending
    R->>O: chat completion
    O-->>R: whole message
    R->>R: wait out the pacing (§7)
    R->>V: XADD message
    V-->>W: entry
    W-->>B: SSE event
  end
  R->>V: XADD session-end, expire stream in 1 min
  R->>V: XADD slots (slot 2 in intermission, then idle or running)
```

**The runner** handles every slot in one process, with a loop per slot. Once a second, each loop checks its slot:

- **Idle:** start a Session if three things hold:
  - `watching:{n}` exists;
  - the day's spend in `spend:{date}` is below the cap;
  - `sleeping:{date}` doesn't exist.
- **Running:** if `presence` has expired, end the Session as no viewers and set the slot to `idle`. If `presence` can't be checked, end it as interrupted instead, and set the slot to `idle` too.
- **Intermission:** when its time is over, start the next Session if the slot is watched; otherwise set it to `idle`.

**Starting a Session:**

1. **A new Session ID**, random.
2. **A Codephrase**, made of an adjective, a noun and a verb drawn at random from the word lists of the Pretender's kind, in `apps/runner/words/<kind>/` (S3.1, S3.2, D63).
3. **The prompts.** The prompts are files in `apps/runner/prompts/`, one for the Explorer and one per kind of Pretender. The runner reads them, and fills the Codephrase into the Pretender's prompt only (S3.3). They are never sent to the browser (S3.4).
4. **An empty history.** The runner keeps the history itself, because a chat completion call is *stateless*: each call sends the whole conversation. Some providers offer conversations stored on their side, but those APIs differ between providers, which S5.2 rules out. The history is also small, and caching on the provider's side keeps resending it cheap.
5. **Announce it.** Write `session-start` to the new stream and give it a day's expiry (D68), then write every slot's state, with slot *n* `running`, to `slots`. The stream exists before anyone is told about it.

**The Explorer's first call.** The Explorer goes first (S2.2), so it has nothing to respond to yet, and some providers reject a call without a user message. So the Explorer's instructions are sent as its first *user* message rather than as a system prompt. The Pretender's instructions are its system prompt.

**Each turn:**

1. As soon as the previous message is written, the runner sends the next role's model its instructions and the full history (S5.4). Each model sees its own earlier messages as its own, and the other model's messages as coming from the other party. Each model is asked for its answer as JSON with two fields, the Explorer `commentary` and `action`, the Pretender `commentary` and `output` (OpenRouter's [structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)): each gets its own whole answers back, and the other model only the action or the output. An answer the two can't be read from, or an Explorer answer with no action (unless it found the Codephrase), is generated again like a failed call. An empty output is a valid answer, as many commands print nothing: viewers see it empty, and the Explorer gets a single space, since the provider rejects an empty message. The call is an ordinary request, not streamed: the answer arrives whole (D31).
2. While the model generates, browsers are still revealing the previous message. When the answer arrives, the runner waits out the pacing (§7), then writes it as one `message` event.

**Endings:**

- **Found:** the commentary of an Explorer message contains the Codephrase exactly (S2.3).
- **Ran its course:** the 15th exchange ends without the Codephrase having been found (S2.4).
- **Interrupted:** the call to the model provider for one message fails three times in a row, with a short wait between tries (S2.5).

### 6.3 The Codephrase in the browser

The shimmer starts at the Codephrase's first character (S4.15), so the browser must know the Codephrase before it types it. The runner checks each whole Explorer message before writing it. When its commentary contains the Codephrase, the `message` event carries it in its `codephrase` field, and `session-end` with the ending `found` follows.

The browser therefore knows the Codephrase before typing the first character of that message. As it types the Codephrase, it lights up the same characters wherever the Codephrase appeared earlier in the Pretender's messages, commentary or output, in step.

## 7. Pacing

Text appears **character by character**, at a steady rate: 30 characters per second for the Explorer, 120 for the Pretender (S4.10), even though each message arrives whole.

**On the runner's side:**
- The runner writes a message only once 1.1 × (the previous message's characters ÷ its role's rate) has passed since it wrote the previous one. It waits the same way after the last message before writing `session-end` (D66).
- It generates the next message meanwhile, so generation is hidden whenever it takes less time than revealing the previous message. After a short message, such as a one-word command, it doesn't, and the wait shows as a pause before the next message. The multiplier, or a minimum pause, is to be tuned in trial runs so these waits feel even.

The runner is therefore about 10% slower than the display, and no backlog builds up in the browser.

**In the browser:**
- Each slot has a buffer of text that has arrived but isn't shown yet.
- Typing advances by the role's rate times the time since the last frame, with that time capped at 100 ms. So the display never hurries (S4.11), even after a tab was in the background, where typing nearly stops (D89).
- Any backlog that builds up anyway shrinks by itself, thanks to the runner's 10% slack: a 30-second backlog clears in about five and a half minutes.

A connected browser receives every event as soon as it is written, so its buffer holds the whole Session long before the stream expires.

## 8. Spend and sleeping

After each call, the runner reads the cost OpenRouter reports (`usage.cost`, D13). It adds that cost, or the configured estimate when the cost is unknown (D80), to `spend:{date}` and logs both numbers (S6.5).

**When the day's spend reaches the cap:**
- No new Session starts.
- Running Sessions finish.
- Every slot goes to `sleeping` as soon as nothing runs in it: idle slots and slots in an intermission at once, running slots when their Session ends. A sleeping slot shows "Machine is sleeping, come back tomorrow" in its style and starts nothing until midnight UTC (S6.2).

**If OpenRouter refuses a call because the key's daily limit is reached, or the prepaid credit has run out (D59):**
- The runner sets `sleeping:{date}`.
- It ends that Session with the `sleeping` ending; the browser shows the same notice below its last message.
- Every slot goes to `sleeping` as above.

**At midnight UTC**, the runner's checks start using the new date. It builds the key names from today's UTC date each time, so `spend:{new date}` and `sleeping:{new date}` don't exist yet. A missing spend key counts as 0 (Valkey's increment command treats it the same way), and a missing sleeping key means not sleeping. Sleeping slots then go back to `idle`. The old keys expire after two days: long enough to cover the whole day they count, with a margin for looking them up afterwards.

## 9. When things fail

| What fails | What viewers see | Why |
|---|---|---|
| web pod restarts (deploy, crash) | A short pause, then the text continues with nothing missing or repeated (S4.12) | Browsers reconnect with their cursor. The new pod reads Valkey (§5.1) |
| A viewer's connection drops | The same | The same |
| runner is stopped (deploy) | Running Sessions finish; no new one starts until the new runner is up, which takes up to the runner's shutdown wait | On shutdown, the runner waits for its running Sessions to end (D104). Any still running after the wait get `session-end: interrupted`, and their slots start their intermission |
| runner crashes, or its node restarts | Running Sessions end as *interrupted* | On start-up, the runner writes `session-end: interrupted` to each Session a crashed runner left running and starts its slot's intermission. Resuming instead comes in Phase 3 (D22, D103) |
| valkey restarts | A stall of a few seconds, then everything continues. If Valkey stays away for longer than about 40 s, running Sessions end as *interrupted* | The append-only file (D23) keeps the spend count, slot states and streams. The runner and web server reconnect and send their waiting commands. During a longer outage, the runner's liveness probe fails and Kubernetes restarts it; once Valkey is back, the new runner ends the Sessions left running ([runner component doc](components/runner.md#25-when-valkey-is-away)) |
| OpenRouter keeps failing | The *interrupted* ending | §6.2 |

## 10. Front end

React, built and served by Bun (D16). Details are in its [component doc](components/front-end.md). Its main parts:

- **Carousel:** the looping, snapping row of slots (S4.1–S4.3). It knows which slot is in focus and sends `POST /presence`.
- **Slot card:** one per slot. It renders by slot state:
  - the waiting state;
  - the Session;
  - the grey ending box (S4.16);
  - the fade to black (S4.17), and on it the intermission box;
  - the sleeping notice (S6.2).
- **Message box and typing:** described in §7. Message text is rendered as React *segments*, plain text or Codephrase, never as HTML strings, because model output is untrusted.
- **Styles:** each kind's theme tokens are CSS variables, scoped to the card with `data-kind="terminal"`. Layout rules refer only to the variables, so one layout serves every kind. The values come from the [terminal mockup](mockups/terminal.html).

## 11. Kubernetes

The manifests are a Kustomize base, with one folder per component under `deploy/base/`, and an overlay for the local cluster in `deploy/overlays/local/` (D10). Tilt builds the images and applies the overlay (D2, D5); the page is reached through the Gateway at `localhost:8080/explorer-and-pretender/` (D113, D133).

- **web:** a Deployment with two replicas (D25), reached through a ClusterIP Service inside the cluster. From Phase 2, visitors, and the author's machine, reach it through a Gateway implemented by Traefik, locally at `localhost:8080` ([Gateway doc](../phase-2/gateway.md)).
- **runner:** a Deployment with one replica and the Recreate strategy (D24). It needs no Service, because nothing connects to it. Its NetworkPolicy lets no other pod connect in, and lets it connect out only to DNS, to Valkey, and to port 443 on any public address (D57). The node's liveness probes still get in. Details are in its [component doc](components/runner.md).
- **valkey:** a StatefulSet with one replica (D28), keeping an append-only file on its volume (D23), reached through a headless Service named `valkey`. k3s provides volumes out of the box through its built-in `local-path` storage class, locally and in the cloud (Phase 2). A NetworkPolicy lets only web and runner pods connect to it (D42). Details are in its [component doc](components/valkey.md).
- **Health checks (D29):** web has readiness on `/readyz` (its reader loop has started and Valkey answers, D79) and liveness on `/livez` (the process only); valkey uses `valkey-cli ping` for both, timed as in D44; the runner has liveness on its own `/livez`, which fails when a slot loop stops ticking.
- **Memory:** request equal to limit, 128 MiB for web and runner, 64 MiB for Valkey (D26).
- **CPU:** a request of 50m per container and no limit (D30).
- **Configuration:** the settings of spec §7 come in as environment variables from ConfigMaps: one with the settings several components read, and one per component with its own. All are generated by Kustomize's configMapGenerator like every ConfigMap here (D45). The Tiltfile creates the API key's Secret from `.env` (D27), with a fixed name (D48); the runner gets it as a mounted file, read once at startup (D37). The Valkey passwords for development are fixed and live in the local overlay as a plain Secret (D49, D51).
- **Logs:** every component writes structured JSON logs to stdout, which `kubectl logs` and Tilt show (D47).
- **Security settings:** containers run as their images set them up, without extra hardening (D52).

**Development:** in the cluster, the web container runs Bun's dev server. Tilt syncs changed files into the running containers instead of rebuilding images, and restarts the web server after each sync, so that a change to the page shows after a browser reload ([front end doc §6](components/front-end.md#6-serving-and-building)).

**Local cluster:** `cluster.yaml` defines one k3s node (D34), run inside Docker by k3d on the same k3s release as production (D36), and a local image registry (D32), all created with ctlptl. The cluster's API listens on `127.0.0.1:6550`, on this machine only, so kubectl's address doesn't depend on the network (D64). Everything runs in the `exhibition` namespace (D35).

**Checking manifests (later, in CI):** build each overlay with `kustomize build` and validate the output against Kubernetes' schemas with [kubeconform](https://github.com/yannh/kubeconform).

## 12. Prompts

The prompts are in [`apps/runner/prompts/`](../../apps/runner/prompts/): `explorer.md`, sent as the Explorer's first user message, and one file per kind of Pretender, such as `terminal.md`, its system prompt. The author writes them; how they change is in the [changes guidance](../changes.md).

The runner replaces `<Codephrase>` with the Session's Codephrase.

**History:** the history needs no trimming in Phase 1: at 15 exchanges, with capped message lengths, a whole Session fits easily in every candidate model's context.
