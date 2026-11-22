import { expect, test } from "bun:test";
import { moveLabel } from "../src/label-motion";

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
