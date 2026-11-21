import { MathUtils } from "three";
import type { TidalMotion } from "./gas";
import {
  binaryAt, binaryPhaseAt, binarySeparation, majorMass, orbitalRate, placeBinary, remnantMass,
  type BinaryMotion,
} from "./dynamics";

export const inspiralDuration = 32;
const plungeDuration = 1.4;
export const coalescence = inspiralDuration + plungeDuration;
export const emissionEnd = coalescence + 5.1;
export const waveRadius = 20;
export const waveSpeed = 5.3;
export const mergerDuration = emissionEnd + waveRadius / waveSpeed;
export const remnantScale = remnantMass / majorMass;

const plungeRadius = .98;
const initialFrequency = (binaryPhaseAt(1) - binaryPhaseAt(0)) * orbitalRate;
const decay = 1 - (plungeRadius / binarySeparation) ** 4;
const plungeFrequency = initialFrequency * (binarySeparation / plungeRadius) ** 1.5;
const plungeSlope = -decay * binarySeparation ** 4 / (4 * inspiralDuration * plungeRadius ** 3);
const plungeChirp = .55;
const ringFrequency = 2 * plungeFrequency * (1 + plungeChirp);

function inspiralPhase(age: number) {
  return (8 * initialFrequency * inspiralDuration / (5 * decay))
    * (1 - (1 - decay * age / inspiralDuration) ** (5 / 8));
}

const plungePhase = inspiralPhase(inspiralDuration);
const finalPhase = plungePhase + plungeFrequency * plungeDuration * (1 + plungeChirp / 2);

export function orbitAt(age: number) {
  if (age <= inspiralDuration) {
    // Circular quadrupole radiation reaction: da/dt ∝ -a⁻³ and dφ/dt ∝ a⁻³ᐟ².
    return {
      separation: binarySeparation * (1 - decay * age / inspiralDuration) ** .25,
      phase: inspiralPhase(age),
      joined: 0,
    };
  }
  const u = Math.min(1, (age - inspiralDuration) / plungeDuration);
  return {
    separation: (1 - u) ** 2 * ((1 + 2 * u) * plungeRadius + u * plungeSlope * plungeDuration),
    phase: plungePhase + plungeFrequency * plungeDuration * (u + plungeChirp * u ** 2 / 2),
    // The two apparent shadows already overlap here. Transfer to the common lens smoothly.
    joined: MathUtils.smoothstep(u, .23, 1),
  };
}

export function waveAt(age: number) {
  const ringAge = age - coalescence;
  if (age <= 0 || age >= emissionEnd) return { phase: 0, amplitude: 0 };
  if (ringAge >= 0) {
    return {
      phase: 2 * finalPhase + ringAge * ringFrequency,
      amplitude: Math.exp(-ringAge / 1.12) * (1 - MathUtils.smoothstep(age, emissionEnd - 1, emissionEnd)),
    };
  }
  const { separation, phase } = orbitAt(age);
  return {
    phase: 2 * phase,
    amplitude: (age <= inspiralDuration
      ? .64 * plungeRadius / separation
      : MathUtils.lerp(.64, 1, MathUtils.smoothstep(age, inspiralDuration, coalescence)))
      * MathUtils.smoothstep(age, 0, 1.6),
  };
}

export interface MergerOptics {
  primaryScale: number;
  secondaryScale: number;
  primaryEmission: number;
  secondaryEmission: number;
  shearX: number;
  shearY: number;
}

export function createMerger() {
  let startTime = Infinity;
  let initialPhase = 0;
  let age = 0;
  let fromAge = 0;
  let fromTime = 0;
  let toTime = 0;

  function ageAt(time: number) {
    if (time >= fromTime && time < toTime) {
      return MathUtils.lerp(fromAge, age, (time - fromTime) / (toTime - fromTime));
    }
    return time < fromTime ? fromAge + (time - fromTime) / orbitalRate : age + (time - toTime) / orbitalRate;
  }

  const motion: BinaryMotion = (time, major, minor) => {
    if (time <= startTime) return binaryAt(time, major, minor);
    const { separation, phase, joined } = orbitAt(Math.max(0, ageAt(time)));
    placeBinary(separation, initialPhase + phase, major, minor);
    return joined;
  };

  const gasMotion: TidalMotion = (time, major, minor) => {
    motion(time, major, minor);
    // Taper the separate mini-disk tide before the companion enters the disk model's domain.
    const tide = MathUtils.smoothstep(major.distanceTo(minor), 1.75, 2.65);
    if (tide === 0) {
      major.set(0, 0, 0);
      const phase = binaryPhaseAt(time);
      minor.set(Math.cos(phase), Math.sin(phase), .62);
    }
    return tide;
  };

  return {
    motion, gasMotion,
    get started() { return Number.isFinite(startTime); },
    get age() { return age; },
    get phase() { return initialPhase; },
    start(time: number) {
      if (!Number.isFinite(startTime)) {
        startTime = fromTime = toTime = time;
        initialPhase = binaryPhaseAt(time);
      }
    },
    advance(seconds: number, from: number, to: number) {
      fromAge = age;
      fromTime = from;
      toTime = to;
      age = Math.min(mergerDuration, age + seconds);
    },
    reset() {
      startTime = Infinity;
      age = 0;
    },
    optics(): MergerOptics {
      const { separation, joined } = orbitAt(age);
      const diskLoss = MathUtils.smoothstep(separation, .65, 2.5);
      const diskRecovery = MathUtils.smoothstep(age, coalescence, coalescence + 4.5);
      const ringing = age >= coalescence ? waveAt(age) : { phase: 0, amplitude: 0 };
      const shear = ringing.amplitude * MathUtils.smoothstep(age, coalescence, coalescence + .2) * .045;
      const phase = ringing.phase + 2 * initialPhase;
      return {
        primaryScale: MathUtils.lerp(1, remnantScale, joined),
        secondaryScale: 1 - joined,
        primaryEmission: .16 + .84 * Math.max(diskLoss, diskRecovery),
        secondaryEmission: diskLoss,
        shearX: shear * Math.cos(phase),
        shearY: shear * Math.sin(phase),
      };
    },
  };
}
