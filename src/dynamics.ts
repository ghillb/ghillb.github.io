import { Vector3 } from "three";

export const binarySeparation = 3.75;
export const binaryInclination = .62;
export const binaryTransverse = Math.sqrt(1 - binaryInclination ** 2);
export const totalMass = 9.5;
export const minorMass = totalMass * .37;
export const majorMass = totalMass - minorMass;
const binarySpeed = Math.sqrt(totalMass / binarySeparation ** 3);
const initialBinaryPhase = .31;
export const simulationStep = 1 / 120;
export const orbitalRate = .72;
export const remnantMass = totalMass * .95;
export const binaryPeriod = Math.PI * 2 / binarySpeed;

export interface ParticleState {
  position: Vector3;
  velocity: Vector3;
}

export interface ExternalAcceleration {
  body: ParticleState;
  readonly suspended: boolean;
  addTo(state: ParticleState, acceleration: Vector3): void;
  resolveDrift(state: ParticleState, start: Vector3, time: number): void;
}

// The return value is the fraction of the secondary that has joined the primary.
export type BinaryMotion = (time: number, major: Vector3, minor: Vector3) => number;

export function binaryPhaseAt(time: number) {
  return initialBinaryPhase + time * binarySpeed;
}

export function placeBinary(separation: number, phase: number, major: Vector3, minor: Vector3) {
  const x = separation * Math.cos(phase);
  const along = separation * Math.sin(phase);
  const y = along * binaryInclination;
  const z = along * binaryTransverse;
  major.set(x, y, z).multiplyScalar(-minorMass / totalMass);
  minor.set(x, y, z).multiplyScalar(majorMass / totalMass);
}

export const binaryAt: BinaryMotion = (time, major, minor) => {
  placeBinary(binarySeparation, binaryPhaseAt(time), major, minor);
  return 0;
};

function accelerationAt(point: Vector3, major: Vector3, minor: Vector3, force: Vector3, direction: Vector3, joined: number) {
  direction.subVectors(major, point);
  const majorDistance = Math.max(direction.lengthSq(), 1e-6);
  const mass = majorMass + (remnantMass - majorMass) * joined;
  force.copy(direction).multiplyScalar(mass / (majorDistance * Math.sqrt(majorDistance)));
  direction.subVectors(minor, point);
  const minorDistance = Math.max(direction.lengthSq(), 1e-6);
  return force.addScaledVector(direction, minorMass * (1 - joined) / (minorDistance * Math.sqrt(minorDistance)));
}

interface Orbit {
  phase: number;
  radius: number;
  inclination: number;
}

function startingState({ phase, radius, inclination }: Orbit): ParticleState {
  const transverse = Math.sqrt(1 - inclination ** 2);
  const speed = Math.sqrt(totalMass / radius);
  return {
    position: new Vector3(Math.cos(phase), Math.sin(phase) * inclination, Math.sin(phase) * transverse).multiplyScalar(radius),
    velocity: new Vector3(-Math.sin(phase), Math.cos(phase) * inclination, Math.cos(phase) * transverse).multiplyScalar(speed),
  };
}

export function createGravityStep(motion = binaryAt) {
  const major = new Vector3();
  const minor = new Vector3();
  const nextMajor = new Vector3();
  const nextMinor = new Vector3();
  const force = new Vector3();
  const direction = new Vector3();

  const driftStart = new Vector3();
  let step = 0;
  let time = 0;
  let joined = 0;
  let nextJoined = 0;
  // Velocity Verlet with the same moving centres for every tracer in this step.
  return {
    prepare(at: number, interval: number) {
      time = at;
      step = interval;
      joined = motion(time, major, minor);
      nextJoined = motion(time + step, nextMajor, nextMinor);
    },
    advance(state: ParticleState, external?: ExternalAcceleration) {
      if (external?.suspended) return;
      const { position, velocity } = state;
      accelerationAt(position, major, minor, force, direction, joined);
      external?.addTo(state, force);
      velocity.addScaledVector(force, step * .5);
      if (external) driftStart.copy(position);
      position.addScaledVector(velocity, step);
      external?.resolveDrift(state, driftStart, time);
      if (external?.suspended) return;
      accelerationAt(position, nextMajor, nextMinor, force, direction, nextJoined);
      external?.addTo(state, force);
      velocity.addScaledVector(force, step * .5);
    },
  };
}

const prediction = createGravityStep();

export function sampleOrbit(state: ParticleState, time: number, radius: number, count: number, past = false, gravity = prediction) {
  const copy = { position: state.position.clone(), velocity: state.velocity.clone() };
  const orbitalPeriod = (2 * Math.PI) * Math.sqrt(radius ** 3 / totalMass);
  const sampleStep = past ? -.19 : orbitalPeriod / (count - 1);
  const substeps = Math.ceil(Math.abs(sampleStep) / .08);
  const step = sampleStep / substeps;
  const points = [copy.position.clone()];

  for (let index = 1; index < count; index++) {
    for (let substep = 0; substep < substeps; substep++) {
      gravity.prepare(time, step);
      gravity.advance(copy);
      time += step;
    }
    points.push(copy.position.clone());
  }
  return points;
}

export function createSimulation(entries: readonly Orbit[], motion = binaryAt) {
  const particles = entries.map(startingState);
  const major = new Vector3();
  const minor = new Vector3();
  const gravity = createGravityStep(motion);
  let tick = 0;
  let joined = 0;

  function reset() {
    tick = 0;
    for (const [index, entry] of entries.entries()) {
      const state = startingState(entry);
      particles[index].position.copy(state.position);
      particles[index].velocity.copy(state.velocity);
    }
    joined = motion(0, major, minor);
  }
  reset();

  return {
    particles, major, minor,
    get tick() { return tick; },
    get time() { return tick * simulationStep; },
    get joined() { return joined; },
    reset,
    step(external?: ExternalAcceleration) {
      gravity.prepare(tick * simulationStep, simulationStep);
      for (const particle of particles) {
        gravity.advance(particle, external?.body === particle ? external : undefined);
      }
      tick++;
      joined = motion(tick * simulationStep, major, minor);
    },
  };
}
