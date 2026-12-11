import { MathUtils, Vector3 } from "three";

// The entire binary, including the orbit of the lighter hole, fits inside this
// linear region. Only the displayed distances of more remote objects change.
const core = 3;
const falloff = .95;
const reach = 24;
const maxDisplayRadius = core + falloff * Math.asinh((reach - core) / falloff);

export function displayFactor(radius: number) {
  if (radius <= core) return 1;
  return (core + falloff * Math.asinh((radius - core) / falloff)) / radius;
}

// Operate on a scratch point. Simulation positions always stay in world units.
export function projectOrbit(point: Vector3, scale: Vector3) {
  return point.multiplyScalar(displayFactor(point.length())).multiply(scale);
}

// Applied after intersecting the unscaled orbital plane. A radial map keeps
// that plane invariant and is invertible up to the existing drag limit.
export function unprojectOrbit(point: Vector3) {
  const radius = point.length();
  if (radius <= core) return point;
  const distance = radius >= maxDisplayRadius ? reach : core + falloff * Math.sinh((radius - core) / falloff);
  return point.multiplyScalar(distance / radius);
}

export function composeView(aspect: number, scale: Vector3, height: number) {
  const portrait = MathUtils.clamp((1.26 - aspect) / .8, 0, 1);
  scale.set(1 - .28 * portrait, .805 + .835 * portrait, .71);
  // Landscape phones need a little more vertical space for the controls.
  const short = MathUtils.clamp((470 - height) / 150, 0, 1);
  return Math.max(14.4 - 4.8 * portrait, aspect * (8.65 + short * .95));
}
