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
