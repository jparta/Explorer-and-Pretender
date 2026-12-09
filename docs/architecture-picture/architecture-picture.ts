// Draws docs/architecture.svg, the picture in the README, from a layout written out below. Every box,
// group and bend of a line is placed by hand, because the automatic layouts (Mermaid, Graphviz) drew
// long, crossing arrows. Lines and labels are checked by `problemsIn`, which `bun test` runs, so a move
// that makes something overlap fails instead of showing up as a bad picture.
//
// Redraw after changing the layout: bun run draw:architecture
//
// All positions and sizes are in pixels of the picture (an SVG user unit), the y axis pointing down.

export type Point = { xPx: number; yPx: number };
export type Rect = { leftPx: number; topPx: number; widthPx: number; heightPx: number };
type Side = "left" | "right" | "top" | "bottom";
type Line = { text: string; isBold: boolean };

export type Box = Rect & { lines: Line[]; fill: string; stroke: string };
type Group = Rect & { title: Line[]; fill: string; stroke: string; isDashed: boolean; titleIsAtRight: boolean };

type BoxName =
  | "visitor"
  | "admin"
  | "reservedIp"
  | "traefik"
  | "landing"
  | "web"
  | "valkey"
  | "runner"
  | "containerd"
  | "certManager"
  | "ghcr"
  | "letsEncrypt"
  | "openRouter";
type GroupName = "droplet" | "k3s" | "outside";

// How a line gets from one box to the next: straight, through a vertical trunk that several lines share,
// or down from the first box and then across to the second.
type Route = { kind: "direct" } | { kind: "verticalTrunk"; trunkXPx: number } | { kind: "downThenAcross" };
type Edge = {
  from: BoxName;
  fromSide: Side;
  to: BoxName;
  toSide: Side;
  labelLines: string[];
  isDashed: boolean;
  route: Route;
  // Where to prefer the label when both sides are free; "left" keeps it out of the way of boxes on the right.
  prefersLabelOnLeft?: boolean;
};
export type Layout = { boxes: Record<BoxName, Box>; groups: Record<GroupName, Group>; edges: Edge[] };

// ---- Text size: Arial's character widths, in thousandths of the font size. A few percent over-estimated
// ---- for anything missing, so a box is never too narrow.
const WIDTH_PER_THOUSAND: Record<string, number> = {};
for (const [characters, width] of [
  ["abdeghnopqu0123456789", 556],
  ["cksvxyz", 500],
  ["ijl", 222],
  ["ft /,.:I", 278],
  ["ABEKPSVXY", 667],
  ["CDHNRU", 722],
  ["GOQ", 778],
  ["FTZ", 611],
  ["m", 833],
  ["r", 333],
  ["w", 722],
  ["-()", 333],
  ["'", 191],
  ["×+", 584],
  ["L_", 556],
  ["M", 833],
  ["W", 944],
  ["J", 500],
] as const) {
  for (const character of characters) WIDTH_PER_THOUSAND[character] = width;
}
const DEFAULT_WIDTH_PER_THOUSAND = 556;
const BOLD_WIDTH_FACTOR = 1.08;

const BOX_FONT_SIZE_PX = 15;
const LABEL_FONT_SIZE_PX = 13;
const TITLE_FONT_SIZE_PX = 16;
const TEXT_LINE_HEIGHT_PX = 18;
const LABEL_LINE_HEIGHT_PX = 16;

export function textWidthPx(text: string, fontSizePx: number, isBold: boolean): number {
  let thousandths = 0;
  for (const character of text) thousandths += WIDTH_PER_THOUSAND[character] ?? DEFAULT_WIDTH_PER_THOUSAND;
  return (thousandths / 1000) * fontSizePx * (isBold ? BOLD_WIDTH_FACTOR : 1);
}
function widestLinePx(lines: Line[], fontSizePx: number): number {
  return Math.max(...lines.map((line) => textWidthPx(line.text, fontSizePx, line.isBold)));
}

// ---- The layout ----
const INK = "#1f2a33";
const LINE_COLOR = "#5b6770";
const BLUE = "#4a86c5";
const PURPLE = "#8a5cc5";

const bold = (text: string): Line => ({ text, isBold: true });
const plain = (text: string): Line => ({ text, isBold: false });

function boxAround(centerXPx: number, centerYPx: number, lines: Line[], fill: string, stroke: string, widthPx?: number): Box {
  const roundedWidthPx = widthPx ?? Math.ceil((widestLinePx(lines, BOX_FONT_SIZE_PX) + 36) / 10) * 10;
  const heightPx = lines.length <= 2 ? 56 : 74;
  return { leftPx: centerXPx - roundedWidthPx / 2, topPx: centerYPx - heightPx / 2, widthPx: roundedWidthPx, heightPx, lines, fill, stroke };
}

export function defaultLayout(): Layout {
  const leftColumnXPx = 120;
  const middleColumnXPx = 470;
  const rightColumnXPx = 660;
  const outsideColumnXPx = 1030;
  return {
    groups: {
      droplet: {
        leftPx: 5,
        topPx: 85,
        widthPx: 885,
        heightPx: 625,
        title: [bold("DigitalOcean droplet"), plain("  (made with OpenTofu)")],
        fill: "#f6f8fa",
        stroke: "#8b98a5",
        isDashed: false,
        titleIsAtRight: true,
      },
      k3s: { leftPx: 20, topPx: 215, widthPx: 850, heightPx: 475, title: [bold("k3s")], fill: "#e8f1fb", stroke: BLUE, isDashed: false, titleIsAtRight: false },
      outside: {
        leftPx: 915,
        topPx: 270,
        widthPx: 230,
        heightPx: 415,
        title: [bold("Outside services")],
        fill: "#ffffff",
        stroke: "#8b98a5",
        isDashed: true,
        titleIsAtRight: false,
      },
    },
    boxes: {
      visitor: boxAround(leftColumnXPx, 40, [plain("Visitor's browser")], "#eef1f4", LINE_COLOR),
      admin: boxAround(430, 40, [plain("Admin")], "#eef1f4", LINE_COLOR),
      reservedIp: boxAround(leftColumnXPx, 148, [bold("reserved IP"), plain("firewall: 80, 443 open"), plain("22, 6443: admin only")], "#fff3d6", "#c99a2e"),
      traefik: boxAround(leftColumnXPx, 288, [bold("Traefik"), plain("Gateway API")], "#ffffff", BLUE, 130),
      landing: boxAround(middleColumnXPx, 255, [bold("landing"), plain("nginx")], "#ffffff", BLUE, 140),
      web: boxAround(middleColumnXPx, 345, [bold("web ×2"), plain("Bun + Hono")], "#ffffff", BLUE, 140),
      valkey: boxAround(middleColumnXPx, 480, [bold("valkey")], "#e3f4e6", "#4c9a5b", 140),
      runner: boxAround(middleColumnXPx, 615, [bold("runner"), plain("Bun")], "#ffffff", BLUE, 140),
      containerd: boxAround(rightColumnXPx, 345, [bold("containerd")], "#ffffff", BLUE, 140),
      certManager: boxAround(rightColumnXPx, 480, [bold("cert-manager")], "#ffffff", BLUE, 140),
      ghcr: boxAround(outsideColumnXPx, 345, [bold("GHCR"), plain("web and runner images")], "#f1e8fb", PURPLE, 200),
      letsEncrypt: boxAround(outsideColumnXPx, 480, [bold("Let's Encrypt")], "#f1e8fb", PURPLE, 200),
      openRouter: boxAround(outsideColumnXPx, 615, [bold("OpenRouter"), plain("Explorer and"), plain("Pretender models")], "#f1e8fb", PURPLE, 200),
    },
    edges: [
      { from: "visitor", fromSide: "bottom", to: "reservedIp", toSide: "top", labelLines: [], isDashed: false, route: { kind: "direct" } },
      {
        from: "admin",
        fromSide: "bottom",
        to: "reservedIp",
        toSide: "right",
        labelLines: ["SSH 22, Kubernetes API 6443"],
        isDashed: false,
        route: { kind: "downThenAcross" },
      },
      { from: "reservedIp", fromSide: "bottom", to: "traefik", toSide: "top", labelLines: [], isDashed: false, route: { kind: "direct" } },
      { from: "traefik", fromSide: "right", to: "landing", toSide: "left", labelLines: ["/"], isDashed: false, route: { kind: "verticalTrunk", trunkXPx: 225 } },
      {
        from: "traefik",
        fromSide: "right",
        to: "web",
        toSide: "left",
        labelLines: ["/explorer-and-pretender/", "page, SSE, presence"],
        isDashed: false,
        route: { kind: "verticalTrunk", trunkXPx: 225 },
      },
      {
        from: "web",
        fromSide: "bottom",
        to: "valkey",
        toSide: "top",
        labelLines: ["reads Sessions and slots,", "writes presence"],
        isDashed: false,
        route: { kind: "direct" },
        prefersLabelOnLeft: true,
      },
      {
        from: "runner",
        fromSide: "top",
        to: "valkey",
        toSide: "bottom",
        labelLines: ["writes Sessions and slots,", "reads presence"],
        isDashed: false,
        route: { kind: "direct" },
        prefersLabelOnLeft: true,
      },
      { from: "runner", fromSide: "right", to: "openRouter", toSide: "left", labelLines: ["chat completions"], isDashed: false, route: { kind: "direct" } },
      {
        from: "certManager",
        fromSide: "right",
        to: "letsEncrypt",
        toSide: "left",
        labelLines: ["certificate,", "port 80 check"],
        isDashed: false,
        route: { kind: "direct" },
      },
      { from: "containerd", fromSide: "right", to: "ghcr", toSide: "left", labelLines: ["pulls images"], isDashed: true, route: { kind: "direct" } },
    ],
  };
}

// ---- Geometry ----
function rectOf(box: Rect): Rect {
  return { leftPx: box.leftPx, topPx: box.topPx, widthPx: box.widthPx, heightPx: box.heightPx };
}
function rightPx(rect: Rect): number {
  return rect.leftPx + rect.widthPx;
}
function bottomPx(rect: Rect): number {
  return rect.topPx + rect.heightPx;
}
function anchorOf(box: Box, side: Side): Point {
  const centerXPx = box.leftPx + box.widthPx / 2;
  const centerYPx = box.topPx + box.heightPx / 2;
  if (side === "left") return { xPx: box.leftPx, yPx: centerYPx };
  if (side === "right") return { xPx: rightPx(box), yPx: centerYPx };
  if (side === "top") return { xPx: centerXPx, yPx: box.topPx };
  return { xPx: centerXPx, yPx: bottomPx(box) };
}

function pathOf(layout: Layout, edge: Edge): Point[] {
  const start = anchorOf(layout.boxes[edge.from], edge.fromSide);
  const end = anchorOf(layout.boxes[edge.to], edge.toSide);
  if (edge.route.kind === "verticalTrunk") {
    const trunkXPx = edge.route.trunkXPx;
    return [start, { xPx: trunkXPx, yPx: start.yPx }, { xPx: trunkXPx, yPx: end.yPx }, end];
  }
  if (edge.route.kind === "downThenAcross") return [start, { xPx: start.xPx, yPx: end.yPx }, end];
  return [start, end];
}

// Whether the segment from `from` to `to` passes through `rect`, grown by `growByPx` on every side
// (negative: shrunk). Touching the edge doesn't count.
function segmentHitsRect(from: Point, to: Point, rect: Rect, growByPx: number): boolean {
  const left = rect.leftPx - growByPx;
  const top = rect.topPx - growByPx;
  const right = rightPx(rect) + growByPx;
  const bottom = bottomPx(rect) + growByPx;
  const deltaX = to.xPx - from.xPx;
  const deltaY = to.yPx - from.yPx;
  let enters = 0;
  let leaves = 1;
  for (const [direction, distanceToLimit] of [
    [-deltaX, from.xPx - left],
    [deltaX, right - from.xPx],
    [-deltaY, from.yPx - top],
    [deltaY, bottom - from.yPx],
  ] as const) {
    if (direction === 0) {
      if (distanceToLimit < 0) return false;
      continue;
    }
    const ratio = distanceToLimit / direction;
    if (direction < 0) {
      if (ratio > leaves) return false;
      enters = Math.max(enters, ratio);
    } else {
      if (ratio < enters) return false;
      leaves = Math.min(leaves, ratio);
    }
  }
  return enters < leaves;
}
function pathHitsRect(path: Point[], rect: Rect, growByPx: number): boolean {
  return path.some((point, index) => {
    const next = path[index + 1];
    return next !== undefined && segmentHitsRect(point, next, rect, growByPx);
  });
}
function rectsOverlap(a: Rect, b: Rect, minimumGapPx: number): boolean {
  return (
    a.leftPx < rightPx(b) + minimumGapPx && b.leftPx < rightPx(a) + minimumGapPx && a.topPx < bottomPx(b) + minimumGapPx && b.topPx < bottomPx(a) + minimumGapPx
  );
}
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) => (q.xPx - p.xPx) * (r.yPx - p.yPx) - (q.yPx - p.yPx) * (r.xPx - p.xPx);
  return turn(c, d, a) * turn(c, d, b) < -1e-9 && turn(a, b, c) * turn(a, b, d) < -1e-9;
}
// Two segments that lie on the same line and share more than a point (crossing doesn't catch these).
function segmentsOverlapAlongALine(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) => (q.xPx - p.xPx) * (r.yPx - p.yPx) - (q.yPx - p.yPx) * (r.xPx - p.xPx);
  if (Math.abs(turn(a, b, c)) > 1e-6 || Math.abs(turn(a, b, d)) > 1e-6) return false;
  const isMostlyHorizontal = Math.abs(b.xPx - a.xPx) >= Math.abs(b.yPx - a.yPx);
  const [first, second] = isMostlyHorizontal ? [[a.xPx, b.xPx], [c.xPx, d.xPx]] : [[a.yPx, b.yPx], [c.yPx, d.yPx]];
  const overlapPx = Math.min(Math.max(...(first as number[])), Math.max(...(second as number[]))) - Math.max(Math.min(...(first as number[])), Math.min(...(second as number[])));
  return overlapPx > 1;
}
function pathsOverlapAlongALine(first: Point[], second: Point[]): boolean {
  return first.some((a, i) => {
    const b = first[i + 1];
    return (
      b !== undefined &&
      second.some((c, j) => {
        const d = second[j + 1];
        return d !== undefined && segmentsOverlapAlongALine(a, b, c, d);
      })
    );
  });
}
function pathsCross(first: Point[], second: Point[]): boolean {
  return first.some((a, i) => {
    const b = first[i + 1];
    return (
      b !== undefined &&
      second.some((c, j) => {
        const d = second[j + 1];
        return d !== undefined && segmentsCross(a, b, c, d);
      })
    );
  });
}
function borderOf(rect: Rect): [Point, Point][] {
  const corners: Point[] = [
    { xPx: rect.leftPx, yPx: rect.topPx },
    { xPx: rightPx(rect), yPx: rect.topPx },
    { xPx: rightPx(rect), yPx: bottomPx(rect) },
    { xPx: rect.leftPx, yPx: bottomPx(rect) },
  ];
  return corners.map((corner, index) => [corner, corners[(index + 1) % 4] as Point]);
}

function titleRectOf(group: Group): Rect {
  const widthPx = widestLinePx(group.title, TITLE_FONT_SIZE_PX);
  const leftPx = group.titleIsAtRight ? rightPx(group) - 14 - widthPx : group.leftPx + 14;
  return { leftPx, topPx: group.topPx + 8, widthPx, heightPx: group.title.length * TEXT_LINE_HEIGHT_PX };
}

// The picture is as big as its boxes and groups plus a margin; a label has to fit inside it.
const PICTURE_MARGIN_PX = 10;
function pictureSizeOf(layout: Layout): { widthPx: number; heightPx: number } {
  const rects = [...Object.values(layout.groups), ...Object.values(layout.boxes)];
  return { widthPx: Math.max(...rects.map(rightPx)) + PICTURE_MARGIN_PX, heightPx: Math.max(...rects.map(bottomPx)) + PICTURE_MARGIN_PX };
}

// ---- Labels: each goes beside its line, in the first free spot nearest the middle of the line ----
type PlacedLabels = Map<number, Rect>;

function placeLabels(layout: Layout, paths: Point[][]): { placed: PlacedLabels; problems: string[] } {
  const placed: PlacedLabels = new Map();
  const problems: string[] = [];
  const fixedRects = [...Object.values(layout.boxes).map(rectOf), ...Object.values(layout.groups).map(titleRectOf)];
  const groupBorders = Object.values(layout.groups).flatMap((group) => borderOf(rectOf(group)));
  const picture = pictureSizeOf(layout);
  layout.edges.forEach((edge, edgeIndex) => {
    if (edge.labelLines.length === 0) return;
    const widthPx = Math.max(...edge.labelLines.map((text) => textWidthPx(text, LABEL_FONT_SIZE_PX, false))) + 8;
    const heightPx = edge.labelLines.length * LABEL_LINE_HEIGHT_PX + 4;
    const path = paths[edgeIndex] as Point[];
    const segments = path.flatMap((point, index) => (path[index + 1] ? [[point, path[index + 1] as Point] as const] : []));
    const totalLengthPx = segments.reduce((sum, [a, b]) => sum + Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx), 0);
    let best: { score: number; rect: Rect } | undefined;
    for (const fraction of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      let walkedPx = 0;
      for (const [a, b] of segments) {
        const lengthPx = Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx);
        if (walkedPx + lengthPx < fraction * totalLengthPx) {
          walkedPx += lengthPx;
          continue;
        }
        const along = lengthPx === 0 ? 0 : (fraction * totalLengthPx - walkedPx) / lengthPx;
        const spot = { xPx: a.xPx + (b.xPx - a.xPx) * along, yPx: a.yPx + (b.yPx - a.yPx) * along };
        const directionX = (b.xPx - a.xPx) / lengthPx;
        const directionY = (b.yPx - a.yPx) / lengthPx;
        for (const side of [1, -1]) {
          const normalX = -directionY * side;
          const normalY = directionX * side;
          const distancePx = (Math.abs(normalX) * widthPx) / 2 + (Math.abs(normalY) * heightPx) / 2 + 10;
          const centerX = spot.xPx + normalX * distancePx;
          const centerY = spot.yPx + normalY * distancePx;
          const rect = { leftPx: centerX - widthPx / 2, topPx: centerY - heightPx / 2, widthPx, heightPx };
          if (labelTouchesSomething(rect, paths, fixedRects, groupBorders, placed, picture)) continue;
          const unpreferredSidePenalty = normalY > 0 || normalX < 0 ? 2 : 0;
          const wrongSideForEdgePenalty = edge.prefersLabelOnLeft === true && normalX > 0 ? 4 : 0;
          const score = Math.abs(fraction - 0.5) * 10 + unpreferredSidePenalty + wrongSideForEdgePenalty;
          if (!best || score < best.score) best = { score, rect };
        }
        break;
      }
    }
    if (best) placed.set(edgeIndex, best.rect);
    else problems.push(`no free spot for the label of the line ${edge.from} to ${edge.to}`);
  });
  return { placed, problems };
}

const LABEL_CLEARANCE_PX = 8;
function labelTouchesSomething(
  rect: Rect,
  paths: Point[][],
  fixedRects: Rect[],
  groupBorders: [Point, Point][],
  placed: PlacedLabels,
  picture: { widthPx: number; heightPx: number },
): boolean {
  if (rect.leftPx < 0 || rect.topPx < 0 || rightPx(rect) > picture.widthPx || bottomPx(rect) > picture.heightPx) return true;
  if (fixedRects.some((fixed) => rectsOverlap(rect, fixed, LABEL_CLEARANCE_PX))) return true;
  if ([...placed.values()].some((other) => rectsOverlap(rect, other, LABEL_CLEARANCE_PX))) return true;
  if (paths.some((path) => pathHitsRect(path, rect, LABEL_CLEARANCE_PX - 2))) return true;
  return groupBorders.some(([a, b]) => segmentHitsRect(a, b, rect, LABEL_CLEARANCE_PX));
}

// ---- The checks ----
const MINIMUM_GAP_BETWEEN_BOXES_PX = 30;
const TEXT_MARGIN_IN_BOX_PX = 16;
// Text is checked at this many times Arial's width, since the picture is shown in whatever sans-serif font the
// viewer has: DejaVu Sans and Verdana measured up to 1.14 times Arial's width in a browser.
const WIDER_FONT_FACTOR = 1.15;

// Everything in the layout that overlaps or doesn't fit without anyone having meant it; empty when the picture is clean.
export function problemsIn(layout: Layout): string[] {
  const problems: string[] = [];
  const paths = layout.edges.map((edge) => pathOf(layout, edge));
  problems.push(...placeLabels(layout, paths).problems);
  const boxNames = Object.keys(layout.boxes) as BoxName[];
  layout.edges.forEach((edge, edgeIndex) => {
    const path = paths[edgeIndex] as Point[];
    for (const name of boxNames) {
      if (name === edge.from || name === edge.to) continue;
      if (pathHitsRect(path, rectOf(layout.boxes[name]), 1)) problems.push(`the line ${edge.from} to ${edge.to} runs through box ${name}`);
    }
    for (const [groupName, group] of Object.entries(layout.groups)) {
      if (pathHitsRect(path, titleRectOf(group), -2)) problems.push(`the line ${edge.from} to ${edge.to} runs through the title of ${groupName}`);
    }
    layout.edges.forEach((other, otherIndex) => {
      if (otherIndex <= edgeIndex) return;
      const sharesATrunk = other.from === edge.from && other.fromSide === edge.fromSide;
      if (sharesATrunk) return;
      const otherPath = paths[otherIndex] as Point[];
      if (pathsCross(path, otherPath)) problems.push(`the line ${edge.from} to ${edge.to} crosses the line ${other.from} to ${other.to}`);
      if (pathsOverlapAlongALine(path, otherPath)) problems.push(`the line ${edge.from} to ${edge.to} overlaps the line ${other.from} to ${other.to}`);
    });
  });
  for (const name of boxNames) {
    const box = layout.boxes[name];
    const textWidth = widestLinePx(box.lines, BOX_FONT_SIZE_PX) * WIDER_FONT_FACTOR;
    if (textWidth + TEXT_MARGIN_IN_BOX_PX > box.widthPx) problems.push(`text of box ${name} is wider than the box, in a font 15% wider than Arial (${Math.round(textWidth)} px in ${box.widthPx} px)`);
    for (const [groupName, group] of Object.entries(layout.groups)) {
      const isInside = box.leftPx >= group.leftPx && box.topPx >= group.topPx && rightPx(box) <= rightPx(group) && bottomPx(box) <= bottomPx(group);
      if (!isInside && rectsOverlap(box, group, 0)) problems.push(`box ${name} sticks out of group ${groupName}`);
    }
  }
  boxNames.forEach((first, firstIndex) => {
    for (const second of boxNames.slice(firstIndex + 1)) {
      if (rectsOverlap(layout.boxes[first], layout.boxes[second], MINIMUM_GAP_BETWEEN_BOXES_PX)) {
        problems.push(`boxes ${first} and ${second} are closer than ${MINIMUM_GAP_BETWEEN_BOXES_PX} px`);
      }
    }
  });
  for (const [groupName, group] of Object.entries(layout.groups)) {
    for (const name of boxNames) {
      if (rectsOverlap(titleRectOf(group), layout.boxes[name], 0)) problems.push(`the title of ${groupName} overlaps box ${name}`);
    }
  }
  return problems;
}

// ---- Drawing ----
const FONT = 'font-family="Arial, Helvetica, sans-serif"';

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
const px = (value: number): string => value.toFixed(1).replace(/\.0$/, "");

function textElement(xPx: number, yPx: number, line: Line, fontSizePx: number, anchor: "start" | "middle" | "end", color: string): string {
  const weight = line.isBold ? ' font-weight="bold"' : "";
  return `<text x="${px(xPx)}" y="${px(yPx)}" ${FONT} font-size="${fontSizePx}"${weight} text-anchor="${anchor}" fill="${color}" xml:space="preserve">${escapeXml(line.text)}</text>`;
}

export function drawSvg(layout: Layout): string {
  const paths = layout.edges.map((edge) => pathOf(layout, edge));
  const { placed } = placeLabels(layout, paths);
  const { widthPx, heightPx } = pictureSizeOf(layout);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${px(widthPx)} ${px(heightPx)}" width="${px(widthPx)}" height="${px(heightPx)}">`,
    "<title>How the site fits together</title>",
    `<defs><marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${LINE_COLOR}"/></marker></defs>`,
    `<rect width="${px(widthPx)}" height="${px(heightPx)}" fill="white"/>`,
  ];
  for (const group of Object.values(layout.groups)) {
    const dash = group.isDashed ? ' stroke-dasharray="6 4"' : "";
    parts.push(
      `<rect x="${px(group.leftPx)}" y="${px(group.topPx)}" width="${px(group.widthPx)}" height="${px(group.heightPx)}" rx="14" fill="${group.fill}" stroke="${group.stroke}" stroke-width="1.5"${dash}/>`,
    );
    const title = titleRectOf(group);
    group.title.forEach((line, index) => {
      const xPx = group.titleIsAtRight ? rightPx(title) : title.leftPx;
      parts.push(textElement(xPx, title.topPx + 14 + index * TEXT_LINE_HEIGHT_PX, line, TITLE_FONT_SIZE_PX, group.titleIsAtRight ? "end" : "start", INK));
    });
  }
  layout.edges.forEach((edge, index) => {
    const path = paths[index] as Point[];
    const dash = edge.isDashed ? ' stroke-dasharray="7 5"' : "";
    const d = `M${path.map((point) => `${px(point.xPx)},${px(point.yPx)}`).join(" L")}`;
    parts.push(`<path d="${d}" fill="none" stroke="${LINE_COLOR}" stroke-width="1.6"${dash} marker-end="url(#arrowhead)"/>`);
  });
  for (const box of Object.values(layout.boxes)) {
    parts.push(
      `<rect x="${px(box.leftPx)}" y="${px(box.topPx)}" width="${px(box.widthPx)}" height="${px(box.heightPx)}" rx="12" fill="${box.fill}" stroke="${box.stroke}" stroke-width="1.5"/>`,
    );
    box.lines.forEach((line, index) => {
      const yPx = box.topPx + box.heightPx / 2 + (index - (box.lines.length - 1) / 2) * TEXT_LINE_HEIGHT_PX + 5;
      parts.push(textElement(box.leftPx + box.widthPx / 2, yPx, line, BOX_FONT_SIZE_PX, "middle", INK));
    });
  }
  layout.edges.forEach((edge, index) => {
    const rect = placed.get(index);
    if (!rect) return;
    edge.labelLines.forEach((text, lineIndex) => {
      parts.push(textElement(rect.leftPx + rect.widthPx / 2, rect.topPx + 15 + lineIndex * LABEL_LINE_HEIGHT_PX, plain(text), LABEL_FONT_SIZE_PX, "middle", "#33414a"));
    });
  });
  parts.push("</svg>");
  return `${parts.join("\n")}\n`;
}

if (import.meta.main) {
  await Bun.write(new URL("../architecture.svg", import.meta.url), drawSvg(defaultLayout()));
}
