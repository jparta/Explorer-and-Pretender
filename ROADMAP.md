# Roadmap

Phases are cut by what is essential for the next step: first a public exhibition, then robustness, then more to see (D103).

## Phase 1 — Local

- [x] Explorer and Pretender hold a Session; it ends when the Explorer sounds out the Codephrase, or at a turn limit
- [x] 3 slots in a looping horizontal carousel; a Session starts when someone watches its slot
- [x] Sessions are viewable live in the browser
- [x] Runner and web run as Deployments, and Valkey as a StatefulSet, on a local cluster
- [x] `tilt up` builds and starts everything, with live updates while developing

## Phase 2 — Public

- [x] Traffic enters through the Gateway API, with the per-address limits reading the visitor's own address (checked on the VM on 2026-12-08: with this machine's address over its limit, the page loaded on a phone on mobile data)
- [x] Infrastructure defined with OpenTofu
- [x] Self-managed k3s on a cloud VM
- [x] Public website with a domain and TLS
- [x] Images built and pushed to a registry; Secrets on the VM, never in the repository
- [x] Rebuildable from scratch with documented commands ([Deploying, step by step](docs/phase-2/vm.md#8-deploying-step-by-step)); the rebuild that proves them is in Phase 3
- [x] Basic operations: OS updates (automatic security updates; no Valkey backup for now, D110) (checked on the VM on 2026-12-08: unattended-upgrades active, the first updates installed and a reboot queued for 03:00 UTC)
- [x] A stopping runner lets its running Sessions finish (D104)

## Phase 2.5 — Portfolio, the finishing touch of Phase 2 (D128)

- [ ] Ready to show in a portfolio, with the main README written clean
- [x] AGENTS.md reviewed: rules merged, dated amendments folded in, what's out of date dropped
- [x] A screenshot or short recording of the exhibition in the README
- [x] One architecture picture: the components and how they connect, linking into the docs
- [x] A way into decisions.md: an index by topic, or the decisions that matter most
- [ ] How it is being built (draft in docs/how-it-is-being-built.md): the working method, and how it changed along the way (the methods tried, what was kept and why)
- [x] Everything up to date: docs, cross-references, glossary, and phase docs that still say "will" about what's done
- [x] Leftovers removed: code, config and notes from finished work that nothing uses any more
- [x] What I learned (in the README): the Kubernetes and infrastructure lessons, and the mistakes that taught them
- [x] A licence file: MIT (D131)

## Phase 3 — Robust

- [ ] A scripted fake model runs the exhibition without an API key, first in this phase
- [ ] Each Session runs as a Kubernetes Job
- [ ] A session controller creates the Jobs, with least-privilege RBAC
- [ ] A Session survives a restart of its Job's pod: it resumes where it was instead of being interrupted
- [ ] Writes that belong together go to Valkey as one transaction (`MULTI`/`EXEC`), such as `session-start` with its expiry, so a crash between them can't leave half of it
- [ ] Deploys run from a GitHub Actions pipeline instead of the author's machine, so the cluster's admin credentials don't live there (D108)
- [ ] A rebuild of the VM from scratch, following [Deploying, step by step](docs/phase-2/vm.md#8-deploying-step-by-step), proves the guide (moved from Phase 2 by the author)
- [ ] check:gateway also runs against the VM after each deploy, so the built page under its path is checked the way a visitor sees it (the author, end of Phase 2)
- [ ] Pods hardened: a securityContext (non-root, read-only root filesystem, no privilege escalation, capabilities dropped) and no Kubernetes API token where unused, starting with the landing pod; a namespace-wide default-deny NetworkPolicy (the author, end of Phase 2)
- [ ] The restructurings deferred from Phase 1's simplify pass ([docs/deferred.md](docs/deferred.md))

## Phase 4 — More worlds

- [ ] More kinds of Pretender alongside the terminal, each quite different from the others: one is an open world (a single one), others still to be found. Each Session gets a kind at random, independently per slot, so all three slots may show the same kind
- [ ] Narrow screens and resizing (D85)
- [ ] Polish: Sessions vary more. With the decoys, the Explorer often finds both before the real file, so many Sessions run alike
- [x] The Explorer's prompt says where to write a guess in words that fit every kind, not only the terminal's `~/codephrase.txt`: "write it down where it can be found", changed on 2026-12-08 without trial Sessions, by the author's choice

## Phase 5 — Operations

- [ ] Deployed with GitOps (Flux or Argo CD): the cluster follows the repository by itself, and removes what is no longer in it, such as old hash-named ConfigMaps and the old values they held
- [ ] Images pinned by digest, kept up to date by a bot that opens pull requests (D39; the publish check (D129) names the image digests it checked, and vm:push-images compares them)
- [ ] Metrics and dashboards, sized against the VM's memory (D47)
- [ ] Keys rotated on a schedule, with a written procedure per key and their expiry dates tracked; automated wherever it can be, in preference to steps done by hand. Keys that expire today: the DigitalOcean token, the GHCR write token and the OpenRouter keys

## Ideas, not promises

- New spectators see each Session from its start, replayed quickly and easing into live speed. This would make the experience slightly more interactive, which would detract from the mood of the exhibition. Streams (D19) keep it possible: an ended Session's events stay in Valkey for a minute.
- Variants within a kind: the terminal pretends to be different operating systems, the open world stages different scenes (a Wild West town, …), and the Pretender hides the Codephrase in different kinds of places.
- Name-based outgoing rules: a network plugin such as Cilium in place of k3s's own, so the runner may connect only to the model provider's domain instead of any public address (D57).
