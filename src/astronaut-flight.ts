import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, MathUtils, Plane, Ray, Raycaster,
  Vector2, Vector3, type Group, type PerspectiveCamera,
} from "three";
import {
  binaryInclination, binaryTransverse, majorMass, minorMass, orbitalRate, remnantMass, simulationStep,
  type BinaryMotion, type ExternalAcceleration, type ParticleState,
} from "./dynamics";
import { primaryDisk, secondaryDisk } from "./gas";
import { projectOrbit, unprojectOrbit } from "./projection";
import { remnantScale } from "./merger";

// Durations in simulation units so pause and reset also control the fade.
const fadeDuration = 1.5 * orbitalRate;
// Blend into the slower apparent approach at the edge of the shadow.
const shadowRatio = Math.sqrt(27) / 2;
const approachSpan = shadowRatio - 1;
const returnDelay = 3 * orbitalRate;

function horizon(index: number, joined: number) {
  return index === 0 ? primaryDisk.horizon * MathUtils.lerp(1, remnantScale, joined)
    : secondaryDisk.horizon * (1 - joined);
}

export function createAstronautFlight(
  host: HTMLElement, body: ParticleState, motion: BinaryMotion,
  camera: PerspectiveCamera, system: Group, scale: Vector3,
) {
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const localRay = new Ray();
  const orbitalPlane = new Plane(new Vector3(0, -binaryTransverse, binaryInclination));
  const viewPlane = new Plane();
  const point = new Vector3();
  const orbitalPoint = new Vector3();
  const fallbackPoint = new Vector3();
  const normal = new Vector3();
  const anchor = new Vector3();
  const pull = new Vector3();
  const home = { position: body.position.clone(), velocity: body.velocity.clone() };
  const before = [new Vector3(), new Vector3()];
  const after = [new Vector3(), new Vector3()];
  const relative = new Vector3();
  const travel = new Vector3();
  const approach = new Vector3();
  const displayed = new Vector3();
  let capture: { index: number; time: number } | undefined;

  const linePositions = new BufferAttribute(new Float32Array(6), 3).setUsage(DynamicDrawUsage);
  const tether = new Line(
    new BufferGeometry().setAttribute("position", linePositions),
    new LineBasicMaterial({ color: 0xffb27c, transparent: true, opacity: .55, depthWrite: false }),
  );
  tether.frustumCulled = false;
  tether.visible = false;

  let grab: { id: number; x: number; y: number; moved: boolean } | undefined;
  let consumedPointer: number | undefined;

  const movement: ExternalAcceleration = {
    body,
    get suspended() { return !!capture; },
    addTo({ position, velocity }, acceleration) {
      if (!grab?.moved) return;
      pull.subVectors(anchor, position).multiplyScalar(324).addScaledVector(velocity, -30).clampLength(0, 480);
      acceleration.add(pull);
    },
    resolveDrift({ position, velocity }, start, time) {
      // Sweep against each moving horizon so even a fast drag cannot tunnel through.
      const joined = motion(time, before[0], before[1]);
      const next = motion(time + simulationStep, after[0], after[1]);
      let first = Infinity;
      let hit = -1;
      for (let i = 0; i < 2; i++) {
        const radius = horizon(i, joined);
        if (!radius) continue;
        const growth = horizon(i, next) - radius;
        relative.subVectors(start, before[i]);
        travel.subVectors(position, after[i]).sub(relative);
        const outside = relative.lengthSq() - radius ** 2;
        let fraction = 0;
        if (outside > 0) {
          const slope = relative.dot(travel) - radius * growth;
          const discriminant = slope ** 2 - (travel.lengthSq() - growth ** 2) * outside;
          if (discriminant < 0) continue;
          fraction = outside / (Math.sqrt(discriminant) - slope);
        }
        if (fraction < 0 || fraction > 1 || fraction >= first) continue;
        hit = i;
        first = fraction;
        approach.copy(relative).addScaledVector(travel, fraction).normalize();
      }
      if (hit === -1) return;
      capture = { index: hit, time: time + first * simulationStep };
      position.lerpVectors(start, position, first);
      velocity.setScalar(0);
      consumedPointer = grab?.id;
      grab = undefined;
    },
  };

  // Keep the throw, but blend in some orbital velocity when the astronaut
  // is already close to a hole. Nothing pulls on him after release.
  function letGo(time: number) {
    const joined = motion(time, after[0], after[1]);
    motion(time - simulationStep, before[0], before[1]);
    const masses = [MathUtils.lerp(majorMass, remnantMass, joined), minorMass * (1 - joined)];
    body.velocity.clampLength(0, 3);
    for (const [i, center] of after.entries()) {
      if (!masses[i]) continue;
      const radial = body.position.clone().sub(center);
      const distance = radial.length();
      // Aiming directly into the hole should allow a plunge.
      const radius = horizon(i, joined);
      const blend = .55 * MathUtils.smoothstep(anchor.distanceTo(center) / radius, 1, shadowRatio)
        * (1 - MathUtils.smoothstep(distance / radius, 4, 7));
      if (!blend || !distance) continue;
      const drift = center.sub(before[i]).divideScalar(simulationStep);
      const tangent = new Vector3().crossVectors(orbitalPlane.normal, radial).normalize();
      const direction = tangent.dot(body.velocity) < tangent.dot(drift) ? -1 : 1;
      body.velocity.lerp(drift.addScaledVector(tangent, direction * Math.sqrt(masses[i] / distance)), blend);
      break;
    }
  }

  function positionAt(event: PointerEvent) {
    const bounds = host.getBoundingClientRect();
    pointer.set(
      2 * (event.clientX - bounds.left) / bounds.width - 1,
      1 - 2 * (event.clientY - bounds.top) / bounds.height,
    );
    raycaster.setFromCamera(pointer, camera);
    const ray = raycaster.ray;
    localRay.origin.copy(ray.origin);
    system.worldToLocal(localRay.origin).divide(scale);
    localRay.direction.copy(ray.origin).add(ray.direction);
    system.worldToLocal(localRay.direction).divide(scale).sub(localRay.origin).normalize();

    // A view-aligned projection keeps the grab usable when the orbital plane is edge-on.
    if (!ray.intersectPlane(viewPlane, point)) return;
    orbitalPlane.projectPoint(system.worldToLocal(point).divide(scale), fallbackPoint);
    const weight = MathUtils.smoothstep(Math.abs(orbitalPlane.normal.dot(localRay.direction)), .05, .14);
    unprojectOrbit(fallbackPoint);
    if (weight === 0 || !localRay.intersectPlane(orbitalPlane, orbitalPoint)) return fallbackPoint;
    return fallbackPoint.lerp(unprojectOrbit(orbitalPoint), weight);
  }

  return {
    tether,
    get dragging() { return grab?.moved ?? false; },
    movement,
    get captured() { return !!capture; },
    respawn(time: number) {
      if (!capture || time - capture.time < fadeDuration + returnDelay) return false;
      body.position.copy(home.position);
      body.velocity.copy(home.velocity);
      capture = undefined;
      return true;
    },
    // The last light we see slows and reddens. Only the image lingers,
    // leaving the actual trajectory and the other particles untouched.
    observe(position: Vector3, time: number) {
      const joined = motion(time, after[0], after[1]);
      if (capture) {
        const progress = MathUtils.clamp((time - capture.time) / fadeDuration, 0, 1);
        const radius = horizon(capture.index, joined);
        displayed.copy(after[capture.index]).addScaledVector(approach, radius * (1 + .5 * approachSpan * (1 - progress) ** 3));
        return { position: displayed, fade: .25 + .75 * progress };
      }
      for (let i = 0; i < 2; i++) {
        const radius = horizon(i, joined);
        const distance = position.distanceTo(after[i]);
        if (!radius || distance >= shadowRatio * radius) continue;
        const depth = MathUtils.clamp((shadowRatio - distance / radius) / approachSpan, 0, 1);
        const offset = .5 * approachSpan * radius * depth ** 2;
        displayed.subVectors(position, after[i]).setLength(distance + offset).add(after[i]);
        return { position: displayed, fade: .25 * depth ** 2 };
      }
      return { position, fade: 0 };
    },
    begin(event: PointerEvent) {
      if (capture) return;
      consumedPointer = undefined;
      projectOrbit(point.copy(body.position), scale);
      system.localToWorld(point);
      camera.getWorldDirection(normal);
      viewPlane.setFromNormalAndCoplanarPoint(normal, point);
      // A lensed image can be far from the body's direct projection. Never
      // carry that apparent offset into the much smaller orbit at release.
      grab = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    },
    move(event: PointerEvent) {
      if (event.pointerId === consumedPointer) return true;
      if (grab?.id !== event.pointerId) return false;
      if (!grab.moved && Math.hypot(event.clientX - grab.x, event.clientY - grab.y) < 8) return true;
      const cursor = positionAt(event);
      if (!cursor) return true;
      anchor.copy(cursor).clampLength(0, 24);
      grab.moved = true;
      return true;
    },
    release(event: PointerEvent, time: number) {
      if (event.pointerId === consumedPointer) {
        consumedPointer = undefined;
        return true;
      }
      if (grab?.id !== event.pointerId) return false;
      const moved = grab.moved;
      if (moved && event.type === "pointerup") letGo(time);
      grab = undefined;
      return moved;
    },
    cancel() {
      grab = undefined;
      consumedPointer = undefined;
    },
    draw() {
      tether.visible = !!grab?.moved;
      if (!tether.visible) return;
      projectOrbit(point.copy(body.position), scale);
      linePositions.setXYZ(0, point.x, point.y, point.z);
      projectOrbit(point.copy(anchor), scale);
      linePositions.setXYZ(1, point.x, point.y, point.z);
      linePositions.needsUpdate = true;
    },
    reset() {
      grab = undefined;
      consumedPointer = undefined;
      capture = undefined;
    },
  };
}
