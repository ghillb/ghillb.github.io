const response = 26;

export interface LabelPosition {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export function moveLabel(position: LabelPosition, x: number, y: number, elapsed: number) {
  const offsetX = position.x - x;
  const offsetY = position.y - y;
  if (Math.hypot(offsetX, offsetY) + Math.hypot(position.vx, position.vy) / response < .25) {
    position.x = x;
    position.y = y;
    position.vx = position.vy = 0;
    return;
  }

  // Exact critical damping for this frame interval.
  const dt = Math.max(0, Math.min(elapsed, 50)) / 1000;
  const decay = Math.exp(-response * dt);
  const stepX = (position.vx + response * offsetX) * dt;
  const stepY = (position.vy + response * offsetY) * dt;
  position.x = x + (offsetX + stepX) * decay;
  position.y = y + (offsetY + stepY) * decay;
  position.vx = (position.vx - response * stepX) * decay;
  position.vy = (position.vy - response * stepY) * decay;
}

export interface LabelBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Anchor {
  x: number;
  y: number;
  size: number;
}

function overlap(box: LabelBounds, other: LabelBounds) {
  return Math.max(0, Math.min(box.right - other.left, other.right - box.left,
    box.bottom - other.top, other.bottom - box.top));
}

// Fixed order gives each attachment site a stable identity as the scene moves.
// Use the longer tethers only during close approaches.
const sites = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
  [-1, -2], [1, -2], [-1, 2], [1, 2], [0, -2], [0, 2],
  [-1, -3], [1, -3], [-1, 3], [1, 3], [0, -3], [0, 3], [-2, 0], [2, 0],
] as const;

export function placeLabel(
  anchor: Anchor, halfWidth: number, halfHeight: number, area: LabelBounds,
  obstacles: readonly LabelBounds[], placed: readonly LabelBounds[], previous?: LabelPosition & { slot: number },
) {
  const horizontal = anchor.size / 2 + halfWidth + 13;
  const vertical = anchor.size / 2 + halfHeight + 10;
  let best = { x: 0, y: 0, slot: -1, cost: Infinity };
  for (const [slot, [side, row]] of sites.entries()) {
    const desiredX = anchor.x + horizontal * side;
    const desiredY = anchor.y + vertical * row;
    const x = Math.max(area.left + halfWidth, Math.min(area.right - halfWidth, desiredX));
    const y = Math.max(area.top + halfHeight, Math.min(area.bottom - halfHeight, desiredY));
    const inward = (anchor.x - (area.left + area.right) / 2) * side < 0;
    let cost = (Math.abs(side) === 2 ? 35 : 0) + Math.abs(row) * 11 + (inward ? 3 : 0);
    cost += (Math.abs(x - desiredX) + Math.abs(y - desiredY)) * .8;
    if (previous) {
      // Prefer nearby sites and retain the current one through small changes.
      cost += slot === previous.slot ? -10 : .07 * Math.hypot(previous.x - x, previous.y - y);
    }
    if (cost >= best.cost) continue;
    const box = {
      left: x - halfWidth - 5, right: x + halfWidth + 5, top: y - halfHeight - 4, bottom: y + halfHeight + 4,
    };
    for (const obstacle of obstacles) cost += overlap(box, obstacle) * 12;
    for (const label of placed) cost += overlap(box, label) * 24;
    if (cost < best.cost) best = { x, y, slot, cost };
  }
  return best;
}

// A damped transition can still cross a body between two clear sites. Keep
// its tangential velocity while sliding along the edge facing its destination.
export function clearPath(
  position: LabelPosition, goal: { x: number; y: number }, halfWidth: number, halfHeight: number,
  obstacles: readonly LabelBounds[],
) {
  for (const box of obstacles) {
    const left = box.left - halfWidth - 1;
    const right = box.right + halfWidth + 1;
    const top = box.top - halfHeight - 1;
    const bottom = box.bottom + halfHeight + 1;
    if (position.x <= left || position.x >= right || position.y <= top || position.y >= bottom) continue;
    const x = goal.x <= left ? left : goal.x >= right ? right : undefined;
    const y = goal.y <= top ? top : goal.y >= bottom ? bottom : undefined;
    if (x !== undefined && (y === undefined || Math.abs(position.x - x) < Math.abs(position.y - y))) {
      position.x = x;
      position.vx = 0;
    } else if (y !== undefined) {
      position.y = y;
      position.vy = 0;
    }
  }
}
