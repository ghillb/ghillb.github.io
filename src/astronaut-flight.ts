import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, MathUtils, Plane, Ray, Raycaster,
  Vector2, Vector3, type Group, type PerspectiveCamera,
} from "three";
import {
  binaryInclination, binaryTransverse, simulationStep, type BinaryMotion, type ExternalAcceleration, type ParticleState,
} from "./dynamics";
import { primaryDisk, secondaryDisk } from "./gas";
import { remnantScale } from "./merger";

function createHorizonDeflection(motion: BinaryMotion) {
  const before = [new Vector3(), new Vector3()];
  const after = [new Vector3(), new Vector3()];
  const relative = new Vector3();
  const travel = new Vector3();
  const normal = new Vector3();
  const centerVelocity = new Vector3();

  return function deflect({ position, velocity }: ParticleState, start: Vector3, time: number) {
    motion(time, before[0], before[1]);
    const joined = motion(time + simulationStep, after[0], after[1]);
    const radii = [
      primaryDisk.horizon * MathUtils.lerp(1, remnantScale, joined),
      secondaryDisk.horizon * (1 - joined),
    ];

    let hit = -1;
    let first = Infinity;
    let clearance = 0;
    for (const [index, radius] of radii.entries()) {
      if (radius <= 0) continue;
      // Let the astronaut skim the rendered shadow without crossing into the hole.
      const boundary = Math.sqrt(27) * radius / 2 + .08;
      relative.subVectors(start, before[index]);
      travel.subVectors(position, after[index]).sub(relative);
      const outside = relative.lengthSq() - boundary ** 2;
      let fraction = 0;
      if (outside > 0) {
        const length = travel.lengthSq();
        const inward = relative.dot(travel);
        const discriminant = inward ** 2 - length * outside;
        if (length === 0 || inward >= 0 || discriminant < 0) continue;
        fraction = (-inward - Math.sqrt(discriminant)) / length;
      }
      if (fraction > 1 || fraction >= first) continue;
      first = fraction;
      hit = index;
      clearance = boundary;
      normal.copy(relative).addScaledVector(travel, fraction).normalize();
      if (normal.lengthSq() === 0) normal.set(1, 0, 0);
    }

    if (hit === -1) return;
    position.copy(after[hit]).addScaledVector(normal, clearance + .002);
    centerVelocity.subVectors(after[hit], before[hit]).divideScalar(simulationStep);
    const inwardSpeed = velocity.dot(normal) - centerVelocity.dot(normal);
    if (inwardSpeed < 0) velocity.addScaledVector(normal, -1.45 * inwardSpeed);
  };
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
  const offset = new Vector3();
  const anchor = new Vector3();
  const pull = new Vector3();
  const deflect = createHorizonDeflection(motion);
  const linePositions = new BufferAttribute(new Float32Array(6), 3).setUsage(DynamicDrawUsage);
  const tether = new Line(
    new BufferGeometry().setAttribute("position", linePositions),
    new LineBasicMaterial({ color: 0xffb27c, transparent: true, opacity: .55, depthWrite: false }),
  );
  tether.frustumCulled = false;
  tether.visible = false;

  let grab: { id: number; x: number; y: number; moved: boolean } | undefined;
  let displaced = false;

  const movement: ExternalAcceleration = {
    body,
    addTo({ position, velocity }, acceleration) {
      if (!grab?.moved) return;
      pull.subVectors(anchor, position).multiplyScalar(105).addScaledVector(velocity, -13).clampLength(0, 160);
      acceleration.add(pull);
    },
    resolveDrift: deflect,
  };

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
    const weight = MathUtils.smoothstep(Math.abs(orbitalPlane.normal.dot(localRay.direction)), .08, .20);
    if (weight === 0 || !localRay.intersectPlane(orbitalPlane, orbitalPoint)) return fallbackPoint;
    return fallbackPoint.lerp(orbitalPoint.clampLength(0, 24), weight);
  }

  return {
    tether,
    get dragging() { return grab?.moved ?? false; },
    get movement() { return displaced ? movement : undefined; },
    begin(event: PointerEvent) {
      point.copy(body.position).multiply(scale);
      system.localToWorld(point);
      camera.getWorldDirection(normal);
      viewPlane.setFromNormalAndCoplanarPoint(normal, point);
      const cursor = positionAt(event);
      if (!cursor) return;
      offset.subVectors(body.position, cursor);
      grab = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    },
    move(event: PointerEvent) {
      if (grab?.id !== event.pointerId) return false;
      if (!grab.moved && Math.hypot(event.clientX - grab.x, event.clientY - grab.y) < 8) return true;
      const cursor = positionAt(event);
      if (!cursor) return true;
      anchor.copy(cursor).add(offset).clampLength(0, 24);
      grab.moved = displaced = true;
      return true;
    },
    release(event: PointerEvent) {
      if (grab?.id !== event.pointerId) return false;
      const moved = grab.moved;
      grab = undefined;
      return moved;
    },
    cancel() {
      grab = undefined;
    },
    draw() {
      tether.visible = !!grab?.moved;
      if (!tether.visible) return;
      point.copy(body.position).multiply(scale);
      linePositions.setXYZ(0, point.x, point.y, point.z);
      point.copy(anchor).multiply(scale);
      linePositions.setXYZ(1, point.x, point.y, point.z);
      linePositions.needsUpdate = true;
    },
    reset() {
      grab = undefined;
      displaced = false;
    },
  };
}
