import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, LineBasicMaterial,
  Line, LineSegments, Material, MathUtils, Mesh, PerspectiveCamera, Points, PointsMaterial,
  Quaternion, Scene, Vector2, Vector3, WebGLRenderer,
} from "three";
import { cometContact, contacts, hologramColor } from "./contacts";
import { createBlackHole } from "./black-hole";
import { createOrbiterImages } from "./orbiter-images";
import { createGravityStep, createSimulation, orbitalRate, sampleOrbit, simulationStep } from "./dynamics";
import { createSatellite } from "./satellite";
import type { DiskStyle } from "./gas";
import { createComet } from "./comet";
import { createMerger } from "./merger";
import { createMergerWaves } from "./merger-waves";
import { createMergeControls } from "./merge-controls";
import { createSceneDetails } from "./scene-details";
import { astronautOrbit, createAstronaut } from "./astronaut";
import { createAstronautFlight } from "./astronaut-flight";
import { createTimeDilation } from "./time-dilation";
import { summarize, type BenchmarkResult } from "./benchmark";
import { moveLabel, type LabelPosition } from "./label-motion";
import type { createWebGpuOptics } from "./webgpu-optics";

type WebGpuOptics = Awaited<ReturnType<typeof createWebGpuOptics>>;

interface FieldOptions {
  targets: Map<string, HTMLAnchorElement>;
  flightHud: HTMLElement;
  paused: boolean;
  webgpu?: WebGpuOptics;
  onAvailability: (available: boolean) => void;
  onPlay: () => void;
}

const trailSize = 36;
const pathSize = 168;
const orbitColor = "#c98a56";

interface LabelBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface LabelPlacement {
  side: "left" | "right";
  shift: number;
}

interface LabelMotion extends LabelPlacement, LabelPosition {
  anchorX: number;
  anchorY: number;
  displayedSize: number;
}

function placeLabel(
  x: number, y: number, hitSize: number, labelWidth: number, labelHeight: number, width: number, height: number,
  labelBottom: number, placed: LabelBounds[], preferredShift: number, previous?: LabelPlacement,
) {
  const outward = x < width / 2 ? "left" : "right";
  const other = outward === "left" ? "right" : "left";
  const offsets = [preferredShift, preferredShift - 20, preferredShift + 20, preferredShift - 34, preferredShift + 34];
  let best: LabelPlacement & { score: number; bounds: LabelBounds } = { side: outward, shift: 0, score: Infinity, bounds: { left: 0, right: 0, top: 0, bottom: 0 } };

  for (const side of [outward, other] as const) {
    const left = side === "left" ? x - hitSize / 2 - 7 - labelWidth : x + hitSize / 2 + 7;
    for (const shift of offsets) {
      const centerY = y + shift;
      const bounds = { left, right: left + labelWidth, top: centerY - labelHeight / 2, bottom: centerY + labelHeight / 2 };
      const viewportOverlap = Math.max(0, 9 - left, bounds.right - width + 9, 76 - bounds.top, bounds.bottom - labelBottom);
      const dx = left + labelWidth / 2 - width / 2;
      const dy = centerY - height / 2 + dx * .12;
      const apertureDistance = Math.hypot(dx / (width * .34), dy / (height * .25));
      const contentOverlap = Math.max(0, 1 - apertureDistance);
      const collision = placed.some((label) => label.left < bounds.right + 6 && label.right > left - 6
        && label.top < bounds.bottom + 4 && label.bottom > bounds.top - 4);
      // Keep the current layout through small changes around the center or a neighboring label.
      const changeCost = previous
        ? (side === previous.side ? 0 : 32) + (shift === previous.shift ? 0 : 8)
        : (side === outward ? 0 : 3);
      const score = viewportOverlap * 9 + contentOverlap * 44 + (collision ? 36 : 0)
        + Math.abs(shift - preferredShift) * .4 + changeCost;
      if (score < best.score) best = { side, shift, score, bounds };
    }
  }

  return best;
}


export function createField(host: HTMLElement, options: FieldOptions) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.autoClear = false;
  const scene = new Scene();
  const camera = new PerspectiveCamera(41, 1, 0.1, 92);
  const system = new Group();
  const compact = host.clientWidth < 680;
  const webgpu = options.webgpu;
  const hole = webgpu ?? createBlackHole();
  if (webgpu) host.append(webgpu.canvas);
  const merger = createMerger();
  const waves = createMergerWaves();
  const simulation = createSimulation([...contacts, astronautOrbit], merger.motion);
  const astronautParticle = simulation.particles[contacts.length];
  const astronaut = createAstronaut();
  const prediction = createGravityStep(merger.motion);
  const comet = createComet(merger.motion);
  const timeDilation = createTimeDilation(simulation, simulation.particles, comet.visitor);
  host.dataset.timeDilation = "off";
  const events = new AbortController();
  const listen = { signal: events.signal };
  const controls = createMergeControls(host, events.signal, schedule, () => {
    if (!available || benchmarking || merger.started) return;
    merger.start(simulation.time);
    nextForecast = simulation.time;
    options.onPlay();
  });
  const details = createSceneDetails(host, events.signal, schedule);
  system.add(comet.group, waves.mesh, astronaut.group);
  renderer.domElement.setAttribute("aria-hidden", "true");
  webgpu?.canvas.setAttribute("aria-hidden", "true");
  scene.add(system, astronaut.light, astronaut.fill);

  const trailColors = new Float32Array(trailSize * 3);
  const trailColor = new Color(hologramColor);
  for (let index = 0; index < trailSize; index++) {
    const fade = (1 - index / trailSize) ** 2.4 * (index % 6 === 0 ? 0.9 : 0.40);
    trailColors.set([trailColor.r * fade, trailColor.g * fade, trailColor.b * fade], index * 3);
  }
  const trailMaterial = new PointsMaterial({
    vertexColors: true, size: 0.029, blending: AdditiveBlending, transparent: true, depthWrite: false,
  });
  const stepsMaterial = new LineBasicMaterial({ color: hologramColor, opacity: 0.15, transparent: true, depthWrite: false });
  hole.fadeGuide(stepsMaterial);
  const bodies = contacts.map((entry, index) => {
    const { group: satellite, scan } = createSatellite(entry);
    const orbit = new Line(
      new BufferGeometry(),
      new LineBasicMaterial({ color: orbitColor, opacity: 0.15, transparent: true, depthWrite: false }),
    );
    hole.fadeGuide(orbit.material);
    const ticks = new LineSegments(new BufferGeometry(), stepsMaterial);
    const tracePositions = new BufferAttribute(new Float32Array(trailSize * 3), 3).setUsage(DynamicDrawUsage);
    const trailGeometry = new BufferGeometry()
      .setAttribute("position", tracePositions)
      .setAttribute("color", new BufferAttribute(trailColors, 3));
    const trail = new Points(trailGeometry, trailMaterial);
    trail.frustumCulled = false;
    system.add(orbit, ticks, trail, satellite);
    return {
      entry, satellite, scan, orbit, ticks, tracePositions,
      particle: simulation.particles[index],
      path: [] as Vector3[],
      history: [] as Vector3[],
      target: options.targets.get(entry.id),
    };
  });
  const projectedContacts = [...bodies, {
    entry: cometContact, satellite: comet.nucleus, target: options.targets.get(cometContact.id),
  }];
  const labelMotion: (LabelMotion | undefined)[] = projectedContacts.map(() => undefined);
  const labels = projectedContacts.map(({ target }) => target?.querySelector<HTMLElement>(".target-label"));
  const labelSizes = new Map<Element, { width: number; height: number }>();
  const labelObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const label = entry.target as HTMLElement;
      const box = entry.borderBoxSize?.[0] ?? { inlineSize: label.offsetWidth, blockSize: label.offsetHeight };
      if (box.inlineSize && box.blockSize) {
        labelSizes.set(entry.target, { width: box.inlineSize, height: box.blockSize });
      }
    }
    schedule();
  });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const orbiters = "setOrbiters" in hole ? createOrbiterImages(scene, [
    ...bodies.map(({ satellite, entry }) => ({ object: satellite, radius: entry.size * 1.3, additive: true })),
    { object: comet.nucleus, radius: cometContact.size * .64, additive: false },
    { object: astronaut.group, radius: 1.4 * astronaut.group.scale.x, additive: false },
  ], comet.dust, [astronaut.light, astronaut.fill], schedule) : undefined;
  if (orbiters && "setOrbiters" in hole) hole.setOrbiters(orbiters);
  host.dataset.orbiterLensing = orbiters ? "lensed" : "direct";
  host.append(renderer.domElement);

  const dragAxis = new Vector3();
  const dragRotation = new Quaternion();
  const projected = new Vector3();
  const cameraPoint = new Vector3();
  const point = new Vector3();
  const displayScale = new Vector3(1, 1, 1);
  const flight = createAstronautFlight(host, astronautParticle, merger.motion, camera, system, displayScale);
  system.add(flight.tether);
  const major = new Vector3();
  const minor = new Vector3();
  const pointers = new Map<number, { x: number; y: number; type: string }>();
  let zoom = 1;
  let remaining = 0;
  let nextForecast = 0;
  let nextTrailPoint = 0;
  let nextGasImage = 0;
  let averageMs = 16.7;
  let beautyScale = 1;
  let slowFrames = 0;
  let fastFrames = 0;
  let previousFrame: number | null = null;
  let raf = 0;
  let paused = options.paused;
  let benchmarking = false;
  let diskStyle: DiskStyle = hole.gas.profile.tidal ? "tidal" : "classic";
  host.dataset.diskStyle = diskStyle;
  let skyStyle: "crisp" | "classic" = "crisp";
  host.dataset.skyStyle = skyStyle;
  let available = true;
  let narrow = 0;
  let width = 0;
  let height = 0;
  let labelBottom = 0;
  let highlighted: string | null = null;

  function measureHud() {
    labelBottom = options.flightHud.hidden ? height - 47 : options.flightHud.offsetTop - 4;
    schedule();
  }

  function resize() {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    measureHud();
    labelMotion.fill(undefined);

    const aspect = width / height;
    narrow = MathUtils.clamp((1.26 - aspect) / 0.8, 0, 1);
    const worldWidth = Math.max(MathUtils.lerp(21.5, 16.4, narrow), aspect * 11.8);
    displayScale.set(MathUtils.lerp(1, .68, narrow), MathUtils.lerp(.74, 1.14, narrow), 1);
    camera.aspect = aspect;
    camera.position.z = worldWidth / (2 * aspect * Math.tan(MathUtils.degToRad(camera.fov / 2)));
    camera.zoom = zoom;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.45 : 1.5));
    renderer.setSize(width, height, false);

    updateGuides();
    schedule();
  }

  function updateGuides() {
    for (const body of bodies) {
      const displayPath = body.path.map((position) => position.clone().multiply(displayScale));
      body.orbit.geometry.setFromPoints(displayPath);
      body.orbit.geometry.computeBoundingSphere();
      const tickVertices: Vector3[] = [];
      for (let index = 9; index < displayPath.length; index += 13) {
        const origin = displayPath[index];
        tickVertices.push(origin, origin.clone().multiplyScalar(index % 3 === 0 ? 1.016 : 1.009));
      }
      body.ticks.geometry.setFromPoints(tickVertices);
      body.ticks.geometry.computeBoundingSphere();
    }
  }

  function refreshPrediction() {
    for (const body of bodies) {
      body.path = sampleOrbit(body.particle, simulation.time, body.entry.radius, pathSize, false, prediction);
    }
    updateGuides();
    nextForecast = simulation.time + 5;
  }

  function seedTrails() {
    for (const body of bodies) {
      body.history = sampleOrbit(body.particle, simulation.time, body.entry.radius, trailSize, true, prediction);
    }
    nextTrailPoint = simulation.time + .19;
  }

  function updateResolution(dt: number) {
    if (dt <= 0 || dt > 300 || pointers.size) return;
    averageMs = MathUtils.lerp(averageMs, dt, .08);
    slowFrames = averageMs > 38 ? slowFrames + 1 : 0;
    fastFrames = averageMs < 21 ? fastFrames + 1 : 0;
    if (slowFrames >= 12) {
      beautyScale = Math.max(.56, beautyScale - .13);
      slowFrames = 0;
    }
    if (fastFrames >= 42) {
      beautyScale = Math.min(1, beautyScale + .10);
      fastFrames = 0;
    }
  }

  function positionTargets(elapsed: number) {
    const placed: LabelBounds[] = [];
    const fraction = reducedMotion.matches ? 1 : -Math.expm1(-Math.min(elapsed, 35) / 55);
    let settling = false;

    for (const [index, { target, satellite, entry }] of projectedContacts.entries()) {
      if (!target) continue;
      const image = orbiters?.enabled ? orbiters.images[index] : undefined;
      if (image === null) {
        target.hidden = true;
        labelMotion[index] = undefined;
        continue;
      }
      if (!image) {
        satellite.getWorldPosition(projected);
        cameraPoint.copy(projected).applyMatrix4(camera.matrixWorldInverse);
        projected.project(camera);
      }
      const x = (1 + (image?.x ?? projected.x)) * .5 * width;
      const y = (1 - (image?.y ?? projected.y)) * .5 * height;
      target.hidden = x < 13 || x > width - 13 || y < 44 || y > height - 34;
      if (target.hidden) {
        labelMotion[index] = undefined;
        continue;
      }

      const previous = labelMotion[index];
      const visibleSize = image ? Math.min(66, image.diameter * height)
        : entry.size * 1.25 * height * camera.projectionMatrix.elements[5] / -cameraPoint.z;
      const displayedSize = previous && Math.abs(previous.displayedSize - visibleSize) >= .25
        ? MathUtils.lerp(previous.displayedSize, visibleSize, fraction) : visibleSize;
      const hitSize = Math.max(46, displayedSize + 7);
      const element = labels[index];
      const size = element ? labelSizes.get(element) : undefined;
      const labelWidth = size?.width ?? entry.name.length * (width <= 680 ? 7.1 : 7.8) + 29;
      const labelHeight = size?.height ?? 28;
      const halfWidth = labelWidth / 2;
      const halfHeight = labelHeight / 2;
      const minX = 9 + halfWidth;
      const maxX = Math.max(minX, width - 9 - halfWidth);
      const minY = 76 + halfHeight;
      const maxY = Math.max(minY, labelBottom - halfHeight);
      const label = placeLabel(x, y, hitSize, labelWidth, labelHeight, width, height, labelBottom, placed,
        entry.id === cometContact.id ? -24 : 0, previous);
      const aimX = MathUtils.clamp(label.bounds.left + halfWidth, minX, maxX);
      const aimY = MathUtils.clamp(y + label.shift, minY, maxY);
      const jumped = previous && Math.hypot(x - previous.anchorX, y - previous.anchorY) > 96;
      const motion: LabelMotion = !previous || reducedMotion.matches || jumped
        ? { x: aimX, y: aimY, vx: 0, vy: 0, anchorX: x, anchorY: y, displayedSize, side: label.side, shift: label.shift }
        : previous;
      moveLabel(motion, aimX, aimY, elapsed);

      // Bound the tether during a fast pan, including when the label changes sides.
      const edgeX = MathUtils.clamp(x - motion.x, -halfWidth, halfWidth);
      const edgeY = MathUtils.clamp(y - motion.y, -halfHeight, halfHeight);
      const gapX = x - motion.x - edgeX;
      const gapY = y - motion.y - edgeY;
      const gap = Math.hypot(gapX, gapY);
      const aimGap = Math.hypot(Math.max(0, Math.abs(x - aimX) - halfWidth), Math.max(0, Math.abs(y - aimY) - halfHeight));
      if (gap > aimGap + 30) {
        const correction = 1 - (aimGap + 30) / gap;
        motion.x += gapX * correction;
        motion.y += gapY * correction;
      }
      const displayX = MathUtils.clamp(motion.x, minX, maxX);
      const displayY = MathUtils.clamp(motion.y, minY, maxY);
      if (motion.x !== displayX) motion.vx = 0;
      if (motion.y !== displayY) motion.vy = 0;
      motion.x = displayX;
      motion.y = displayY;
      motion.anchorX = x;
      motion.anchorY = y;
      motion.displayedSize = displayedSize;
      motion.side = label.side;
      motion.shift = label.shift;
      labelMotion[index] = motion;

      const bounds = {
        left: displayX - halfWidth, right: displayX + halfWidth,
        top: displayY - halfHeight, bottom: displayY + halfHeight,
      };
      placed.push(bounds);
      const leaderX = MathUtils.clamp(x, bounds.left, bounds.right) - x;
      const leaderY = MathUtils.clamp(y, bounds.top, bounds.bottom) - y;
      const leaderDistance = Math.hypot(leaderX, leaderY);
      const locatorInset = Math.max(0, (hitSize - displayedSize - 8) / 2);
      const markerRadius = hitSize / 2 - locatorInset;
      const direction = Math.max(Math.abs(leaderX), Math.abs(leaderY));
      const leaderInset = direction ? markerRadius * leaderDistance / direction : 0;
      settling ||= displayX !== aimX || displayY !== aimY || displayedSize !== visibleSize;

      target.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      target.style.setProperty("--target-size", `${hitSize.toFixed(1)}px`);
      target.style.setProperty("--locator-inset", `${locatorInset.toFixed(1)}px`);
      target.style.setProperty("--label-x", `${(displayX - x).toFixed(2)}px`);
      target.style.setProperty("--label-y", `${(displayY - y).toFixed(2)}px`);
      target.style.setProperty("--leader-length", `${Math.max(0, leaderDistance - leaderInset).toFixed(2)}px`);
      target.style.setProperty("--leader-inset", `${leaderInset.toFixed(2)}px`);
      target.style.setProperty("--leader-angle", `${Math.atan2(leaderY, leaderX)}rad`);
    }
    return settling;
  }

  function renderFrame(now: number, benchmarkDrag?: boolean) {
    raf = 0;
    const elapsed = previousFrame === null ? 0 : now - previousFrame;
    previousFrame = now;
    if (!paused || benchmarking) {
      if (!benchmarking) updateResolution(elapsed);
      remaining += Math.min(elapsed / 1000, .085) * orbitalRate;
      const steps = Math.floor(remaining / simulationStep);
      if (merger.started) {
        merger.advance(elapsed / 1000, simulation.time, (simulation.tick + steps) * simulationStep);
      }
      for (let step = 0; step < steps; step++) {
        hole.gas.step(simulation.tick, merger.started ? merger.gasMotion : undefined);
        const messengerRelaunched = comet.step(simulation.tick);
        simulation.step(flight.movement);
        timeDilation.step(messengerRelaunched);
      }
      remaining -= steps * simulationStep;
    }
    if (!benchmarking) controls.advance(now);
    const time = simulation.time;
    if (time >= nextGasImage) {
      hole.gas.publish();
      nextGasImage = time + .027;
    }
    if (time >= nextForecast) refreshPrediction();
    if (time >= nextTrailPoint) {
      for (const body of bodies) {
        body.history.pop();
        body.history.unshift(body.particle.position.clone());
      }
      nextTrailPoint = time + .19;
    }

    for (const [index, body] of bodies.entries()) {
      const pose = timeDilation.orbiter(index);
      body.satellite.position.copy(pose.position).multiply(displayScale);
      body.satellite.rotation.y = pose.time * (0.14 + index * 0.029);
      body.satellite.rotation.z = Math.sin(pose.time * 0.34 + index) * 0.10;
      const locked = highlighted === body.entry.id;
      body.scan(pose.time, locked);
      body.orbit.material.opacity = locked ? 0.55 : 0.15;
      for (const [trailIndex, position] of body.history.entries()) {
        point.copy(position).multiply(displayScale);
        body.tracePositions.setXYZ(trailIndex, point.x, point.y, point.z);
      }
      body.tracePositions.needsUpdate = true;
    }

    const mergerOptics = merger.started ? merger.optics() : undefined;
    const age = merger.started ? merger.age : undefined;
    major.copy(simulation.major).multiply(displayScale);
    minor.copy(simulation.minor).multiply(displayScale);
    waves.draw(age ?? 0, merger.phase, displayScale, mergerOptics?.primaryScale ?? 1);
    comet.draw(displayScale, height * renderer.getPixelRatio(), timeDilation.messenger());
    const astronautPose = timeDilation.orbiter(contacts.length, flight.dragging);
    astronaut.group.position.copy(astronautPose.position).multiply(displayScale);
    astronaut.draw(astronautPose.time);
    flight.draw();
    system.updateMatrixWorld(true);
    orbiters?.readCoverage();
    renderer.clear();
    hole.render(
      renderer, camera, system, major, minor, time + (age ?? 0),
      benchmarkDrag ?? (pointers.size > 0 && !controls.holding), compact, paused || benchmarking ? 1 : beautyScale, mergerOptics,
    );
    renderer.render(scene, camera);
    const labelsSettling = positionTargets(elapsed);
    controls.draw(age);
    details.draw(hole.view, astronaut.group, camera, width, height,
      orbiters?.enabled ? orbiters.images[projectedContacts.length] : undefined);
    if (!paused || controls.holding || labelsSettling) schedule();
  }

  function schedule() {
    if (!raf && available && !benchmarking && !document.hidden) raf = requestAnimationFrame(renderFrame);
  }

  function suspend() {
    controls.cancel();
    details.dismiss();
    flight.cancel();
    cancelAnimationFrame(raf);
    raf = 0;
    previousFrame = null;
  }

  function setPaused(next: boolean) {
    if (next === paused) return;
    paused = next;
    if (paused) controls.cancel();
    previousFrame = null;
    schedule();
  }

  function updateZoom(next: number) {
    const clamped = MathUtils.clamp(next, .62, 2);
    if (clamped === zoom) return;
    camera.zoom = zoom = clamped;
    camera.updateProjectionMatrix();
    schedule();
  }

  function setDiskStyle(next: DiskStyle) {
    if (next === diskStyle || benchmarking || !available) return diskStyle;
    hole.setDiskStyle(next, simulation.tick);
    diskStyle = next;
    host.dataset.diskStyle = next;
    if (!merger.started) previousFrame = null;
    nextGasImage = simulation.time;
    schedule();
    return diskStyle;
  }

  function setSkyStyle(next: "crisp" | "classic") {
    if (next === skyStyle || benchmarking || !available) return skyStyle;
    hole.setClassicSky(next === "classic");
    skyStyle = next;
    host.dataset.skyStyle = next;
    schedule();
    return skyStyle;
  }

  function setOrbiterLensing(next: "lensed" | "direct") {
    if (orbiters && available && !benchmarking && (next === "lensed") !== orbiters.enabled) {
      orbiters.setEnabled(next === "lensed");
      labelMotion.fill(undefined);
      host.dataset.orbiterLensing = next;
      schedule();
    }
    return orbiters?.enabled ? "lensed" : "direct";
  }

  function setJetIntensity(intensity: number) {
    hole.setJetIntensity(intensity);
    schedule();
  }

  function setTimeDilation(next: "off" | "on") {
    if (available && !benchmarking) timeDilation.enabled = next === "on";
    return host.dataset.timeDilation = timeDilation.enabled ? "on" : "off";
  }

  function reset() {
    system.quaternion.identity();
    controls.cancel();
    details.dismiss();
    flight.reset();
    merger.reset();
    simulation.reset();
    hole.gas.reset();
    comet.reset();
    timeDilation.reset();
    orbiters?.clearCoverage();
    labelMotion.fill(undefined);
    hole.invalidate();
    nextGasImage = 0;
    remaining = 0;
    refreshPrediction();
    seedTrails();
    zoom = 1;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    schedule();
  }

  function highlight(id: string | null) {
    highlighted = id;
    orbiters?.invalidate();
    schedule();
  }

  async function benchmark(): Promise<BenchmarkResult> {
    if (benchmarking) throw new Error("A benchmark is already running.");
    const gl = renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const drawingBuffer = renderer.getDrawingBufferSize(new Vector2());
    const adapter = webgpu
      ? [webgpu.adapter.vendor, webgpu.adapter.architecture, webgpu.adapter.description].filter(Boolean).join(" ") || "WebGPU adapter"
      : debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "WebGL renderer";
    const software = webgpu?.adapter.isFallbackAdapter ? " (software)" : "";
    const gasLayout = hole.gas.layout;
    const samples = 48;
    const warmup = 12;
    const yaw = new Vector3(0, 1, 0);
    const pitch = new Vector3(1, 0, 0);
    const yawRotation = new Quaternion();
    const pitchRotation = new Quaternion();

    async function repeat(dragging: boolean) {
      const timings: number[] = [];
      reset();
      previousFrame = 0;
      for (let index = 0; index < warmup + samples; index++) {
        await new Promise<number>(requestAnimationFrame);
        if (events.signal.aborted || !available) throw new Error("Renderer stopped during the benchmark.");
        if (renderer.domElement.width !== drawingBuffer.x || renderer.domElement.height !== drawingBuffer.y) {
          throw new Error("Viewport changed during the benchmark. Run it again at a fixed size.");
        }
        if (dragging) {
          const phase = index * .045;
          yawRotation.setFromAxisAngle(yaw, Math.sin(phase) * .76);
          pitchRotation.setFromAxisAngle(pitch, Math.cos(phase) * .27);
          system.quaternion.copy(yawRotation).premultiply(pitchRotation);
        }
        const start = performance.now();
        renderFrame((index + 1) * (1000 / 60), dragging);
        gl.finish();
        if (webgpu) await webgpu.finish();
        if (index >= warmup) timings.push(performance.now() - start);
      }
      return summarize(timings);
    }

    benchmarking = true;
    suspend();
    try {
      const steady = await repeat(false);
      const drag = await repeat(true);
      return {
        backend: webgpu?.kind ?? "webgl",
        adapter: adapter + software,
        width: drawingBuffer.x,
        height: drawingBuffer.y,
        tracers: gasLayout.particlesPerDisk * 2,
        gasGrid: [gasLayout.angularCells, gasLayout.radialCells],
        dragLensSize: webgpu?.dragLensSize ?? 222,
        samples,
        steady,
        drag,
      };
    } finally {
      benchmarking = false;
      previousFrame = null;
      if (!events.signal.aborted) reset();
    }
  }


  host.addEventListener("pointerdown", (event) => {
    if (!available || benchmarking || pointers.size >= 2 || event.button !== 0) return;
    const [first] = pointers.values();
    if (first && (first.type !== "touch" || event.pointerType !== "touch")) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
    host.setPointerCapture(event.pointerId);
    if (first) {
      controls.cancel();
      details.dismiss();
      flight.cancel();
    } else {
      controls.press(event);
      details.press(event);
      if (details.isAstronaut(event.target)) flight.begin(event);
    }
  }, listen);

  host.addEventListener("pointermove", (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer || !available || benchmarking) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    const [first, second] = pointers.values();
    const distance = Math.hypot(dx, dy);
    const wasDragging = flight.dragging;
    if (!second && flight.move(event)) {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!wasDragging && flight.dragging) {
        details.dismiss();
        options.onPlay();
      }
      schedule();
      return;
    }
    if (!second && (controls.suppressDrag(event, distance) || details.suppressDrag(event, distance))) return;
    const initialDistance = first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (first && second) {
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (initialDistance > 1 && distance > 1) updateZoom(zoom * distance / initialDistance);
      return;
    }
    if (distance === 0) return;

    // Accumulate each drag in view coordinates so it stays responsive past either pole.
    dragAxis.set(dy / distance, dx / distance, 0);
    dragRotation.setFromAxisAngle(dragAxis, distance * 0.004);
    system.quaternion.premultiply(dragRotation).normalize();
    schedule();
  }, listen);

  function finishPointer(event: PointerEvent) {
    controls.release(event);
    if (flight.release(event)) {
      details.dismiss();
    } else {
      details.release(event);
    }
    if (pointers.delete(event.pointerId)) schedule();
  }
  host.addEventListener("pointerup", finishPointer, listen);
  host.addEventListener("pointercancel", finishPointer, listen);
  host.addEventListener("lostpointercapture", finishPointer, listen);
  window.addEventListener("blur", () => {
    flight.cancel();
    schedule();
  }, listen);

  host.addEventListener("wheel", (event) => {
    if (!available || benchmarking || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const distance = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    updateZoom(zoom * Math.exp(-distance * 0.001));
  }, { ...listen, passive: false });

  renderer.domElement.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    available = false;
    suspend();
    orbiters?.clearCoverage();
    options.onAvailability(false);
  }, listen);

  renderer.domElement.addEventListener("webglcontextrestored", () => {
    available = true;
    options.onAvailability(true);
    hole.invalidate();
    resize();
  }, listen);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
    else schedule();
  }, listen);

  refreshPrediction();
  seedTrails();
  webgpu?.device.lost.then(({ reason, message }) => {
    if (reason === "destroyed" || events.signal.aborted) return;
    available = false;
    suspend();
    options.onAvailability(false);
    console.warn("The experimental WebGPU renderer stopped. Reload with ?renderer=webgl.", message);
  });
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const hudObserver = new ResizeObserver(measureHud);
  hudObserver.observe(options.flightHud);
  for (const label of labels) if (label) labelObserver.observe(label);
  resize();

  function dispose() {
    suspend();
    events.abort();
    controls.dispose();
    details.dispose();
    waves.dispose();
    orbiters?.dispose();
    observer.disconnect();
    hudObserver.disconnect();
    labelObserver.disconnect();
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    scene.traverse((object) => {
      if (object instanceof Mesh || object instanceof Points || object instanceof Line) {
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) materials.add(material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    hole.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  return { setPaused, setDiskStyle, setSkyStyle, setOrbiterLensing, setJetIntensity, setTimeDilation, reset, highlight, dispose, benchmark };
}
