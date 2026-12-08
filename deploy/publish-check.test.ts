// D129, D132: nothing is pushed, to git or to GHCR, unless the check before publishing
// recorded that it covered exactly that commit and passed.
import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { type PublishCheck, refusalForImagePush, refusalForPush } from "./scripts/publish-check.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const NO_COMMIT = "0".repeat(40);
const passed = (commit: string, imagesChecked = false): PublishCheck => ({
  commit,
  passed: true,
  imagesChecked,
  range: "origin/main..HEAD",
  findings: [],
});

test("a push of the checked commit goes through", () => {
  expect(refusalForPush(passed(A), [A])).toBeUndefined();
});

test("a push is refused without a check, with a check of another commit, or with a failed check", () => {
  expect(refusalForPush(undefined, [A])).toContain("D129");
  expect(refusalForPush(passed(B), [A])).toContain(A);
  expect(refusalForPush({ ...passed(A), passed: false, findings: ["a key in notes.txt"] }, [A])).toContain("a key in notes.txt");
});

test("a push of an earlier commit is covered by a passed check of a later one", () => {
  const isAncestor = (commit: string, of: string) => commit === A && of === B;
  expect(refusalForPush(passed(B), [A, B], isAncestor)).toBeUndefined();
  expect(refusalForPush({ ...passed(B), passed: false }, [A], isAncestor)).toBeDefined();
});

test("images are pushed only after a check that covered that commit's images", () => {
  expect(refusalForImagePush(passed(A, true), A)).toBeUndefined();
  expect(refusalForImagePush(passed(A, false), A)).toContain("images");
  expect(refusalForImagePush(passed(B, true), A)).toContain(A);
  expect(refusalForImagePush(undefined, A)).toContain("D129");
});

// The hook gets one line per ref on stdin: <local ref> <local commit> <remote ref> <remote commit>.
const runHook = async (hookInput: string, check?: PublishCheck) => {
  const folder = await mkdtemp(join(tmpdir(), "publish-check-"));
  const checkPath = join(folder, "publish-check.json");
  if (check) await writeFile(checkPath, JSON.stringify(check));
  const result = await $`bun ${join(import.meta.dir, "scripts", "check-before-push.ts")} < ${new Response(hookInput)}`
    .env({ ...process.env, PUBLISH_CHECK_PATH: checkPath })
    .nothrow()
    .quiet();
  return { exitCode: result.exitCode, stderr: result.stderr.toString() };
};

test("the pre-push hook lets a checked push through and stops an unchecked one", async () => {
  const pushOfA = `refs/heads/main ${A} refs/heads/main ${B}\n`;
  expect((await runHook(pushOfA, passed(A))).exitCode).toBe(0);
  const unchecked = await runHook(pushOfA);
  expect(unchecked.exitCode).not.toBe(0);
  expect(unchecked.stderr).toContain("D129");
});

test("deleting a branch on the remote needs no check", async () => {
  expect((await runHook(`(delete) ${NO_COMMIT} refs/heads/old ${B}\n`)).exitCode).toBe(0);
});

test("a push of commits the remote already has needs no check", async () => {
  const alreadyPublic = (await $`git rev-parse origin/main`.text()).trim();
  expect((await runHook(`refs/heads/reviewed ${alreadyPublic} refs/heads/reviewed ${B}\n`)).exitCode).toBe(0);
});
