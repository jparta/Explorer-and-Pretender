# Web server

The web server streams each Session's events and every slot's state to browsers over SSE, and records which viewers are present ([architecture §1 Overview](../architecture.md#1-overview)). It only reads Sessions and slot states; the only keys it writes are the presence keys. Two pods run side by side (D25), and neither keeps anything that can't be rebuilt from Valkey, so a browser can reconnect to either.

It also serves the page, which is described in the [front end doc](front-end.md). The server was built first, with a bare test page that the front end has since replaced (D73).

The endpoints and the SSE cursor are in the architecture ([§5 HTTP endpoints](../architecture.md#5-http-endpoints)), and the keys in its Valkey contract ([§3 Valkey contract](../architecture.md#3-valkey-contract)). This doc covers how the web server does its part.

## Decisions

| Decision | What it says |
|---|---|
| D14 | Hono for the endpoints and SSE |
| D21 | Presence as a heartbeat request, kept as expiring keys |
| D25 | Two replicas |
| D26, D30 | 128 MiB of memory, request equal to limit; a CPU request of 50m and no limit |
| D29, D76, D78, D79 | Readiness on `/readyz` (the reader loop has started and Valkey answers), every 2 s, waiting at most 1 s for Valkey; liveness on `/livez` (the process only), every 3 s, restarting after 3 failures |
| D46 | Its own Valkey user, `web`, whose permissions cover exactly the commands and keys this doc uses (checked against `deploy/base/valkey/users.acl`) |
| D70, D112 | NetworkPolicy: only Traefik may connect in on its port (D112, from Phase 2); it connects out only to DNS and Valkey |
| D71, D77 | Rollouts start a new pod before stopping an old one, so a ready pod is always there for a reconnecting browser |
| D74 | On shutdown, wait 5 s, then close the SSE connections (amends D72) |
| D75 | The Alpine variant of Bun's image, like the runner's |
| D81 | Limits per client address; presence is not tied to a connection |
| D110, D112 | Behind Traefik, the client address is the last `X-Forwarded-For` entry, trusted only from the pod range |
| D73 | The server first, with a test page; the React front end afterwards |
| D87 | The page reads the reveal rates from `GET /settings` |
| D101 | A reloaded page sends its cursor in the address, `?cursor=`, when it has no `Last-Event-ID` |
| D88 | Bun serves the imported page |

The rest of this doc is my own choices, each with its reason, for you to read through and object to.

## 1. What runs

| Object | Name | What it is for |
|---|---|---|
| Deployment | `web` | Two pods (D25), rolled out one extra pod at a time (D71), from the Alpine variant of Bun's image (D75) |
| Service | `web` | One stable name for both pods, and the list of the ready ones. Visitors come through the Gateway, whose Traefik reads that list and spreads requests across the pods itself, connecting to them directly ([Gateway doc §2](../../phase-2/gateway.md#2-a-requests-way-in)) |
| ConfigMap | `settings-<hash>` | The settings several components read ([shared component doc §4 Settings](shared.md#4-settings)) |
| ConfigMap | `web-config-<hash>` | The web server's own settings ([§5 Settings](#5-settings)) |
| Secret | `valkey-passwords` | Only its `web` entry is mounted ([Valkey component doc §6.1 Where the passwords come from](valkey.md#61-where-the-passwords-come-from)) |
| NetworkPolicy | `web` | Only Traefik may connect in, on the web port (D112); it may connect out only to DNS and Valkey (D70) |

The code goes in `apps/web/server/`, the page in `apps/web/client/`, and the manifests in `deploy/base/web/`.

## 2. How it works

Three parts work together inside each pod:

- **the reader loop,** one per pod: it follows Valkey's streams and passes every new entry on;
- **a connection handler** for each browser's `GET /events`: it sends that browser what it missed, then the reader loop's new entries;
- **the presence handler** for `POST /presence`: it refreshes the presence keys.

### 2.1 Two Valkey connections per pod

A blocking read holds up its whole connection. In a spike against a real Valkey, a `PING` sent on the same client during a 1.5 s `XREAD BLOCK` waited the full 1.5 s, while a `PING` on a second client answered in 1 ms. So each pod opens two connections:

- **the reader connection,** used only by the reader loop's blocking reads ([§2.2 The reader loop](#22-the-reader-loop-one-per-pod-shared-by-all-its-browsers));
- **the commands connection,** for every command that must answer at once:
  - the connection handlers' catch-up reads (`XREVRANGE`, `XRANGE`), which fetch what a browser missed;
  - the presence handler's two `SET`s;
  - the readiness check's `PING` ([§4 Health checks](#4-health-checks-d29-d76-d78-d79)).

  Had these shared the reader connection, each would wait behind a blocking read for up to its full 5 s; the readiness check would then fail although Valkey is fine.

Both log in as the `web` user and use the same client settings as the runner's: they keep reconnecting for as long as Valkey is away, and commands not yet sent wait in the client's offline queue meanwhile ([runner component doc §2.5 When Valkey is away](runner.md#25-when-valkey-is-away)).

### 2.2 The reader loop: one per pod, shared by all its browsers

Each pod runs one loop that follows Valkey and passes every new entry to the pod's connection handlers. With one reader loop per pod, Valkey sees two readers however many viewers there are.

**One read covers every stream the pod follows.** `XREAD BLOCK` takes a list of streams, each with the ID of the last entry already seen, and answers as soon as any of them has a newer entry. The loop follows the `slots` stream plus the stream of each Session that a slot's state currently names:

```
XREAD BLOCK 5000 STREAMS slots session:9f2c session:a71b <last id> <last id> <last id>
```

The answer lists the new entries per stream, and it can hold entries from several streams at once, for example a message in one Session and a new slot state. The loop passes each entry on, in order within its stream (an ID is `<milliseconds>-<sequence>`, and Valkey makes it grow within one stream), and orders entries of different streams by milliseconds only, since each stream counts its own sequence: within one millisecond their order is unknown, and they keep the order the read returned them in, the slots stream first. The loop remembers each stream's newest ID, and sends the read again. If 5 s pass without a new entry, Valkey answers "nothing", and the loop simply reads again; a shutdown doesn't wait for the timeout, since it closes the loop's connection ([§2.6 Shutdown](#26-shutdown-d74)).

At start-up, the loop begins each stream at its current last entry, so it passes on only what's new; anything older reaches a browser through its connection handler's catch-up read ([§2.3 A browser's connection](#23-a-browsers-connection-get-events)). The server listens before this start is done, because the start waits for Valkey if it's away ([§4 Health checks](#4-health-checks-d29-d76-d78-d79)).

**Following new Sessions.** The list of streams can't change while a read is waiting, and it doesn't need to: when a Session starts, the runner writes its stream's `session-start` first and the slot states after ([architecture §6.2 One Session, step by step](../architecture.md#62-one-session-step-by-step)). The new `slots` entry wakes the read. The loop then compares the new slot states with its list of streams:

- a slot shows a Session the loop doesn't follow yet: the loop adds that Session's stream, starting from the ID `0-0`, which means "from the beginning". By then the `session-start` is already in the stream, written just before the slot state; starting from the latest entry would skip it.
- a stream belongs to a Session that no slot shows any more, because its slot is now idle, sleeping, or showing a newer Session: the loop removes the stream from its list once it has passed on that Session's `session-end`. A Session in its intermission is still shown by its slot, so it stays until then. A Session that had already ended when the loop started is followed from its last entry, its `session-end`, which the loop therefore never passes on; the loop notes at start that the stream has ended, and removes it by the same rule.

**When Valkey restarts.** The waiting `XREAD` fails with "Connection closed" (seen in the spike). That's how Bun's client treats every command already sent when the connection drops: only commands not yet sent wait in the offline queue. The client reconnects within about 50 ms, so the loop catches the error and sends the read again with the IDs it remembers, so nothing is missed. Any other error is logged with its stack and retried after a pause that doubles with each failed read in a row, up to a maximum, and starts over after a successful read: a lasting fault then logs less often, at the price of noticing the recovery a little later.

### 2.3 A browser's connection: `GET /events`

When a browser opens `GET /events`, a connection handler starts for it. The handler has to send three things in order: every slot's state, what this browser missed (the *catch-up*), and from then on whatever the reader loop passes on (the *live* entries). The difficulty is the moment in between: entries keep arriving while the catch-up read runs.

The handler works in four steps:

1. **It subscribes to the reader loop:** it adds itself to the loop's list of listeners, so the loop passes it every new entry from now on. It doesn't send these to the browser yet; it keeps them in a list of its own, the *held* entries.
2. **It sends every slot's state:** the `slots` stream's last entry, read with `XREVRANGE slots + - COUNT 1` on the commands connection.
3. **It catches each slot up,** with `XRANGE` on the commands connection, from the cursor the browser sent back in its `Last-Event-ID` header, or else in the address (`?cursor=`, sent by a reloaded page, D101), if any. What it sends follows the three cases of [architecture §5.1 The SSE stream](../architecture.md#51-the-sse-stream).
4. **It sends the held entries, then each new one as it arrives.**

An entry that arrives in Valkey after the handler subscribed but before its catch-up read finished is in *both* lists: the catch-up read returns it, and the reader loop passed it on too. Those are the possible repeats. The handler skips them by comparing stream IDs: within one stream, IDs only grow, so it keeps the ID of the last entry it sent from each stream (`slots` and each Session's), and skips any entry whose ID isn't newer. Nothing can be missing either: every entry written after the handler subscribed reaches it through the reader loop.

**The cursor** in each message's `id:` field, which the browser sends back as `Last-Event-ID` (or a reloaded page as `?cursor=`, D101), names, per slot, the Session shown and the last entry sent, for example `0:9f2c@1763045000000-0;1:a71b@1763045012345-3;2:-`. The handler ignores a cursor's parts for slots at or past the slot count, and uses the rest: slots may have been removed since the cursor was written, and a huge slot number must not make the server build a huge cursor. A cursor it can't parse, including one with a stream ID too large for Valkey, is treated as none, so the browser gets what a new viewer gets, and the handler logs a warning. Refusing the connection instead would leave the browser stuck: `EventSource` stops reconnecting after an error response, and it would send the same cursor again anyway.

**Each message** carries one `SseEvent` as JSON ([architecture §4.3 What the browser receives](../architecture.md#43-what-the-browser-receives)): a Session event tagged with its slot, or every slot's state. The page checks it against the shared schema.

**Keeping the connection open.** Bun closes a connection that has sent nothing for its idle timeout. An SSE connection can be quiet for long, between Sessions or while the machine sleeps, so the handler sends an SSE comment line, which browsers ignore, more often than that (`KEEP_ALIVE_MS` in `main.ts`).

**A browser that leaves.** When the browser closes the page or loses its network, Bun cancels the response body of the `GET /events` request, which Hono reports through `stream.onAbort` (seen in the spike and the cluster run; Hono uses the request's abort signal only on Bun older than 1.2). The handler then unsubscribes from the reader loop and stops.

The handler uses Hono's `streamSSE` helper (D14), which writes the `id:` and `data:` fields and reports a closed connection.

### 2.4 Presence: `POST /presence`

The body is `{ focusedSlot: number }` ([architecture §5 HTTP endpoints](../architecture.md#5-http-endpoints)). The presence handler checks it against a schema, and checks that `focusedSlot` is a slot index below the slot count, the length of the latest slot states the reader loop has seen. The slot count changes only when the runner restarts with a new count, and the reader loop sees the runner's new slot states within milliseconds. Until the page has received them too, it may send an index that no longer exists; that request gets a `400`, and the page's next heartbeat uses the new list.

It then sets two keys, each with its expiry:

- `presence`, expiring after `PRESENCE_EXPIRE_SECONDS` (a setting in `web-config`);
- `watching:{focusedSlot}`, expiring after `WATCHING_EXPIRE_SECONDS` (a constant in the shared package).

It answers `204 No Content`, or `400 Bad Request` naming what's wrong with the body. Right after start-up, before the reader loop has seen any slot states, the slot count isn't known yet; it then answers `503 Service Unavailable`, and the page's next heartbeat tries again. The keys only expire; the handler never deletes them, since another viewer may still be refreshing the same key ([architecture §3 Valkey contract](../architecture.md#3-valkey-contract)).

### 2.5 Limits per client address (D81)

Each pod limits, per client address, how many event connections are open at once and how many requests arrive in a window of time; the values are in `web-config`. The window slides: a request counts for one window's length from when it was made, and a refused one doesn't count. Beyond either limit the answer is `429`. The health checks don't count, and the page's own files never reach these limits (D88).

Consequences:

- The counts are in memory, so each of the two pods counts on its own.
- An IPv6 address counts per /64 block, the block one visitor usually holds, so switching addresses within it doesn't get around the limits; an IPv4 address counts on its own.
- A browser doesn't reconnect by itself after `/events` answers with an error, so the page opens a new connection itself (D86).
- Behind Traefik, the address that counts is the one Traefik saw, read from `X-Forwarded-For` only when the request comes from the pod range in `TRUSTED_PROXY_CIDR` ([Gateway doc §3](../../phase-2/gateway.md#3-the-visitors-address)). A request that doesn't come from that range, such as one through a `kubectl port-forward` made by hand, counts under its own peer address, which is the same for every such request.
- Presence is not tied to an event connection (D81): anything that sends the presence request keeps Sessions running, bounded by the daily spend cap.

### 2.6 Shutdown (D74)

On SIGTERM, Kubernetes has already removed the pod from the Service's endpoint list, the list of pods the Service sends connections to. A pod then:

1. waits 5 s, so every node's routing has caught up and no new connection reaches it. Meanwhile it keeps serving its open connections as usual;
2. closes its open SSE connections; their browsers reconnect, now to the other pod, and resume from their cursors (S4.12);
3. stops the reader loop, which closes its own Valkey connection so that the read under way ends at once, even while Valkey is away, then closes the other connection and exits. A loop that is still starting, waiting for Valkey, is ended the same way, and that doesn't count as a failed start.

That should take a little over 5 s, the wait in step 1; this hasn't been timed in the cluster. Kubernetes gives a pod 30 s to exit by itself before it kills it, so there's room to spare.

The other way a pod ends is a failed start of the reader loop: it logs the error with its stack and exits with code 1 at once, without these steps, and Kubernetes restarts it. The start doesn't fail while Valkey is merely away, since it waits in the client's offline queue; a failure means something is wrong, such as Valkey refusing a command. Its open connections, if any, are cut without step 2.

### 2.7 The page and `GET /settings` (D87, D88)

Bun serves the page and its files itself ([front end doc §6](front-end.md#6-serving-and-building)); every other request goes to the Hono app. `GET /settings` answers with the reveal rates the page types at, in the shape of `PageSettings` in the shared package.

## 3. Logs

One JSON object per line on stdout (D47), like the runner's. What gets logged: start-up, each SSE connection opened and closed (with how many are open), an unreadable cursor, a refused presence request, Valkey errors in the reader loop, and shutdown. Errors caught at the top level are logged with their stack.

## 4. Health checks (D29, D76, D78, D79)

- **`/readyz`** answers `503` until the reader loop has started ([§2.2](#22-the-reader-loop-one-per-pod-shared-by-all-its-browsers)); after that it sends `PING` on the commands connection and answers `200` if Valkey answers within 1 s, `503` otherwise. Once a `PING` has been answered, a later probe that finds the client disconnected answers `503` at once without sending one: it would only wait in the offline queue, one more every 2 s. Before the first answer it can't tell, because a client that hasn't sent a command yet reports itself as not connected.
- **`/livez`** answers `200` while the process runs.

**While Valkey is away,** `/readyz` fails on both pods, and Kubernetes removes them from the Service's endpoint list: the Service sends them no new connections. That's all a failed readiness check does. The pods keep running and aren't restarted (only a failed liveness check restarts a container), and the connections they already have stay open, since the routing only steers new ones. Those browsers get the waiting entries once Valkey is back, and the pods rejoin the Service at their next successful check.

**Starting while Valkey is away.** The reader loop's start reads where each stream stands, and those reads wait in the client's offline queue until Valkey answers. If the server only began listening after that, a pod started during an outage would fail `/livez` from its first second, since nothing answers on its port, and Kubernetes would restart it about every 9 s (D78). So the server listens first and starts the loop afterwards: `/livez` answers at once and the pod stays up, `/readyz` answers `503` until the loop has started so the Service sends the pod nothing, and the loop starts reading when Valkey is back. This is a second condition on D76's readiness (D79), not a change to its timing.

## 5. Settings

| Setting | Variable | Where it's set |
|---|---|---|
| Time without viewers before a Session stops | `PRESENCE_EXPIRE_SECONDS` | `web-config` |
| What one client address may do (D81) | `CLIENT_MAX_OPEN_CONNECTIONS`, `CLIENT_MAX_REQUESTS_PER_WINDOW`, `CLIENT_REQUEST_WINDOW_SECONDS` | `web-config` |
| The pod range a proxy's `X-Forwarded-For` is trusted from (D110) | `TRUSTED_PROXY_CIDR` | `web-config` |
| Valkey's address | `VALKEY_HOST`, `VALKEY_PORT` | `web-config` |
| The port the server listens on | `PORT` | `web-config` |

The web server passes the reveal rates in `settings` on to the page (D87). No setting has a default in the code: a missing one stops start-up with an error naming it.

## 6. Kubernetes

- **Probes:** as in [§4 Health checks](#4-health-checks-d29-d76-d78-d79), on the web port.
- **NetworkPolicy (D70, D112):** incoming connections on the web port only from Traefik's pods in `kube-system`; outgoing only to DNS (port 53, UDP and TCP) and to the Valkey pods on Valkey's port. A port forward made by hand reaches the pod through the node, so the policy doesn't affect it.
- **Rollouts (D71):** `maxSurge: 1`, `maxUnavailable: 0`.
- **Shutdown (D74):** the pod keeps Kubernetes' default grace period of 30 s; shutting down takes a little over 5 s ([§2.6 Shutdown](#26-shutdown-d74)).
- **Development:** Tilt syncs changed files into the running container and restarts the server after each sync, with its `restart_process` extension rather than `bun --watch` as for the runner (D102); the page is served by Bun's dev server ([front end doc §6](front-end.md#6-serving-and-building), D16). The image on its own serves the built page.

## 7. Failure behaviour

| What happens | What the web server does |
|---|---|
| A browser's connection drops | The browser reconnects with its cursor, to either pod, and gets what it missed ([§2.3](#23-a-browsers-connection-get-events)) |
| A web pod restarts or is replaced | Its browsers reconnect to the other pod ([§2.6 Shutdown](#26-shutdown-d74)) |
| Valkey restarts | The reader loop reads again from its remembered IDs ([§2.2](#22-the-reader-loop-one-per-pod-shared-by-all-its-browsers)); commands not yet sent wait in the offline queue; readiness fails meanwhile |
| A web pod starts while Valkey is away | It listens at once and answers `/livez`, so it isn't restarted; `/readyz` answers `503` until its reader loop has started, which happens once Valkey answers ([§4 Health checks](#4-health-checks-d29-d76-d78-d79)) |
| Valkey stays away | Open connections stay open and quiet; both pods are taken out of the Service's endpoint list, so no new connections reach them, but they keep running ([§4 Health checks](#4-health-checks-d29-d76-d78-d79)); everything resumes once Valkey is back |
| A slot state or stream entry doesn't match its schema | It's logged and skipped, as in the runner |

## 8. Testing

Tests check behaviour at the boundaries, against a throwaway Valkey with the cluster's user list, logged in as the `web` user, so a missing permission fails them (as for the runner):

- **The reader loop:** entries reach a subscribed listener; a new Session's stream is followed from its `session-start`; an ended Session's stream is removed from the loop's list after its `session-end` has been passed on, or, for a Session that had ended before the loop started, once no slot shows it; reading resumes after Valkey restarts, with nothing missed; a stop returns while a read is stuck, and ends an unfinished start without an error; entries of different streams written in the same millisecond come slots stream first.
- **`/events`:** a new viewer gets the slot states, then `session-start` and the latest message (S4.8); a reconnect with a cursor gets exactly what it missed, with no gaps or repeats, including entries written during its catch-up; a reconnect that finds nothing new leaves the browser's cursor as it was, so a second reconnect resumes from the same place; a cursor whose Session has ended gets the rest of that stream, then the current Session; an unreadable cursor counts as none; parts for slots the server doesn't have are ignored and the rest still count.
- **Limits:** requests and open connections beyond the limits are refused, per address, and allowed again after the window or a closed connection; health checks are never limited.
- **`/presence`:** sets both keys with their expiries; refuses a body that doesn't match, or a slot index beyond the slot count; answers `503` before the slot count is known.
- **`/settings`:** answers with the configured reveal rates.
- **Health checks:** `/readyz` answers `503` until the reader loop has started, while `/livez` answers `200`. `/readyz` sends no `PING` while the client that answered before is disconnected.
- **Shutdown:** the SSE connections close after the wait.
- **The visitor's address:** the connection's address counts unless it is in the trusted range; from the range, the last `X-Forwarded-For` entry counts, and the connection's address when the header is missing or empty.
- **End to end:** checked by hand in the cluster: the page and `/events` through the Gateway, and a pod's shutdown.

## Sources

- [Hono: streaming helpers](https://hono.dev/docs/helpers/streaming), version 4.13.18, the latest release older than two weeks (checked November 2026)
- [Valkey: XREAD](https://valkey.io/commands/xread/), [Valkey: streams](https://valkey.io/topics/streams-intro/) (checked November 2026)
- [Kubernetes: Pod termination](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#pod-termination), [Kubernetes: Service](https://kubernetes.io/docs/concepts/services-networking/service/) (checked November 2026)
- [Bun: HTTP server](https://bun.com/docs/api/http) (checked November 2026)
- [MDN: Server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) (checked November 2026)
