import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { composeView, displayFactor, projectOrbit, unprojectOrbit } from "../src/projection";
import { binarySeparation } from "../src/dynamics";

test("the inner binary stays linear and the outer scale never reverses", () => {
  let previous = -1;
  for (let i = 0; i <= 4096; i++) {
    const radius = i / 64;
    const displayed = radius * displayFactor(radius);
    if (radius < binarySeparation * .7) expect(displayed).toBe(radius);
    expect(displayed).toBeGreaterThan(previous);
    previous = displayed;
  }
});

test("orbit projection inverts up to the drag limit across phone and desktop views", () => {
  for (const aspect of [.4, .75, 1, 1.5, 2.4]) {
    const scale = new Vector3();
    composeView(aspect, scale, 800);
    for (let i = 0; i <= 256; i++) {
      const body = new Vector3(Math.sin(i), Math.cos(i), Math.sin(i * .15)).setLength(i / 8);
      const screen = projectOrbit(body.clone(), scale);
      const cursor = unprojectOrbit(screen.divide(scale));
      expect(cursor.distanceTo(body.clampLength(0, 24))).toBeLessThan(1e-10);
    }
  }
});
