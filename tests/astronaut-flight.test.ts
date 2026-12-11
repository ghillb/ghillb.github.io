import { expect, test } from "bun:test";
import { Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3 } from "three";
import { astronautOrbit, createAstronaut } from "../src/astronaut";
import { createAstronautFlight } from "../src/astronaut-flight";
import { binaryAt, binaryInclination, binaryTransverse, createGravityStep, createSimulation, orbitalRate, simulationStep } from "../src/dynamics";
import { createMerger, mergerDuration } from "../src/merger";
import { composeView, projectOrbit } from "../src/projection";
import { createOrbiterClock } from "../src/time-dilation";

function setup(width: number, height: number, motion = binaryAt) {
  const scale = new Vector3();
  const worldWidth = composeView(width / height, scale, height);
  const system = new Group();
  system.rotation.set(.39, -.12, .22, "ZXY");
  const camera = new PerspectiveCamera(26, width / height, .1, 92);
  camera.position.z = worldWidth / (2 * camera.aspect * Math.tan(camera.fov * Math.PI / 360));
  camera.updateMatrixWorld();
  const host = { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) } as HTMLElement;
  const simulation = createSimulation([astronautOrbit], motion);
  const body = simulation.particles[0];
  const clock = createOrbiterClock(body);
  const flight = createAstronautFlight(host, body, motion, camera, system, scale);

  function screen(point: Vector3) {
    const p = system.localToWorld(projectOrbit(point.clone(), scale)).project(camera);
    return { x: (1 + p.x) * width / 2, y: (1 - p.y) * height / 2 };
  }
  function advance() {
    simulation.step(flight.movement);
    clock.step(simulation, 1);
  }
  function drag(destination: Vector3, ticks: number, offset = 0, sweep = 0) {
    const start = screen(body.position);
    const pointer = (clientX: number, clientY: number, type = "pointermove") =>
      ({ pointerId: 1, clientX, clientY, type }) as PointerEvent;
    flight.begin(pointer(start.x + 9, start.y + 9, "pointerdown"));
    const delta = new Vector3(offset, 0, 0);
    for (let tick = 1; tick <= ticks + sweep; tick++) {
      // Sweep a quarter turn around the moving hole to give the astronaut
      // angular momentum before releasing the tether.
      if (tick > ticks) {
        const angle = (tick - ticks) / sweep * Math.PI / 2;
        delta.set(Math.cos(angle), Math.sin(angle) * binaryInclination, Math.sin(angle) * binaryTransverse)
          .multiplyScalar(offset);
      }
      const end = screen(destination.clone().add(delta));
      const t = Math.min(1, tick / ticks);
      const f = t * t * (3 - 2 * t);
      flight.move(pointer(start.x + (end.x - start.x) * f, start.y + (end.y - start.y) * f));
      advance();
    }
    const end = screen(destination.clone().add(delta));
    expect(flight.release(pointer(end.x, end.y, "pointerup"), simulation.time)).toBe(true);
    expect(flight.dragging).toBe(false);
  }
  return { body, simulation, clock, advance, drag, flight };
}

for (const hole of ["major", "minor"] as const) {
  test(`a straight plunge into the ${hole} hole fades, then restores the starting orbit`, () => {
    const { simulation, body, flight, advance, drag } = setup(1440, 900);
    const home = body.position.clone();
    const velocity = body.velocity.clone();
    const center = simulation[hole];
    drag(center, 80);
    for (let i = 0; i < 120 && !flight.captured; i++) advance();
    expect(flight.captured).toBe(true);
    expect(body.position.distanceTo(center)).toBeLessThan(.3);
    const crossing = body.position.clone();
    const observe = () => flight.observe(body.position, simulation.time);
    const first = observe();
    const distance = first.position.distanceTo(center);
    for (let i = 0; i < 60; i++) advance();
    const halfway = observe();
    expect(halfway.fade).toBeGreaterThan(first.fade);
    expect(halfway.fade).toBeLessThan(1);
    expect(halfway.position.distanceTo(center)).toBeLessThan(distance);
    for (let i = 0; i < 72; i++) advance();
    expect(observe().fade).toBe(1);
    expect(body.position.equals(crossing)).toBe(true);
    expect(flight.respawn(simulation.time)).toBe(false);
    for (let i = 0; i < 3 * orbitalRate / simulationStep; i++) advance();
    expect(flight.respawn(simulation.time)).toBe(true);
    expect(flight.captured).toBe(false);
    expect(observe().fade).toBe(0);
    expect(body.position.equals(home)).toBe(true);
    expect(body.velocity.equals(velocity)).toBe(true);
  });

  test(`a curved drag can release into a delayed orbit around the ${hole} hole`, () => {
    const { simulation, body, clock, advance, drag, flight } = setup(1440, 900);
    const center = simulation[hole];
    const radius = hole === "major" ? .85 : .54;
    drag(center, 140, radius, 65);

    const initialTime = clock.observe(simulation.time, 1).time;
    let farthest = 0;
    let delay = 0;
    let rotation = 0;
    let previous = 0;
    for (let i = 0; i < 6 / simulationStep; i++) {
      advance();
      const pose = clock.observe(simulation.time, 1);
      const delta = pose.position.clone().sub(center);
      const angle = Math.atan2(delta.y / binaryInclination, delta.x);
      if (i) rotation += Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous));
      previous = angle;
      farthest = Math.max(farthest, delta.length());
      delay = Math.max(delay, pose.position.distanceTo(body.position));
    }
    expect(flight.captured).toBe(false);
    expect(Math.abs(rotation)).toBeGreaterThan(2 * Math.PI);
    expect(farthest).toBeLessThan(1.9 * radius);
    expect(delay).toBeGreaterThan(.001);
    expect(clock.observe(simulation.time, 1).time - initialTime).toBeLessThan(5.8);
  });

  test(`a glancing pass can escape the ${hole} hole`, () => {
    const { simulation, body, advance, drag } = setup(1440, 900);
    const center = simulation[hole];
    drag(center, 35, 1.3);
    let nearest = Infinity;
    for (let i = 0; i < 6 / simulationStep; i++) {
      advance();
      nearest = Math.min(nearest, body.position.distanceTo(center));
    }
    expect(nearest).toBeLessThan(1.2);
    expect(body.position.distanceTo(center)).toBeGreaterThan(5);
  });
}

test("a quick release immediately follows the same trajectory as an untethered body", () => {
  const { simulation, body, advance, drag } = setup(390, 844);
  drag(new Vector3(-6, 0, 0), 18);
  expect(body.velocity.length()).toBeLessThanOrEqual(3.001);
  const free = { position: body.position.clone(), velocity: body.velocity.clone() };
  const gravity = createGravityStep();
  for (let i = 0; i < 30; i++) {
    gravity.prepare(simulation.time, simulationStep);
    gravity.advance(free);
    advance();
    expect(body.position.distanceTo(free.position)).toBeLessThan(1e-10);
    expect(body.velocity.distanceTo(free.velocity)).toBeLessThan(1e-10);
  }
});

test("a fast crossing cannot tunnel through the horizon, and reset cancels the fade", () => {
  const { simulation, body, flight, advance } = setup(390, 844);
  body.position.copy(simulation.major).x -= .5;
  body.velocity.set(120, 0, 0);
  advance();
  expect(flight.captured).toBe(true);
  expect(body.position.x).toBeLessThan(simulation.major.x);
  flight.reset();
  simulation.reset();
  advance();
  expect(flight.captured).toBe(false);
  expect(flight.observe(body.position, simulation.time).fade).toBe(0);
});

test("the suit reddens, disappears and returns with its original material", () => {
  const astronaut = createAstronaut();
  const suit = astronaut.group.children[0].children[0];
  if (!(suit instanceof Mesh && suit.material instanceof MeshStandardMaterial)) throw new Error("Missing suit");
  const original = suit.material.color.clone();
  astronaut.draw(0, .6);
  expect(suit.material.color.b).toBeLessThan(original.b * .1);
  expect(suit.material.color.r).toBe(original.r);
  expect(suit.material.opacity).toBeLessThan(1);
  astronaut.draw(0, 1);
  expect(astronaut.group.visible).toBe(false);
  astronaut.draw(0, 0);
  expect(astronaut.group.visible).toBe(true);
  expect(suit.material.color.equals(original)).toBe(true);
  expect(suit.material.opacity).toBe(1);
});

test("the merged remnant captures a plunge at its enlarged horizon", () => {
  const merger = createMerger();
  merger.start(0);
  merger.advance(mergerDuration, 0, mergerDuration * orbitalRate);
  const { simulation, body, flight, advance } = setup(390, 844, merger.motion);
  for (let i = 0; i < mergerDuration * orbitalRate / simulationStep; i++) advance();
  expect(simulation.joined).toBe(1);
  body.position.set(.4, 0, 0);
  body.velocity.set(-20, 0, 0);
  advance();
  expect(flight.captured).toBe(true);
  expect(body.position.x).toBeGreaterThan(.3);
  for (let i = 0; i < 2 * orbitalRate / simulationStep; i++) advance();
  expect(flight.observe(body.position, simulation.time).fade).toBe(1);
  for (let i = 0; i < 3 * orbitalRate / simulationStep; i++) advance();
  expect(flight.respawn(simulation.time)).toBe(true);
  expect(body.position.length()).toBeCloseTo(astronautOrbit.radius);
});
