import { expect, test } from "bun:test";
import { clearPath, moveLabel, placeLabel } from "../src/label-motion";

test("the label filters alternating screen-position jitter", () => {
  const label = { x: 100, y: 100, vx: 0, vy: 0 };
  let deviation = 0;
  for (let frame = 0; frame < 60; frame++) {
    moveLabel(label, frame % 2 ? 104 : 96, 100, 1000 / 60);
    deviation = Math.max(deviation, Math.abs(label.x - 100));
  }
  expect(deviation).toBeLessThan(1);
});

test("a layout change stays continuous and settles at either refresh rate", () => {
  const sixty = { x: 30, y: 42, vx: 0, vy: 0 };
  const oneTwenty = { ...sixty };
  moveLabel(sixty, 120, 42, 1000 / 60);
  expect(sixty.x).toBeGreaterThan(30);
  expect(sixty.x).toBeLessThan(45);
  for (let frame = 0; frame < 11; frame++) moveLabel(sixty, 120, 42, 1000 / 60);
  for (let frame = 0; frame < 24; frame++) moveLabel(oneTwenty, 120, 42, 1000 / 120);
  expect(sixty.x).toBeCloseTo(oneTwenty.x, 6);
  for (let frame = 0; frame < 24; frame++) moveLabel(sixty, 120, 42, 1000 / 60);
  expect(sixty).toEqual({ x: 120, y: 42, vx: 0, vy: 0 });
});

test("labels use clear vertical sites between two bodies and stay inside the controls", () => {
  const area = { left: 10, right: 365, top: 110, bottom: 630 };
  const bodies = [
    { left: 30, right: 140, top: 340, bottom: 395 },
    { left: 165, right: 211, top: 337, bottom: 383 },
    { left: 225, right: 320, top: 340, bottom: 395 },
  ];
  const anchor = { x: 188, y: 360, size: 46 };
  const first = placeLabel(anchor, 40, 13, area, bodies, []);
  expect(first.x).toBe(anchor.x);
  expect(first.y + 13).toBeLessThan(337);
  const other = placeLabel(anchor, 40, 13, area, bodies,
    [{ left: 148, right: 228, top: first.y - 13, bottom: first.y + 13 }]);
  expect(Math.abs(other.y - first.y)).toBeGreaterThan(26);
  expect(other.y + 13 < 337 || other.y - 13 > 395).toBe(true);

  for (const x of [0, 27, 128, 344, 375]) {
    for (const y of [65, 110, 150, 500, 633, 680]) {
      const placement = placeLabel({ x, y, size: 46 }, 45, 13, area, bodies, []);
      expect(placement.x - 45).toBeGreaterThanOrEqual(area.left);
      expect(placement.x + 45).toBeLessThanOrEqual(area.right);
      expect(placement.y - 13).toBeGreaterThanOrEqual(area.top);
      expect(placement.y + 13).toBeLessThanOrEqual(area.bottom);
    }
  }
});

test("label transitions retain tangential motion along an obstacle", () => {
  const label = { x: 188, y: 332, vx: 10, vy: -5 };
  const goal = { x: 180, y: 287 };
  const body = { left: 152, right: 204, top: 340, bottom: 392 };
  clearPath(label, goal, 45, 13, [body]);
  expect(label.y + 13).toBeLessThan(body.top);
  expect(label.vy).toBe(0);
  expect(label.vx).toBe(10);
  expect(label.x).toBe(188);
  for (let frame = 0; frame < 60; frame++) {
    moveLabel(label, goal.x, goal.y, 1000 / 60);
    clearPath(label, goal, 45, 13, [body]);
  }
  expect(label).toEqual({ ...goal, vx: 0, vy: 0 });
});
