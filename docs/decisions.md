# Decisions

Project-wide decision log. Newest last. Each entry records what was decided, what else was considered, and why.

Entries are numbered D1, D2, … in the order they were made, and other documents refer to them by that number. A number is never reused, and entries aren't deleted. An entry that a later decision replaces entirely says *Superseded by D…* under its heading. An entry that a later decision changes only in part gets a short note there instead, saying what changed and where. Likewise, S-numbers such as S2.4 refer to requirements in a phase's spec.

Decisions are made by the project author. AI assistants helped research options and draft entries; each entry records the author's choice.

## D1 — Kubernetes from the start, no Docker Compose

**Decision:** Develop and run locally on Kubernetes from Phase 1. No Compose file.

**Alternatives:** Compose in Phase 1, Kubernetes from Phase 2; or keep both permanently.

**Why:** Compose would be written, kept in sync and then retired — extra work and one more thing to think about. Learning Kubernetes is the point of the project and would happen in Phase 2 anyway; doing it first moves that work rather than adding it. Dropping Compose doesn't drop the quick start: after cloning, the project should still be running within a couple of commands. The difference is the prerequisites: Docker, kind and Tilt instead of Docker alone. Cost: the first working demo arrives later.

## D2 — Tilt for the local development loop

**Decision:** Use Tilt to build images, deploy to the local cluster and live-update code.

**Alternatives:** Skaffold, DevSpace, plain `kubectl` and scripts.

**Why:** Tilt is actively maintained (monthly releases as of October 2026) and its dashboard shows every component's status and logs side by side. Skaffold's repository will be archived on 29 January 2027 with no named successor. DevSpace's last stable release was April 2026. Plain scripts would mean rebuilding Tilt's watch-build-deploy loop by hand.

**Watch out:** Tilt only rewrites image references in manifests it deploys. Jobs created at runtime (Phase 2) need the image reference passed another way, e.g. through an environment variable.

## D3 — Runner, web and Redis as separate components

*The store is now Valkey instead of Redis (D18), and Sessions travel through Streams instead of pub/sub (D19); the split into three components stays as decided here.*

**Decision:** Split the system from the start into a runner (runs Sessions), a web tier (serves viewers) and Redis pub/sub between them.

**Alternatives:** One process doing everything, split later.

**Why:** Redeploying the website restarts the web pods; if Sessions ran there, every live Session would die with each deploy. Even with a single web replica, a rolling update briefly runs the old and new pod side by side, and both must see the same Sessions. Pods don't share memory, so Sessions have to be published somewhere every web pod can read. Phase 2 moves Sessions into their own Jobs, which need that channel anyway, so splitting from the start avoids a refactor.

## D4 — Server-Sent Events for live viewing

**Decision:** Stream Sessions to browsers with Server-Sent Events.

**Alternatives:** WebSockets, long polling.

**Why:** Data only flows from server to viewer. SSE is plain HTTP, reconnects automatically and resumes with `Last-Event-ID`. WebSockets add a client-to-server channel we don't need, plus manual reconnects and keepalives.

## D5 — Gateway API for incoming traffic

**Decision:** Route incoming traffic with the Gateway API, locally and in production. Routing arrives in Phase 2; in Phase 1 the web tier is reached through Tilt's port forwarding.

**Alternatives:** The Ingress API.

**Why:** The Kubernetes project recommends the Gateway API for new work. Ingress is frozen — not removed, but no longer developed — and its most common controller, ingress-nginx, was retired in March 2026 with no further security fixes. k3s ships Traefik, which supports the Gateway API once enabled.

## D6 — Self-managed k3s in the cloud

**Decision:** Phase 3 runs k3s on a cloud VM provisioned with OpenTofu.

**Alternatives:** A managed cluster (EKS, GKE, AKS, DigitalOcean, Linode).

**Why:** Running the cluster ourselves is a learning goal and part of what the project demonstrates: provisioning the VM with OpenTofu and operating Kubernetes on it. k3s is certified Kubernetes in a single small binary, so one small VM is enough and the manifests are unchanged. It is also somewhat cheaper, but only by a few euros a month against providers with a free control plane, so cost is not the main reason. Cost: OS updates, Kubernetes upgrades, backups and security are ours to handle.

## D7 — kind for the local cluster

*Superseded by D36.*

**Decision:** Run the local development cluster with kind.

**Alternatives:** Docker Desktop's built-in cluster, minikube.

**Why:** The cluster is defined in a config file in the repo, which is good developer experience and shows reviewers exactly what runs. kind is the standard choice for Kubernetes in CI/CD (e.g. GitHub Actions). Docker Desktop's cluster mainly saves image loading, which Tilt does automatically for kind. minikube has handy add-ons, but they won't be available on k3s in the prod deployment anyway. We'll install what we need ourselves, portably.

**Note:** Docker Desktop is still needed as the engine kind runs on.

## D8 — OpenRouter as the LLM provider

**Decision:** Call the models through OpenRouter.

**Alternatives:** Each model's own provider directly (Anthropic, OpenAI, DeepSeek, …).

**Why:** One key and one OpenAI-compatible API reach every candidate model, which suits trial runs across several. Each response reports its own cost, and a key can carry a daily spending limit that resets at midnight UTC. The spec's OpenAI-compatible constraint keeps switching away possible.

**Sources:** [key limits and resets](https://openrouter.ai/docs/api/api-reference/api-keys/create-a-new-api-key.md), [cost in every response](https://openrouter.ai/docs/use-cases/usage-accounting) (checked November 2026).

## D9 — One repository with workspaces

**Decision:** Keep the front end, web server, runner and shared code in one repository as separate workspaces.

**Alternatives:** Separate folders without shared packages; separate repositories.

**Why:** Shared code, above all the Session event types, lives in one package that every part imports, so a change to an event is checked everywhere at once.

## D10 — Kustomize for Kubernetes manifests

**Decision:** Write the manifests as a Kustomize base plus overlays.

**Alternatives:** Plain YAML, Helm.

**Why:** Kustomize is built into `kubectl` and keeps the manifests plain YAML. A shared base with small overlays for the local cluster and, in Phase 3, the cloud avoids duplicating them. Helm's templating and packaging are more than one app needs.

## D11 — The exhibition counts spend, the provider limit backs it up

**Decision:** The exhibition counts each call's reported cost against the daily $2 cap. The API key's daily limit at the provider, 10% above the cap, is a backstop. The margin lets running Sessions finish after the cap is reached.

**Alternatives:** The provider's key limit alone, with no count of our own.

**Why:** Safer. The key limit lives in the provider's dashboard, outside the repo, so a key created without one would leave only the prepaid balance as a cap. With both, either one holds if the other fails, and the prepaid balance remains the absolute ceiling. Cost: a counter to store, reset at midnight UTC and keep correct across restarts.

## D12 — TypeScript for the whole stack

**Decision:** Write the front end, web server and runner in TypeScript.

**Alternatives:** A different language for the back end (for example Go or Python), with TypeScript only in the front end.

**Why:** TypeScript is mature for front-end work, and one language across the stack lets the front end and back end share types, above all the Session event payload (see D9).

## D13 — The `openai` package as the LLM client

**Decision:** The runner calls OpenRouter through the official `openai` npm package, with its base URL set to OpenRouter.

**Alternatives:** OpenRouter's own SDK (`@openrouter/sdk`); the Vercel AI SDK with its OpenRouter provider.

**Why:** It is the most mature of the three, and it keeps the code on the OpenAI-compatible API the spec requires, so moving away from OpenRouter means changing only the address. OpenRouter's SDK is still in beta, and the Vercel AI SDK brings far more than the runner needs. Cost: OpenRouter's extra response fields, such as each call's cost, are missing from the package's types, so we add a small type for them.

**Sources:** [OpenRouter usage accounting](https://openrouter.ai/docs/cookbook/administration/usage-accounting.md), [OpenRouter TypeScript SDK (beta)](https://openrouter.ai/docs/client-sdks/typescript/overview.md) (checked November 2026).

## D14 — Hono for the API and SSE

**Decision:** The web server's API and SSE endpoints use Hono.

**Alternatives:** The runtime's own server alone (for example `Bun.serve`), Express 5, Fastify 5.

**Why:** Hono is lightweight but brings the essentials: an SSE helper that handles formatting, disconnects and keep-alive pings, ready-made middleware, and route tests without a running server. It is built on web standards, so the same code runs on Node, Bun and other runtimes, and the runtime can be changed by swapping an adapter.

**Sources:** [Hono streaming helpers](https://hono.dev/docs/helpers/streaming), [the story of Hono, from its creator](https://www.plushcap.com/content/cloudflare/blog/cloudflare-the-story-of-web-framework-hono-from-the-creator-of-hono) (checked November 2026).

## D15 — Bun as the runtime

**Decision:** Run the web server and runner on Bun.

**Alternatives:** Node.js 26 LTS; Deno.

**Why:** One tool covers installing, running and testing, so the setup is simpler. Bun also brings new ideas worth having experience with. This is not a project that must avoid downtime, so Bun's support model is acceptable: only the newest 1.x release gets fixes, and upgrades inside 1.x have occasionally changed behaviour. Leaving Bun later would take about a day, since Hono (D14) runs on Node by swapping its adapter. Deno was ruled out because its team joined Cloudflare in October 2026 and independent runtime development is set to end about a year later. Bun is owned by Anthropic, whose model helped research this choice.

**Sources:** [Bun security policy](https://www.GitHub.com/oven-sh/bun/security), [Bun v1.1.27 release notes](https://bun.com/blog/bun-v1.1.27), [Node.js release schedule](https://nodejs.org/fr/blog/announcements/evolving-the-nodejs-release-schedule), [Deno team joins Cloudflare](https://alternativeto.net/news/2026/10/deno-team-joins-cloudflare-as-runtime-development-winds-down/) (checked November 2026).

## D16 — Bun builds the front end

**Decision:** Develop and build the React front end with Bun's own tools: its dev server with hot reloading during development, and its bundler (`bun build`) for production.

**Alternatives:** Vite, run by Bun.

**Why:** One less moving part: Bun already runs, tests and installs everything else. Vite is more mature and has more plugins, but a single React page doesn't need them. Cost: Bun's front-end tooling is younger, and its dev server is built around the server code importing the page. Switching to Vite later is possible since the React code itself doesn't change.

**Sources:** [Bun full-stack dev server](https://bun.com/docs/bundler/fullstack), [Bun hot reloading](https://bun.com/docs/bundler/hmr), [Bun vs Vite (Vercel)](https://vercel.com/i/bun-vs-vite) (checked November 2026).

## D17 — `bun install` as the package manager

**Decision:** Manage packages and workspaces with `bun install`.

**Alternatives:** pnpm.

**Why:** It comes with Bun, so there is nothing extra to install in images or on a developer's machine, and it covers most of what pnpm does: workspaces, isolated installs (the default for new workspaces) and blocking dependencies' install scripts unless they are trusted.

**Sources:** [bun install](https://bun.com/docs/pm/cli/install), [isolated installs](https://bun.com/docs/install/isolated), [Bun v1.3.2 release notes](https://bun.com/blog/bun-v1.3.2) (checked November 2026).

## D18 — Valkey as the data store

**Decision:** Use Valkey, the Linux Foundation's fork of Redis, for the store shared by the runner and the web server (D3), in place of Redis.

**Alternatives:** Redis 8.

**Why:** Open-source development of the Redis code base is now concentrated in Valkey, and the Linux Foundation, which owns the project, is a neutral home whose stewardship we trust: no single company can change the licence, as Redis Ltd. did in 2024. For the commands this project uses the two are the same, so switching later is an image change.

**Sources:** [Redis vs Valkey: understanding the fork](https://oneuptime.com/blog/post/2026-03-31-redis-redis-vs-valkey-understanding-the-fork/view), [Redis lost most of its external contributors](https://devclass.com/2025/04/01/one-year-ago-redis-changed-its-license-and-lost-most-of-its-external-contributors/), [Valkey vs Redis in 2026](https://betterstack.com/community/comparisons/redis-vs-valkey/) (checked November 2026).

## D19 — Valkey Streams for Session events, one stream per Session

**Decision:** The runner appends each Session's events to a Valkey Stream of its own. The web server reads them from there. The stream expires one minute after the Session ends, so a viewer who reconnects just then still gets the ending, and a length limit guards against a runaway Session.

**Alternatives:** Pub/sub, which delivers each message to whoever is subscribed at that moment and stores nothing. D3 originally named pub/sub; this replaces it.

**Why:** A stream keeps events until it is deleted, so nothing is lost while a web server pod restarts or a viewer's connection drops: the browser reconnects with the ID of the last event it saw (SSE's `Last-Event-ID`) and reading resumes from there, on whichever pod answers. Gaps like that would look glitchy, and rolling updates make restarts routine. A viewer who joins mid-message can be shown that message from its start instead of mid-sentence. And keeping finished streams would make replaying Sessions from the beginning possible later. One Session's stream is roughly 120 KB, so storage is not a concern.

**Cost:** More code and concepts than pub/sub: entry IDs, blocking reads, trimming and expiry. Streams make smooth reconnects possible, not automatic; the web server and client still have to pass IDs along correctly. They do not help when the runner restarts: the Session itself is then interrupted.

**Sources:** [Valkey Streams introduction](https://valkey.io/topics/streams-intro/), [Server-sent events and `Last-Event-ID` (HTML standard)](https://html.spec.whatwg.org/multipage/server-sent-events.html) (checked November 2026).

## D20 — The web server serves the front end

**Decision:** Hono, in the web server, serves the front end's built files (D16) alongside the API and SSE.

**Alternatives:** A separate static file server (nginx or Caddy) in its own pod; a CDN or object storage.

**Why:** This is a small app, and it is much simpler without another server. The components stay the three of D3, the browser talks to a single address, so no routing or CORS is needed in Phase 1, and it fits Bun's dev server, which is built around the server serving the page. Cost: every front-end change replaces the web pod, which D19 makes harmless to viewers, and the front end and server cannot be deployed separately.

*Amended by D88: Bun serves the page's files itself, not Hono.*

## D21 — Presence reported by a heartbeat request, kept as expiring keys

**Decision:** Each open page holds one SSE connection that carries all slots' events and their status. Separately, while its tab is active, the page sends `POST /presence` with the slot in focus whenever focus or visibility changes and every few seconds otherwise. The web server records presence and watching as Valkey keys that expire unless refreshed. The runner reads them: it starts a Session when a watched slot is idle, and stops running Sessions when nobody is present. The key names and expiry times live in the shared package (D9), so the web server and runner use the same definitions.

**Alternatives:** Treating an open SSE connection as presence; putting the focused slot in the SSE address; counting viewers with a counter that goes up and down.

**Why:** A background tab keeps its connection open so its Session keeps appearing (spec S4.9) but is not present, so the connection cannot be the signal. Putting the focus in the address would mean reconnecting on every focus change. Expiring keys repair themselves: a web pod that crashes never gets to decrease a counter, which would stay wrong, while a key it stops refreshing simply expires. One endpoint covers both keeping Sessions alive and starting them, and slot status reaches the page over the SSE connection it already has.

## D22 — A runner restart interrupts Sessions in Phase 1; resuming them waits for Phase 2

**Decision:** In Phase 1, when the runner restarts, its running Sessions end as interrupted. Resuming them after a restart is Phase 2 work.

**Alternatives:** Resume Sessions already in Phase 1, rebuilding their history from their streams in Valkey.

**Why:** Phase 2 moves each Session into its own Kubernetes Job, which changes what a restart is: Kubernetes retries a failed Job pod, and resuming is what such a retry needs. Designing it once, together with Jobs, avoids building it twice. Valkey's persistence (D23) keeps the streams that resuming will rebuild from.

## D23 — Valkey keeps an append-only file on a volume

**Decision:** Valkey writes every change to an append-only file (AOF) on a persistent volume, flushed to disk every second.

**Alternatives:** No persistence; periodic snapshots (RDB).

**Why:** Correctness: a Valkey restart loses at most about a second of writes, so the day's spend count survives restarts as D11 requires, and so do Session streams, which resuming in Phase 2 (D22) rebuilds from. Snapshots could lose minutes.

**Sources:** [Valkey persistence](https://valkey.io/topics/persistence/) (checked November 2026).

## D24 — One runner, replaced with the Recreate strategy

**Decision:** The runner runs as a single replica, and its Deployment uses the Recreate strategy: the old pod stops before the new one starts.

**Alternatives:** The default RollingUpdate strategy, which starts the new pod before stopping the old one, with a lock in Valkey so two runners don't drive the same slot.

**Why:** The runner's slot loops assume they are the only ones deciding when a slot starts a Session. Recreate guarantees one runner at a time without any locking. Cost: a few seconds without a runner during each update, and running Sessions are interrupted (D22).

**Sources:** [Deployment strategies](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#strategy) (checked November 2026).

## D25 — Two web replicas

**Decision:** The web Deployment runs two replicas.

**Alternatives:** One replica.

**Why:** It shows that the web pods are stateless: either pod can serve any viewer, and a viewer who reconnects to the other pod continues where they were. Cost: a little more memory.

## D26 — Memory sizes

**Decision:** Each container's memory request equals its limit: 128 MiB for web and runner, 64 MiB for Valkey.

**Alternatives:** No requests or limits; limits above requests.

**Why:** Bun idles at roughly 30–50 MB, and Valkey's data here is a few megabytes, so these leave room while keeping the whole app small enough for a small cloud VM in Phase 3. A request equal to the limit means the scheduler reserves exactly what the container may use, so a node never promises more memory than it has. To be checked against measured usage.

**Sources:** [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) (checked November 2026).

## D27 — Tilt creates the API key's Secret from `.env`

**Decision:** In development, the Tiltfile creates the Kubernetes Secret holding the API key from the `.env` file at the repository root.

**Alternatives:** Kustomize's secretGenerator with `.env` moved into the local overlay's folder; secretGenerator reading the root `.env` with Kustomize's file-loading restriction turned off.

**Why:** `.env` stays at the repository root, which keeps the README's setup steps simple, and nothing about the key ends up in the manifests. Tilt is only used in development, so Phase 3 needs its own way to provide the key.

**Sources:** [Kustomize secretGenerator](https://kubectl.docs.kubernetes.io/references/kustomize/kustomization/secretgenerator/) (checked November 2026).

## D28 — Valkey runs as a StatefulSet

**Decision:** Valkey runs as a StatefulSet with one replica. Its volume comes from the StatefulSet's volume claim template, and a headless Service gives it a stable name.

**Alternatives:** A Deployment with a separately written PersistentVolumeClaim and the Recreate strategy.

**Why:** A StatefulSet is made for this case: it creates the volume claim itself, gives the pod a stable identity (`valkey-0`) that keeps the same volume across restarts, and never runs two pods with the same identity at once, so two Valkey processes can't write the same file. It is also the standard pattern for databases on Kubernetes, which is worth learning.

**Sources:** [StatefulSets](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/), [headless Services](https://kubernetes.io/docs/concepts/services-networking/service/#headless-services) (checked November 2026).

## D29 — Health checks

*Amended by D79: the web server's readiness has a second condition.*

**Decision:**
- **web:** a readiness probe on `/readyz`, which checks that Valkey answers, and a liveness probe on `/livez`, which checks only the process.
- **valkey:** `valkey-cli ping` for both readiness and liveness.
- **runner:** a liveness probe on a small `/livez` endpoint of its own, which fails when a slot loop has stopped ticking. It has no readiness probe, since nothing sends it traffic.

**Alternatives:** For the runner, no probe (Kubernetes then only notices if the process exits), or a command probe checking a file the loops touch.

**Why:** Readiness and liveness answer different questions. Readiness keeps traffic away from a web pod that can't reach Valkey; liveness restarts a container that is stuck. Liveness checks only the container itself, so an outage elsewhere doesn't restart healthy pods. The runner's endpoint catches a hung loop, which no probe would, more simply than a file-based command probe.

**Sources:** [Liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) (checked November 2026).

## D30 — CPU requests without limits

**Decision:** Each container requests 50m of CPU (a twentieth of a core) and has no CPU limit.

**Alternatives:** Requests and limits, for example 50m requested and at most 500m.

**Why:** The containers mostly wait on the network, so they are very unlikely to use up the node's CPU. The request makes sure the scheduler can place every pod and, should the node ever run short of CPU, gives each container the same share. Without a limit, a container can use spare CPU freely and is never throttled while the node is idle.

**Sources:** [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) (checked November 2026).

## D31 — The runner writes whole messages

*The Secret is now called the Codeword (D60); the rest stays as decided here.*

**Decision:** The runner waits until a model has finished its message, then writes the whole message to the Session's stream as one event. It asks the model for the next message as soon as the previous one is written, so generating overlaps with the browser revealing it.

**Alternatives:** Fragments: forwarding the model's output in pieces of about five tokens while it is being generated. This was the earlier plan, agreed in October 2026 but not recorded as a decision. Its reason was that text starts appearing about a second after the model starts, with no wait for the whole message.

**Why:** A message is either in the stream in full or not at all, since one write can't be half done. That keeps resuming after a crash (Phase 2, D22) simple: with fragments, a message cut off midway could only be left unfinished or withdrawn and regenerated, because continuing a partial answer (prefill) is supported by fewer and fewer models. Whole messages also need no streaming from the provider, make the events simpler, let the runner check a message for the Secret before anyone sees it, and give a viewer who joins mid-message the whole message at once. Cost: before each message, the model's full generation time instead of its time to the first word. Mostly that is hidden behind revealing the previous message, but after a short message it shows as a pause; how the pacing evens this out is to be tuned in trial runs.

**Sources:** [OpenRouter API reference (assistant prefill)](https://openrouter.ai/docs/api-reference/overview.md), [Anthropic migration guide (prefill not supported on newer models)](https://platform.claude.com/docs/en/about-claude/models/migration-guide.md) (checked November 2026).

## D32 — A local image registry, set up with ctlptl

*The cluster is now k3d instead of kind (D36); the registry stays as decided here.*

**Decision:** The local kind cluster is created with ctlptl together with a local image registry. Tilt pushes built images to the registry, and the cluster pulls them from there.

**Alternatives:** Plain kind, with Tilt copying each built image into the cluster (`kind load`).

**Why:** Pushing to a registry moves only the image layers that changed, so rebuilds reach the cluster faster; Tilt's own docs recommend it for kind. It also matches production, where the cluster pulls its images from a registry. Cost: ctlptl, a small tool from the Tilt team, is one more prerequisite.

**Sources:** [Tilt: choosing a local dev cluster](https://docs.tilt.dev/choosing_clusters.html), [ctlptl](https://github.com/tilt-dev/ctlptl) (checked November 2026).

## D33 — The local cluster runs the same Kubernetes minor version as k3s

*Superseded by D36.*

**Decision:** The kind node image is pinned to the Kubernetes minor version of k3s's stable channel, currently 1.36, and updated together with it.

**Alternatives:** Leave the version to kind's default, which changes with each kind release, so two developers with different kind versions get different clusters.

**Why:** Development and production stay alike: a manifest that works locally works on the k3s cluster of Phase 3. Pinning also means everyone who clones the repo gets the same cluster. The patch versions may differ slightly, since kind and k3s publish builds separately.

**Sources:** [kind releases](https://github.com/kubernetes-sigs/kind/releases), [k3s v1.37.X release notes (stable channel at v1.36.3)](https://docs.k3s.io/release-notes/v1.37.X) (checked November 2026).

## D34 — One node locally

**Decision:** The local cluster has a single node.

**Alternatives:** A control-plane node plus worker nodes, to show pods being spread across machines.

**Why:** Phase 3 runs on a single VM, so one node matches production, and it is the simplest and lightest setup. Showing multi-node scheduling is not a goal of the project.

## D35 — A dedicated namespace

**Decision:** All of the exhibition's objects live in their own namespace, `exhibition`.

**Alternatives:** The `default` namespace.

**Why:** Control: everything the exhibition runs is listed and can be removed together, apart from anything else in the cluster. Phase 2's permissions for the session controller will also be granted per namespace.

## D36 — k3d for the local cluster, running the same k3s release as production

**Decision:** The local cluster runs k3s inside Docker with k3d, created by ctlptl together with the local registry (D32). The k3s image is pinned to the release on k3s's stable channel, currently `v1.37.2+k3s1`, and updated together with it. This replaces D7 (kind) and D33 (kind's node image matched to k3s's minor version).

**Alternatives:** Keep kind with its node image pinned to k3s's minor version (D7, D33).

**Why:** Development runs the same software as production (k3s, D6), not only the same Kubernetes version. k3s's built-in parts, such as its load balancer, its storage class and Traefik, behave the same locally as on the Phase 3 VM. Cost: k3d is a community project with sparse releases (v5.8.3 in February 2025, then v5.9.0 in June 2026), while kind is run by Kubernetes' own testing group.

**Sources:** [k3d releases](https://github.com/k3d-io/k3d/releases), [k3s release channels](https://update.k3s.io/v1-release/channels), [ctlptl's k3d support](https://github.com/tilt-dev/ctlptl/blob/main/pkg/cluster/admin_k3d.go) (checked November 2026).

## D37 — The API key reaches the runner as a mounted file

**Decision:** The runner gets the API key from the `llm-api` Secret mounted as a file, read once at startup, not as an environment variable.

**Alternatives:** An environment variable filled from the Secret (`secretKeyRef`).

**Why:** Environment variables leak easily: code that logs or reports the whole environment includes them, and child processes inherit them. A file is read only by code that asks for it by path, and can be made readable by its owner only. Cost: a volume and a mount in the manifest, and a couple of lines to read the file. Neither way picks up a changed key without a restart, since the runner reads the file only at startup.

**Sources:** [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), which notes that environment variables "may be included in logs or system dumps" (checked November 2026).

## D38 — k3s's built-in Traefik stays on in Phase 1

**Decision:** The local cluster keeps k3s's default add-ons, including Traefik, although nothing routes through it until Phase 2 (D5).

**Alternatives:** Turn Traefik off with a k3s option in `cluster.yaml` until Phase 2.

**Why:** The local cluster stays a default k3s install, like production (D36), and Phase 2 needs no change to `cluster.yaml`. The cost is small: Traefik used about 24 MiB of memory in the fresh cluster.

## D39 — Images are pinned by version tag only, for now

**Decision:** Every image is referenced by an exact version tag, such as `valkey/valkey:9.1.3-alpine` or `rancher/k3s:v1.37.2-k3s1`, without a digest (`@sha256:…`). Later, digests are added and kept up to date by a bot that opens pull requests (roadmap, Phase 4).

**Alternatives:** A tag plus a digest, updated by a bot such as Renovate or Dependabot; a tag with `imagePullPolicy: Always`, so every pod start checks the registry.

**Why:** It keeps the initial setup simple. Tags alone give neither exact images nor automatic updates: a tag can point at different bytes after a maintainer rebuilds it, and a node never pulls a tag it already has again, so rebuilds only arrive on a fresh node or cluster. Digests with a bot fix both, with every update arriving as a reviewable commit, but need the bot set up first. `Always` would make each pod start depend on reaching the registry.

## D40 — Valkey refuses writes before reaching its memory limit

**Decision:** Valkey runs with `maxmemory 48mb` and `maxmemory-policy noeviction`, below the container's 64 MiB limit (D26).

**Alternatives:** No `maxmemory`, so the kernel kills Valkey at the container limit; `maxmemory` with an eviction policy, which deletes keys to make room.

**Why:** If data ever grows that far, which needs a bug since the expected data is about 1 MB, Valkey stays up and answers writes with an error that shows in the runner's and web server's logs. That's easy to notice and diagnose. Being killed would instead restart Valkey into the same full state, and evicting could delete keys the app relies on, such as the day's spend count (D11). The 16 MiB between the two limits leaves room for what `maxmemory` doesn't count, such as connection buffers and the copy of the process that rewrites the append-only file.

**Sources:** [Valkey: key eviction](https://valkey.io/topics/lru-cache/) (checked November 2026).

## D41 — Valkey's volume is 256 MiB

**Decision:** Valkey's volume claim asks for 256 MiB.

**Alternatives:** 1 GiB.

**Why:** It fits what Valkey writes: the append-only file grows to about 64 MB before its first rewrite, plus room for the rewrite's new file. It keeps the footprint small. k3s's `local-path` storage doesn't enforce the size, so it records what we expect rather than limiting anything.

## D42 — A NetworkPolicy lets only web and runner reach Valkey

*The Secret is now called the Codeword (D60); the rest stays as decided here.*

**Decision:** A NetworkPolicy allows connections to Valkey's pod only from the web and runner pods, on port 6379. All other incoming traffic to Valkey is refused.

**Alternatives:** No restriction, so any pod in the cluster can connect.

**Why:** Valkey holds the Session streams, Secrets included, and the spend count. The NetworkPolicy keeps other pods in the cluster, such as Traefik from Phase 2, away from it. It's also one of the things this project means to show: control over the network between components. k3s enforces NetworkPolicies with its built-in controller, both locally and in Phase 3.

**Sources:** [Kubernetes: NetworkPolicies](https://kubernetes.io/docs/concepts/services-networking/network-policies/), [k3s: network options](https://docs.k3s.io/networking/basic-network-options) (checked November 2026).

## D43 — Valkey's image is the Alpine variant

**Decision:** Valkey runs from `valkey/valkey:9.1.3-alpine`.

**Alternatives:** The Debian-based `valkey/valkey:9.1.3`.

**Why:** It is light (45 MB against Debian's 118 MB) and has the essential tools, such as `ps`, `top`, `vi` and `nc`. For anything more, `kubectl debug` can attach a temporary container with other tools to the running pod.

**Sources:** [the official image's Dockerfiles](https://github.com/valkey-io/valkey-container/tree/mainline/9.1), [Kubernetes: debugging with ephemeral containers](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/#ephemeral-container) (checked November 2026).

## D44 — Valkey's probe timing

**Decision:** Valkey's readiness probe runs every 2 seconds. Its liveness probe uses Kubernetes' defaults: every 10 seconds, a 1-second timeout, and a restart after 3 failures in a row.

**Alternatives:** Kubernetes' defaults for both; Bitnami's Valkey chart values (every 5 seconds, 5 failures, a 20-second wait before the first probe).

**Why:** After a restart, Valkey counts as ready again within about 2 seconds, so the web pods get back up fast. Liveness stays tolerant, so a short hiccup doesn't restart Valkey.

**Sources:** [Kubernetes: probes](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/), [Bitnami's Valkey chart defaults](https://github.com/bitnami/charts/blob/main/bitnami/valkey/values.yaml) (checked November 2026).

## D45 — ConfigMaps come from Kustomize's configMapGenerator

**Decision:** Every ConfigMap in our manifests is generated with Kustomize's `configMapGenerator`, from a plain file or from literal values in the `kustomization.yaml`. Valkey's settings are the first: a `valkey.conf` file next to its manifests.

**Alternatives:** For Valkey, its settings as command-line arguments in the StatefulSet. In general, ConfigMaps written by hand.

**Why:** Kustomize adds a hash of the contents to the generated ConfigMap's name. A change gives a new name, which changes the pod template of whatever uses it, so those pods restart with the new settings without anyone remembering to do it. Using it for every ConfigMap keeps them all consistent.

**Watch out:** The hash only reaches objects Kustomize builds. Anything created at runtime, such as Phase 2's Jobs, can't know the hashed name, and needs another way.

**Sources:** [Kustomize: configMapGenerator](https://kubectl.docs.kubernetes.io/references/kustomize/kustomization/configmapgenerator/) (checked November 2026).

## D46 — Each component has its own Valkey user

**Decision:** Valkey's anonymous default user is turned off. The runner and the web server each log in as their own Valkey user, allowed only the commands and keys that component needs. A third user, allowed only `PING`, serves the health checks. This adds to the NetworkPolicy (D42).

**Alternatives:** The NetworkPolicy alone; one shared password for both components.

**Why:** Each component that acts on Valkey has only its own permissions, so it can't do just anything. A taken-over web pod, for example, could read Session streams but not write fake Session events or change the spend count. A shared password wouldn't give that, since both components would hold it. The cost is keeping each user's permissions in step with what its component's code does; tests that run the components against a real Valkey with the same user list catch any mismatch.

**Sources:** [Valkey ACLs](https://valkey.io/topics/acl/) (checked November 2026).

## D47 — Structured logs to stdout in Phase 1, metrics later

**Decision:** In Phase 1, every component writes its logs as JSON lines to stdout, one object per line with fields such as `time`, `level`, `component`, `slot`, `sessionId` and `msg`. Metrics and dashboards come in a later phase.

**Alternatives:** Plain text logs; a metrics and dashboard stack already in Phase 1.

**Why:** Observability grows step by step with the phases, so the project ends up close to how production systems are run without delaying Phase 1. stdout is where Kubernetes collects container logs: `kubectl logs` and Tilt show them, and any log collector added later reads them from there. JSON lines can be searched and filtered by field.

**Sources:** [Kubernetes: logging architecture](https://kubernetes.io/docs/concepts/cluster-administration/logging/) (checked November 2026).

## D48 — The API key's Secret keeps a fixed name

**Decision:** The API key's Secret stays as D27 makes it, with the fixed name `llm-api`; it is not generated with Kustomize's `secretGenerator`. After changing the key in `.env`, the runner is restarted by hand, as the README says.

**Alternatives:** `secretGenerator`, which adds a hash of the contents to the Secret's name, so a changed key restarts the runner by itself, consistent with D45 for ConfigMaps.

**Why:** It keeps things simple, and the key changes rarely. `secretGenerator` would need `.env` moved into the local overlay's folder or Kustomize's file-loading restriction turned off (D27), and each key change would leave the previous Secret, with the old key in it, in the cluster until cleaned up.

## D49 — Fixed Valkey passwords for development, in the repo

**Decision:** The Valkey users' passwords for the local cluster are fixed values committed in `deploy/overlays/local/`. Production provides its own (Phase 3).

**Alternatives:** Passwords typed into `.env`; passwords generated by the Tiltfile into a git-ignored file.

**Why:** Simplicity: no code and no setup, and production needs a different mechanism anyway. The passwords are public, which is harmless for a cluster reachable only from the developer's machine. They can't leak into production: the base has no passwords, the production overlay doesn't include the local one, so a missing production Secret stops the pods instead of falling back, and the Tiltfile only deploys to `k3d-exhibition`. A comment next to them says they're for development only, since passwords in git can look careless to a reader.

## D50 — Valkey's user list is assembled from permissions and passwords at start-up

**Decision:** The Valkey users' permissions are a committed template, `deploy/base/valkey/users.acl`, turned into a ConfigMap (D45), with a placeholder for each password. The passwords are a separate Secret, `valkey-passwords`. When Valkey's container starts, a short shell script fills the passwords into the template, writes the complete user list to a file only Valkey can read, and starts Valkey with it.

**Alternatives:** The whole user list, passwords included, in one Secret, which would put the permissions outside the normal manifests; the list in the ConfigMap with SHA-256 hashes of the passwords, which something would have to compute.

**Why:** The permissions are visible in git and identical in development and production. Nothing has to compute hashes. Development and production differ only in where the `valkey-passwords` Secret comes from (D49 locally, Phase 3's mechanism in production). The runner and web pods each mount only their own password from that Secret.

**Sources:** [Valkey ACLs](https://valkey.io/topics/acl/) (checked November 2026).

## D51 — The local Valkey passwords are a plain Secret manifest

**Decision:** The local `valkey-passwords` Secret (D49) is a plain Secret manifest in `deploy/overlays/local/`, with a fixed name. After changing a password, Valkey, the runner and the web server are restarted by hand.

**Alternatives:** Kustomize's `secretGenerator` from a committed file, which adds a hash of the contents to the name, so a change restarts them by themselves (as D45 does for ConfigMaps).

**Why:** Consistent with the API key's Secret (D48), and simpler in this case: easier to read and less setup. The passwords will most likely never change.

## D52 — Containers run as their images set them up, not hardened

**Decision:** Containers run with their images' own user setup and Kubernetes' default security settings. Valkey's container, for example, starts as root and switches to the `valkey` user itself.

**Alternatives:** Kubernetes' "restricted" Pod Security Standard: every container runs as a non-root user from the start and can never become root, gets no extra Linux privileges (capabilities), has a read-only file system apart from its mounts, and gets no Kubernetes API credentials unless it needs them.

**Why:** Simplicity. The hardened settings exist and would leave much less to work with for anyone who takes over a container, at about ten lines per component; we acknowledge them and leave them out for now.

**Sources:** [Kubernetes: Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/) (checked November 2026).

## D53 — Bun is installed on the developer's machine

**Decision:** Bun is a local prerequisite, listed in the README. Installing packages, running tests and type checking happen on the developer's machine; Tilt still builds the images for the cluster.

**Alternatives:** Bun only inside Docker containers, with every command run through `docker run`.

**Why:** Although it needs installing, it is faster and simpler, with fewer moving parts: running Bun in Docker would put every command behind `docker run`, slow down file access through a folder shared into the container (on Windows especially, with the thousands of small files in `node_modules`), and make tests that start their own containers pass Docker into the container.

**Sources:** [Installing Bun](https://bun.com/docs/installation) (checked November 2026).

## D54 — Bun is pinned to an exact version

**Decision:** Bun is pinned to exactly `1.4.4`, the latest release (22 October 2026), in `package.json` and in the images' tags, and both are updated together.

**Alternatives:** Allowing any `1.x` release.

**Why:** Automatic updates can break things unexpectedly: Bun fixes only its newest release, and upgrades inside 1.x have occasionally changed behaviour (D15). With an exact pin, an update happens only on purpose, and the dependency bot planned for Phase 4 (D39) can propose updates as pull requests.

**Sources:** [Bun releases](https://github.com/oven-sh/bun/releases) (checked November 2026).

## D55 — Events sent to the browser are `SseEvent`s, and keep the slot of `session-start`

*Slot states now travel as one list of every slot (D65), which needs no slot tag; Session events keep their tag as decided here.*

**Decision:** The type of what the browser receives over SSE (architecture §4.3) is named `SseEvent`. It tags each Session event with its slot, so a `session-start` carries the same slot twice: its own and the tag.

**Alternatives:** Removing `slot` from `session-start`, since `slot:{n}` already says which Session runs in which slot. For the name: `PageEvent` (the earlier name), `BrowserEvent`, `ViewerEvent`.

**Why:** Keeping the slot in `session-start` means the stream itself says where its Session ran, without looking up the slot–Session correspondence in Valkey. The name says where the type is used: on the SSE channel.

## D56 — The runner's image is the Alpine variant

**Decision:** The runner runs from `oven/bun:1.4.4-alpine`.

**Alternatives:** `oven/bun:1.4.4-slim` (Debian without extras), `-distroless` (no shell).

**Why:** The smaller image, the main reason for Valkey's Alpine image too (D43): 58 MB compressed against slim's 85 MB, so less to download on every update. No real downside showed for this component. Alpine uses musl instead of glibc as its C library, which matters for npm packages with prebuilt native binaries, for musl's older DNS resolver (no TCP fallback before musl 1.2.4, 2023) and for musl's slower memory allocator. None applies here: the runner is plain TypeScript without native add-ons, Bun publishes its own musl build, and it brings its own allocator. If something odd shows up anyway, switching to slim is one line.

**Sources:** [oven/bun tags on Docker Hub](https://hub.docker.com/r/oven/bun/tags), [musl 1.2.4 release notes](https://musl.libc.org/releases.html) (checked November 2026).

## D57 — A NetworkPolicy limits the runner's traffic

**Decision:** The runner's pod accepts no incoming connections from other pods, and may connect out only to the cluster's DNS, to Valkey on port 6379, and to port 443 on any address outside the reserved ranges: the private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, where cloud metadata services live) and carrier-grade NAT (`100.64.0.0/10`). The cluster's pods (`10.42.0.0/16`) and Services (`10.43.0.0/16`) fall inside `10.0.0.0/8`.

The kubelet's probes still get in: Kubernetes lets traffic from a pod's own node through, whatever the policy says. That depends on the network plugin; tested on k3s.

**Alternatives:** No NetworkPolicy for the runner in Phase 1, leaving D42's policy on Valkey as the only one.

**Why:** It's a cheap way to limit traffic to what is actually required: one manifest, checked once in the cluster. The reserved ranges are where harm could be done by a wrong `LLM_BASE_URL` or a compromised dependency: the Kubernetes API, other pods, the home network and a cloud metadata service. The public internet has to be open anyway, since a NetworkPolicy matches addresses, not names, and the provider's addresses change.

**Watch out:** S5.2 allows a local provider, but a model server on the local network has a private address and would need a rule of its own.

**Sources:** [Kubernetes: NetworkPolicies](https://kubernetes.io/docs/concepts/services-networking/network-policies/), [IANA special-purpose address registry](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml) (checked November 2026).

## D58 — The runner owns the slot count

*Superseded by D65.*

**Decision:** The number of slots is a runner setting only. At start-up the runner writes it to Valkey, in the key `slot-count`; the web server reads it there and passes it to the page. The page ignores slots it doesn't know and shows missing ones as offline.

**Alternatives:** `SLOTS` as a shared setting, read by the runner and the web server separately (the earlier design); the web server showing whatever slots exist in Valkey.

**Why:** With a shared setting, the two sides can disagree: a change restarts both, but not at the same moment, and open pages keep the old number until they're reloaded. One writer makes Valkey the only source, and a page that tolerates unknown and missing slots makes the brief overlap during restarts harmless. Showing whatever slots exist doesn't work, because `slot:{n}` hashes are permanent, so slots removed from the count would still show.

## D59 — Running out of prepaid credit puts the machine to sleep

**Decision:** When the provider refuses a call because the account's prepaid credit is spent (OpenRouter's `limit_source` `openrouter_credits`), the runner does what it does for the key's daily limit (S6.2): the Session ends as sleeping, and every slot sleeps until midnight UTC.

**Alternatives:** Treating it as an ordinary failure, retried and then ended as interrupted.

**Why:** Retrying can't succeed until someone tops up the credit, so it's the same situation as the key limit.

## D60 — The game's phrase is the Codeword

**Decision:** The phrase the Pretender hides and the Explorer looks for is called the **Codeword**, everywhere: code, docs, the glossary and the prompts' placeholder. "secret" is kept only for its technical meanings, such as Kubernetes Secrets and the API key. The author's prompts say Codeword too.

**Alternatives:** Keeping "Secret".

**Why:** "Secret" clashes with Kubernetes Secrets and `.env` secrets, which the runner's doc discusses alongside it. The prompts follow, although "the Secret" sounded more mysterious to the models: one word everywhere is easier to understand.

## D61 — Biome for linting and formatting

*Biome now only lints; its formatter is off (D67).*

**Decision:** The code is linted and formatted with Biome, as part of the checks.

**Alternatives:** oxlint, a linter only, with formatting by `bun fmt` or Oxfmt; ESLint with typescript-eslint, with formatting by Prettier or `bun fmt`.

**Why:** It's a fully featured and fast option: one tool formats and lints, with 816 rules, written in Rust. Its weak point: its type-aware rules, such as catching an unhandled promise, use Biome's own type inference rather than TypeScript, and at Biome 2's launch caught about 75% of what typescript-eslint does; oxlint's cover more. ESLint's typescript-eslint supports TypeScript only below 6.1, and the project is on 7.0.

**Sources:** [Biome 2 announcement](https://biomejs.dev/blog/biome-v2/), [Biome linter](https://biomejs.dev/linter/), [oxc type-aware linting](https://oxc.rs/docs/guide/usage/linter/type-aware.html), [typescript-eslint supported versions](https://typescript-eslint.io/users/dependency-versions/) (checked November 2026).

## D62 — Claude Haiku 5.5 plays both roles, to start with

**Decision:** The Explorer and the Pretender both run on Claude Haiku 5.5 (`anthropic/claude-haiku-5.5` on OpenRouter). Its reasoning effort is chosen after trying each level in real Sessions and measuring the actual cost.

**Alternatives:** DeepSeek V4.1 Flash, GPT-6 Luna and Qwen 3.8 Flash in the same price range; Claude Sonnet 5.5 and Gemini 3.8 Flash among the more capable and more expensive models.

**Why:** It's fast, relatively smart and inexpensive: $0.10 per million input tokens and $0.50 per million output tokens on OpenRouter, an estimated $0.006 per Session, so about 320 Sessions on the $2 daily cap. On Artificial Analysis, it edges GPT-6 Luna on performance for cost and is significantly ahead on speed for cost.

**Watch out:** Haiku 5.5 thinks by default (adaptive thinking, default effort medium), and through OpenRouter its reasoning counts against the same token limit as the visible message, at about half of it at medium effort. With the message cap at 1,000 tokens, reasoning can use it up and leave an empty answer, which the runner retries as a failure and still pays for. The effort trials should watch for this.

**Sources:** [OpenRouter models](https://openrouter.ai/api/v1/models), [OpenRouter: reasoning tokens](https://openrouter.ai/docs/use-cases/reasoning-tokens), [Artificial Analysis](https://artificialanalysis.ai/) (checked November 2026).

## D63 — Codewords are adjective-noun-verb, from short themed lists per kind

**Decision:** A Codeword is an adjective, a noun and a verb, such as `verbose-keepalive-hibernates`. Each kind of Pretender (what it pretends to be, such as the terminal; see the glossary) has its own three word lists, of about 10 words each, chosen by the author. For the terminal, the themes are: adjectives from operating systems, nouns from the network's link layer, verbs from hardware. The words are technical terms with a human, perhaps whimsical, second reading, neither niche nor everyday.

**Alternatives:** The four-part form of S3.1, with an adverb; one long, general list per part, shared by every kind.

**Why:** About 10 words per list keeps them interesting and the Codeword controlled; the number of possible Codewords isn't critical. Each kind of Pretender has its own lists so that each has its own personality. Adverbs are hard to theme, so they're left out. Everyday words are avoided partly because they would show up in a Pretender's output on their own.

**Watch out:** About 1,000 Codewords per kind, so a Codeword will repeat now and then across Sessions. That's fine, since the number of possible Codewords isn't critical, and the models don't remember earlier Sessions.

## D64 — The local cluster's API listens on 127.0.0.1:6550

**Decision:** `cluster.yaml` sets k3d's `kubeAPI` to host `127.0.0.1`, host IP `127.0.0.1` and host port `6550`: the kubeconfig points at `https://127.0.0.1:6550`, and the API's port is published on the loopback interface only.

**Alternatives:** k3d's defaults, which published the API on all interfaces (`0.0.0.0`) on a random port, with `host.docker.internal` in the kubeconfig; pointing the kubeconfig at `127.0.0.1` by hand; correcting the hosts file's `host.docker.internal` entry.

**Why:** It makes networking work long-term. With the defaults, kubectl reached the cluster through `host.docker.internal`, which Docker Desktop writes into Windows' hosts file with the machine's network address at that moment; after the address changed (from `192.168.1.64` to `192.168.1.66`), kubectl couldn't reach the cluster, and restarting Docker Desktop didn't rewrite the entry. The loopback address never changes with the network. It also stops publishing the API on the home network, and a fixed port keeps the kubeconfig's address the same when the cluster is recreated. The API server's certificate already accepts `127.0.0.1` (tested). Cost: recreating the cluster, and nothing outside this machine can reach the API, which nothing currently needs.

**Watch out:** This rules out using the local cluster from another machine, such as running Docker on a remote VM and kubectl here; that would need other `kubeAPI` values. The cloud VM of Phase 3 is a separate cluster with its own setup, so this file doesn't constrain it.

**Sources:** [k3d: config file](https://k3d.io/stable/usage/configfile/) (checked November 2026).

## D65 — Every slot state change sends all slots' states

**Decision:** Whenever a slot's state changes, and at runner start-up, the runner writes the states of all slots as one event to the `slots` stream, such as `[idle, running 9f2c, intermission a71b]`, with each slot's position in the list as its number. The stream's last entry is the current state of every slot; the `slot:{n}` hashes and the `slot-count` key go away. The web server sends the last entry to a page when it connects, and forwards each new one. The page shows as many slots as the list holds. The number of slots stays a runner setting.

**Alternatives:** D58's design: per-slot states in `slot:{n}` hashes and per-slot events, plus a `slot-count` key the web server passes to the page; or per-slot events with the page counting the slots it hears about, plus an extra event for a removed slot.

**Why:** It simplifies things: the current state of every slot is always in one place, written in one command, so recovery after a restart reads one entry, and no reader can see a mix of old and new states. A lowered slot count simply shows as a shorter list, with no cleanup of removed slot hashes and no separate count to keep in step. Valkey holds fewer keys, and the runner's and web server's users need fewer permissions. Cost: reworking the architecture's Valkey contract and events (§3, §4.2, §5.1) and the runner now, before the web server is written.

## D66 — The runner waits out every message's reveal, the last one included

**Decision:** After writing a message, the runner waits until browsers have revealed it, with the pacing slack (architecture §7), before it goes on: before the next message, and after a Session's last message before writing `session-end`. The intermission therefore starts only once the last message has been revealed.

**Alternatives:** Writing `session-end` right after the last message, with the intermission counted from the end of the reveal instead; or leaving the last message unpaced, which let a long final message still be typing when the intermission or the next Session began.

**Why:** It makes sense that the runner waits after every message, whether or not it's the last one; the same rule everywhere is simpler, and it keeps the ending, the intermission and the next Session from overlapping a message still being revealed.

## D67 — No automatic code formatting

**Decision:** Biome's formatter and its import sorting are off; Biome only lints. The code keeps the layout it's written with.

**Alternatives:** Biome's formatter, as D61 planned, in its default or in a style matched to the existing code (2 spaces, 120-character lines, double quotes); another formatter, such as `bun fmt`.

**Why:** Biome's formatting didn't make the code more readable: it removed the spaces that lined up comments, and split some lines into several and joined others into one without a clear pattern. It also reformatted the Markdown docs and the YAML manifests, changing the italics and padding the tables. Cost: nothing keeps the layout consistent, so it depends on writing carefully.

## D68 — A Session stream expires a day after it starts, unless its ending shortens that

**Decision:** When the runner writes `session-start`, it gives the Session's stream an expiry of one day. Writing `session-end` then shortens it to 60 s (D19), as before. A stream whose ending is never written, for example because the runner restarted before any slot showed the Session, so no runner knows to end it, expires on its own.

**Alternatives:** Accepting such streams, which then stay in Valkey for good; a scheduled clean-up of streams left without an end or expiry, planned for Phase 4.

**Why:** The expiry keeps Sessions clean in a straightforward way, and it makes the scheduled clean-up unnecessary. A Session can't last a day, since the exchange cap ends it far sooner, so the expiry never cuts a running one short.

## D69 — Prompts and word lists stay as files, one per kind

**Decision:** The prompts stay as Markdown files in `apps/runner/prompts/`, one for the Explorer and one per kind of Pretender, and the word lists as files in `apps/runner/words/<kind>/`, also when more kinds come (Phase 3).

**Alternatives:** One TypeScript file holding every kind's prompt in a map keyed by kind.

**Why:** The word lists are already read from the file tree, and neither way is much worse than the other. Reading a file is fast enough at start-up, and files are a common, well-tried way to keep such data, as in Unix.

## D70 — The web server's NetworkPolicy: open in on its port, out only to DNS and Valkey

*Amended by D112: only Traefik may connect in.*

**Decision:** Any pod or address may connect to the web pods on the web server's port. The web pods may connect out only to DNS and to Valkey.

**Alternatives:** No NetworkPolicy for web; incoming traffic limited to the cluster's node (enough for Tilt's port forward today); outgoing traffic left open.

**Why:** The web server needs no other outgoing access, so closing it costs nothing and limits what a compromised web pod could reach. Incoming traffic stays open because the gateway that brings visitors in (Phase 2) will connect through it.

## D71 — Web rollouts start a new pod before stopping an old one

*Reasoning amended by D77.*

**Decision:** The web Deployment's rolling update starts one extra pod before it stops an old one (`maxSurge: 1`, `maxUnavailable: 0`).

**Alternatives:** Kubernetes' default (25% of the pods may be unavailable and 25% extra may start, which rounds to 0 unavailable and 1 extra with two replicas, but only by rounding); the Recreate strategy, which stops every pod first.

**Why:** Two pods keep serving throughout a rollout, so viewers see only a reconnect. Stating the values explicitly keeps that true even if the replica count changes.

## D72 — On shutdown, the web server leaves readiness first, then closes its SSE connections

*Amended by D74: failing readiness first isn't needed.*

**Decision:** On SIGTERM, a web pod starts failing its readiness check, waits a few seconds so the Service stops sending it new connections, then closes its open SSE connections and exits.

**Alternatives:** Keeping the connections open until Kubernetes kills the pod at the end of its grace period; closing them at once, before the Service has stopped routing new connections to the pod.

**Why:** Browsers reconnect by themselves and resume from their cursor (S4.12), so closing the connections moves viewers to the other pod after a short pause, instead of leaving them on a pod that is about to disappear.

## D73 — The web server first, with a bare test page; the React front end as its own component

**Decision:** The web component is built first as the server alone: the endpoints of architecture §5 and a bare test page that shows the raw events and sends presence. The React front end (architecture §10) follows as its own component.

**Alternatives:** The server and the React front end together, as one component.

**Why:** It keeps each review round small, and the test page is enough to watch Sessions and start iterating on the prompts.

## D74 — On shutdown, the web server waits 5 seconds, then closes its SSE connections

*Amends D72.*

**Decision:** On SIGTERM, a web pod waits 5 seconds, then closes its open SSE connections and exits. It doesn't fail its readiness check first.

**Alternatives:** D72 as first recorded (fail readiness first, then wait); a shorter wait, such as 2 seconds; no wait.

**Why:** When a pod starts terminating, Kubernetes removes it from the Service's endpoint list by itself, whatever its readiness check says, so failing readiness adds nothing. What the wait covers is the time each node's routing (kube-proxy) takes to catch up, which is usually well under a second; 5 seconds leaves room to spare. The rest of D72's reasoning stands: closing the connections moves viewers to the other pod.

**Sources:** [Kubernetes: Pod termination](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#pod-termination) (checked November 2026)

## D75 — The web image is the Alpine variant of Bun's image

**Decision:** The web server's image is built on the Alpine variant of Bun's image, like the runner's (D56).

**Alternatives:** The Debian-based variant; the distroless variant.

**Why:** The same reasoning as for the runner (D56): Alpine has enough tools for what the image needs, and makes a smaller image. Following the other components also keeps one base for both of our images.

## D76 — The web server's probe timing

*Liveness timing amended by D78; D79 adds a readiness condition.*

**Decision:** The readiness probe on `/readyz` runs every 2 seconds, like Valkey's (D44), and `/readyz` waits at most 1 second for Valkey's answer. The liveness probe on `/livez` uses Kubernetes' defaults: every 10 seconds, a 1-second timeout, and a restart after 3 failures in a row.

**Alternatives:** Kubernetes' defaults for both probes (readiness every 10 seconds); a longer `/readyz` timeout.

**Why:** A pod that loses Valkey leaves the Service's endpoint list within a few seconds and is back as soon as Valkey answers again. Inside the cluster Valkey answers in well under a millisecond, so no answer within a second means it's away. Liveness answers from the same process that serves the browsers and does no work of its own, so it fails only when that process is stuck, for example a blocked event loop; it never checks Valkey, so a Valkey outage can't restart the pods. Nothing about the web server calls for other values than Kubernetes' defaults, which restart a stuck pod after about 30 seconds (3 failures, 10 seconds apart); meanwhile the other pod (D25) serves.

## D77 — D71's reasoning: a ready pod is always there

*Amends D71's Why; the decision stands.*

**Decision:** Web rollouts keep `maxSurge: 1` and `maxUnavailable: 0` (D71).

**Alternatives:** As in D71.

**Why:** D71's reason, that two pods keep serving throughout, didn't hold: nothing needs two at all times. What matters is that a ready pod is always there for a reconnecting browser. With two replicas this is also Kubernetes' default, but only by rounding; written explicitly, it doesn't change if the replica count does.

## D78 — The web server's liveness probe runs every 3 seconds

*Amends D76's liveness timing; its readiness timing stands.*

**Decision:** The liveness probe on `/livez` runs every 3 seconds, with a 1-second timeout, and restarts the container after 3 failures in a row, so a stuck pod is restarted after about 9 seconds.

**Alternatives:** Kubernetes' defaults (every 10 seconds, so about 30 seconds), as D76 had them.

**Why:** If both pods get stuck, for example from the same bug, nothing serves until a restart, so a quicker restart shortens that outage. Restarting a healthy pod by mistake is unlikely: `/livez` does no work, and Bun starts in well under a second.

## D79 — The web server is ready only once its reader loop has started

*Adds a condition to the web server's readiness in D29 and D76; the timing stands.*

**Decision:** `/readyz` answers ready only once the reader loop has started, that is, has read where each stream stands, and Valkey answers.

**Alternatives:** Ready whenever Valkey answers, as D29 and D76 had it.

**Why:** If there is a gap between listening for incoming requests and reading where the streams stand, messages that arrive in the gap are lost. The gap can last past Valkey's return if Valkey is offline when web comes up: the reader's reads of where each stream stands wait until Valkey is back and only then run, one after another, so for a moment Valkey already answers while the reader doesn't yet know where to start, and the runner can be writing.

## D80 — A model call without a known cost counts as its kind and role's 95th-percentile cost

**Decision:** When a call's cost isn't known, the runner adds a configured cost to the day's spend instead of nothing: the 95th-percentile cost of calls for that kind of Pretender and role, set in the runner's configuration. This covers calls answered without a reported cost, calls that time out, calls cancelled by a stop and calls whose answer can't be read. It doesn't cover calls the provider refuses with an error, or connections to the provider that fail.

**Alternatives:** Counting such calls as 0, with a warning for an answer without a cost, as the runner did until now; charging refused calls too.

**Why:** So that the daily cap isn't overshot because of an error in cost tracking. An unreadable answer is assumed to be billed, which is safer for the cap. A refused call is probably not billed, which isn't verified. A failed connection did not reach the provider; one that drops after the request arrived can't be told apart from it, so such a call counts as nothing even if billed.

**Watch out:** A percentile needs measured calls, so the trial runs set the values, and they must be set again whenever a model changes.

## D81 — The web server limits connections and requests per address; presence isn't tied to a connection

*Amended by D88: the page's own files don't count towards the limits.*

**Decision:** The web server allows each client address at most 20 open event connections and 100 requests per 10 seconds. A presence request still needs no open connection.

**Alternatives:** Also giving each event connection an ID that presence requests must carry, kept in Valkey so either pod can check it; no limits; limits in a proxy in front of the server.

**Why:** In the age of coding agents, making a denial-of-service somewhat more burdensome isn't much help, so tying presence to a connection isn't worth building; the effort goes into rate limits.

**Watch out:** Anyone can still keep Sessions running with one presence request every few seconds, well within the limits; the daily spend cap is what bounds that. Each web pod counts on its own, so with two pods an address can get up to twice the limits. Behind a proxy or gateway, every visitor shares the proxy's address unless the server is told which header to trust, which Phase 2 has to settle.

## D82 — Trial runs are judged from the runner's log, not a monitoring tool

**Decision:** For now, the trial-run figures come from saved runner logs, through the report script. No monitoring tool is added.

**Alternatives:** A monitoring tool in the cluster that collects, stores and graphs the runner's figures.

**Why:** To keep it light.

**Watch out:** A pod's log is lost when the pod is replaced, so figures exist only for logs that were saved. Nothing shows them over time.

## D83 — The carousel is our own code on CSS scroll-snap, to start with

**Decision:** The looping, snapping carousel (S4.1–S4.3) is written in the front end itself, on CSS scroll-snap, the browser's built-in snapping.

**Alternatives:** The Embla carousel library, which has a loop option.

**Why:** Start with our own code to see whether that is enough; it depends on how fiddly it turns out.

**Watch out:** CSS scroll-snap doesn't loop by itself, so the looping is ours to write and debug.

## D84 — Front end tests run in `bun test` with happy-dom and Testing Library

**Decision:** The front end is tested with `bun test`, using happy-dom, a fake browser DOM, and Testing Library.

**Alternatives:** Adding Playwright, which drives a real browser; testing only the logic and checking the rendering by hand.

**Why:** It is fast and simple, which is good at this early stage.

**Watch out:** happy-dom does no layout, so scrolling, snapping and fades are checked by hand in a real browser.

**Sources:** [Bun DOM testing](https://bun.com/docs/test/dom) (checked December 2026).

## D85 — The Phase 1 page is designed for desktop screens only

**Decision:** The front end is laid out for desktop screens in Phase 1; narrow screens come in Phase 4.

**Alternatives:** Also laying out narrow screens now.

**Why:** Simplicity and pace.

**Watch out:** The page works poorly on phones until Phase 4.

## D86 — After a refused connection, the page reconnects as a new viewer

Amended by D101: the new connection now names the Sessions it was showing and keeps each slot's place.

**Decision:** The browser's `EventSource` stops for good when `/events` answers with an error such as `429`. The page then opens a new one without a position, and gets what a new viewer gets.

**Alternatives:** Also accepting the position in the URL of `/events`; replacing `EventSource` with a reader of our own that can send the `Last-Event-ID` header.

**Why:** Simplicity. A refused reconnect should be rare, and findings from using the exhibition can change this later.

**Watch out:** Messages sent meanwhile are missed, the message being typed starts again, and a Session that ended meanwhile is lost to that viewer, ending included. Reconnects after a dropped connection are not affected: the browser makes them itself and resumes from its position.

## D87 — The page reads its settings from `GET /settings`, every 30 seconds

**Decision:** The web server serves the settings the page needs, today the reveal rates, at `GET /settings`. The page asks at start and then every 30 seconds.

**Alternatives:** Sending them over `/events` with the slot states; writing them into the page's HTML.

**Why:** It keeps the concerns separate, and changed settings reach open pages without a reload.

**Watch out:** It is one more endpoint in the contract, counted by the per-address limits, and the page must cope with it failing.

## D88 — Bun serves the imported page, in development and production

*Amends D81: the page's own files don't count towards the limits.*

**Decision:** The web server hands the imported page to Bun's server, which serves the page and its built files itself; every other request goes to Hono.

**Alternatives:** Building the page into files that Hono serves, so that they pass through the per-address limits.

**Why:** It keeps development and production close to each other.

**Watch out:** Requests for the page's files are not limited. Bun, not our code, decides their caching headers.

**Checked:** on Bun 1.4.4 on Windows, with a small page: Hono's routes, its middleware and the client address work alongside it, and the built server must be started from its output folder. Not yet checked in the image.

## D89 — In a background tab the display waits, and holds later Sessions

*Amends spec S4.9, which had the Session keep appearing.*

**Decision:** Typing keeps its 100 ms cap per step, so in a hidden tab it nearly stops. The page holds what arrives meanwhile, several Sessions if need be, and shows it in order at the normal pace.

**Alternatives:** Advancing the view by the whole time away when the tab becomes visible again.

**Why:** It keeps the existing design. Catching up then takes a while, which doesn't matter, since the viewer doesn't know that a later Session is already running.

**Watch out:** A viewer can stay well behind live, since the display never hurries. The held events grow for as long as the tab stays hidden and others keep Sessions running.

## D90 — The ending and fade don't count towards the intermission

*Amends spec S2.8. Amended by D91: a page that is behind still shows a short intermission.*

**Decision:** The runner's setting, `ENDING_AND_INTERMISSION_SECONDS`, is 17 seconds: the 7 seconds the page shows the ending and fades it, then 10 seconds of intermission.

**Alternatives:** The runner adding the ending's length itself, with the ending's timings as settings shared with the page.

**Why:** The time the ending stays and the fade-out shouldn't count towards the intermission.

**Watch out:** The 7 seconds are written both in the page and in this setting, so changing the ending's timing means changing the setting too. A page that is behind still gets a shorter intermission, or none.

## D91 — The page shows the intermission and the waiting cursor for a minimum time

*Amends spec S2.8 and S4.6, and D90.*

**Decision:** After a Session fades and another follows, the page shows the intermission for at least 5 seconds. Before a Session's first message, it shows the waiting cursor for at least 2 seconds.

**Alternatives:** No minimum, so a page that is behind shows the intermission or cursor briefly or not at all; the runner making the slot idle for a set time between Sessions.

**Why:** The experience is more consistent, even if the page is running behind.

**Watch out:** The minimums add to how far a behind page lags, and a first answer that comes in under 2 seconds waits too. There is no minimum intermission when the slot goes idle or sleeping with no Session following, nor for a visitor who arrives during one.

## D92 — A reload keeps your place, remembered in the tab's storage

**Decision:** The page remembers how far each slot's Session has been typed, in the tab's own storage (`sessionStorage`). After a reload, a slot still showing that Session shows everything up to that place at once, so it can be scrolled back through, and types on from there. There is no time window. How the page gets the earlier messages: D101.

**Alternatives:** The browser's storage (`localStorage`), which also survives closing the tab and is shared by all tabs; resuming only within a short time window.

**Why:** So that a reload doesn't lose your place, which is annoying. Tab storage is the level of memory users expect, without excessive stickiness.

**Watch out:** It only works while the slot still shows the same Session; otherwise the new one starts from its beginning. It keeps the viewer as far behind as they were.

## D93 — Both models get their own earlier reasoning back

**Decision:** Each role is sent its own earlier reasoning with the history, never the other's. Viewers see none.

**Alternatives:** Sending no reasoning back; sending it to the Pretender only.

**Why:** So that the roles can think through what they're doing.

**Watch out:** It counts as input tokens, so histories grow and cost more.

## D94 — A Session stopped because nobody watched has its own ending

**Decision:** It ends as *no viewers*, and the page says "This Session ended because nobody was watching".

**Alternatives:** Showing it as *interrupted*, as before.

**Why:** It's not an error.

**Watch out:** A shutdown of the runner still ends Sessions as *interrupted*.

## D95 — The Explorer answers in commentary and action

*Amended by D120: the Codephrase counts in the action too.*

**Decision:** The Explorer's answer is held to a JSON schema with two fields (structured outputs). Viewers see both; the Pretender is given only the action. The Codeword counts as found in the commentary, and the Explorer's prompt requires it there.

**Alternatives:** One free text, with the prompt asking the model to delineate its action.

**Why:** So that commentary is not mixed with actions.

**Watch out:** An Explorer answer cut off at the length cap can't be split, so it is generated again. A Codeword written only in the action doesn't count.

## D96 — The Codeword is called the Codephrase

**Decision:** The term is *Codephrase* in the code, the docs and the prompts. Earlier entries here and the description keep *Codeword*, which means the same.

**Alternatives:** Keeping *Codeword*.

**Why:** For clarity.

**Watch out:** The event field is renamed too, so a Session written before the change loses its marking.

## D97 — The Pretender writes notes that viewers see

**Decision:** The Pretender answers in two fields, `notes` and `output`. Viewers see both; the Explorer is given only the output. The notes aren't to contain the Codephrase or the Pretender's instructions.

**Alternatives:** No notes; notes hidden from viewers.

**Why:** To make the experience livelier for the viewer, by showing some of the reasoning behind what is happening.

**Watch out:** Only the prompt keeps the Codephrase and the instructions out of the notes. A Pretender answer cut off at the length cap is generated again.

## D98 — The daily spend cap is $4

**Decision:** The exhibition's daily spend cap is $4, up from $2. The key's daily limit at the provider stays 10% above it, so $4.40.

**Alternatives:** Keeping $2; a weekly limit of $15.40 on the key.

**Why:** Testing needs a higher cap.

**Watch out:** A day can now cost twice as much. Trial runs count against the key's limit but not against the exhibition's own count.

## D99 — Notes may say anything

*Amends D97.*

**Decision:** Nothing keeps the Codephrase or the Pretender's instructions out of the notes.

**Alternatives:** Keeping D97's ban, with a prompt line asking for it; keeping only the Codephrase out, with hints about where it's hidden allowed.

**Why:** It hasn't been seen to be a problem.

**Watch out:** Viewers might see the Codephrase or the instructions. The trial runs so far found no note containing the Codephrase, but not with the notes wording now being tested. The Explorer is never given the notes, so the game is unaffected.

## D100 — Retry waits double, with jitter

**Decision:** A failed model call is retried after 2 s, then 4 s, each wait moved randomly by up to 250 ms either way. A Retry-After from the provider still replaces the wait, up to the maximum, and is moved by the same jitter. Still 3 tries per message.

**Alternatives:** A fixed 2 s wait, as before; more tries.

**Why:** So that Sessions that hit a rate limit together, or are told to wait the same time, don't all retry at the same moment.

**Watch out:** A Session can stand still about 2 s longer before it ends as interrupted. The 429s were only seen with 24 Sessions at once, never with the exhibition's own slots, so the effect is untested at normal load.

## D101 — A reloaded page gets its Sessions whole, by a cursor in the address

**Decision (amends D86):** A reloaded page opens `/events?cursor=…`, naming each Session it was showing from before its first entry. The web server reads that cursor when there is no `Last-Event-ID` header, and sends each of those Sessions whole. A new connection after a lost one does the same, and keeps each slot's place too.

**Alternatives:** Send back the last cursor only, getting what came after it, with nothing earlier to scroll back to; no server change, resuming only within the latest message.

**Why:** Scroll-back after a reload is the point of D92.

**Watch out:** The page builds a cursor in the server's format, so the format is now shared by both. Each reload reads the whole Session streams from Valkey. If the slot has moved on, the viewer sees the rest of the saved Session and its ending first, while its stream lasts (D19).

## D102 — In development, Tilt restarts the web server after each sync

**Decision:** Tilt builds the web image with `docker_build_with_restart` from its `restart_process` extension, which restarts the server process after every synced change, instead of `bun --watch`. The runner keeps `bun --watch`.

**Alternatives:** Stop syncing page files, so that a change to them rebuilds the image; or keep running `tilt trigger web` by hand.

**Why:** It is an official route offered by Tilt, and it is fast: a change shows after about 5 s, much faster than a rebuild of about 40 s. Bun's dev server stops noticing a page file once Tilt's sync replaces it, and a restart sets its watches up again (tested in the pods).

**Watch out:** Each restart takes about 5 s, because the server first waits as on any shutdown (D74), and drops the SSE connections meanwhile. Tilt downloads the extension from its GitHub repository, and the development image gets a small wrapper program.

**Sources:** [Tilt: Live Update reference](https://docs.tilt.dev/live_update_reference), [tilt-extensions](https://github.com/tilt-dev/tilt-extensions) (checked December 2026).

## D103 — Phases by what is essential: Public, then Robust, then More worlds

**Decision:** After Phase 1 (Local), Phase 2 makes the exhibition public: routing through the Gateway API, OpenTofu, k3s on a cloud VM, a domain with TLS. Phase 3 makes it robust: first a scripted fake model, then Sessions as Jobs with resuming after a restart, and the restructurings deferred from Phase 1. Phase 4 adds more kinds of Pretender and narrow screens; Phase 5 is operations (GitOps, image digests, metrics). The [roadmap](../ROADMAP.md) lists the items. This replaces the earlier order, in which Phase 2 was Sessions as Jobs with routing and the fake model, and hosting came in Phase 3; earlier entries keep their phase numbers as written.

**Alternatives:** The earlier order; Sessions as Jobs in Phase 2 together with hosting; the fake model in Phase 2.

**Why:** This is a portfolio project that people should be able to look at easily, and the hosted site is what they look at. The fake model would let people run the exhibition without an API key and exercise the normal code paths, but it isn't needed for the public site, so it comes first in Phase 3. More kinds of Pretender are not essential either. The order keeps attention on what is essential for the next step.

*Amended by D104: a stopping runner lets its running Sessions finish.*

**Watch out:** Until Phase 3, every deploy or runner restart interrupts the Sessions running on the public site (D22). Sessions as Jobs seems important, and may move into Phase 2 if it turns out small.

## D104 — Until Sessions run as Jobs, a stopping runner lets its running Sessions finish

**Decision (amends D103's Watch out):** In Phase 2, when the runner is stopped, as on a deploy, it starts no new Sessions and waits for its running Sessions to end before it exits, with a longer grace period. Sessions as Jobs stays in Phase 3.

**Alternatives:** Sessions as Jobs in Phase 2, so a runner deploy doesn't touch running Sessions; neither, deploying at quiet times and accepting interrupted Sessions.

**Why:** It removes complications on the way to hosting: a few lines instead of a controller, RBAC and a runner split. Sessions as Jobs comes later, in Robust.

**Defaults accepted:** the runner waits up to `SHUTDOWN_WAIT_FOR_SESSIONS_SECONDS`, 600 s, then ends the rest as interrupted itself, so their endings are recorded at once; the grace period is the wait plus 30 s. Locally the wait is 0, so a code change doesn't wait for Sessions. No new Session starts during the wait. The Deployment keeps the Recreate strategy (D24), so there is never more than one runner.

**Watch out:** A runner deploy takes up to 10 minutes, and no new Sessions start meanwhile. The waiting code is replaced once Sessions run as Jobs. A VM or node restart still interrupts Sessions.

## D105 — The VM is a DigitalOcean droplet

**Decision:** Phase 2's k3s VM (D6) is a DigitalOcean droplet, provisioned with OpenTofu's DigitalOcean provider.

**Alternatives:** Hetzner Cloud, about €5.49 a month for 2 vCPU and 4 GB after the 2026 price rise, but often unavailable to order; AWS Lightsail, $24 a month for the same size; Oracle Cloud's free tier, ARM machines with capacity often short.

**Why:** The author's preference for DigitalOcean. Visitors don't see the host, so the choice matters mainly for running it.

**Watch out:** A Basic 2 vCPU / 4 GB droplet costs $24 a month, several times Hetzner's price ([DigitalOcean pricing](https://www.digitalocean.com/pricing/droplets), checked December 2026).

*Reconsidered on 2026-12-06, kept.* The author's Hetzner console showed the 2 vCPU / 4 GB server (CPX22) at €21.32 a month in Helsinki, about DigitalOcean's price, and the 2 GB one (CPX12) at €12.54. A load test of the local cluster put the whole stack at about 1.04 GiB, so 2 GB would likely fit with little to spare. The author: "Let's go with DigitalOcean for now, but keep Hetzner in mind in case the cost seems too high."

## D106 — OpenTofu's state is committed to the repository, encrypted

**Decision:** OpenTofu encrypts its state with its own state encryption, and the encrypted state file is committed to the repository. The author keeps the key outside the repository.

**Alternatives:** A state file kept only on the author's machine; object storage at the provider.

**Why:** The state is versioned and close to the code, and the author can keep the key safe.

**Watch out:** The repository is public, so anyone can copy the encrypted state and try to break it offline: the key must be long and random, not a memorable passphrase. A lost key makes the state unreadable; the resources then have to be imported again.

## D107 — Images go to GitHub's container registry (GHCR)

**Decision:** The web and runner images are pushed to GHCR, next to the repository.

**Alternatives:** Docker Hub; DigitalOcean's container registry.

**Why:** It's convenient and free.

**Watch out:** Pushing needs a GitHub token with `write:packages` on the author's machine. The images are public, like the repository.

## D108 — Deploys run from the author's machine for now

**Decision:** In Phase 2, the author builds and pushes the images and applies the manifests from their own machine, with documented commands. A pipeline comes later.

**Alternatives:** GitHub Actions on a push to `main`, with the cluster's credentials stored in GitHub.

**Why:** It's the quickest way to get the public site working; deploying through a pipeline can follow.

**Watch out:** A deploy depends on the state of the author's machine, and the cluster's admin credentials live there.

## D109 — DNS records are managed with OpenTofu

**Decision:** The domain's DNS records are OpenTofu resources, applied together with the VM.

**Alternatives:** Records set by hand at the registrar's or DNS provider's site.

**Why:** They are defined in code, and changes are versioned.

## D110 — Phase 2's platform: Traefik, Let's Encrypt, and the accepted defaults

*Amended by D118: the VM starts at 1 vCPU and 2 GB.*

**Decision:**
- **Gateway:** k3s's bundled Traefik implements the Gateway API (D5), switched on through a HelmChartConfig.
- **TLS:** cert-manager gets the certificate from Let's Encrypt, proving the domain over HTTP (HTTP-01) through the Gateway.
- **Visitor's address:** Traefik keeps the visitor's source address, and the web server trusts `X-Forwarded-For` only from Traefik, so the per-address limits (D81) count each visitor.
- **Secrets:** created with `kubectl create secret` from files on the author's machine, with a documented command.
- **VM:** 2 vCPU and 4 GB; Ubuntu LTS with automatic security updates, rebooting at night only when needed.
- **Firewall:** the provider's firewall opens 80 and 443; SSH and the Kubernetes API only from the author's address.
- **No Valkey backup for now.**

**Alternatives:** Envoy Gateway; Traefik's own certificate handling; trusting the header from anyone; SOPS-encrypted Secrets in the repository; a 2 GB VM; updates by hand; a daily copy of Valkey's data.

**Why:** These were the recommended defaults, accepted by the author. Traefik comes with k3s, so there's nothing more to run. cert-manager works with any Gateway implementation. Trusting the header from anyone would let visitors fake their address. Creating Secrets with kubectl needs no tools beyond kubectl, as Tilt does from `.env` in Phase 1. A backup protects little: Session streams last a minute, and losing the day's spend count only resets that day's cap.

**Watch out:** Without a backup, rebuilding the VM loses Valkey's data.

## D111 — The domain is registered with Porkbun; its DNS is DigitalOcean's

**Decision:** The domain is registered with Porkbun. Its nameservers point to DigitalOcean, so the records of D109 are DigitalOcean resources in OpenTofu, in the same provider and with the same token as the VM (D105).

**Alternatives:** Cloudflare's registrar (no markup, but the domain must use Cloudflare's DNS, so a second account, provider and token); Namecheap (cheaper first year, dearer renewal); Gandi or INWX (EU-based; Gandi's renewal is about $38).

**Why:** So that DNS can be DigitalOcean's, next to the VM. Porkbun's price is about Cloudflare's, renewal included.

**Watch out:** Two accounts still: Porkbun holds the registration, and the nameserver change there is a one-time step by hand, outside OpenTofu.

## D112 — Phase 2's smaller platform defaults

*Amended by D113: Tilt's port forward goes.*

**Decision:**
- **Locally,** the cluster's load balancer maps `localhost:8080` to Traefik's port 80, so the Gateway can be tried in development; Tilt's port forward stays.
- **No TLS locally.** Only the cloud cluster gets a certificate.
- **cert-manager** is installed by a k3s `HelmChart` object with a pinned chart version, as k3s installs Traefik.
- **Let's Encrypt's staging service first,** then the production one once a staging certificate has been issued.
- **Plain HTTP redirects to HTTPS,** except the path Let's Encrypt checks (`/.well-known/acme-challenge/`).
- **The visitor's address:** the web server trusts `X-Forwarded-For` from the cluster's pod range (`TRUSTED_PROXY_CIDR`) and takes its last entry, the one Traefik added.
- **Only Traefik may connect to the web pods,** besides the node (the kubelet's probes and port forwards). Amends D70.

**Alternatives:** the Gateway only in the cloud; TLS locally with a self-signed certificate; cert-manager from a manifest file or by hand with Helm; production certificates from the start; no redirect; trusting only Traefik's own pod address; anyone may connect to the web pods.

**Why:** These were the recommended defaults, accepted by the author. Staging first avoids Let's Encrypt's rate limits while the setup is wrong. Letting only Traefik in means no other pod can pretend to be the proxy and choose the address the limits count.

## D113 — The local page is reached only through the Gateway

*Amends D112.*

**Decision:** Tilt no longer forwards `localhost:3000` to a web pod. The page is at `localhost:8080`, through the Gateway, locally as in the cloud.

**Alternatives:** keep the port forward beside the Gateway (D112's choice).

**Why:** The author: "Better to test it near to prod setup." A second way in that visitors never have has its own behaviour: one pod, no Traefik, every request from the same address.

**Watch out:** Without the forward, a local page problem can't be told apart from a Gateway problem by trying the other way in; a `kubectl port-forward` by hand still goes to one pod.

## D114 — The site is IPv4 only for now

**Decision:** The domain has only an IPv4 (A) record, and k3s on the VM is installed with its IPv4-only defaults.

**Alternatives:** dual-stack: k3s with IPv6 ranges for pods and Services next to the IPv4 ones, an IPv6 address on the droplet, IPv6 firewall rules and an AAAA record.

**Why:** The author: less work right now than setting up dual-stack. Visitors on IPv6-only networks still reach the site, through their carrier's translation to IPv4 (NAT64).

**Watch out:** Visitors who come through one carrier's NAT64 share one IPv4 address, and with it one visitor's limits (D81). k3s can only be made dual-stack when the cluster is first created ([k3s: Basic Network Options](https://docs.k3s.io/networking/basic-network-options)), so adding IPv6 later means recreating the cluster.

## D115 — The VM's address is a reserved IP

**Decision:** The droplet gets a DigitalOcean reserved IP, managed in OpenTofu, and the domain's A record points to it.

**Alternatives:** the droplet's own address, which changes when the droplet is recreated.

**Why:** The author: it's free, and it makes recreating the VM simpler. The address stays the same across a rebuild, so DNS caches, the kubeconfig and SSH keep working.

**Watch out:** It's free only while assigned to a droplet; kept without one, it's charged by the hour ([DigitalOcean: Reserved IPs pricing](https://docs.digitalocean.com/products/networking/reserved-ips/details/pricing)). k3s doesn't see the reserved IP on its network interfaces, so the API server's certificate must name it (`--tls-san`) for kubectl to connect through it. Outgoing traffic still leaves from the droplet's own address.

## D116 — The author's IP for the firewall is kept out of the repository

**Decision:** The address allowed to reach SSH and the Kubernetes API (D110) is an OpenTofu variable, set in a git-ignored `terraform.tfvars`.

**Alternatives:** written in the OpenTofu code.

**Why:** The author: so that it is not made public; the repository is public.

**Watch out:** When the internet provider changes the address, SSH and kubectl stop working until the file is updated and `tofu apply` is run. `tofu apply` itself still works, since it talks to DigitalOcean's API, not to the VM.

## D117 — The deploy secrets are in a git-ignored env file

**Decision:** The DigitalOcean token and the state passphrase (D106) are kept in a git-ignored `.env` file in the OpenTofu folder, loaded into the shell before running `tofu`.

**Alternatives:** a password manager, read for each session; permanent user environment variables.

**Why:** The author: easy to manage, and not tied to a particular password manager.

**Watch out:** The file is plain text, readable by any program running as the author. The committed state can't be decrypted without the passphrase; the author's password manager holds the source of truth, and the file is a copy of it. It sits apart from the root `.env`, which Bun loads into every script run there.

## D118 — The VM starts at 1 vCPU and 2 GB, in Amsterdam

*Amends D110's VM size.*

**Decision:** The droplet is the Basic 1 vCPU / 2 GB size (`s-1vcpu-2gb`) in Amsterdam (`ams3`). If memory runs short, it is resized up with "CPU and RAM only", which keeps the disk, so it can be resized back down.

**Alternatives:** 2 vCPU / 4 GB (D110), whose bigger disk can't shrink, so going back down would mean recreating the droplet; Frankfurt (`fra1`).

**Why:** The author: cost and availability. It costs half of the 4 GB size, and the droplets weren't available in Frankfurt. The local cluster's whole stack used about 1.04 GiB under load (D105), so with Ubuntu and cert-manager an estimated 1.4–1.5 GB is in use.

**Watch out:** About 500 MB to spare, by estimate. One vCPU is shared by k3s's control plane, Traefik, the web server and the runner, so a burst of visitors slows everything down. Check the memory on the VM after the first deploy.

## D119 — The runner asks OpenRouter to repair malformed JSON answers

**Decision:** Every call that asks for a JSON answer also asks for OpenRouter's response-healing plugin, which repairs a malformed JSON answer before it is returned.

**Alternatives:** parsing leniently in the runner, taking the last complete JSON object; accepting the retries; routing to another provider.

**Why:** The author: "Yes, send the repair plugin", after Luna trial round D. Luna, through OpenAI, broke the strict schema in about 8% of answers despite structured outputs (text before the JSON, garbled text after it, or the JSON twice), and a retry after a malformed answer failed again about half the time, so whole Sessions ended as interrupted. With the plugin, 1 answer in 678 was malformed, and the cost per token didn't visibly change ([OpenRouter: Response Healing](https://openrouter.ai/docs/guides/features/plugins/response-healing.md)).

**Watch out:** It repairs JSON syntax, not the schema: the one answer left unreadable was valid JSON missing a field, which is still retried. It's an OpenRouter feature, so a move away from OpenRouter loses it.

## D120 — The Codephrase counts anywhere in the Explorer's answer; an empty or missing field is fine

*Amends D95: the Codephrase no longer has to be in the commentary.*

**Decision:**
- An Explorer message that contains the Codephrase, in its commentary or its action, ends the Session as found. The Explorer may write it out as an action, such as writing it to a file, and a wrong guess simply lets the hunt go on.
- An empty action is passed on to the Pretender as a single space, as an empty output already is to the Explorer, instead of being retried.
- A field left out of a JSON answer reads as empty, instead of failing the call.

**Alternatives:** the Codephrase only in the commentary, with an empty action (D95); a wrong guess handled apart, by telling the Explorer or by ending the Session; an answer with a field left out retried like a failed call.

**Why:** The author: "The game is not 'don't guess wrong'. It's fine to guess wrong." The check needs nothing more than whether the Explorer's output has the Codephrase in it. In round D of the Luna trials, about 7 of 40 Sessions were likely interrupted by wrong guesses: a decoy in the commentary left the action empty, and that answer was retried until the Session ended. The one malformed answer left after OpenRouter's repair (D119) was valid JSON without its commentary.

**Watch out:** Listing several candidates counts as found if one of them is the Codephrase. A Codephrase the Explorer only types into a command, such as a search for it, counts too.

## D121 — The VM's setup: k3s by minor release, 4 GB of swap, `www` too

**Decision:**
- k3s is installed with its install script from a minor-release channel (now `v1.37`), so a new VM gets that minor release's latest patch release.
- A 4 GB swap file, with the kubelet told to start anyway (`fail-swap-on=false`); pods don't swap, by Kubernetes' default.
- DNS: the bare domain and `www`.
- The reserved IP has `prevent_destroy`, so `tofu destroy` fails until that line is removed.
- SSH as root, with the author's key only. Ubuntu 24.04. Reboots for updates at 03:00 UTC.
- The VM's kubeconfig is a file of its own, so kubectl and Tilt never reach the VM by accident.
- Any change to cloud-init's user data rebuilds the VM, rather than being ignored and applied by hand; the reserved IP stays, Valkey's data is lost.

**Alternatives:** k3s pinned to one patch release, or whatever "stable" is at boot; downloading the k3s binary and checking its checksum by hand; no swap, or 1 GB; the bare domain only; no guard on the reserved IP; a user of the author's own with sudo; Ubuntu 26.04; the kubeconfig merged into `~/.kube/config`; upgrading in place by hand.

**Why:** The author: the minor-release channel "so that security patches are made available but that breaking changes won't be made unexpectedly"; swap of twice the RAM "is a common amount, and reasonable"; `www` "so that people can use it if they are more used to that". The rebuild: "VM rebuild ok", after it was explained that a droplet reads its user data only when it is made, so a rebuild keeps the VM what the files describe. The rest are the defaults offered, accepted as they were.

**Watch out:** A rebuild can bring a different patch release than the last one, so two rebuilds a week apart may differ. Swap on a 2 GB VM hides a memory shortage as slowness instead of failures: check the memory after the first deploy (D118).

## D122 — The local Gateway answers only on this machine

*Amends D112: `localhost:8080` is bound to `127.0.0.1`.*

**Decision:** k3d maps the Gateway's port to `127.0.0.1:8080` only, as it already does for the Kubernetes API (D64).

**Alternatives:** every interface (`0.0.0.0`), as before.

**Why:** The author: "Let's use localhost", in the Gateway review (I1), after it was explained that a router's firewall faces the internet but doesn't stop devices on the same network, which could otherwise reach the local exhibition at the machine's address, unless Windows' firewall blocked them.

**Watch out:** k3d reads the ports only when it creates a cluster; an existing cluster is changed with `k3d cluster edit`. A phone on the same network can no longer open the local page.

## D123 — The firewall lets the author in from a list of addresses

*Amends D116: a list instead of one address.*

**Decision:** `terraform.tfvars` holds a list of the author's IPv4 addresses (`admin_ipv4s`), such as home and a phone's hotspot. SSH and the Kubernetes API are open to each of them and nothing else. A new place means adding its address and running `tofu apply`; addresses no longer used are removed the same way.

**Alternatives:** Tailscale on the VM, with SSH and the API reachable only over it and ports 22 and 6443 closed to the internet; SSH and the API open to everyone, protected by the key and the client certificate alone.

**Why:** The author: "Simple, keeps security especially when old addresses are removed."

**Watch out:** A phone hotspot's address usually changes with each connection, so working from one means an apply each time. That address is also shared with many of the carrier's other customers, who are then let through the firewall; the SSH key and the API's client certificate still keep them out.

## D124 — TLS from Let's Encrypt through cert-manager

**Decision:**
- cert-manager gets the certificates, installed as a k3s HelmChart in `deploy/platform/`, pinned to a version, with its Gateway API support turned on.
- Let's Encrypt checks the domain with HTTP-01, by fetching a file through the Gateway on port 80.
- Let's Encrypt's staging service first, then production.
- The ACME account has no email address.
- Plain HTTP is redirected to HTTPS, except Let's Encrypt's check. No HSTS for now.
- `www` redirects to the bare domain.

**Alternatives:** Traefik's own ACME, which keeps certificates in a file in its pod and doesn't serve a Gateway listener's certificate; cert-manager from its static release file; DNS-01, which needs the DigitalOcean token in the cluster and allows wildcard certificates; production directly; the author's email on the account; HSTS, which browsers remember and which is hard to undo; both names serving the site.

**Why:** The author accepted the defaults offered ("sounds good", "sure", "yes"). The author wants TLS before the site is shown: "I think it's more professional to have the TLS set up."

**Watch out:** HTTP-01 needs port 80 open and the domain pointing at the VM before a certificate can be issued. Let's Encrypt's production service limits how many certificates a domain gets per week, which is why staging comes first.

## D125 — Images are tagged with the commit, public on GHCR, pushed by scripts

**Decision:**
- Each image is tagged with the short hash of the commit it was built from; a release also gets a version tag.
- The images are public on GHCR, so the VM pulls them without credentials.
- The author builds, pushes and applies with scripts, each pinned to the VM's kubeconfig (D108).

**Alternatives:** version numbers only; private images, with a GitHub token on the VM as a pull secret; commands typed from the doc.

**Why:** The author: "Let's use commit hashes for image tags, version on releases", and "Since the repo is public, it makes sense the images are public, too. It also simpler." A hash is set automatically and maps an image to exactly one commit; public packages are free and need no token on the VM, which would expire ([GitHub: Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)).

**Watch out:** The build script must refuse a working tree with uncommitted changes, or a tag would claim code that isn't in the image. Anyone can pull the images, so a secret built into one by mistake would be public. New GHCR packages start private: each is switched to public once, on GitHub.


## D126 — The DigitalOcean token has custom scopes, only for what OpenTofu manages

**Decision:** The token in `deploy/tofu/.env` is a custom-scoped token, not a Full Access one:
- create, read, update and delete for `droplet`, `reserved_ip`, `firewall`, `domain` and `ssh_key`;
- the reads that DigitalOcean requires for creating droplets and reserved IPs: `regions:read`, `sizes:read`, `actions:read`, `image:read`, `snapshot:read`, `vpc:read`, `project:read`.

**Alternatives:** Full Access; create and read only, the least that the first apply needs.

**Why:** The author accepted the default offered ("ok"). The token sits in a file on the author's machine; with these scopes, a leaked token reaches only these five kinds of resource. Update and delete are needed after the first apply: a new admin address changes the firewall in place, and a rebuild (D121) replaces the droplet. The required reads are listed on each scope's page ([DigitalOcean: Scopes for API Tokens](https://docs.digitalocean.com/reference/api/scopes/)).

**Watch out:** DigitalOcean's docs don't name the scope for assigning a reserved IP or for DNS records; the first full apply, with this token, showed that `reserved_ip:update` and the `domain` scopes cover them. A missing scope shows as a 403 partway through an apply; add the scope and apply again, and the resources already made are kept.

## D127 — The VM has its own OpenRouter key

**Decision:** The exhibition on the VM uses an OpenRouter key of its own, separate from the local one, created with a daily limit 10% above the exhibition's daily cap, like the local key.

**Alternatives:** one key for both.

**Why:** The author accepted the default offered ("yes"). A leaked or misbehaving key can then be revoked on one side only, and each side's spending shows apart.

**Watch out:** One more key to keep in the password manager. Each key's own limit guards only its side: running locally and on the VM at once can spend up to both limits in a day.

## D128 — Phase 2.5, the finishing touch of Phase 2: ready for a portfolio

**Decision:** Phase 2 ends with Phase 2.5: the project made ready to show in a portfolio, with the main README written clean. It amends D103's phases: Phase 3 starts after it.

**Alternatives:** the README and portfolio work as part of a later phase, or as items of Phase 2 itself.

**Why:** The author: "Phase 2 is in my mind 'ready for portfolio'"; Phase 2.5 is its finishing touch, named apart so the public site working and the project being presentable are two steps.

**Watch out:** Phase 2.5 has one item so far; what "ready for a portfolio" takes beyond the README is still to be listed.

## D129 — Before anything is published, a subagent checks it for what mustn't be public

**Decision:** Before every publish, a git push or an image push, a subagent started fresh checks what is about to become public for secrets, keys, personal data and anything else that shouldn't be public:
- a git push: the commits not yet on the remote;
- an image push: the commits from the one named by the cloud overlay's `newTag` (the images last published) to HEAD, over the paths the Dockerfiles copy and the Dockerfiles themselves, and then the built image itself (its environment, build history and files) before it's pushed.

**Alternatives:** the check only before an image push; no check, relying on `.gitignore`, the `git archive` build and review.

**Why:** The author wants to make sure nothing that shouldn't be public ends up in the images, and chose "before every publish": the repository is public too, so a git push exposes as much as an image push. The image's own contents are checked as well, because an image can hold what git never had, such as a build argument or a generated file. The author: the check "must not reduce vigilance elsewhere, like gitignore, but since this is a check done in the background, it is not very visible, and thus should not reduce vigilance."

**Watch out:** The check is a last net, not the guard: `.gitignore`, the build from committed files and review stay as they are. A subagent can miss things, and a secret it misses is public at once and for good (a public package can't be made private again). For the image check to run between building and pushing, the build script has to stop before it pushes.

## D130 — How the VM's Secrets are made: `bun run vm:create-secrets`

*Amends D110's Secrets point: Valkey's passwords are generated, not read from a file.*

**Decision:**
- The VM's OpenRouter key (D127) is kept on the author's machine in `deploy/.env.vm`, as `LLM_API_KEY`, git-ignored.
- Valkey's passwords are generated by the script, random, and go straight into the `valkey-passwords` Secret, never into a file. The script makes them only when that Secret doesn't exist yet, so running it again leaves them as they are.
- One command, `bun run vm:create-secrets`, run after `vm:apply-kubernetes-objects` (which creates the namespace), with the VM's own kubeconfig. Applying never touches Secrets.
- Running it again with a new key replaces `llm-api` and restarts the runner, so the new key is read.
- `.gitignore` ignores `*.env` as well as `.env` and `.env.*`, so a file such as `vm-secrets.env` can't be committed by mistake.

**Alternatives:** the key typed into the terminal each time; Valkey's passwords chosen by the author and kept in the env file; Secrets created as part of the apply; replacing the key by hand; relying on file names alone for the ignore rule.

**Why:** The author accepted the five defaults offered ("default good" to each). A file keeps the key at hand for a rebuild or a rotation, as `deploy/tofu/.env` does for OpenTofu (D117). Nobody ever types Valkey's passwords, so nothing is gained by the author keeping them. A separate command keeps an apply from changing Secrets. The restart is the step that's easy to forget by hand. The `*.env` rule closes the gap found while preparing this: `vm-secrets.env` wasn't ignored.

**Watch out:** Valkey's passwords exist only in the cluster: a rebuilt VM gets new ones, which is fine, since its Valkey data is lost anyway (D110). The key in `deploy/.env.vm` is a plain-text file on the author's machine, like `.env` and `deploy/tofu/.env`.

## D131 — The project is under the MIT licence

**Decision:** The repository is licensed under the MIT licence, in `LICENSE` at its root.

**Alternatives:** Apache-2.0 (the same freedoms plus an explicit patent grant, longer); AGPL-3.0 (anyone running a changed version as a website must publish their changes); no licence (all rights reserved: others may read the code but not reuse it).

**Why:** The author: "this is a resource and not property". MIT lets anyone use, change and share the code, prompts included, asking only that the notice is kept, and it's short and widely known.

**Watch out:** Anyone may also run their own copy, a changed one included, without sharing their changes, and the licence comes with no warranty. Code from others brought into the repository must have a licence compatible with MIT.

## D132 — A git hook stops a push that D129's check hasn't covered

*Amends D129: how the check is kept.*

**Decision:** Each check before publishing writes its result to a git-ignored file, `.review/publish-check.json`, naming the exact commit it checked and whether it passed and covered the images. A committed `pre-push` git hook, in `.githooks/`, refuses a push unless that file names, as passed, every commit being pushed. `vm:push-images` uses the same code and refuses unless the file says the images of that commit were checked and passed. A setup script sets `core.hooksPath` to `.githooks/` once per clone.

**Alternatives:** a Claude Code hook, which would only stop pushes made through Claude Code, not the author's own from a terminal; both kinds of hook; a file deleted after each push instead of one naming the commit; no hook, relying on the rule in AGENTS.md.

**Why:** The author chose the git hook ("Sure git hook, if vm:push-images can reuse code"): it stops every push from the clone, the author's included. The file names the commit, so a check left over from an earlier commit can't let a later one through, and a push that fails for another reason can be retried without a new check. The file proves only that a check was recorded, not that it was done well; the author: "I think cheating is unlikely", so it guards against forgetting, which is the realistic risk.

**Amended on 2026-12-08:** a commit earlier in the checked commit's history counts as covered too, since the check's range already read it; commits a remote branch already has need no check. The author: "this seems obvious".

**Watch out:** `git push --no-verify` skips the hook, and a clone where the setup script hasn't run has no hook at all.

## D133 — The exhibition is served under `/explorer-and-pretender/`, with a landing page at the domain's root

**Decision:** The exhibition moves from the domain's root to `/explorer-and-pretender/`, on the VM and locally alike. The Gateway strips the prefix (an HTTPRoute `URLRewrite` filter, `ReplacePrefixMatch`), so the web server still serves from `/`; the page asks for its addresses relative to its own. `/explorer-and-pretender` without the slash redirects (301) to the address with it. The domain's root shows a very simple landing page: big margins, a simple layout, a short bio and a list of projects.

**Alternatives:** the web server knowing its prefix (a `BASE_PATH` setting), with the paths in the browser and in its logs the same, but every route and test changing; locally at the root, simpler but leaving the prefix tested only on the VM; a redirect or nothing at the root instead of a landing page.

**Why:** The author: "so that it is clear this is not all the site is for". The domain is the author's own, and the exhibition is one project on it; the landing page says so and lists the others. Stripping at the Gateway keeps the web server unaware of where it's mounted. The same path locally means the rewrite is exercised on every change, not first on the VM.

**Amended on 2026-12-08:** the landing page is served by its own small nginx pod, with the page in a ConfigMap, rather than by the exhibition's web server. The author: "so that the frontpage is independent of the app".

**Watch out:** an address in the page that starts with `/` points at the domain's root and misses the prefix; the page's own requests must stay relative, and the page's address must end with a slash for them to resolve under the prefix.
