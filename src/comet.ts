import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, IcosahedronGeometry,
  Mesh, MeshStandardMaterial, PlaneGeometry, Points, ShaderMaterial, Vector3,
} from "three";
import { binaryAt, binaryPeriod, createGravityStep, majorMass, remnantMass, simulationStep } from "./dynamics";
import { primaryDisk, secondaryDisk } from "./gas";
import { displayFactor, projectOrbit } from "./projection";
import { cometContact } from "./contacts";

const cometLifetime = 2.1;

function cloud(capacity: number, color: number) {
  const tracers = Array.from({ length: capacity }, () => ({
    position: new Vector3(), velocity: new Vector3(), age: Infinity, light: 0, size: 0,
  }));
  const positions = new BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage);
  const emission = new BufferAttribute(new Float32Array(capacity * 2), 2).setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry().setAttribute("position", positions).setAttribute("emission", emission);
  const material = new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uHeight: { value: 1 } },
    transparent: true, blending: AdditiveBlending, depthWrite: false,
    vertexShader: `
      attribute vec2 emission;
      uniform float uHeight;
      varying float vLight;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(emission.y * uHeight * projectionMatrix[1][1] / max(1., -view.z), 1.4, 26.);
        vLight = emission.x;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vLight;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r = dot(p, p);
        float feather = (1. - smoothstep(.24, 1., r)) * exp(-r * 3.8);
        gl_FragColor = vec4(uColor, feather * vLight);
        #include <colorspace_fragment>
      }
    `,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  let index = 0;
  return {
    points, tracers,
    clear() {
      index = 0;
      for (const tracer of tracers) tracer.age = Infinity;
    },
    emit() {
      const tracer = tracers[index];
      index = (index + 1) % capacity;
      tracer.age = 0;
      return tracer;
    },
    draw(scale: Vector3, height: number, lifetime: number) {
      let count = 0;
      for (const tracer of tracers) {
        if (tracer.age >= lifetime) continue;
        const { x, y, z } = tracer.position;
        const age = tracer.age / lifetime;
        const factor = displayFactor(tracer.position.length());
        positions.setXYZ(count, x * scale.x * factor, y * scale.y * factor, z * scale.z * factor);
        const fade = Math.min(1, age * 16) * (1 - age) ** 1.45;
        emission.setXY(count, tracer.light * fade, tracer.size * (1 + age * .85));
        count++;
      }
      geometry.setDrawRange(0, count);
      positions.needsUpdate = true;
      emission.needsUpdate = true;
      material.uniforms.uHeight.value = height;
    },
  };
}

export function createComet(motion = binaryAt) {
  const group = new Group();
  const comet = new Group();
  const nucleus = new Mesh(new IcosahedronGeometry(.37, 1),
    new MeshStandardMaterial({ color: 0xe7fbff, flatShading: true, emissive: 0x406990 }));
  nucleus.scale.set(1.15, .83, .91);
  // The coma faces the observer in both the direct view and the lens atlas.
  const coma = new Mesh(new PlaneGeometry(3.2, 3.2), new ShaderMaterial({
    transparent: true, blending: AdditiveBlending, depthWrite: false,
    vertexShader: `
      varying vec2 vOffset;
      void main() {
        vec4 center = modelViewMatrix[3];
        center.xy += position.xy * length(modelViewMatrix[0].xyz);
        gl_Position = projectionMatrix * center;
        vOffset = uv * 2. - 1.;
      }
    `,
    fragmentShader: `
      varying vec2 vOffset;
      void main() {
        float r = length(vOffset);
        float glint = exp(-52. * abs(vOffset.x + .26 * vOffset.y))
          + exp(-52. * abs(vOffset.y - .26 * vOffset.x));
        float haze = (exp(-4.2 * r) + .36 * glint) * (1. - smoothstep(.18, .99, r));
        gl_FragColor = vec4(.32, .67, 1., haze);
        #include <colorspace_fragment>
      }
    `,
  }));
  comet.add(nucleus, coma);
  comet.scale.setScalar(cometContact.size);
  const dust = cloud(1536, 0x85caff);
  group.add(comet, dust.points);

  const gravity = createGravityStep(motion);
  const visitor = { position: new Vector3(), velocity: new Vector3() };
  const centres = [new Vector3(), new Vector3()] as const;
  const offset = new Vector3();
  const radial = new Vector3();
  let cycle = 0;
  let seed = 0;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function launch() {
    visitor.position.set(13, 1.2, 1.8);
    visitor.velocity.set(-2.15, -.14, -.10);
  }

  function emitDust(joined: number) {
    const fromPrimary = Math.max(.000001, visitor.position.distanceToSquared(centres[0]));
    const fromSecondary = Math.max(.000001, visitor.position.distanceToSquared(centres[1]));
    const exposure = Math.min(1, .24 / fromPrimary * (majorMass + (remnantMass - majorMass) * joined) + .24 / fromSecondary * secondaryDisk.mass * (1 - joined));
    if (random() > Math.min(1, .25 + exposure * 6)) return;
    for (let index = 0; index < 6; index++) {
      const tracer = dust.emit();
      // Parcels retain the launch velocity of the nucleus plus their own ejection.
      radial.copy(visitor.position).normalize();
      offset.set(random() - .5, random() - .5, random() - .5);
      tracer.position.copy(visitor.position).addScaledVector(offset, .13);
      tracer.velocity.copy(visitor.velocity).addScaledVector(radial, .67 + random() * 1.13)
        .addScaledVector(offset, .16 + random() * .35);
      const diffuse = random() < .24;
      tracer.light = diffuse ? .028 + .037 * random() : .12 + .15 * random() + .07 * exposure;
      tracer.size = diffuse ? .09 + .065 * random() : .023 + .023 * random();
    }
  }

  function swallowed(position: Vector3, joined: number) {
    const primaryRadius = primaryDisk.horizon * (1 + (remnantMass / majorMass - 1) * joined);
    const secondaryRadius = secondaryDisk.horizon * (1 - joined);
    return position.distanceToSquared(centres[0]) <= primaryRadius ** 2
      || position.distanceToSquared(centres[1]) <= secondaryRadius ** 2;
  }

  function reset() {
    cycle = 0;
    seed = 88031;
    dust.clear();
    launch();
  }

  reset();
  return {
    group, nucleus: comet, dust: dust.points, visitor,
    reset,
    step(tick: number) {
      const time = tick * simulationStep;
      const nextCycle = Math.floor(time / binaryPeriod);
      const relaunched = nextCycle !== cycle;
      if (relaunched) {
        cycle = nextCycle;
        launch();
      }
      gravity.prepare(time, simulationStep);
      emitDust(motion(time, centres[0], centres[1]));
      gravity.advance(visitor);
      const joined = motion(time + simulationStep, centres[0], centres[1]);
      for (const tracer of dust.tracers) {
        if (tracer.age >= cometLifetime) continue;
        gravity.advance(tracer);
        tracer.age += simulationStep;
        if (swallowed(tracer.position, joined)) tracer.age = Infinity;
      }
      return relaunched;
    },
    draw(scale: Vector3, height: number, { position, time }: { position: Vector3; time: number }) {
      projectOrbit(comet.position.copy(position), scale);
      comet.rotation.set(time * .74, time * .43, time * .56);
      dust.draw(scale, height, cometLifetime);
    },
  };
}
