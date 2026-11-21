import { DataTexture, LinearFilter, RGBAFormat, UnsignedByteType, Vector4 } from "three";

export const criticalImpact = 3 * Math.sqrt(3) / 2;

const samples = 512;
const minimumOffset = 1e-6;
const maximumOffset = 192;
const angleRange = 16;
const logRange = Math.log(maximumOffset / minimumOffset);
const integrationSteps = 128;

/** Asymptotic bending, in radians, with impact parameter measured in Schwarzschild radii. */
export function schwarzschildDeflection(impact: number) {
  if (impact <= criticalImpact) return Infinity;

  // The smaller root of u²(1-u) = 1/b² is the photon's turning point.
  const energy = 1 / impact ** 2;
  let lower = 0;
  let upper = 2 / 3;
  for (let step = 0; step < 52; step++) {
    const u = (lower + upper) / 2;
    if (u * u * (1 - u) < energy) lower = u;
    else upper = u;
  }
  const turning = (lower + upper) / 2;

  // u = turning · (1 − t⁴) removes the square-root singularity at the
  // turning point and clusters samples around near-critical trajectories.
  let sum = 0;
  for (let index = 1; index <= integrationSteps; index++) {
    const t = index / integrationSteps;
    const u = turning * (1 - t ** 4);
    const factor = turning + u - turning ** 2 - turning * u - u ** 2;
    const integrand = 4 * t * Math.sqrt(turning / factor);
    const weight = index === integrationSteps ? 1 : index % 2 === 0 ? 2 : 4;
    sum += weight * integrand;
  }
  return 2 * sum / (3 * integrationSteps) - Math.PI;
}

export function createDeflectionTable() {
  const data = new Uint8Array(samples * 4);
  for (let index = 0; index < samples; index++) {
    const offset = minimumOffset * Math.exp(logRange * index / (samples - 1));
    const angle = schwarzschildDeflection(criticalImpact + offset);
    const word = Math.round(Math.min(1, angle / angleRange) * 65535);
    data[index * 4] = word >> 8;
    data[index * 4 + 1] = word & 255;
    data[index * 4 + 3] = 255;
  }

  // Linear interpolation of the two bytes is valid because their decoding
  // is itself linear. The angle should never be rounded channel by channel.
  const texture = new DataTexture(data, samples, 1, RGBAFormat, UnsignedByteType);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;

  return { texture, domain: new Vector4(minimumOffset, logRange, angleRange, samples) };
}
