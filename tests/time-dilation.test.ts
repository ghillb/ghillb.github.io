import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { simulationStep } from "../src/dynamics";
import { primaryDisk, secondaryDisk } from "../src/gas";
import { createOrbiterClock, createTimeDilation } from "../src/time-dilation";

function setup(radius: number, speed = 0) {
  return {
    field: { major: new Vector3(), minor: new Vector3(-3.75, 0, 0), time: 0, joined: 0 },
    particle: { position: new Vector3(radius, 0, 0), velocity: new Vector3(speed, 0, 0) },
  };
}

test("orbiter clocks slow with gravity and speed", () => {
  function elapsed(radius: number, speed = 0) {
    const { field, particle } = setup(radius, speed);
    const clock = createOrbiterClock(particle);
    for (let tick = 1; tick <= 120; tick++) {
      field.time = tick * simulationStep;
      clock.step(field, 1);
    }
    return clock.observe(field.time, 0).time;
  }

  expect(elapsed(12)).toBeGreaterThan(.98);
  expect(elapsed(.5)).toBeLessThan(elapsed(12));
  expect(elapsed(.5, 3)).toBeLessThan(elapsed(.5));
  expect(elapsed(primaryDisk.horizon)).toBeCloseTo(0, 12);
});

test("signals from an approach move more slowly while its trajectory and grab stay live", () => {
  const { field, particle } = setup(.9, -1.1);
  const clock = createOrbiterClock(particle);
  for (let tick = 1; tick <= 67; tick++) {
    field.time = tick * simulationStep;
    particle.position.x = .9 + particle.velocity.x * field.time;
    clock.step(field, 1);
  }
  const earlier = clock.observe(field.time, 1).position.x;
  field.time += simulationStep;
  particle.position.addScaledVector(particle.velocity, simulationStep);
  clock.step(field, 1);

  const displayed = clock.observe(field.time, 1).position.x;
  expect(displayed).toBeGreaterThan(particle.position.x);
  expect(earlier - displayed).toBeGreaterThan(0);
  expect(earlier - displayed).toBeLessThan(-particle.velocity.x * simulationStep);
  expect(clock.observe(field.time, 1, true).position.x).toBe(particle.position.x);
});

test("the switch eases out, relaunches clear the old position, and reset clears the clocks", () => {
  const { field, particle } = setup(.5);
  const messenger = { position: particle.position.clone(), velocity: particle.velocity.clone() };
  const view = createTimeDilation(field, [particle], messenger);
  function advance(steps: number, relaunched = false) {
    for (let step = 0; step < steps; step++) {
      field.time += simulationStep;
      view.step(relaunched);
    }
  }

  advance(30);
  expect(view.orbiter(0).time).toBe(field.time);
  view.enabled = true;
  advance(90);
  expect(view.orbiter(0).time).toBeLessThan(field.time);
  messenger.position.set(13, 1.2, 1.8);
  advance(1, true);
  expect(view.messenger().position.equals(messenger.position)).toBe(true);

  view.enabled = false;
  advance(60);
  expect(view.orbiter(0).position.equals(particle.position)).toBe(true);
  const time = view.orbiter(0).time;
  advance(20);
  expect(view.orbiter(0).time - time).toBeCloseTo(20 * simulationStep, 12);

  view.enabled = true;
  view.reset();
  field.time = 0;
  expect(view.enabled).toBe(true);
  expect(view.orbiter(0).time).toBe(0);
});

test("either horizon can stop a clock and the vanished secondary has no effect", () => {
  const { field, particle } = setup(0);
  particle.position.copy(field.minor).add(new Vector3(secondaryDisk.horizon / 2, 0, 0));
  const clock = createOrbiterClock(particle);
  field.time = simulationStep;
  clock.step(field, 1);
  expect(clock.observe(field.time, 1).time).toBe(0);

  particle.position.copy(field.minor);
  field.joined = 1;
  field.time += simulationStep;
  clock.step(field, 1);
  expect(clock.observe(field.time, 0).time).toBeGreaterThan(0);
});

test("a clock near the horizon never winds backwards when time dilation is enabled", () => {
  const { field, particle } = setup(primaryDisk.horizon * 1.00005);
  const view = createTimeDilation(field, [], particle);
  let previousTime = 0;
  for (let tick = 1; tick <= 120; tick++) {
    if (tick === 60) view.enabled = true;
    field.time = tick * simulationStep;
    view.step(false);
    const displayedTime = view.messenger().time;
    expect(displayedTime).toBeGreaterThanOrEqual(previousTime);
    previousTime = displayedTime;
  }
});
