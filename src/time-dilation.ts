import { Vector3 } from "three";
import { majorMass, remnantMass, simulationStep, type ParticleState } from "./dynamics";
import { primaryDisk, secondaryDisk } from "./gas";

const lightSpeedSquared = 2 * majorMass / primaryDisk.horizon;
const lightSpeed = Math.sqrt(lightSpeedSquared);
// At 120 Hz this covers the maximum delay of both holes at the sampling cutoff.
const historySize = 64;
const transitionTime = .25;

interface ClockField {
  major: Vector3;
  minor: Vector3;
  joined: number;
  time: number;
}

export function createOrbiterClock(particle: ParticleState) {
  const samples = Array.from({ length: historySize }, () => ({ position: new Vector3(), time: 0, arrival: 0 }));
  const displayedPosition = new Vector3();
  const pose = { position: particle.position, time: 0 };
  let head = 0;
  let count = 0;
  let offset = 0;

  return {
    clearHistory() { count = 0; },
    reset() { count = offset = pose.time = 0; },
    step({ major, minor, joined, time }: ClockField, strength: number) {
      const { position, velocity } = particle;
      const primaryRadius = primaryDisk.horizon * (1 + (remnantMass / majorMass - 1) * joined);
      const secondaryRadius = secondaryDisk.horizon * (1 - joined);
      const primaryRatio = primaryRadius / Math.max(position.distanceTo(major), primaryRadius);
      const secondaryRatio = secondaryRadius > 0
        ? secondaryRadius / Math.max(position.distanceTo(minor), secondaryRadius) : 0;
      // Superpose the two Schwarzschild potentials and approximate the speed in the local frame.
      const lapseSquared = Math.max(0, 1 - primaryRatio - secondaryRatio);
      const speedFactor = Math.max(0, 1 - velocity.lengthSq() / lightSpeedSquared);
      offset += simulationStep * strength * (Math.sqrt(lapseSquared * speedFactor) - 1);

      // Near-horizon part of the radial light delay, kept finite at the sampling cutoff.
      const primaryDelay = -primaryRadius * Math.log1p(-Math.min(primaryRatio, .9999));
      const secondaryDelay = -secondaryRadius * Math.log1p(-Math.min(secondaryRatio, .9999));
      const earliestArrival = count ? samples[head].arrival + simulationStep * .25 : time;

      head = (head + 1) % historySize;
      const sample = samples[head];
      sample.arrival = Math.max(time + (primaryDelay + secondaryDelay) / lightSpeed, earliestArrival);
      sample.position.copy(position);
      sample.time = time + offset;
      count = Math.min(count + 1, historySize);
    },
    observe(time: number, strength: number, livePosition = false) {
      const previousTime = pose.time;
      pose.position = particle.position;
      pose.time = time + offset;
      if (!strength || !count) return pose;

      let index = head;
      let earlier = samples[index];
      let later = earlier;
      for (let age = 1; age < count && earlier.arrival > time; age++) {
        later = earlier;
        index = (index + historySize - 1) % historySize;
        earlier = samples[index];
      }
      const fraction = earlier === later ? 0
        : Math.max(0, (time - earlier.arrival) / (later.arrival - earlier.arrival));
      if (!livePosition) {
        pose.position = displayedPosition.lerpVectors(earlier.position, later.position, fraction)
          .lerp(particle.position, 1 - strength);
      }
      const observedTime = earlier.time + (later.time - earlier.time) * fraction;
      pose.time = Math.max(previousTime, pose.time + (observedTime - pose.time) * strength);
      return pose;
    },
  };
}

export function createTimeDilation(field: ClockField, particles: ParticleState[], messenger: ParticleState) {
  const clocks = particles.map(createOrbiterClock);
  const messengerClock = createOrbiterClock(messenger);
  clocks.push(messengerClock);
  let strength = 0;

  return {
    enabled: false,
    reset() {
      strength = 0;
      for (const clock of clocks) clock.reset();
    },
    step(messengerRelaunched: boolean) {
      if (!this.enabled && strength === 0) return;
      strength = Math.min(1, Math.max(0, strength + simulationStep / transitionTime * (this.enabled ? 1 : -1)));
      if (strength === 0) {
        for (const clock of clocks) clock.clearHistory();
        return;
      }
      if (messengerRelaunched) messengerClock.clearHistory();
      for (const clock of clocks) clock.step(field, strength);
    },
    resetOrbiter(index: number) { clocks[index].reset(); },
    orbiter(index: number, livePosition = false) {
      return clocks[index].observe(field.time, strength, livePosition);
    },
    messenger() { return messengerClock.observe(field.time, strength); },
  };
}
