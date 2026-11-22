import { DataTexture, LinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType, Vector3 } from "three";
import { binaryAt, binarySeparation, majorMass, minorMass, simulationStep } from "./dynamics";
import { createGasKernel } from "./gas-kernel";

const turn = Math.PI * 2;
export const gasSubsteps = 2;
export const radialStep = simulationStep / gasSubsteps;
export type DiskStyle = "classic" | "tidal";
export const defaultDiskStyle: DiskStyle = "tidal";

// Sample the companion position and the remaining strength of its tide.
export type TidalMotion = (time: number, primary: Vector3, secondary: Vector3) => number;

export interface GasLayout {
  angularCells: number;
  radialCells: number;
  particlesPerDisk: number;
}

function tidalOuter(mass: number, companionMass: number, horizon: number) {
  const ratio = Math.cbrt(mass / companionMass);
  // Approximate tidal truncation inside the Eggleton Roche-lobe radius.
  const lobeRadius = binarySeparation * .49 * ratio ** 2 / (.6 * ratio ** 2 + Math.log1p(ratio));
  return .88 * lobeRadius / horizon;
}

function model(mass: number, companionMass: number, horizon: number, outer: number, tilt: number, inclination: number, minor: boolean) {
  const x = new Vector3(Math.cos(tilt), Math.sin(tilt), 0);
  const y = new Vector3(-x.y * inclination, x.x * inclination, Math.sqrt(1 - inclination ** 2));
  return { mass, companionMass, horizon, outer, x, y, normal: new Vector3().crossVectors(x, y), minor };
}

const primaryHorizon = .218;
const secondaryHorizon = primaryHorizon * minorMass / majorMass;
export const primaryDisk = model(majorMass, minorMass, primaryHorizon, 6.05, -.26, .75, false);
export const secondaryDisk = model(minorMass, majorMass, secondaryHorizon, 7.1, .31, -.86, true);

type DiskModel = typeof primaryDisk;
interface GasProfile {
  primary: DiskModel;
  secondary: DiskModel;
  layout: GasLayout;
  tidal: boolean;
}

export const gasProfiles: Record<DiskStyle, GasProfile> = {
  classic: {
    primary: primaryDisk,
    secondary: secondaryDisk,
    layout: { angularCells: 192, radialCells: 48, particlesPerDisk: 5700 },
    tidal: false,
  },
  tidal: {
    primary: model(majorMass, minorMass, primaryHorizon, tidalOuter(majorMass, minorMass, primaryHorizon), -.26, .75, false),
    secondary: model(minorMass, majorMass, secondaryHorizon, tidalOuter(minorMass, majorMass, secondaryHorizon), .31, .44, true),
    layout: { angularCells: 128, radialCells: 32, particlesPerDisk: 5700 },
    tidal: true,
  },
};

function createGasDisk(disk: DiskModel, { angularCells, radialCells, particlesPerDisk }: GasLayout, tidal: boolean) {
  const density = new Float32Array(angularCells * radialCells);
  const thermal = new Float32Array(density.length);
  const wave = new Float32Array(tidal ? radialCells * 2 : 0);
  const cosTwice = new Float32Array(tidal ? angularCells : 0);
  const sinTwice = new Float32Array(cosTwice.length);
  for (let col = 0; col < cosTwice.length; col++) {
    const angle = 2 * turn * col / angularCells;
    cosTwice[col] = Math.cos(angle);
    sinTwice[col] = Math.sin(angle);
  }
  const pixels = new Uint8Array(density.length * 4);
  const texture = new DataTexture(pixels, angularCells, radialCells, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;

  const inner = disk.horizon * 3;
  const outer = disk.horizon * disk.outer;
  const span = outer - inner;
  const kernel = createGasKernel(particlesPerDisk, tidal, inner, outer, disk.horizon, disk.mass);
  const matter = kernel?.matter ?? new Float64Array(particlesPerDisk * 4);
  const densityGain = tidal ? .60 * angularCells * radialCells / particlesPerDisk : .96;
  const census = { reinjected: 0, closest: inner, furthest: outer };
  let seed = disk.minor ? 45529 : 72043;
  let companionX = 0;
  let companionY = 0;
  let companionNormalSquared = 0;
  let companionMass = disk.companionMass;
  let ownTideX = 0;
  let ownTideY = 0;
  let ax = 0;
  let ay = 0;

  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function supply(index: number, initial: boolean) {
    const radius = initial ? inner + span * (.048 + .93 * Math.sqrt(random())) : outer * (.942 + .050 * random());
    const azimuth = initial || tidal ? random() * turn : Math.atan2(companionY, companionX) + (random() - .5) * 2.3;
    const cos = Math.cos(azimuth);
    const sin = Math.sin(azimuth);
    const circularSpeed = Math.sqrt(disk.mass * radius) / (radius - disk.horizon);
    const speed = circularSpeed * (tidal ? .991 + .018 * random() : .965 + .061 * random());
    const inward = (tidal ? .006 + .010 * random() : .012 + .017 * random()) * speed;
    matter[index] = radius * cos;
    matter[index + 1] = radius * sin;
    matter[index + 2] = -sin * speed - cos * inward;
    matter[index + 3] = cos * speed - sin * inward;
    if (kernel) {
      const x = matter[index];
      const y = matter[index + 1];
      const actualRadius = Math.sqrt(x * x + y * y);
      kernel.radii[index / 4] = actualRadius;
      kernel.gravity[index / 4] = gravityAt(actualRadius);
    }
  }

  function setCompanion(relativePosition: Vector3, strength: number) {
    companionMass = disk.companionMass * strength;
    companionX = relativePosition.dot(disk.x);
    companionY = relativePosition.dot(disk.y);
    const normalDistance = relativePosition.dot(disk.normal);
    companionNormalSquared = normalDistance ** 2;
    const distanceSquared = relativePosition.lengthSq();
    const tideFactor = companionMass / (distanceSquared * Math.sqrt(distanceSquared));
    ownTideX = companionX * tideFactor;
    ownTideY = companionY * tideFactor;
  }

  function gravityAt(radius: number) {
    // The Paczyński–Wiita potential reproduces the Schwarzschild ISCO with Newtonian steps.
    const distanceToHorizon = Math.max(disk.horizon * 1.85, radius - disk.horizon);
    return -disk.mass / (Math.max(radius, disk.horizon) * distanceToHorizon ** 2);
  }

  function acceleration(x: number, y: number, radius: number) {
    const gravity = gravityAt(radius);
    // Subtract the acceleration of the disk centre.
    const dx = companionX - x;
    const dy = companionY - y;
    const d2 = Math.max(1e-6, dx * dx + dy * dy + companionNormalSquared);
    const tide = companionMass / (d2 * Math.sqrt(d2));
    ax = x * gravity + dx * tide - ownTideX;
    ay = y * gravity + dy * tide - ownTideY;
  }

  function advance(step: number) {
    if (kernel) {
      const out = kernel.advance(step, companionX, companionY, companionNormalSquared, companionMass, ownTideX, ownTideY);
      for (let index = 0; index < out; index++) supply(kernel.reinjected[index], false);
      census.reinjected += out;
      census.closest = kernel.census[0];
      census.furthest = kernel.census[1];
      return;
    }
    let closest = Infinity;
    let furthest = 0;
    for (let i = 0; i < matter.length; i += 4) {
      let x = matter[i];
      let y = matter[i + 1];
      const r = Math.sqrt(x * x + y * y);
      acceleration(x, y, r);
      let vx = matter[i + 2] + ax * step * .5;
      let vy = matter[i + 3] + ay * step * .5;
      x += vx * step;
      y += vy * step;
      const radius = Math.sqrt(x * x + y * y);
      if (radius < inner || radius > outer * 1.13) {
        supply(i, false);
        census.reinjected++;
        continue;
      }
      closest = Math.min(closest, radius);
      furthest = Math.max(furthest, radius);
      acceleration(x, y, radius);

      vx += ax * step * .5;
      vy += ay * step * .5;
      if (tidal) {
        // Dampen radial oscillations and remove angular momentum on a slower timescale.
        const radialCorrection = (.24 - .018) * step * (x * vx + y * vy) / (radius * radius);
        vx = vx * (1 - .018 * step) - x * radialCorrection;
        vy = vy * (1 - .018 * step) - y * radialCorrection;
      } else {
        const damping = 1 - step * .063;
        vx *= damping;
        vy *= damping;
      }
      matter[i] = x;
      matter[i + 1] = y;
      matter[i + 2] = vx;
      matter[i + 3] = vy;
    }
    census.closest = closest;
    census.furthest = furthest;
  }

  function deposit(index: number, mass: number, heat: number) {
    density[index] += mass;
    thermal[index] += heat * mass;
  }

  function measureDensityWave() {
    // Isolate the two-lobed component of the simulated density in each annulus.
    for (let row = 0; row < radialCells; row++) {
      let mass = 0;
      let cosine = 0;
      let sine = 0;
      for (let col = 0; col < angularCells; col++) {
        const amount = density[row * angularCells + col];
        mass += amount;
        cosine += amount * cosTwice[col];
        sine += amount * sinTwice[col];
      }
      wave[row * 2] = cosine / Math.max(3, mass);
      wave[row * 2 + 1] = sine / Math.max(3, mass);
    }
  }

  function updateTexture() {
    density.fill(0);
    thermal.fill(0);
    for (let i = 0; i < matter.length; i += 4) {
      const x = matter[i];
      const y = matter[i + 1];
      const radius = kernel?.radii[i / 4] ?? Math.sqrt(x * x + y * y);
      const radial = (radius - inner) / span * (radialCells - 1);
      if (radial < 0 || radial >= radialCells - 1) continue;
      const phase = (Math.atan2(y, x) / turn + 1) % 1 * angularCells;
      const s = Math.floor(phase);
      const t = Math.floor(radial);
      const sx = phase - s;
      const sy = radial - t;
      const next = (s + 1) % angularCells;
      const row = t * angularCells;
      const vx = matter[i + 2];
      const vy = matter[i + 3];
      const radialVelocity = (x * vx + y * vy) / radius;
      let heat: number;
      if (tidal) {
        const circularSpeed = Math.sqrt(disk.mass * radius) / (radius - disk.horizon);
        const radialDeviation = radialVelocity / circularSpeed;
        const azimuthalDeviation = (x * vy - y * vx) / (radius * circularSpeed) - 1;
        // The radiance pass supplies steady viscous heating. Store excess motion here.
        heat = Math.min(1, 30 * (radialDeviation ** 2 + azimuthalDeviation ** 2));
      } else {
        heat = Math.min(1, .105 + ((vx ** 2 + vy ** 2) * .059 + radialVelocity ** 2 * .095) / (disk.mass / inner));
      }
      const areaWeight = inner / radius;
      deposit(row + s, (1 - sx) * (1 - sy) * areaWeight, heat);
      deposit(row + next, sx * (1 - sy) * areaWeight, heat);
      deposit(row + angularCells + s, (1 - sx) * sy * areaWeight, heat);
      deposit(row + angularCells + next, sx * sy * areaWeight, heat);
    }

    if (tidal) measureDensityWave();

    // Mild diffusion in the emission reconstruction addresses sampling
    // gaps without drawing a separate ribbon or a background noise field.
    for (let row = 0; row < radialCells; row++) {
      const innerRow = Math.max(0, row - 1);
      const outerRow = Math.min(radialCells - 1, row + 1);
      const smoothWave = (offset: number) => wave[row * 2 + offset] * .5
        + (wave[innerRow * 2 + offset] + wave[outerRow * 2 + offset]) * .25;
      const cosine = tidal ? smoothWave(0) : 0;
      const sine = tidal ? smoothWave(1) : 0;
      for (let col = 0; col < angularCells; col++) {
        const index = row * angularCells + col;
        const left = row * angularCells + (col + angularCells - 1) % angularCells;
        const right = row * angularCells + (col + 1) % angularCells;
        const inside = row > 0 ? index - angularCells : index;
        const outside = row < radialCells - 1 ? index + angularCells : index;
        const amount = density[index] * .38 + (density[left] + density[right]) * .21
          + (density[inside] + density[outside]) * .10;
        const temperature = thermal[index] * .38 + (thermal[left] + thermal[right]) * .21
          + (thermal[inside] + thermal[outside]) * .10;
        pixels[index * 4] = Math.round((1 - Math.exp(-amount * densityGain)) * 255);
        pixels[index * 4 + 1] = Math.round(Math.min(1, temperature / Math.max(.001, amount)) * 255);
        if (tidal) {
          const response = cosine * cosTwice[col] + sine * sinTwice[col];
          pixels[index * 4 + 2] = Math.round(Math.min(1, Math.max(0, .5 + 3.0 * response)) * 255);
        }
        pixels[index * 4 + 3] = 255;
      }
    }
    texture.needsUpdate = true;
  }

  function reset() {
    seed = disk.minor ? 45529 : 72043;
    census.reinjected = 0;
    for (let i = 0; i < matter.length; i += 4) supply(i, true);
  }

  return {
    texture, census, setCompanion, advance, updateTexture, reset,
    snapshot: () => Float32Array.from(matter),
  };
}

export function createGas(
  style: DiskStyle = defaultDiskStyle, layout = gasProfiles[style].layout, startTick = 0,
) {
  const profile = gasProfiles[style];
  const major = createGasDisk(profile.primary, layout, profile.tidal);
  const minor = createGasDisk(profile.secondary, layout, profile.tidal);
  const primaryPosition = new Vector3();
  const secondaryPosition = new Vector3();
  const separation = new Vector3();

  function setCompanions(at: number, tidalMotion?: TidalMotion) {
    const strength = tidalMotion ? tidalMotion(at, primaryPosition, secondaryPosition) : 1;
    if (!tidalMotion) binaryAt(at, primaryPosition, secondaryPosition);
    separation.subVectors(secondaryPosition, primaryPosition);
    major.setCompanion(separation, strength);
    minor.setCompanion(separation.negate(), strength);
  }

  function step(tick: number, tidalMotion?: TidalMotion) {
    for (let index = 0; index < gasSubsteps; index++) {
      setCompanions(tick * simulationStep + (index + .5) * radialStep, tidalMotion);
      major.advance(radialStep);
      minor.advance(radialStep);
    }
  }

  function publish() {
    major.updateTexture();
    minor.updateTexture();
  }

  function reset(tick = 0) {
    const warmStart = tick - (profile.tidal ? 144 : 72);
    setCompanions(warmStart * simulationStep);
    major.reset();
    minor.reset();
    for (let warmTick = warmStart; warmTick < tick; warmTick++) step(warmTick);
    publish();
  }

  reset(startTick);
  return {
    layout, profile,
    textures: [major.texture, minor.texture] as const,
    census: [major.census, minor.census] as const,
    snapshot: () => [major.snapshot(), minor.snapshot()] as const,
    step,
    publish,
    reset,
    dispose() { major.texture.dispose(); minor.texture.dispose(); },
  };
}
