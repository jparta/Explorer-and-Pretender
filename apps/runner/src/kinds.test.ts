// Every kind of Pretender has what a Session of it needs: a prompt, word lists, and in the
// deployed config a cost for each role.
import { expect, test } from "bun:test";
import { PretenderKind } from "@exhibition/shared";
import { loadWordLists } from "./codephrase.ts";
import { loadPrompts } from "./runner.ts";

const runnerKustomizationFile = new URL("../../../deploy/base/runner/kustomization.yaml", import.meta.url);

test.each([...PretenderKind.options])("the %s Pretender has a prompt, word lists and costs", async (kind) => {
  expect((await loadPrompts())[kind]).toContain("<Codephrase>");
  await loadWordLists(kind);
  const runnerKustomizationText = await Bun.file(runnerKustomizationFile).text();
  for (const role of ["EXPLORER", "PRETENDER"]) {
    expect(runnerKustomizationText).toContain(`- ${kind.toUpperCase()}_${role}_P95_COST_DOLLARS=`);
  }
});
