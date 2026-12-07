// The main folders each say what they are for, with a link to their doc (AGENTS.md, Docs).
import { expect, test } from "bun:test";

const FOLDERS_WITH_A_README = ["apps", "packages", "deploy", "deploy/tofu", "deploy/platform"];

test.each(FOLDERS_WITH_A_README)("%s has a short README that links to its doc", async (folder) => {
  const readme = Bun.file(new URL(`${folder}/README.md`, import.meta.url));
  expect(await readme.exists()).toBe(true);
  const text = await readme.text();
  expect(text).toMatch(/\]\([^)]+\.md[^)]*\)/);
  const linesBesidesHeadings = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));
  expect(linesBesidesHeadings.length).toBeLessThanOrEqual(3);
});
