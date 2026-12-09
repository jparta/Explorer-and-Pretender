# Naming

The rule for names in code, environment variables, config and docs. [AGENTS.md](../AGENTS.md#making-a-change) keeps the short form; the project's own terms are in the [glossary](glossary.md).

Names make sense where they're read, without looking up their definition:

- every number carries its unit, in code, environment variables and config alike (`costDollars`, `ENDING_AND_INTERMISSION_SECONDS`); keep a value in its unit until the point of use, and convert there;
- a function says what it does, side effects included (`stopUnlessPresenceConfirmed`, not `checkPresence`); a yes/no value reads as a question (`wasCutOff`);
- how explicit a name must be depends on its scope: the bigger the scope, and the more similar things in it, the more the name must say which one (`valkeyClient` where there's also a model client), while a short helper such as `ValkeyStore.addSpend`, four lines long, can call its result `totalDollars` rather than `totalSpendForTodayDollars`;
- generic words can take a local meaning, but the project's own terms (Session, Codephrase, slot, intermission) keep theirs;
- don't repeat what the context already says: a method on a runner is `runner.isAlive()`, not `runner.isRunnerAlive()`;
- prefer common, explicit words over coined ones (`fake`, not `stand-in`);
- **the use-site test:** read the name where it's used (a call, a read of a variable or constant, a type in a signature, an import, a file name), with no definition in view. If you can't say what it does, or it uses a project term loosely (`namedSessionIds` for the Sessions that slots *show*; `passOn` for decoding and publishing entries), rename it before handing over.
