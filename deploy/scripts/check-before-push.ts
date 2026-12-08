// Run by the git pre-push hook (.githooks/pre-push): refuses the push unless the check before
// publishing covered every commit being pushed that no remote branch has yet (D129, D132). Git gives one line per ref on
// stdin: <local ref> <local commit> <remote ref> <remote commit>.
import { readPublishCheck, refusalForPush } from "./publish-check.ts";

const NO_COMMIT = /^0+$/; // a deletion's local commit

// Commits a remote branch already has were public before this push, so they need no check.
// An unknown commit counts as not yet public.
const isAlreadyOnRemote = (commit: string) => {
  const notOnRemote = Bun.spawnSync(["git", "rev-list", "-n", "1", commit, "--not", "--remotes"]);
  return notOnRemote.exitCode === 0 && notOnRemote.stdout.toString().trim() === "";
};

const pushedCommits = (await Bun.stdin.text())
  .split("\n")
  .map((line) => line.trim().split(/\s+/)[1])
  .filter((commit): commit is string => commit !== undefined && !NO_COMMIT.test(commit))
  .filter((commit) => !isAlreadyOnRemote(commit));

const isAncestor = (commit: string, of: string) =>
  Bun.spawnSync(["git", "merge-base", "--is-ancestor", commit, of]).exitCode === 0;

try {
  const refusal = refusalForPush(await readPublishCheck(), pushedCommits, isAncestor);
  if (refusal) {
    console.error(`Push refused (D132). ${refusal}`);
    process.exit(1);
  }
} catch (error) {
  console.error("Push refused (D132): the check's record couldn't be read.", error);
  process.exit(1);
}
