# Explorer & Pretender

Two LLMs across the table from each other: the Explorer searches for the Codephrase, the Pretender hides the Codephrase within. Live at [jparta.dev/explorer-and-pretender](https://jparta.dev/explorer-and-pretender/).

![A Session from its start to the Explorer finding the Codephrase, then the intermission](docs/media/session.gif)

This is a learning project by Joonatan Partanen.

**Status:** Phases 1 and 2 are done and the exhibition is live at [jparta.dev](https://jparta.dev); Phase 2.5, getting it ready for a portfolio, is in progress.

## How it works

- The **Explorer** is an LLM told only to find the Codephrase. The **Pretender** is an LLM that plays a terminal, with the Codephrase hidden in a file somewhere in a made-up filesystem.
- They take turns: the Explorer's action goes to the Pretender, and the Pretender's output goes back. That exchange is a **Session**. It ends when the Explorer writes the Codephrase, or the Session runs its course.
- Visitors watch several Sessions at once, live, in the page's slots; they can't interact, which keeps the model costs down. After a Session ends, an intermission shows before the next one starts.
- The exhibition counts its own spend and stops at a daily cap ([D98](docs/decisions.md)).

## How it fits together

![The site: a visitor reaches Traefik through the reserved IP and the firewall; inside k3s, Traefik routes to the landing page and the web server, which read Valkey, where the runner writes; the runner calls OpenRouter; cert-manager gets certificates from Let's Encrypt; containerd pulls the images from GHCR; the admin reaches the droplet over SSH and the Kubernetes API](docs/architecture.svg)

- **The machine:** OpenTofu creates the droplet, its firewall (80 and 443 open to everyone, SSH and the Kubernetes API only to the admin's address), its reserved IP and the domain's records, and cloud-init installs k3s on the first boot ([VM doc](docs/phase-2/vm.md#1-what-opentofu-creates)).
- **The way in:** Traefik implements the Gateway API; `/` goes to the landing page and `/explorer-and-pretender/` to the web server, over HTTPS with a certificate cert-manager gets from Let's Encrypt ([Gateway doc](docs/phase-2/gateway.md#2-a-requests-way-in)).
- **The exhibition:** the runner runs the Sessions, calling the models through OpenRouter and writing each Session's events to Valkey; the web server streams them to browsers over SSE ([architecture](docs/phase-1/architecture.md#1-overview); components: [runner](docs/phase-1/components/runner.md), [web](docs/phase-1/components/web.md), [valkey](docs/phase-1/components/valkey.md), [front end](docs/phase-1/components/front-end.md), [shared](docs/phase-1/components/shared.md)).
- **The images** are built on the author's machine and pushed to GHCR, GitHub's container registry. containerd, the part of k3s that runs the containers, pulls them from there ([VM doc §6](docs/phase-2/vm.md#6-the-images)).

## How the project is organised

- **Phases.** The [roadmap](ROADMAP.md) cuts the work into phases by what is essential for the next step: Phase 1, the exhibition running on a local cluster; Phase 2, public on a cloud VM; Phase 3, robust; Phase 4, more worlds to explore; Phase 5, operations.
- **Documents.** Each phase has a spec (what must be true when it is done), an architecture (the components and how they connect) and a doc per component. The [description](docs/description.md) of the whole project comes first, and the [glossary](docs/glossary.md) defines the project's terms.
- **Numbers.** Every decision is logged under a number, such as D36, and every spec requirement has one too, such as S2.4. The documents, and comments in the code and manifests, refer to them by number.

## The decisions that matter most

The [decision log](docs/decisions.md) has one entry per decision, with the alternatives and the reasons. These ten tell the story best; the [index](docs/decisions-index.md) groups all of them by topic.

- [D1](docs/decisions.md#d1--kubernetes-from-the-start-no-docker-compose) Kubernetes from the start, not Docker Compose first. The project exists to learn Kubernetes, so a later first demo was an accepted cost.
- [D3](docs/decisions.md#d3--runner-web-and-redis-as-separate-components) Runner, web server and store as separate components, not one app. The split is what lets a website deploy leave live Sessions alone.
- [D6](docs/decisions.md#d6--self-managed-k3s-in-the-cloud) Self-managed k3s on one VM, not a managed cluster. The author chose to operate the cluster to learn it; price was not the main reason, and the cost is stated.
- [D18](docs/decisions.md#d18--valkey-as-the-data-store) Valkey, not Redis. Valkey sits under the Linux Foundation, so no single company can change the licence, as Redis Ltd. did in 2024; the commands used are the same, so switching back is an image change.
- [D19](docs/decisions.md#d19--valkey-streams-for-session-events-one-stream-per-session) One Valkey Stream per Session, not pub/sub. A stream keeps events, so a dropped viewer connection or a web pod restart loses nothing and the browser resumes from the last event it saw; the cost is more code and concepts.
- [D11](docs/decisions.md#d11--the-exhibition-counts-spend-the-provider-limit-backs-it-up) Spend counted by the exhibition and also capped by the provider key, not either alone. Either still holds if the other fails (D98 later raised the cap).
- [D46](docs/decisions.md#d46--each-component-has-its-own-valkey-user) A Valkey user per component, not one shared password. A taken-over web pod can read Session streams but cannot write fake events or change the spend count; tests keep the permissions in step with the code.
- [D15](docs/decisions.md#d15--bun-as-the-runtime) Bun, not Node.js or Deno. One tool installs, runs and tests; Deno was ruled out because independent development is set to end; the weaker support model is accepted, with leaving Bun estimated at about a day.
- [D119](docs/decisions.md#d119--the-runner-asks-openrouter-to-repair-malformed-json-answers) OpenRouter's repair plugin for malformed JSON, not lenient parsing or accepting retries. A trial run showed 8% of one model's answers malformed; with the plugin it was 1 in 678. A design change driven by measured runs.
- [D129](docs/decisions.md#d129--before-anything-is-published-a-subagent-checks-it-for-what-mustnt-be-public) A fresh subagent checks every push for secrets and personal data, not review alone. Its limits are stated, and a git hook (D132) enforces it.

## What I learned

I have tried different ways to review plans and changes. Diff tours can make review more effective and speedy. Another method I used was to make technical choices identified by LLM in the planning phase and review choices made within-implementation post-factum, and found this to be an effective planning and review method. The methods chosen for planning and review should be chosen based on the error budgets applicable to the system.

I've learned how Kubernetes objects such as Gateway, Service, and NetworkPolicy work together and how to run a cluster in production (using k3s in this case). I've found that k8s Jobs are useful when running tasks, such as Session here.

I built custom tools such as a diff review tool and skill, choices review tool and skill, and an architecture diagram generator, and they have been helpful in the course of development.

## Read more

- [Description](docs/description.md) and [glossary](docs/glossary.md)
- [Decisions](docs/decisions.md)
- [Decisions index](docs/decisions-index.md): every decision by topic
- [Changes guidance](docs/changes.md): how to change a model or a prompt
- [Phase 1 spec](docs/phase-1/spec.md) and [architecture](docs/phase-1/architecture.md)
- [Trial runs](docs/phase-1/trial-runs.md): how the trial Sessions were run and read to set the runner's message length, timeouts and cost figures, and to iterate on the prompts
- [How it is being built](docs/how-it-is-being-built.md): how the work is done with an AI assistant, how the method changes, and what the reviews found
- [AGENTS.md](AGENTS.md): the working rules the AI assistants follow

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
