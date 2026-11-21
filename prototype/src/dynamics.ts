import { Vector3 } from "three";
import type { OrbitalContact } from "./contacts";

const separation = 3.75;
const totalMass = 9.5;
export const minorMass = totalMass * .37;
export const majorMass = totalMass - minorMass;
const binarySpeed = Math.sqrt(totalMass / separation ** 3);
const initialBinaryPhase = .31;
export const simulationStep = 1 / 120;

export interface ParticleState {
  position: Vector3;
  velocity: Vector3;
}

export function binaryAt(time: number, major: Vector3, minor: Vector3) {
  const phase = initialBinaryPhase + time * binarySpeed;
  const x = separation * Math.cos(phase);
  const along = separation * Math.sin(phase);
  const y = along * .62;
  const z = along * Math.sqrt(1 - .62 ** 2);
  major.set(x, y, z).multiplyScalar(-minorMass / totalMass);
  minor.set(x, y, z).multiplyScalar(majorMass / totalMass);
}

function accelerationAt(point: Vector3, major: Vector3, minor: Vector3, force: Vector3, direction: Vector3) {
  direction.subVectors(major, point);
  const majorDistance = Math.max(direction.lengthSq(), 1e-6);
  force.copy(direction).multiplyScalar(majorMass / (majorDistance * Math.sqrt(majorDistance)));
  direction.subVectors(minor, point);
  const minorDistance = Math.max(direction.lengthSq(), 1e-6);
  return force.addScaledVector(direction, minorMass / (minorDistance * Math.sqrt(minorDistance)));
}

function startingState(entry: OrbitalContact): ParticleState {
  const { phase, radius, inclination } = entry;
  const transverse = Math.sqrt(1 - inclination ** 2);
  const speed = Math.sqrt(totalMass / radius);
  return {
    position: new Vector3(Math.cos(phase), Math.sin(phase) * inclination, Math.sin(phase) * transverse).multiplyScalar(radius),
    velocity: new Vector3(-Math.sin(phase), Math.cos(phase) * inclination, Math.cos(phase) * transverse).multiplyScalar(speed),
  };
}

function createIntegrator() {
  const major = new Vector3();
  const minor = new Vector3();
  const nextMajor = new Vector3();
  const nextMinor = new Vector3();
  const force = new Vector3();
  const direction = new Vector3();

  // Velocity Verlet with the binary's positions evaluated at both ends of the step.
  return (particles: readonly ParticleState[], time: number, step: number) => {
    binaryAt(time, major, minor);
    binaryAt(time + step, nextMajor, nextMinor);
    for (const { position, velocity } of particles) {
      velocity.addScaledVector(accelerationAt(position, major, minor, force, direction), step * .5);
      position.addScaledVector(velocity, step);
      velocity.addScaledVector(accelerationAt(position, nextMajor, nextMinor, force, direction), step * .5);
    }
  };
}

const advanceSystem = createIntegrator();
const advancePrediction = createIntegrator();

function cloneState({ position, velocity }: ParticleState) {
  return { position: position.clone(), velocity: velocity.clone() };
}

export function sampleOrbit(state: ParticleState, time: number, radius: number, count: number, past = false) {
  const copy = cloneState(state);
  const particles = [copy];
  const orbitalPeriod = (2 * Math.PI) * Math.sqrt(radius ** 3 / totalMass);
  const sampleStep = past ? -.19 : orbitalPeriod / (count - 1);
  const substeps = Math.ceil(Math.abs(sampleStep) / .08);
  const step = sampleStep / substeps;
  const points = [copy.position.clone()];

  for (let index = 1; index < count; index++) {
    for (let substep = 0; substep < substeps; substep++) {
      advancePrediction(particles, time, step);
      time += step;
    }
    points.push(copy.position.clone());
  }
  return points;
}

export function createSimulation(entries: readonly OrbitalContact[]) {
  const particles = entries.map(startingState);
  const major = new Vector3();
  const minor = new Vector3();
  let time = 0;

  function reset() {
    time = 0;
    for (const [index, entry] of entries.entries()) {
      const state = startingState(entry);
      particles[index].position.copy(state.position);
      particles[index].velocity.copy(state.velocity);
    }
    binaryAt(time, major, minor);
  }
  reset();

  return {
    particles, major, minor,
    get time() { return time; },
    reset,
    step() {
      advanceSystem(particles, time, simulationStep);
      time += simulationStep;
      binaryAt(time, major, minor);
    },
  };
}
