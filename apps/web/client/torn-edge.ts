// The ending box's torn edge (visual design): a random walk round the box, with a point
// every 3 px that moves in or out by up to 3 px, at most 5 px deep.
const POINT_SPACING_PX = 3;
const MAX_STEP_PX = 3;
const MAX_DEPTH_PX = 5;

export function tornOutline(widthPx: number, heightPx: number, random: () => number): [number, number][] {
  let depthPx = MAX_DEPTH_PX / 2;
  const walk = () => {
    depthPx = Math.min(MAX_DEPTH_PX, Math.max(0, depthPx + (random() * 2 - 1) * MAX_STEP_PX));
    return depthPx;
  };
  const points: [number, number][] = [];
  for (let x = 0; x < widthPx; x += POINT_SPACING_PX) points.push([x, walk()]);
  for (let y = 0; y < heightPx; y += POINT_SPACING_PX) points.push([widthPx - walk(), y]);
  for (let x = widthPx; x > 0; x -= POINT_SPACING_PX) points.push([x, heightPx - walk()]);
  for (let y = heightPx; y > 0; y -= POINT_SPACING_PX) points.push([walk(), y]);
  return points;
}
