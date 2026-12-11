struct Frame {
  viewToSystem: mat3x3f,
  observer: vec4f, // xyz: position, w: lens half-span in horizon radii
  frustum: vec4f,
  primaryFrame: vec4f,
  secondaryFrame: vec4f,
  primaryLens: vec4f,
  secondaryLens: vec4f,
  primaryX: vec4f,
  primaryY: vec4f, // xyz: disk basis, w: radiance target height
  secondaryX: vec4f,
  secondaryY: vec4f, // xyz: disk basis, w: jet intensity
  deflectionDomain: vec4f,
  optics: vec4f,
  merger: vec4f,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var majorMap: texture_2d<f32>;
@group(0) @binding(2) var minorMap: texture_2d<f32>;
@group(0) @binding(3) var gasMap: texture_2d_array<f32>;
@group(0) @binding(4) var deflectionMap: texture_2d<f32>;
@group(0) @binding(5) var gasSampler: sampler;
@group(0) @binding(6) var smoothSampler: sampler;

const pi = 3.14159265359;
const outerDisk = 8.8;
const innerDisk = 3.0;
const criticalImpact = 2.598076211;

struct Screen {
  @builtin(position) position: vec4f,
  @location(0) xy: vec2f,
}

@vertex fn fullScreen(@builtin(vertex_index) index: u32) -> Screen {
  let xy = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - vec2f(1.0);
  return Screen(vec4f(xy, 0.0, 1.0), xy);
}

fn wrap(x: f32, period: f32) -> f32 { return x - period * floor(x / period); }

fn hash(point: vec2f) -> f32 {
  var p = fract(point.xyx * .1031);
  p += vec3f(dot(p, p.yzx + vec3f(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn valueNoise(p: vec2f, period: f32) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let blend = f * f * (3.0 - 2.0 * f);
  let x = wrap(cell.x, period);
  let next = wrap(cell.x + 1.0, period);
  return mix(
    mix(hash(vec2f(x, cell.y)), hash(vec2f(next, cell.y)), blend.x),
    mix(hash(vec2f(x, cell.y + 1.0)), hash(vec2f(next, cell.y + 1.0)), blend.x),
    blend.y
  );
}

const starGrid = vec2f(768.0, 384.0);

fn skyCoordinates(direction: vec3f) -> vec2f {
  var longitude = 0.0;
  if (abs(direction.x) + abs(direction.z) > .000001) { longitude = atan2(direction.x, -direction.z); }
  return vec2f(longitude / (2.0 * pi) + .5, direction.y * .5 + .5);
}

fn starAt(cell: vec2f, position: vec2f, dx: vec2f, dy: vec2f, inverseDeterminant: f32) -> vec3f {
  if (cell.y < 0.0 || cell.y >= starGrid.y) { return vec3f(0.0); }
  let key = vec2f(wrap(cell.x, starGrid.x), cell.y);
  let seed = hash(key);
  if (seed < .951) { return vec3f(0.0); }
  let center = cell + vec2f(.20) + .60 * vec2f(hash(key + vec2f(17.3)), hash(key - vec2f(29.2)));
  let offset = center - position;
  let pixels = vec2f(offset.x * dy.y - offset.y * dy.x, dx.x * offset.y - dx.y * offset.x) * inverseDeterminant;
  let rank = (seed - .951) / .049;
  let width = .44 + .14 * rank;
  let response = exp(-.5 * dot(pixels, pixels) / (width * width));
  let tint = mix(vec3f(.64, .79, 1.0), vec3f(1.0, .86, .70), hash(key + vec2f(43.7)));
  return tint * response * (.010 + .51 * pow(rank, 4.0));
}

fn pointStars(position: vec2f, rawDx: vec2f, rawDy: vec2f, unlensedArea: f32) -> vec3f {
  // Keep the footprint continuous across the longitude seam.
  let dx = vec2f(rawDx.x - starGrid.x * round(rawDx.x / starGrid.x), rawDx.y);
  let dy = vec2f(rawDy.x - starGrid.x * round(rawDy.x / starGrid.x), rawDy.y);
  let determinant = dx.x * dy.y - dx.y * dy.x;
  let extent = 1.55 * (abs(dx) + abs(dy));
  let span = max(extent.x, extent.y);
  if (abs(determinant) < .000001 || span >= 1.60) { return vec3f(0.0); }
  let low = floor(position - extent + vec2f(.20));
  let high = floor(position + extent - vec2f(.20));
  if (any(low > high)) { return vec3f(0.0); }

  // Map subpixel source offsets through the inverse local sky Jacobian.
  let inverse = 1.0 / determinant;
  var stars = vec3f(0.0);
  for (var row = low.y; row <= high.y; row += 1.0) {
    for (var col = low.x; col <= high.x; col += 1.0) {
      stars += starAt(vec2f(col, row), position, dx, dy, inverse);
    }
  }
  let magnification = clamp(sqrt(unlensedArea / abs(determinant)), .68, 2.25);
  return stars * magnification * (1.0 - smoothstep(1.05, 1.60, span));
}

fn classicStarLayer(sky: vec2f, columns: f32, threshold: f32) -> f32 {
  let p = sky * vec2f(columns, columns * .5);
  let cell = vec2f(wrap(floor(p.x), columns), floor(p.y));
  let seed = hash(cell);
  if (seed < threshold) { return 0.0; }
  let center = vec2f(hash(cell + vec2f(17.3)), hash(cell - vec2f(29.2))) * .68 + vec2f(.16);
  let d = fract(p) - center;
  return exp(-dot(d, d) * (52.0 + seed * 150.0)) * pow((seed - threshold) / (1.0 - threshold), 2.4);
}

fn distantSky(direction: vec3f, sky: vec2f, dx: vec2f, dy: vec2f, unlensedArea: f32) -> vec3f {
  let dust = valueNoise(sky * vec2f(80.0, 40.0) + vec2f(7.0), 80.0);
  let clouds = valueNoise(sky * vec2f(29.0, 15.0) - vec2f(12.0), 29.0);
  let latitude = dot(direction, vec3f(-.23, .958, .169)) * 13.0;
  let band = exp(-latitude * latitude) * (.24 + .76 * clouds);
  var stars: vec3f;
  if (frame.optics.z > .5) {
    let fine = classicStarLayer(sky, 536.0, .908 - band * .065);
    let large = classicStarLayer(sky + vec2f(.113), 274.0, .979);
    stars = fine * vec3f(.093, .082, .078) * (1.0 + band * .62) + large * vec3f(.26, .21, .17);
  } else {
    stars = pointStars(sky * starGrid, dx, dy, unlensedArea) * (1.0 + band * .42);
  }
  return vec3f(.0014, .0011, .00094) * (.72 + .54 * clouds)
    + band * (.21 + .79 * dust * dust) * vec3f(.0032, .0025, .0020)
    + stars;
}

fn emitGas(disk: i32, angle: f32, radius: f32, outer: f32, angularMomentum: f32) -> vec4f {
  let radial = (radius - innerDisk) / (outer - innerDisk);
  let samplePosition = vec2f(angle / (2.0 * pi), radial);
  let matter = textureSampleLevel(gasMap, gasSampler, samplePosition, disk, 0.0).rgb;
  let omega = inverseSqrt(2.0 * radius * radius * radius);
  let shift = sqrt(max(.1, 1.0 - 1.5 / radius)) / max(.44, 1.0 + omega * angularMomentum);
  let beam = pow(clamp(shift, .39, 1.55), 3.0);
  if (frame.optics.y < .5) {
    let density = matter.r * smoothstep(0.0, .035, radial) * (1.0 - smoothstep(.91, 1.0, radial));
    let heat = clamp((matter.g - .082) * 3.9 * shift, 0.0, 1.0);
    let ember = mix(vec3f(.74, .067, .006), vec3f(1.0, .37, .064), smoothstep(.13, .61, heat));
    let spectrum = mix(ember, vec3f(1.0, .84, .56), smoothstep(.57, 1.0, heat));
    return vec4f(spectrum * density * beam * (2.05 + heat * 4.8), min(1.0, density * 3.0));
  }
  let density = matter.r * smoothstep(0.0, .055, radial) * (1.0 - smoothstep(.83, 1.0, radial));
  // Zero-torque thin-disk profile, normalized to its peak at (49/36) r_in.
  let innerRatio = innerDisk / radius;
  let viscousFlux = 17.65 * innerRatio * innerRatio * innerRatio * (1.0 - sqrt(innerRatio));
  let outerResponse = smoothstep(.14, .62, radial);
  let wave = (2.0 * matter.b - 1.0) * outerResponse;
  let crest = max(0.0, wave);
  let trough = max(0.0, -wave);
  let stirring = smoothstep(.03, .27, matter.g) * outerResponse;
  let heat = clamp(sqrt(sqrt(max(0.0, viscousFlux))) * shift * .64 + crest * .27 + stirring * .12, 0.0, 1.0);
  let ember = mix(vec3f(.74, .055, .005), vec3f(1.0, .26, .040), smoothstep(.13, .70, heat));
  let spectrum = mix(ember, vec3f(1.0, .70, .38), smoothstep(.68, .99, heat));
  let power = (.58 + 2.10 * viscousFlux) * (1.0 - .48 * trough) + crest * (2.9 + 1.5 * stirring);
  return vec4f(spectrum * density * beam * power, min(1.0, density * 3.0));
}

fn acceleration(inverseRadius: f32) -> f32 {
  return inverseRadius * (1.5 * inverseRadius - 1.0);
}

fn packLens(coordinates: vec2f, outcome: f32) -> vec4f {
  var words = floor(clamp(coordinates, vec2f(0.0), vec2f(1.0)) * vec2f(65535.0, 16383.0) + vec2f(.5));
  words.y += outcome * 16384.0;
  return vec4f(floor(words.x / 256.0), wrap(words.x, 256.0), floor(words.y / 256.0), wrap(words.y, 256.0)) / 255.0;
}

fn unpackLens(value: vec4f) -> vec3f {
  let bytes = floor(value * 255.0 + vec4f(.5));
  let word = bytes.b * 256.0 + bytes.a;
  return vec3f((bytes.r * 256.0 + bytes.g) / 65535.0, wrap(word, 16384.0) / 16383.0, floor(word / 16384.0));
}

fn trace(ray: vec3f, diskX: vec4f, diskY: vec3f) -> vec4f {
  let observerRadius = length(frame.observer.xyz);
  let radial = frame.observer.xyz / observerRadius;
  let radialComponent = dot(ray, radial);
  let planar = ray - radial * radialComponent;
  let sine = length(planar);
  var u = 1.0 / observerRadius;
  let lapse = sqrt(1.0 - u);
  let impact = sine / (u * lapse);

  if (radialComponent >= 0.0 || impact > outerDisk + 2.15) { return packLens(vec2f(0.0), 1.0); }
  if (impact < .025) { return vec4f(0.0); }

  let tangent = planar / sine;
  var slope = -u * lapse * radialComponent / sine;
  var polarAngle = 0.0;
  let normal = cross(diskX.xyz, diskY);
  var crossing = atan2(-dot(radial, normal), dot(tangent, normal));
  if (crossing <= .0001) { crossing += pi; }

  let baseStep = mix(.083, .037, 1.0 - smoothstep(.008, .24, abs(impact - criticalImpact)));
  for (var step = 0; step < 156; step++) {
    let stepAngle = min(baseStep, .09 / max(.5, abs(slope)));
    let halfSlope = slope + .5 * stepAngle * acceleration(u);
    let nextU = u + stepAngle * halfSlope;
    let nextAngle = polarAngle + stepAngle;
    if (crossing <= nextAngle) {
      let t = (crossing - polarAngle) / stepAngle;
      let intersectionU = mix(u, nextU, t);
      if (intersectionU >= 1.0 / diskX.w && intersectionU <= 1.0 / innerDisk) {
        let radius = 1.0 / intersectionU;
        let point = cos(crossing) * radial + sin(crossing) * tangent;
        let angle = atan2(dot(point, diskY), dot(point, diskX.xyz));
        return packLens(vec2f((radius - innerDisk) / (outerDisk - innerDisk), angle / (2.0 * pi) + .5), 2.0);
      }
      crossing += pi;
    }
    if (nextU >= 1.0) { return vec4f(0.0); }
    if (nextU <= 0.0) { return packLens(vec2f(0.0), 1.0); }
    slope = halfSlope + .5 * stepAngle * acceleration(nextU);
    u = nextU;
    polarAngle = nextAngle;
  }
  return vec4f(0.0);
}

struct LensMaps {
  @location(0) major: vec4f,
  @location(1) minor: vec4f,
}

@fragment fn lens(input: Screen) -> LensMaps {
  let ray = normalize(frame.viewToSystem * vec3f(input.xy * frame.frustum.zw, -1.0));
  return LensMaps(trace(ray, frame.primaryX, frame.primaryY.xyz), trace(ray, frame.secondaryX, frame.secondaryY.xyz));
}

fn radianceAt(hit: vec3f, disk: i32, outer: f32, momentum: f32) -> vec4f {
  if (hit.z == 2.0) {
    let radius = mix(innerDisk, outerDisk, hit.x);
    return emitGas(disk, (hit.y - .5) * (2.0 * pi), radius, outer, momentum);
  }
  return vec4f(0.0, 0.0, 0.0, select(0.0, 1.0, hit.z == 0.0));
}

fn unwrapAngle(reference: f32, other: f32) -> f32 {
  return reference + fract(other - reference + .5) - .5;
}

fn readLens(map: texture_2d<f32>, index: vec2i, limit: vec2i) -> vec3f {
  return unpackLens(textureLoad(map, clamp(index, vec2i(0), limit), 0));
}

fn filteredRadiance(map: texture_2d<f32>, disk: i32, uv: vec2f, outer: f32, momentum: f32) -> vec4f {
  let size = vec2i(textureDimensions(map));
  let grid = uv * vec2f(size) - vec2f(.5);
  let f = fract(grid);
  let base = vec2i(floor(grid));
  let limit = size - vec2i(1);
  let a = readLens(map, base, limit);
  var b = readLens(map, base + vec2i(1, 0), limit);
  var c = readLens(map, base + vec2i(0, 1), limit);
  var d = readLens(map, base + vec2i(1, 1), limit);
  let same = a.z == b.z && a.z == c.z && a.z == d.z;
  if (same && a.z < 2.0) { return radianceAt(a, disk, outer, momentum); }
  if (same && a.z == 2.0) {
    b.y = unwrapAngle(a.y, b.y);
    c.y = unwrapAngle(a.y, c.y);
    d.y = unwrapAngle(a.y, d.y);
    let delta = max(abs(a.xy - b.xy), max(abs(a.xy - c.xy), abs(a.xy - d.xy)));
    if (delta.x < .095 && delta.y < .105) {
      return radianceAt(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), disk, outer, momentum);
    }
  }
  return mix(mix(radianceAt(a, disk, outer, momentum), radianceAt(b, disk, outer, momentum), f.x),
    mix(radianceAt(c, disk, outer, momentum), radianceAt(d, disk, outer, momentum), f.x), f.y);
}

// Convolve narrow strands with a pixel footprint, preserving their energy.
fn strand(r: f32, radius: f32, pixel: f32) -> f32 {
  let variance = radius * radius + pixel * pixel / 6.0;
  return radius * inverseSqrt(variance) * exp(-r * r / variance);
}

// Project the disk normal into the lens plane, in horizon radii.
fn jetEmission(local: vec2f, normal: vec3f, time: f32, seed: f32, opacity: f32, pixelSize: f32) -> vec3f {
  let intensity = frame.secondaryY.w;
  if (intensity == 0.0) { return vec3f(0.0); }
  let axis = normal * frame.viewToSystem;
  let span = length(axis.xy);
  if (span < .08) { return vec3f(0.0); }
  let direction = axis.xy / span;
  let point = local * frame.observer.w;
  let along = dot(point, direction);
  let z = abs(along) / span;
  let side = dot(point, vec2f(-direction.y, direction.x));
  let envelope = .12 + .056 * z;
  if (z > 39.0 || abs(along) < 2.35 || abs(side) > 3.8 * envelope) { return vec3f(0.0); }

  // The fast spine and slower outer plasma arrive at different apparent speeds.
  let mu = sign(along) * axis.z;
  let delay = 1.0 - .88 * mu;
  let flow = z * delay - time * 10.0 + seed;
  let outerFlow = z * (1.0 - .55 * mu) - time * 6.25 + seed;
  let pulse = valueNoise(vec2f(flow * .32, seed), 256.0);
  let eddy = valueNoise(vec2f(outerFlow * .24, seed + 8.0), 256.0) - .5;

  // Standing compression zones get farther apart as the jet opens.
  let phase = 12.0 * log(1.0 + .14 * z) + seed;
  let shock = exp(5.5 * (cos(phase) - 1.0));
  let width = envelope * (1.0 - .25 * shock + .18 * eddy);
  let pixel = pixelSize / width;
  let x = side / width - .32 * eddy;
  let twist = .55 * outerFlow + .85 * eddy;
  let warp = valueNoise(vec2f(outerFlow * .53, x * 2.3 + seed), 256.0) - .5;
  let r = x + .19 * warp;
  let fine = valueNoise(vec2f(outerFlow * 1.4, r * 7.0 + seed), 256.0);
  let textureGain = 1.0 + .85 * warp + (fine - .5) * (1.0 - smoothstep(.08, .42, pixel));

  let knots = .38 + 2.5 * pulse * pulse * pulse + .6 * shock;
  let spine = strand(x - .09 * sin(twist), .22, pixel) * knots;
  let threads = strand(r - .52 * sin(twist), .115, pixel)
    + .76 * strand(r + .60 * sin(twist + .7), .14, pixel);
  let rim = strand(abs(r) - .84, .16, pixel);
  let sheath = exp(-1.6 * r * r);
  let halo = exp(-.42 * x * x);
  let light = vec3f(.83, .95, 1.0) * spine
    + vec3f(.31, .66, 1.0) * threads * (.22 + .36 * pulse) * textureGain
    + vec3f(.10, .36, 1.0) * (rim * .19 + sheath * (.34 + .38 * shock)) * textureGain
    + vec3f(.15, .22, .62) * halo * .098;
  // Compress the Doppler contrast so the counterjet remains visible.
  let beam = min(3.2, 1.0 / (delay * delay));
  let fade = smoothstep(2.35, 3.65, abs(along)) * (1.0 - smoothstep(13.0, 39.0, z));
  let visibility = 1.0 - opacity * (1.0 - smoothstep(-.16, .16, mu));
  return light * (intensity * beam * fade * visibility * 5.0 / (z + 1.0));
}

fn observeHole(map: texture_2d<f32>, disk: i32, screen: vec2f, image: vec4f, x: vec4f, y: vec3f) -> vec4f {
  let local = (screen - image.xy) / image.zw;
  let normal = cross(x.xyz, y);
  let pixelSize = 2.0 * frame.observer.w / (image.w * frame.primaryY.w);
  if (max(abs(local.x), abs(local.y)) > 1.0) {
    return vec4f(jetEmission(local, normal, frame.optics.w, x.w, 0.0, pixelSize), 0.0);
  }
  let ray = normalize(frame.viewToSystem * vec3f(local * frame.frustum.zw, -1.0));
  let inverseRadius = 1.0 / length(frame.observer.xyz);
  let radial = frame.observer.xyz * inverseRadius;
  let angular = cross(radial, ray) / (inverseRadius * sqrt(1.0 - inverseRadius));
  let uv = vec2f(local.x, -local.y) * .5 + vec2f(.5);
  let light = filteredRadiance(map, disk, uv, x.w, dot(angular, normal));
  return light + vec4f(jetEmission(local, normal, frame.optics.w, x.w, light.a, pixelSize), 0.0);
}

fn deflectionAt(impact: f32) -> f32 {
  let domain = frame.deflectionDomain;
  let offset = max(impact - criticalImpact, domain.x);
  let unit = log(offset / domain.x) / domain.y;
  if (unit > 1.0) {
    let inverse = 1.0 / impact;
    return inverse * (2.0 + inverse * (15.0 * pi / 16.0 + inverse * 16.0 / 3.0));
  }
  let texel = (.5 + unit * (domain.w - 1.0)) / domain.w;
  let angle = textureSampleLevel(deflectionMap, smoothSampler, vec2f(texel, .5), 0.0).rg;
  return dot(angle, vec2f(65280.0, 255.0)) * (domain.z / 65535.0);
}

struct Deflection {
  direction: vec3f,
  escapes: bool,
}

fn deflect(ray: vec3f, crossing: vec3f, body: vec4f) -> Deflection {
  let offset = body.xyz - crossing;
  let inward = offset - ray * dot(ray, offset);
  let distance = length(inward);
  let impact = distance / body.w;
  if (impact <= criticalImpact) { return Deflection(ray, false); }
  let angle = deflectionAt(impact);
  return Deflection(ray * cos(angle) + inward / distance * sin(angle), true);
}

struct BinaryRay {
  skyDirection: vec3f,
  rearScreen: vec2f,
  reachesRear: bool,
  reachesSky: bool,
}

fn traceBinary(initial: vec3f, front: vec4f, rear: vec4f) -> BinaryRay {
  var crossing = initial * (front.z / initial.z);
  let foreground = deflect(initial, crossing, front);
  let ray = foreground.direction;
  if (!foreground.escapes) { return BinaryRay(ray, vec2f(0.0), false, false); }
  if (ray.z >= -.0001) { return BinaryRay(ray, vec2f(0.0), false, true); }
  crossing += ray * ((rear.z - crossing.z) / ray.z);
  let rearScreen = crossing.xy / (-rear.z * frame.frustum.xy);
  let background = deflect(ray, crossing, rear);
  return BinaryRay(background.direction, rearScreen, true, background.escapes);
}

@fragment fn radiance(input: Screen) -> @location(0) vec4f {
  var screen = input.xy;
  let single = frame.secondaryLens.w == 0.0;
  if (single) {
    let offset = (screen - frame.primaryFrame.xy) * frame.frustum.xy;
    let radius = length((screen - frame.primaryFrame.xy) / frame.primaryFrame.zw);
    let shear = vec2f(dot(frame.merger.zw, offset), dot(vec2f(frame.merger.w, -frame.merger.z), offset));
    screen += shear * (1.0 - smoothstep(.18, .6, radius)) / frame.frustum.xy;
  }
  let ray = normalize(vec3f(screen * frame.frustum.xy, -1.0));
  var frontLight: vec4f;
  var rearLight = vec4f(0.0);
  var path: BinaryRay;

  if (single) {
    let lens = deflect(ray, ray * (frame.primaryLens.z / ray.z), frame.primaryLens);
    path = BinaryRay(lens.direction, vec2f(0.0), false, lens.escapes);
    frontLight = observeHole(majorMap, 0, screen, frame.primaryFrame, frame.primaryX, frame.primaryY.xyz);
    frontLight *= vec4f(vec3f(frame.merger.x), 1.0);
  } else if (frame.optics.x > .5) {
    path = traceBinary(ray, frame.secondaryLens, frame.primaryLens);
    frontLight = observeHole(minorMap, 1, input.xy, frame.secondaryFrame, frame.secondaryX, frame.secondaryY.xyz);
    frontLight *= vec4f(vec3f(frame.merger.y), 1.0);
    if (path.reachesRear) {
      rearLight = observeHole(majorMap, 0, path.rearScreen, frame.primaryFrame, frame.primaryX, frame.primaryY.xyz);
      rearLight *= vec4f(vec3f(frame.merger.x), 1.0);
    }
  } else {
    path = traceBinary(ray, frame.primaryLens, frame.secondaryLens);
    frontLight = observeHole(majorMap, 0, input.xy, frame.primaryFrame, frame.primaryX, frame.primaryY.xyz);
    frontLight *= vec4f(vec3f(frame.merger.x), 1.0);
    if (path.reachesRear) {
      rearLight = observeHole(minorMap, 1, path.rearScreen, frame.secondaryFrame, frame.secondaryX, frame.secondaryY.xyz);
      rearLight *= vec4f(vec3f(frame.merger.y), 1.0);
    }
  }

  let skyDirection = frame.viewToSystem * path.skyDirection;
  let skyUV = skyCoordinates(skyDirection);
  let skyDx = dpdx(skyUV * starGrid);
  let skyDy = dpdy(skyUV * starGrid);
  let skyArea = abs(dot(ray, cross(dpdx(ray), dpdy(ray)))) * (starGrid.x * starGrid.y / (4.0 * pi));
  var sky = vec3f(0.0);
  if (path.reachesSky) { sky = distantSky(skyDirection, skyUV, skyDx, skyDy, skyArea); }
  let emission = frontLight.rgb + (1.0 - frontLight.a) * (rearLight.rgb + (1.0 - rearLight.a) * sky);
  return vec4f(sqrt(clamp(emission * .125, vec3f(0.0), vec3f(1.0))), 1.0);
}
