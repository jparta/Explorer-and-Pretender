// The README's architecture picture (docs/architecture.svg) is drawn from a layout in code. These tests
// say what the picture must be: free of overlaps nobody meant, up to date with the generator, and showing
// the ways in that the VM doc describes.
import { expect, test } from "bun:test";
import { defaultLayout, drawSvg, problemsIn, textWidthPx } from "./architecture-picture.ts";

const COMMITTED_PICTURE = new URL("../architecture.svg", import.meta.url);
const README = new URL("../../README.md", import.meta.url);

function withLineEndingsOfGit(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

test("the picture has no overlaps nobody meant", () => {
  expect(problemsIn(defaultLayout())).toEqual([]);
});

test("a line running through a box is reported", () => {
  const layout = defaultLayout();
  const runnerBox = layout.boxes.runner;
  layout.boxes.certManager = { ...layout.boxes.certManager, leftPx: runnerBox.leftPx + 300, topPx: runnerBox.topPx };
  expect(problemsIn(layout).some((problem) => problem.includes("runs through box certManager"))).toBe(true);
});

test("text wider than its box is reported", () => {
  const layout = defaultLayout();
  layout.boxes.traefik = { ...layout.boxes.traefik, widthPx: 40 };
  expect(problemsIn(layout).some((problem) => problem.includes("text of box traefik is wider"))).toBe(true);
});

// The picture is shown with whatever sans-serif font the viewer has: Arial, Liberation Sans (the same widths),
// or DejaVu Sans and Verdana, which are up to about 15% wider (measured in a browser).
test("a box that fits Arial text but not the text of a wider font is reported", () => {
  const layout = defaultLayout();
  const justFitsArialPx = Math.ceil(textWidthPx("web and runner images", 15, false) + 20);
  layout.boxes.ghcr = { ...layout.boxes.ghcr, widthPx: justFitsArialPx };
  expect(problemsIn(layout).some((problem) => problem.includes("text of box ghcr is wider"))).toBe(true);
});

test("a label is never put where the picture would cut it off", () => {
  const layout = defaultLayout();
  // Two boxes outside every group, so close to the top edge that a label above their line would be cut off.
  layout.boxes.visitor = { ...layout.boxes.visitor, topPx: -13 };
  layout.boxes.admin = { ...layout.boxes.admin, topPx: -13 };
  layout.edges.push({ from: "visitor", fromSide: "right", to: "admin", toSide: "left", labelLines: ["a link"], isDashed: false, route: { kind: "direct" } });
  const labelBaselinePx = Number(drawSvg(layout).match(/<text x="[\d.]+" y="([\d.-]+)"[^>]*>a link</)?.[1]);
  expect(labelBaselinePx - 15).toBeGreaterThanOrEqual(0);
});

test("two lines drawn over each other along the same stretch are reported", () => {
  const layout = defaultLayout();
  layout.edges.push({ from: "landing", fromSide: "left", to: "web", toSide: "left", labelLines: [], isDashed: false, route: { kind: "verticalTrunk", trunkXPx: 225 } });
  expect(problemsIn(layout).some((problem) => problem.includes("overlaps the line"))).toBe(true);
});

test("two boxes too close together are reported", () => {
  const layout = defaultLayout();
  layout.boxes.landing = { ...layout.boxes.landing, topPx: layout.boxes.web.topPx - layout.boxes.landing.heightPx - 5 };
  expect(problemsIn(layout).some((problem) => problem.includes("landing and web are closer"))).toBe(true);
});

test("docs/architecture.svg is what the generator draws now", async () => {
  const committed = withLineEndingsOfGit(await Bun.file(COMMITTED_PICTURE).text());
  expect(committed).toBe(drawSvg(defaultLayout()));
});

test("the picture shows the admin's way in, with its ports, apart from the visitors'", () => {
  const svg = drawSvg(defaultLayout());
  expect(svg).toContain("6443");
  expect(svg).toContain("Admin");
  expect(svg).toContain("80, 443");
  expect(svg).not.toContain("author");
});

test("the README shows the picture", async () => {
  expect(await Bun.file(README).text()).toContain("docs/architecture.svg");
});
