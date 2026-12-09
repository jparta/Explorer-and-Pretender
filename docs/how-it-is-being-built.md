# How it is being built

> **Draft: facts only, collected by the assistant from `git log` and `docs/decisions.md`, for the human author to turn into their own account.** The facts are as of 2026-12-09, when the project is ready to be presented but not finished: the work continues, so this page describes the method as it is now and how it got here. The lists are examples that show the pattern, not everything that happens. See the [roadmap](../ROADMAP.md) item "How it is being built".

## Facts

- **Size and pace:** 307 commits between 2026-10-13 and 2026-12-09, in 24 working days. Busiest days: 12-04 (52 commits), 12-07 (40), 12-08 (37), 12-02 (34). 133 decisions are recorded in [decisions.md](decisions.md); some amend or replace an earlier one.
- **Who does what:** the human author writes the description, then decides the architecture, the stack, the prompts and the Kubernetes and infrastructure choices, from options and material the AI assistant prepares for each choice. The assistant drafts the specs, architecture, component docs and code, decides the smaller app details itself and writes down why, so the human author can object. The human author reviews every stage: the documents first, then the code, and now the choices made during implementation. Automated checks run before any review ([AGENTS.md](../AGENTS.md)).
- **Order of documents:** description, then spec, then architecture, then a doc per component, then its code ([process.md](process.md)).
- **Test first:** the project follows test-driven development: before behaviour changes, the behaviour it must have is written down as tests, and the tests are run to see them fail; then the change is made so they pass.
- **How the method changes.** Dates are commit dates. Each step adds review, or moves the human author's attention to where it is most useful; none removes a check.
  - 2026-11-16: working rules for a review walkthrough, pace and scope of docs.
  - 2026-11-17: test first for any change in behaviour; every change set reviewed.
  - 2026-11-24: Biome as linter, and one command, `check:all`, that runs every automated check.
  - 2026-11-25: a review protocol per round and per component, with a consistency review (docs against code against rules) at the end of a component.
  - 2026-11-28: a review skill: a subagent that hasn't seen the conversation lists the decisions and assumptions in each round and rates how risky each is, so the session that wrote the code isn't the only one judging it.
  - 2026-12-02: a diff page where the human author marks each continuous change as reviewed, so every changed line is read; a `reviewed` branch, so it is clear which parts have been reviewed; a use-site test for names.
  - 2026-12-03: choices instead of code, to balance speed against tolerance for errors. How things work is agreed before implementation, as choices with options that the human author decides; during implementation, the assistant lists the further choices it makes, and the human author answers them (keep or change) instead of reading all the code. The checks stay: tests first, type check, Biome, link check, a correctness review each round. The review page still shows the code each choice concerns, and the riskiest choices are marked for reading the code.
  - 2026-12-04: one correctness review per round, and the heavier consistency, simplify and security reviews at the end of a component, so that mistakes are still caught without spending too much time on heavy reviews and heavy automatic checks in every round.
  - 2026-12-07: a check before every push, run by a fresh subagent, that looks in what is about to become public for secrets, keys and personal data (D129); a pre-push hook refuses a push the check hasn't covered (D132).
  - 2026-12-08: that check runs on a cheaper model, since it is mostly searching.
  - 2026-12-09: the choices page (the "Exhibition Desk") and the review page get their own skills in the repository; the review page gets a modal per item that shows the description, the diff and the review controls together.
- **What the reviews found (examples).** The 2026-12-02 round produced fixes for a web server that failed probes while it was still starting (D79), a reconnect that repeated what the browser already had, a stream-ID comparison that was wrong across different streams, and a reader that waited for Kubernetes to kill the pod instead of stopping. Later rounds found a Gateway that listened on every interface of the laptop, and a check script that could have run against the VM by accident.
