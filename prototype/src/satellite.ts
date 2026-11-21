import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry,
  DoubleSide, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, Points, RingGeometry,
  ShaderMaterial, SphereGeometry, Vector3,
} from "three";
import type { OrbitEntry } from "./archive";

interface HologramSignal {
  uScan: { value: number };
  uLock: { value: number };
}

const vertex = `
  varying vec3 p;
  varying vec3 n;
  void main() {
    p = position;
    n = normalMatrix * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const ink = `
  varying vec3 p;
  varying vec3 n;
  uniform float uScan;
  uniform float uLock;
  const vec3 amber = vec3(1., .28, .036);
  const vec3 ivory = vec3(1., .76, .43);
  float stroke(float distanceToLine) {
    float width = max(.001, fwidth(distanceToLine));
    return 1. - smoothstep(.22 * width, 1.35 * width, abs(distanceToLine));
  }
  float grid(float phase) {
    return stroke(fract(phase + .5) - .5);
  }
  float scan(float height) {
    return 1. - smoothstep(.015, .17, abs(height - uScan));
  }
`;

function bodyMaterial(shape: OrbitEntry["shape"], signal: HologramSignal) {
  return new ShaderMaterial({
    uniforms: { ...signal },
    defines: { [shape.toUpperCase()]: 1 },
    vertexShader: vertex,
    fragmentShader: `
      ${ink}
      float crater(vec3 dir, vec3 center, float radius) {
        return stroke(length(dir - normalize(center)) - radius);
      }
      void main() {
        vec3 dir = normalize(p);
        vec3 normalView = normalize(n);
        float rim = pow(1. - max(0., normalView.z), 2.25);
        float illumination = .38 + .62 * max(0., dot(normalView, normalize(vec3(-.65,.62,.5))));
        float lat = asin(clamp(dir.y,-1.,1.));
        float lon = atan(dir.z,dir.x);
        float line;
        #ifdef PLANET
          line = max(grid(lat * 2.85), .78 * grid(lon * 1.91));
          line = max(line, stroke(dir.y) * 1.12);
        #elif defined(RINGED)
          line = grid(lat * 3.8 + .16 * sin(lon * 3.)) * .72;
        #elif defined(MOON)
          line = max(crater(dir,vec3(-.32,.26,1.),.35), crater(dir,vec3(.59,-.28,.7),.28));
          line = max(line, crater(dir,vec3(.28,.71,.7),.18));
          line = max(line, crater(dir,vec3(-.8,-.53,.45),.21));
          line = max(line, crater(dir,vec3(.2,-.13,-1.),.38));
          line = max(line, crater(dir,vec3(-.75,.52,-.5),.26));
          line = max(line,.20 * grid(lat * 3.5 + .18 * sin(lon * 4.)));
        #else
          line = .49 * grid(p.y * 3.8 + p.z * .7 + .28 * sin(p.x * 3.));
        #endif
        vec3 color = amber * (.017 + illumination * .07 + line * illumination * .92);
        color += mix(amber,ivory,illumination) * rim * (.42 + .65 * illumination);
        color += ivory * scan(p.y) * (.026 + .23 * line + .13 * rim) * (.45 + .55 * uLock);
        color *= .94 + .06 * sign(sin(gl_FragCoord.y * 1.42));
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }
    `,
  });
}

function rockSurface(p: Vector3) {
  const radius = 1 + .17 * Math.sin(4 * p.z - 3 * p.y) + .13 * Math.sin(7 * p.x + 3 * p.y) * Math.cos(5 * p.z);
  p.set(p.x * radius * 1.32, p.y * radius * .76, p.z * radius);
}

function createRock() {
  const geometry = new IcosahedronGeometry(1, 2);
  const vertices = geometry.getAttribute("position");
  const point = new Vector3();
  for (let index = 0; index < vertices.count; index++) {
    point.fromBufferAttribute(vertices, index).normalize();
    rockSurface(point);
    vertices.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function surveyReturns(shape: OrbitEntry["shape"], signal: HologramSignal) {
  const positions: number[] = [];
  const amplitudes: number[] = [];
  const point = new Vector3();
  const count = shape === "moon" ? 185 : 370;
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count;
    const radius = Math.sqrt(1 - y * y);
    const longitude = i * 2.399963;
    point.set(radius * Math.cos(longitude), y, radius * Math.sin(longitude));
    if (shape === "asteroid") rockSurface(point);
    point.multiplyScalar(shape === "asteroid" ? 1.025 : 1.006);
    positions.push(point.x, point.y, point.z);
    amplitudes.push(.2 + .8 * (.5 + .5 * Math.sin(i * 78.127)) ** 4);
  }
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(new Float32Array(positions), 3))
    .setAttribute("amplitude", new BufferAttribute(new Float32Array(amplitudes), 1));
  return new Points(geometry, new ShaderMaterial({
    uniforms: { ...signal },
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `
      attribute float amplitude;
      uniform float uScan;
      uniform float uLock;
      varying float strength;
      void main() {
        float scan = 1. - smoothstep(.02, .18, abs(position.y - uScan));
        strength = clamp(amplitude * (.80 + .20 * uLock) + scan * (.14 + .18 * uLock), 0., 1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        gl_PointSize = 1.35 + 2.6 * strength;
      }
    `,
    fragmentShader: `
      varying float strength;
      void main() {
        float r = length(gl_PointCoord * 2. - 1.);
        float glow = (1. - smoothstep(.05,1.,r)) * strength;
        gl_FragColor = vec4(mix(vec3(1.,.25,.025),vec3(1.,.83,.59),strength),glow);
        #include <colorspace_fragment>
      }
    `,
  }));
}

function createRings(signal: HologramSignal) {
  const rings = new Mesh(new RingGeometry(1.19, 1.95, 96), new ShaderMaterial({
    uniforms: { ...signal },
    vertexShader: vertex, side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
    fragmentShader: `
      ${ink}
      void main() {
        float r = length(p.xy);
        float a = atan(p.y,p.x);
        float rails = max(stroke(r-1.25), .85 * stroke(r-1.85));
        float belt = smoothstep(1.34,1.42,r) * (1.-smoothstep(1.68,1.74,r));
        float knots = .5 + .5 * sin(67.*a + 4.*sin(7.*a));
        float strength = rails + belt * (.16 + .53 * grid(r*16.) + .24 * knots);
        strength += scan(p.y * .56) * belt * (.11 + .16 * uLock);
        gl_FragColor = vec4(mix(amber,ivory,.24+.24*cos(a)),clamp(strength,0.,1.));
        #include <colorspace_fragment>
      }
    `,
  }));
  rings.rotation.set(1.18, .24, -.42, "ZXY");
  return rings;
}

function createStation(signal: HologramSignal) {
  const station = new Group();
  const hull = new MeshBasicMaterial({ color: 0xd58c48 });
  const lamp = new MeshBasicMaterial({ color: 0xffedb6 });
  station.add(new Mesh(new CylinderGeometry(.25,.31,.92,8), hull));
  station.add(new Mesh(new BoxGeometry(2.65,.075,.08), lamp));
  const panels = new ShaderMaterial({
    uniforms: { ...signal },
    vertexShader: vertex,
    fragmentShader: `
      ${ink}
      void main() {
        float cells = max(grid((p.x + .43) * 4.65), grid((p.y + .43) * 3.49));
        float frame = max(stroke(abs(p.x)-.425),stroke(abs(p.y)-.425));
        float sweep = scan(p.y * 2.2) * (.08 + .21 * cells) * (.42 + .58 * uLock);
        gl_FragColor = vec4(amber * (.09 + .51 * cells) + ivory * (frame + sweep),1.);
        #include <colorspace_fragment>
      }
    `,
  });
  const wing = new BoxGeometry(.86,.86,.065);
  for (const side of [-1, 1]) {
    const panel = new Mesh(wing, panels);
    panel.position.x = side * .99;
    station.add(panel);
  }
  const dish = new Mesh(new SphereGeometry(.38,20,8,0,Math.PI*2,0,.95),lamp);
  dish.scale.y = .55;
  dish.position.y = .59;
  dish.rotation.z = -.36;
  station.add(dish);
  station.rotation.set(.35,-.24,-.49);
  return station;
}

export function createSatellite(entry: OrbitEntry) {
  const satellite = new Group();
  const signal: HologramSignal = { uScan: { value: -1.3 }, uLock: { value: 0 } };
  if (entry.shape === "station") {
    satellite.add(createStation(signal));
  } else {
    const model = new Group();
    const geometry = entry.shape === "asteroid" ? createRock() : new SphereGeometry(1,48,32);
    model.add(new Mesh(geometry, bodyMaterial(entry.shape, signal)), surveyReturns(entry.shape, signal));
    model.rotation.set(.16,0,-.20);
    if (entry.shape === "ringed") model.add(createRings(signal));
    satellite.add(model);
  }
  satellite.scale.setScalar(entry.size);
  return {
    group: satellite,
    scan(time: number, locked: boolean) {
      signal.uScan.value = ((time * .74 + entry.phase) % 3.6) - 1.8;
      signal.uLock.value = locked ? 1 : 0;
    },
  };
}
