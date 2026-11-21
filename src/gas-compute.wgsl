struct GasParams {
  disk: array<vec4f, 2>,
  control: vec4u,
  grid: vec4u,
  companion: array<vec4f, 32>,
}

@group(0) @binding(0) var<storage, read_write> particles: array<vec4f>;
@group(0) @binding(1) var<uniform> params: GasParams;
@group(0) @binding(2) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(3) var emission: texture_storage_2d_array<rgba8unorm, write>;

const turn = 6.28318530718;
override stepTime: f32;
override tidal: f32;
const depositScale = 65536.0;

fn acceleration(point: vec2f, radius: f32, disk: vec4f, companion: vec4f) -> vec2f {
  let distance = max(disk.y * 1.85, radius - disk.y);
  let gravity = -disk.x / (max(radius, disk.y) * distance * distance);
  let offset = companion.xy - point;
  let d2 = max(.000001, dot(offset, offset) + companion.z);
  let c2 = dot(companion.xy, companion.xy) + companion.z;
  let tide = disk.w * companion.w / (d2 * sqrt(d2));
  let centreTide = disk.w * companion.w / (c2 * sqrt(c2));
  return point * gravity + offset * tide - companion.xy * centreTide;
}

fn random(seed: ptr<function, u32>) -> f32 {
  *seed = *seed * 1664525u + 1013904223u;
  return f32(*seed >> 8u) / 16777216.0;
}

fn inject(index: u32, tick: u32, disk: vec4f, companion: vec4f) -> vec4f {
  var seed = index * 747796405u + tick * 2891336453u + 72043u;
  let radius = disk.z * (.942 + .050 * random(&seed));
  let azimuth = random(&seed);
  let phase = select(atan2(companion.y, companion.x) + (azimuth - .5) * 2.3, azimuth * turn, tidal > 0.5);
  let radial = vec2f(cos(phase), sin(phase));
  let circularSpeed = sqrt(disk.x * radius) / (radius - disk.y);
  let speedJitter = random(&seed);
  let speed = circularSpeed * select(.965 + .061 * speedJitter, .991 + .018 * speedJitter, tidal > 0.5);
  let driftJitter = random(&seed);
  let inward = select(.012 + .017 * driftJitter, .006 + .010 * driftJitter, tidal > 0.5) * speed;
  return vec4f(radial * radius, vec2f(-radial.y, radial.x) * speed - radial * inward);
}

@compute @workgroup_size(128)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  let diskIndex = index / params.control.x;
  if (diskIndex >= 2u) { return; }
  let disk = params.disk[diskIndex];
  var state = particles[index];
  for (var step = 0u; step < params.control.y; step++) {
    let companion = params.companion[step * 2u + diskIndex];
    var velocity = state.zw + acceleration(state.xy, length(state.xy), disk, companion) * (stepTime * .5);
    let position = state.xy + velocity * stepTime;
    let radius = length(position);
    if (radius < disk.y * 3.0 || radius > disk.z * 1.13) {
      state = inject(index, params.control.z + step, disk, companion);
    } else {
      velocity += acceleration(position, radius, disk, companion) * (stepTime * .5);
      if (tidal > 0.5) {
        let radialCorrection = (.24 - .018) * stepTime * dot(position, velocity) / (radius * radius);
        velocity = velocity * (1.0 - .018 * stepTime) - position * radialCorrection;
      } else {
        velocity *= 1.0 - .063 * stepTime;
      }
      state = vec4f(position, velocity);
    }
  }
  particles[index] = state;
}

fn addMatter(index: u32, mass: f32, heat: f32) {
  atomicAdd(&bins[index * 2u], u32(round(mass * depositScale)));
  atomicAdd(&bins[index * 2u + 1u], u32(round(heat * mass * depositScale)));
}

@compute @workgroup_size(128)
fn deposit(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  let diskIndex = index / params.control.x;
  if (diskIndex >= 2u) { return; }
  let columns = params.grid.x;
  let rows = params.grid.y;
  let disk = params.disk[diskIndex];
  let state = particles[index];
  let radius = length(state.xy);
  let inner = disk.y * 3.0;
  let radial = (radius - inner) / (disk.z - inner) * f32(rows - 1u);
  if (radial < 0.0 || radial >= f32(rows - 1u)) { return; }
  let phase = fract(atan2(state.y, state.x) / turn + 1.0) * f32(columns);
  let s = u32(floor(phase));
  let t = u32(floor(radial));
  let sx = fract(phase);
  let sy = fract(radial);
  let next = (s + 1u) % columns;
  let row = (diskIndex * rows + t) * columns;
  let radialVelocity = dot(state.xy, state.zw) / radius;
  var heat: f32;
  if (tidal > 0.5) {
    let circularSpeed = sqrt(disk.x * radius) / (radius - disk.y);
    let radialDeviation = radialVelocity / circularSpeed;
    let azimuthalDeviation = (state.x * state.w - state.y * state.z) / (radius * circularSpeed) - 1.0;
    heat = min(1.0, 30.0 * (radialDeviation * radialDeviation + azimuthalDeviation * azimuthalDeviation));
  } else {
    heat = min(1.0, .105 + (dot(state.zw, state.zw) * .059 + radialVelocity * radialVelocity * .095) / (disk.x / inner));
  }
  let weight = inner / radius;
  addMatter(row + s, (1.0 - sx) * (1.0 - sy) * weight, heat);
  addMatter(row + next, sx * (1.0 - sy) * weight, heat);
  addMatter(row + columns + s, (1.0 - sx) * sy * weight, heat);
  addMatter(row + columns + next, sx * sy * weight, heat);
}

fn sampleBin(index: u32) -> vec2f {
  return vec2f(f32(atomicLoad(&bins[index * 2u])), f32(atomicLoad(&bins[index * 2u + 1u]))) / depositScale;
}

@compute @workgroup_size(32, 1, 1)
fn measureDensityWave(@builtin(global_invocation_id) id: vec3u) {
  let columns = params.grid.x;
  let rows = params.grid.y;
  if (id.x >= rows) { return; }
  let row = id.y * rows + id.x;
  var mass = 0.0;
  var wave = vec2f(0.0);
  for (var col = 0u; col < columns; col++) {
    let amount = f32(atomicLoad(&bins[(row * columns + col) * 2u])) / depositScale;
    let angle = 2.0 * turn * f32(col) / f32(columns);
    mass += amount;
    wave += amount * vec2f(cos(angle), sin(angle));
  }
  let moment = wave / max(3.0, mass);
  let slot = (2u * columns * rows + row) * 2u;
  atomicStore(&bins[slot], bitcast<u32>(moment.x));
  atomicStore(&bins[slot + 1u], bitcast<u32>(moment.y));
}

fn densityWave(index: u32) -> vec2f {
  let slot = (2u * params.grid.x * params.grid.y + index) * 2u;
  return vec2f(bitcast<f32>(atomicLoad(&bins[slot])), bitcast<f32>(atomicLoad(&bins[slot + 1u])));
}

@compute @workgroup_size(8, 8, 1)
fn publish(@builtin(global_invocation_id) id: vec3u) {
  let columns = params.grid.x;
  let rows = params.grid.y;
  if (id.x >= columns || id.y >= rows) { return; }
  let offset = id.z * columns * rows;
  let row = offset + id.y * columns;
  let index = row + id.x;
  let left = row + (id.x + columns - 1u) % columns;
  let right = row + (id.x + 1u) % columns;
  let inside = select(index, index - columns, id.y > 0u);
  let outside = select(index, index + columns, id.y < rows - 1u);
  let matter = sampleBin(index) * .38 + (sampleBin(left) + sampleBin(right)) * .21
    + (sampleBin(inside) + sampleBin(outside)) * .10;
  let densityGain = select(.96, .60 * f32(columns * rows) / f32(params.control.x), tidal > 0.5);
  let density = 1.0 - exp(-matter.x * densityGain);
  let temperature = min(1.0, matter.y / max(.001, matter.x));
  var crest = 0.0;
  if (tidal > 0.5) {
    let annulus = id.z * rows + id.y;
    let innerRow = select(annulus, annulus - 1u, id.y > 0u);
    let outerRow = select(annulus, annulus + 1u, id.y + 1u < rows);
    let wave = densityWave(annulus) * .5 + (densityWave(innerRow) + densityWave(outerRow)) * .25;
    let angle = 2.0 * turn * f32(id.x) / f32(columns);
    crest = clamp(0.5 + 3.0 * dot(wave, vec2f(cos(angle), sin(angle))), 0.0, 1.0);
  }
  textureStore(emission, vec2i(id.xy), i32(id.z), vec4f(density, temperature, crest, 1.0));
}
