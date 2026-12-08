// The record of the check before publishing (D129, D132), and the refusals built on it. The
// git pre-push hook (check-before-push.ts) and `vm:push-images` both read it from here.
import { join } from "node:path";
import { REPOSITORY_ROOT } from "./images.ts";

// The subagent that does the check writes this file; it's git-ignored. PUBLISH_CHECK_PATH
// lets the tests point elsewhere.
export const PUBLISH_CHECK_PATH = process.env.PUBLISH_CHECK_PATH ?? join(REPOSITORY_ROOT, ".review", "publish-check.json");

export type PublishCheck = {
  commit: string; // the full commit the check covered; its ancestors not yet public are in `range`
  range: string;
  passed: boolean;
  imagesChecked: boolean; // whether the built images of `commit` were checked too
  findings: string[];
};

// No zod at the root, where the deploy scripts run; the checks below are enough for a file the
// subagent writes.
function isPublishCheck(value: unknown): value is PublishCheck {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.commit === "string" &&
    typeof record.range === "string" &&
    typeof record.passed === "boolean" &&
    typeof record.imagesChecked === "boolean" &&
    Array.isArray(record.findings) &&
    record.findings.every((finding) => typeof finding === "string")
  );
}

export async function readPublishCheck(): Promise<PublishCheck | undefined> {
  const file = Bun.file(PUBLISH_CHECK_PATH);
  if (!(await file.exists())) return undefined;
  const record: unknown = await file.json();
  if (!isPublishCheck(record)) throw new Error(`${PUBLISH_CHECK_PATH} isn't a check record: ${JSON.stringify(record)}`);
  return record;
}

const HOW_TO_CHECK = `Have a fresh subagent do the check before publishing (D129, AGENTS.md) and write ${PUBLISH_CHECK_PATH}.`;

function refusalForCheck(check: PublishCheck | undefined, commit: string): string | undefined {
  if (!check) return `No check before publishing is recorded. ${HOW_TO_CHECK}`;
  if (check.commit !== commit) return `The recorded check covered ${check.commit}, not ${commit}. ${HOW_TO_CHECK}`;
  if (!check.passed) return `The check of ${commit} didn't pass:\n- ${check.findings.join("\n- ")}`;
  return undefined;
}

// A pushed commit is covered when it is the checked commit or one of its ancestors: the check's
// range reaches back to what the remote already has.
export function refusalForPush(
  check: PublishCheck | undefined,
  pushedCommits: string[],
  isAncestor: (commit: string, of: string) => boolean = () => false,
): string | undefined {
  for (const commit of pushedCommits) {
    const coveredAsAncestor = check?.passed === true && isAncestor(commit, check.commit);
    const refusal = coveredAsAncestor ? undefined : refusalForCheck(check, commit);
    if (refusal) return refusal;
  }
  return undefined;
}

export function refusalForImagePush(check: PublishCheck | undefined, commit: string): string | undefined {
  const refusal = refusalForCheck(check, commit);
  if (refusal) return refusal;
  if (!check?.imagesChecked) return `The check of ${commit} didn't cover the built images. ${HOW_TO_CHECK}`;
  return undefined;
}
