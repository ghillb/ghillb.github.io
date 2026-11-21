import { DataTexture, LinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType, Vector3 } from "three";
import { binaryAt, majorMass, minorMass, simulationStep } from "./dynamics";

const angularCells = 192;
const radialCells = 48;
const particlesPerDisk = 5700;
const turn = Math.PI * 2;
const gasSubsteps = 2;
const radialStep = simulationStep / gasSubsteps;

function model(mass: number, horizon: number, outer: number, tilt: number, inclination: number, minor: boolean) {
  const x = new Vector3(Math.cos(tilt), Math.sin(tilt), 0);
  const y = new Vector3(-x.y * inclination, x.x * inclination, Math.sqrt(1 - inclination ** 2));
  return { mass, horizon, outer, x, y, normal: new Vector3().crossVectors(x, y), minor };
}

export const primaryDisk = model(majorMass, .218, 6.05, -.26, .75, false);
export const secondaryDisk = model(minorMass, primaryDisk.horizon * minorMass / majorMass, 7.1, .31, -.86, true);

type DiskModel = typeof primaryDisk;

function createGasDisk(disk: DiskModel) {
  const matter = new Float64Array(particlesPerDisk * 4);
  const density = new Float32Array(angularCells * radialCells);
  const thermal = new Float32Array(density.length);
  const pixels = new Uint8Array(density.length * 4);
  const texture = new DataTexture(pixels, angularCells, radialCells, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;

  const inner = disk.horizon * 3;
  const outer = disk.horizon * disk.outer;
  const span = outer - inner;
  const companionMass = disk.minor ? majorMass : minorMass;
  const census = { reinjected: 0, closest: inner, furthest: outer };
  let seed = disk.minor ? 45529 : 72043;
  let companionX = 0;
  let companionY = 0;
  let companionNormalSquared = 0;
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
    const azimuth = initial ? random() * turn : Math.atan2(companionY, companionX) + (random() - .5) * 2.3;
    const cos = Math.cos(azimuth);
    const sin = Math.sin(azimuth);
    const circularSpeed = Math.sqrt(disk.mass * radius) / (radius - disk.horizon);
    const speed = circularSpeed * (.965 + .061 * random());
    const inward = (.012 + .017 * random()) * speed;
    matter[index] = radius * cos;
    matter[index + 1] = radius * sin;
    matter[index + 2] = -sin * speed - cos * inward;
    matter[index + 3] = cos * speed - sin * inward;
  }

  function setCompanion(relativePosition: Vector3) {
    companionX = relativePosition.dot(disk.x);
    companionY = relativePosition.dot(disk.y);
    const normalDistance = relativePosition.dot(disk.normal);
    companionNormalSquared = normalDistance ** 2;
    const distanceSquared = relativePosition.lengthSq();
    const tideFactor = companionMass / (distanceSquared * Math.sqrt(distanceSquared));
    ownTideX = companionX * tideFactor;
    ownTideY = companionY * tideFactor;
  }

  function acceleration(x: number, y: number, radius: number) {
    // Paczyński–Wiita potential reproduces the Schwarzschild ISCO with
    // Newtonian timestepping. Subtract the acceleration of the disk centre.
    const distanceToHorizon = Math.max(disk.horizon * 1.85, radius - disk.horizon);
    const gravity = -disk.mass / (Math.max(radius, disk.horizon) * distanceToHorizon ** 2);
    const dx = companionX - x;
    const dy = companionY - y;
    const d2 = dx * dx + dy * dy + companionNormalSquared;
    const tide = companionMass / (d2 * Math.sqrt(d2));
    ax = x * gravity + dx * tide - ownTideX;
    ay = y * gravity + dy * tide - ownTideY;
  }

  function advance(step: number) {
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

      // Thin disk drag removes angular momentum, carrying matter inward.
      const damping = 1 - step * .063;
      vx = (vx + ax * step * .5) * damping;
      vy = (vy + ay * step * .5) * damping;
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

  function updateTexture() {
    density.fill(0);
    thermal.fill(0);
    for (let i = 0; i < matter.length; i += 4) {
      const x = matter[i];
      const y = matter[i + 1];
      const radius = Math.sqrt(x * x + y * y);
      const radial = (radius - inner) / span * (radialCells - 1);
      if (radial < 0 || radial >= radialCells - 1) continue;
      const phase = (Math.atan2(y, x) / turn + 1) % 1 * angularCells;
      const s = Math.floor(phase);
      const t = Math.floor(radial);
      const sx = phase - s;
      const sy = radial - t;
      const next = (s + 1) % angularCells;
      const row = t * angularCells;
      const velocitySquared = matter[i + 2] ** 2 + matter[i + 3] ** 2;
      const radialVelocity = (x * matter[i + 2] + y * matter[i + 3]) / radius;
      const heat = Math.min(1, .105 + (velocitySquared * .059 + radialVelocity ** 2 * .095) / (disk.mass / inner));
      const areaWeight = inner / radius;
      deposit(row + s, (1 - sx) * (1 - sy) * areaWeight, heat);
      deposit(row + next, sx * (1 - sy) * areaWeight, heat);
      deposit(row + angularCells + s, (1 - sx) * sy * areaWeight, heat);
      deposit(row + angularCells + next, sx * sy * areaWeight, heat);
    }

    // Mild diffusion in the emission reconstruction addresses sampling
    // gaps without drawing a separate ribbon or a background noise field.
    for (let row = 0; row < radialCells; row++) {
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
        pixels[index * 4] = Math.round((1 - Math.exp(-amount * .96)) * 255);
        pixels[index * 4 + 1] = Math.round(Math.min(1, temperature / Math.max(.001, amount)) * 255);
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

  return { texture, census, setCompanion, advance, updateTexture, reset };
}

export function createGas() {
  const major = createGasDisk(primaryDisk);
  const minor = createGasDisk(secondaryDisk);
  const primaryPosition = new Vector3();
  const secondaryPosition = new Vector3();
  const separation = new Vector3();

  function setCompanions(at: number) {
    binaryAt(at, primaryPosition, secondaryPosition);
    separation.subVectors(secondaryPosition, primaryPosition);
    major.setCompanion(separation);
    minor.setCompanion(separation.negate());
  }

  function step(tick: number) {
    for (let index = 0; index < gasSubsteps; index++) {
      setCompanions(tick * simulationStep + (index + .5) * radialStep);
      major.advance(radialStep);
      minor.advance(radialStep);
    }
  }

  function publish() {
    major.updateTexture();
    minor.updateTexture();
  }

  function reset() {
    setCompanions(-72 * simulationStep);
    major.reset();
    minor.reset();
    for (let tick = -72; tick < 0; tick++) step(tick);
    publish();
  }

  reset();
  return {
    textures: [major.texture, minor.texture] as const,
    census: [major.census, minor.census] as const,
    step,
    publish,
    reset,
    dispose() { major.texture.dispose(); minor.texture.dispose(); },
  };
}
