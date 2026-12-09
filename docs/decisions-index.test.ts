// The decisions index lists every decision of docs/decisions.md once by topic, and its links reach real headings.
import { expect, test } from "bun:test";

const decisionsText = await Bun.file(new URL("decisions.md", import.meta.url)).text();
const indexText = await Bun.file(new URL("decisions-index.md", import.meta.url)).text();

const BY_TOPIC_HEADING = "## All decisions by topic";

/** GitHub's heading anchor: lower case, punctuation removed, each space becomes a hyphen. */
function githubAnchor(headingText: string): string {
  return headingText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

const decisionHeadings = [...decisionsText.matchAll(/^## (D(\d+) — .*)$/gm)].map((match) => ({
  number: Number(match[2]),
  anchor: githubAnchor(match[1] ?? ""),
}));

function decisionLinks(markdown: string): { number: number; anchor: string }[] {
  return [...markdown.matchAll(/\[D(\d+)\]\(decisions\.md#([^)]+)\)/g)].map((match) => ({
    number: Number(match[1]),
    anchor: match[2] ?? "",
  }));
}

function sectionBy(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n${heading}\n`);
  expect(start).toBeGreaterThan(-1);
  const rest = markdown.slice(start + heading.length + 2);
  const nextTopLevelHeading = rest.search(/^## /m);
  return nextTopLevelHeading === -1 ? rest : rest.slice(0, nextTopLevelHeading);
}

test("decisions.md has the headings this test reads", () => {
  expect(decisionHeadings.length).toBeGreaterThan(100);
});

test("every decision is linked exactly once in the topic section", () => {
  const linkedNumbers = decisionLinks(sectionBy(indexText, BY_TOPIC_HEADING)).map((link) => link.number);
  for (const { number } of decisionHeadings) {
    const timesLinked = linkedNumbers.filter((linked) => linked === number).length;
    expect({ number, timesLinked }).toEqual({ number, timesLinked: 1 });
  }
  expect(linkedNumbers.length).toBe(decisionHeadings.length);
});

test("every decision link in the index points at the heading of the decision it names", () => {
  const anchorByNumber = new Map(decisionHeadings.map((heading) => [heading.number, heading.anchor]));
  const links = decisionLinks(indexText);
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect({ number: link.number, anchor: link.anchor }).toEqual({
      number: link.number,
      anchor: anchorByNumber.get(link.number) ?? "(no such decision)",
    });
  }
});
