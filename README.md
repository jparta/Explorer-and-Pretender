# Explorer & Pretender

Two LLMs in a closed room: the Explorer searches for the Codephrase, the Pretender hides the Codephrase within. Visitors watch, live.

This is a learning project by Joonatan Partanen.

**Status:** Phases 1 and 2 are done and the exhibition is live at [jparta.dev](https://jparta.dev); Phase 2.5, getting it ready for a portfolio, is in progress — see the [roadmap](ROADMAP.md).

- [Description](docs/description.md)
- [Glossary](docs/glossary.md)
- [Decisions](docs/decisions.md)
- [Changes guidance](docs/changes.md)
- [Phase 1 spec](docs/phase-1/spec.md) and [architecture](docs/phase-1/architecture.md)
- [Trial runs](docs/phase-1/trial-runs.md): what to measure and watch before settling the open values

The documents, and comments in the code and manifests, refer to decisions by number, such as D36, and to spec requirements the same way, such as S2.4.

## Running it in the cloud

The VM is made with OpenTofu, and k3s is installed on it on its first boot: `bun run tofu apply`, then `bun run vm:set-up-kubectl`. The commands are in the [VM doc](docs/phase-2/vm.md#4-commands), and the order to run them in, for a first deploy and for each kind of change, in [Deploying, step by step](docs/phase-2/vm.md#8-deploying-step-by-step).

## Running it locally

The exhibition runs on a local Kubernetes cluster (k3s, run inside Docker by k3d), with Tilt building and deploying it.

### Prerequisites

- [Docker Desktop](https://docs.docker.com/desktop/), the engine the cluster runs on
- [k3d](https://k3d.io/#installation) v5.9.0 or later, which runs the cluster's k3s node in Docker
- [ctlptl](https://github.com/tilt-dev/ctlptl#how-do-i-install-it), which creates the cluster and its image registry
- [Tilt](https://docs.tilt.dev/install.html)
- [Bun](https://bun.com/docs/installation) 1.4.4, for installing packages, running tests and type checking on your machine (D53, D54)
- An [OpenRouter](https://openrouter.ai/) API key, created with a daily limit 10% above the exhibition's daily cap (`DAILY_SPEND_CAP_DOLLARS` in [the runner's config](deploy/base/runner/kustomization.yaml))

### Steps

1. Copy `.env.example` to `.env` and put your API key in it. `.env` is never committed.
2. Create the cluster and its registry:

   ```
   ctlptl apply -f cluster.yaml
   ```

3. Start everything:

   ```
   tilt up
   ```

   Tilt's dashboard opens in the browser and shows each component's status and logs.

4. Open the page at http://localhost:8080/explorer-and-pretender/, through the Gateway as visitors reach it. Focusing a slot there, as a viewer, starts a Session in it, which spends a little of the API key's budget.

After changing the API key in `.env`, restart the runner: Tilt updates the key's Secret, but the runner reads the key only when it starts.

```
kubectl rollout restart deployment/runner -n exhibition
```

To remove the cluster and the registry again: `ctlptl delete -f cluster.yaml`.

## Running the checks

From the repository root, once:

```
bun install
bun run setup
```

`bun run setup` turns on the repository's git hooks, in `.githooks/`: the `pre-push` hook refuses a push that the check before publishing hasn't covered (D132, [AGENTS.md](AGENTS.md#review)).

Then, before handing over a change:

```
bun run check:all
```

- **`bun run check:all`** runs every check in turn, stopping at the first that fails: the tests, the type check, Biome (D61), the link check and OpenTofu's tests. Each can also be run on its own, as `bun test`, `bun run check`, `bun run lint`, `bun run check:links` and `bun run check:tofu`.
- **`bun test`** runs every `*.test.ts` file in the repository. Many tests start a throwaway Valkey container, so Docker must be running.
- **`bun run check`** runs the TypeScript compiler without producing output (`tsc --noEmit`). Bun runs TypeScript by removing the types without checking them, so type errors show only here and in the editor.
- **`bun run lint`** runs Biome's linter (D61), which reports likely mistakes. Biome doesn't format the code (D67). In test files the rule against `!` (telling TypeScript a value can't be missing) is off, since a wrong `!` there makes the test fail loudly anyway.
- **`bun run check:links`** checks the links in every Markdown file, headings included, with lychee in Docker.
- **`bun run check:tofu`** runs OpenTofu's tests of the VM's files with a mocked provider. It needs [OpenTofu](https://opentofu.org/docs/intro/install/) and `bun run tofu init` once ([VM doc §4](docs/phase-2/vm.md#4-commands)).

**The live test,** `bun run test:live`, runs one short Session against the real model provider, with the API key from `.env`, and prints the conversation; `bun run test:live --full` runs a full-length one. It's not part of `check:all`: it costs money (a short run about a tenth of a cent, a full one about 1.5 cents with the current models), its answers vary, and it needs the real key. Run it after changing the models, the prompts or the reasoning effort. See the [runner component doc](docs/phase-1/components/runner.md).
