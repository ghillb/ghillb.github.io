uniform sampler2D uTurbulence;
uniform mat3 uViewToSystem;
uniform vec3 uObserver;
uniform vec2 uFrustum;
uniform vec2 uLensFrustum;
uniform sampler2D uLensMap;
uniform sampler2D uMinorLensMap;
uniform vec2 uLensSize;
uniform vec3 uDiskX;
uniform vec3 uDiskY;
uniform sampler2D uMajorGas;
uniform sampler2D uMinorGas;
uniform float uDiskOuter;
uniform float uMajorOuter;
uniform float uMinorOuter;
uniform sampler2D uDeflection;
uniform vec4 uDeflectionDomain;
uniform vec4 uPrimary;
uniform vec4 uSecondary;
uniform vec4 uPrimaryLens;
uniform vec4 uSecondaryLens;
uniform float uLensSpan;
uniform float uJetTime;
uniform float uGalaxyIntensity;
uniform float uJetIntensity;
uniform float uImageHeight;
uniform float uSecondaryNear;
uniform float uTidalDisk;
uniform float uClassicSky;
uniform vec4 uMerger;
varying vec2 vScreen;
#ifndef LENS_PASS
uniform sampler2D uOrbiterAtlas;
uniform vec4 uOrbiterBounds[SOURCE_COUNT];
uniform vec4 uOrbiterMetadata[SOURCE_COUNT];
uniform vec4 uOrbiterDepthRanges[3];
uniform vec4 uOrbiterRayBounds[3];
uniform vec3 uMajorDiskX;
uniform vec3 uMajorDiskY;
uniform vec3 uMinorDiskX;
uniform vec3 uMinorDiskY;
layout(location = 0) out vec4 opticalColor;
layout(location = 1) out vec4 orbiterCoverage;
#endif

const float PI = 3.14159265359;
const float OUTER_DISK = 8.8;
const float INNER_DISK = 3.0;
const float CRITICAL_IMPACT = 2.598076211;

float hash(vec2 point) {
  vec3 p = fract(vec3(point.xyx) * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec2 p, float period) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 blend = f * f * (3.0 - 2.0 * f);
  float x = mod(cell.x, period);
  float next = mod(cell.x + 1.0, period);
  return mix(
    mix(hash(vec2(x, cell.y)), hash(vec2(next, cell.y)), blend.x),
    mix(hash(vec2(x, cell.y + 1.0)), hash(vec2(next, cell.y + 1.0)), blend.x),
    blend.y
  );
}

const vec2 STAR_GRID = vec2(1024.0, 512.0);

vec2 skyCoordinates(vec3 direction) {
  float longitude = abs(direction.x) + abs(direction.z) > .000001 ? atan(direction.x, -direction.z) : 0.0;
  return vec2(longitude / (2.0 * PI) + .5, direction.y * .5 + .5);
}

vec3 starAt(vec2 cell, vec2 position, vec2 dx, vec2 dy, float inverse, float variance) {
  if (cell.y < 0.0 || cell.y >= STAR_GRID.y) return vec3(0.0);
  vec2 key = vec2(mod(cell.x, STAR_GRID.x), cell.y);
  float seed = hash(key);
  if (seed < .888) return vec3(0.0);
  vec2 center = cell + .20 + .60 * vec2(hash(key + 17.3), hash(key - 29.2));
  vec2 offset = center - position;
  vec2 pixels = vec2(offset.x * dy.y - offset.y * dy.x, dx.x * offset.y - dx.y * offset.x);
  float rank = (seed - .888) / .112;
  float width = .44 + .165 * rank;
  float distance2 = (dot(pixels, pixels) + variance * dot(offset, offset)) * inverse;
  float response = exp(-.5 * distance2 / (width * width));
  vec3 tint = mix(vec3(.42, .68, 1.0), vec3(1.0, .79, .55), hash(key + 43.7));
  return tint * response * (.014 + .83 * pow(rank, 6.0) + 2.0 * pow(rank, 28.0));
}

vec3 pointStars(vec2 position, vec2 dx, vec2 dy, float unlensedArea) {
  // Keep the footprint continuous across the longitude seam.
  dx.x -= STAR_GRID.x * round(dx.x / STAR_GRID.x);
  dy.x -= STAR_GRID.x * round(dy.x / STAR_GRID.x);
  float determinant = dx.x * dy.y - dx.y * dy.x;
  float variance = .16 * unlensedArea;
  vec2 extent = 1.65 * sqrt(dx * dx + dy * dy + vec2(variance));
  float span = max(extent.x, extent.y);
  // Near a caustic, a pixel can cover too many cells for a local approximation.
  if (span >= 1.60) return vec3(0.0);
  vec2 low = floor(position - extent + .20);
  vec2 high = floor(position + extent - .20);
  if (any(greaterThan(low, high))) return vec3(0.0);

  // Convolve a finite stellar image with the pixel footprint. The extra
  // variance keeps J*transpose(J) invertible even on a critical curve.
  float det = determinant * determinant + variance * (dot(dx, dx) + dot(dy, dy) + variance);
  float inverse = 1.0 / max(det, 1e-14);
  vec3 stars = vec3(0.0);
  for (float row = low.y; row <= high.y; row += 1.0) {
    for (float col = low.x; col <= high.x; col += 1.0) {
      stars += starAt(vec2(col, row), position, dx, dy, inverse, variance);
    }
  }
  float energy = unlensedArea * sqrt(inverse);
  float magnification = clamp(energy, .01, 2.0);
  return stars * magnification * (1.0 - smoothstep(1.05, 1.60, span));
}

float classicStarLayer(vec2 sky, float columns, float threshold) {
  vec2 p = sky * vec2(columns, columns * .5);
  vec2 cell = floor(p);
  cell.x = mod(cell.x, columns);
  float seed = hash(cell);
  if (seed < threshold) return 0.0;
  vec2 center = vec2(hash(cell + 17.3), hash(cell - 29.2)) * .68 + .16;
  vec2 d = fract(p) - center;
  return exp(-dot(d, d) * (52.0 + seed * 150.0)) * pow((seed - threshold) / (1.0 - threshold), 2.4);
}

// Lookup along the deflected ray. The sky's Jacobian determines how much
// structure survives when the lens folds many source texels into a pixel.
vec4 cloudSample(vec2 uv, float footprint) {
  return textureLod(uTurbulence, uv, max(0.0, log2(max(footprint, .001))));
}

vec3 distantSky(vec3 direction, vec2 sky, vec2 dx, vec2 dy, float unlensedArea) {
  float footprint = max(length(dx), length(dy)) * (256.0 / STAR_GRID.y);
  vec2 uv = sky * vec2(12.0, 4.0);
  vec4 drift = cloudSample(uv + vec2(.13, .32), footprint * 6.0);
  vec4 swirl = cloudSample(uv.yx * 2.0 + vec2(.17, .18), footprint * 12.0);
  vec2 flow = vec2(drift.r, swirl.r) - vec2(.5);
  vec4 dust = cloudSample(uv * 3.0 + .22 * flow, footprint * 19.0);
  vec4 sparks = cloudSample(uv * 7.0 + .24 * flow, footprint * 38.0);
  vec4 mist = cloudSample(uv * 15.0 + .3 * dust.rg, footprint * 82.0);
  float latitude = dot(direction, vec3(-.52, .81, -.12));
  float lane = latitude + dot(flow, vec2(.063, .023)) + .019 * (dust.r - .5);
  float veil = exp(-62.0 * lane * lane);
  float band = exp(-620.0 * lane * lane);
  float cloud = clamp(.33 * dust.r + .29 * drift.r + .16 * dust.g + .13 * sparks.r + .09 * mist.g, .0, 1.0);
  float knots = cloud * cloud * cloud * (1.0 + 1.45 * sparks.g);
  float opacity = smoothstep(.40, .72, swirl.r * .66 + dust.r * .22 + dust.g * .12);
  float transmission = 1.0 - .95 * opacity * exp(-420.0 * lane * lane);
  vec3 horizon = mix(vec3(.018, .073, .16), vec3(.168, .053, .019), smoothstep(.52, .79, drift.r));
  vec3 background = vec3(.0006, .001, .0024) + vec3(.0011, .002, .0054) * drift.r;
  vec3 clouds = horizon * (veil * .38 + band * .85) * knots;
  vec3 dustLight = vec3(.62, .78, 1.0) * (.08 * dust.a + .17 * sparks.a + .165 * mist.a) * (.35 + veil + 1.9 * band);
  vec3 stars;
  if (uClassicSky > .5) {
    float fine = classicStarLayer(sky, 702.0, .86 - band * .10);
    float large = classicStarLayer(sky + vec2(.113), 316.0, .962);
    stars = fine * vec3(.13, .14, .18) * (1.0 + band * .62) + large * vec3(.45, .34, .22);
  } else {
    stars = pointStars(sky * STAR_GRID, dx, dy, unlensedArea) * (1.0 + band * .42);
  }
  return stars + uGalaxyIntensity * (background + (clouds + dustLight) * transmission);
}

// Short overlapping advection intervals let structure shear with the disk
// without winding down to subpixel threads after a long session.
float advect(vec2 polar, float phase, float turns, float footprint) {
  float age = fract(phase) - .5;
  vec2 uv = vec2(polar.x - age * turns, polar.y * 1.13 + .045 * age);
  vec4 field = cloudSample(uv + vec2(.37, .1), footprint);
  vec4 fine = cloudSample(vec2(uv.x, uv.y * 1.45 + .075 * field.r), footprint * 1.45);
  return .52 * field.r + .23 * field.g + .25 * fine.g;
}

float filaments(vec2 polar, float radius, float footprint) {
  float clock = uJetTime * .48;
  float turns = 2.45 / ((radius - 1.0) * sqrt(radius));
  float a = advect(polar, clock, turns, footprint);
  float b = advect(polar + vec2(.72, .46), clock + .5, turns, footprint);
  float weight = smoothstep(.0, .5, abs(fract(clock) - .5));
  float wisps = mix(a, b, weight);
  return exp2((wisps - .5) * 6.6);
}

// Density and temperature come from the numerical gas tracers, in the
// same disk coordinates as the geodesic intersection.
vec4 emitGas(sampler2D gas, float angle, float radius, float outer, float angularMomentum, float footprint) {
  float radial = (radius - INNER_DISK) / (outer - INNER_DISK);
  vec2 samplePosition = vec2(angle / (2.0 * PI), radial);
  vec3 matter = texture2D(gas, samplePosition).rgb;
  float omega = inversesqrt(2.0 * radius * radius * radius);
  float shift = sqrt(max(.1, 1.0 - 1.5 / radius)) / max(.44, 1.0 + omega * angularMomentum);
  float beam = pow(clamp(shift, .39, 1.55), 3.0);
  if (uTidalDisk < .5) {
    // Smooth tracer shot noise along the spiral without blurring the silhouette.
    vec2 a = vec2(.009, -.009);
    vec2 b = vec2(.003, .013);
    matter = .24 * matter + .19 * (
      texture2D(gas, samplePosition + a).rgb + texture2D(gas, samplePosition - a).rgb
      + texture2D(gas, samplePosition + b).rgb + texture2D(gas, samplePosition - b).rgb);
    float density = matter.r * smoothstep(0.0, .035, radial) * (1.0 - smoothstep(.91, 1.0, radial));
    float heat = clamp((matter.g - .082) * 3.9 * shift, 0.0, 1.0);
    vec3 ember = mix(vec3(.74, .067, .006), vec3(1.0, .37, .064), smoothstep(.13, .61, heat));
    vec3 spectrum = mix(ember, vec3(1.0, .84, .56), smoothstep(.57, 1.0, heat));
    return vec4(spectrum * density * beam * (2.05 + heat * 4.8) * filaments(samplePosition, radius, footprint), min(1.0, density * 3.0));
  }
  float density = matter.r * smoothstep(0.0, .055, radial) * (1.0 - smoothstep(.83, 1.0, radial));
  // Zero-torque thin-disk profile, normalized to its peak at (49/36) r_in.
  float innerRatio = INNER_DISK / radius;
  float viscousFlux = 17.65 * innerRatio * innerRatio * innerRatio * (1.0 - sqrt(innerRatio));
  float outerResponse = smoothstep(.14, .62, radial);
  float wave = (2.0 * matter.b - 1.0) * outerResponse;
  float crest = max(0.0, wave);
  float trough = max(0.0, -wave);
  float stirring = smoothstep(.03, .27, matter.g) * outerResponse;
  float heat = clamp(sqrt(sqrt(max(0.0, viscousFlux))) * shift * .64 + crest * .27 + stirring * .12, 0.0, 1.0);
  vec3 ember = mix(vec3(1.0, .041, .003), vec3(1.0, .208, .028), smoothstep(.13, .70, heat));
  vec3 spectrum = mix(ember, vec3(1.0, .78, .49), smoothstep(.68, .99, heat));
  float power = (.67 + 2.42 * viscousFlux) * (1.0 - .48 * trough) + crest * (2.9 + 1.5 * stirring);
  vec3 emission = spectrum * density * beam * power * filaments(samplePosition, radius, footprint);
  return vec4(emission, min(1.0, density * 3.0));
}

float acceleration(float inverseRadius) {
  return inverseRadius * (1.5 * inverseRadius - 1.0);
}

// Pack two coordinates and an outcome into an unfiltered RGBA8 render target.
vec4 packLens(vec2 coordinates, float outcome) {
  vec2 words = floor(clamp(coordinates, 0.0, 1.0) * vec2(65535.0, 16383.0) + .5);
  words.y += outcome * 16384.0;
  return vec4(floor(words.x / 256.0), mod(words.x, 256.0),
              floor(words.y / 256.0), mod(words.y, 256.0)) / 255.0;
}

vec3 unpackLens(vec4 value) {
  vec4 bytes = floor(value * 255.0 + .5);
  float word = bytes.b * 256.0 + bytes.a;
  return vec3((bytes.r * 256.0 + bytes.g) / 65535.0,
              mod(word, 16384.0) / 16383.0, floor(word / 16384.0));
}

vec4 trace(vec3 ray) {
  float observerRadius = length(uObserver);
  vec3 radial = uObserver / observerRadius;
  float radialComponent = dot(ray, radial);
  vec3 planar = ray - radial * radialComponent;
  float sine = length(planar);
  float u = 1.0 / observerRadius;
  float lapse = sqrt(1.0 - u);
  float impact = sine / (u * lapse);

  if (radialComponent >= 0.0 || impact > OUTER_DISK + 2.15) return packLens(vec2(0.0), 1.0);
  if (impact < .025) return vec4(0.0);

  vec3 tangent = planar / sine;
  float slope = -u * lapse * radialComponent / sine;
  float polarAngle = 0.0;
  vec3 diskNormal = cross(uDiskX, uDiskY);
  float crossing = atan(-dot(radial, diskNormal), dot(tangent, diskNormal));
  if (crossing <= .0001) crossing += PI;

  // In Schwarzschild coordinates, each photon stays in one plane. In
  // horizon-radius units, the radial Binet equation is u'' = 1.5u² − u.
  float baseStep = mix(.083, .037, 1.0 - smoothstep(.008, .24, abs(impact - CRITICAL_IMPACT)));
  for (int step = 0; step < 156; step++) {
    float stepAngle = min(baseStep, .09 / max(.5, abs(slope)));
    float halfSlope = slope + .5 * stepAngle * acceleration(u);
    float nextU = u + stepAngle * halfSlope;
    float nextAngle = polarAngle + stepAngle;

    if (crossing <= nextAngle) {
      float t = (crossing - polarAngle) / stepAngle;
      float intersectionU = mix(u, nextU, t);
      if (intersectionU >= 1.0 / uDiskOuter && intersectionU <= 1.0 / INNER_DISK) {
        float radius = 1.0 / intersectionU;
        vec3 location = cos(crossing) * radial + sin(crossing) * tangent;
        float angle = atan(dot(location, uDiskY), dot(location, uDiskX));
        return packLens(vec2((radius - INNER_DISK) / (OUTER_DISK - INNER_DISK), angle / (2.0 * PI) + .5), 2.0);
      }
      crossing += PI;
    }

    if (nextU >= 1.0) return vec4(0.0);
    if (nextU <= 0.0) return packLens(vec2(0.0), 1.0);
    slope = halfSlope + .5 * stepAngle * acceleration(nextU);
    u = nextU;
    polarAngle = nextAngle;
  }

  return vec4(0.0);
}

vec4 radianceAt(vec3 hit, sampler2D gas, float outer, float momentum, float footprint) {
  if (hit.z == 2.0) {
    float radius = mix(INNER_DISK, OUTER_DISK, hit.x);
    return emitGas(gas, (hit.y - .5) * (2.0 * PI), radius, outer, momentum, footprint);
  }
  return hit.z == 0.0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0);
}

float unwrapAngle(float reference, float other) {
  return reference + fract(other - reference + .5) - .5;
}

vec4 filteredRadiance(sampler2D lensMap, sampler2D gas, vec2 uv, float outer, float momentum, float pixel) {
  vec2 grid = uv * uLensSize - .5;
  vec2 f = fract(grid);
  vec2 texel = 1.0 / uLensSize;
  vec2 base = (floor(grid) + .5) * texel;
  vec3 a = unpackLens(texture2D(lensMap, base));
  vec3 b = unpackLens(texture2D(lensMap, base + vec2(texel.x, 0.0)));
  vec3 c = unpackLens(texture2D(lensMap, base + vec2(0.0, texel.y)));
  vec3 d = unpackLens(texture2D(lensMap, base + texel));
  bool same = a.z == b.z && a.z == c.z && a.z == d.z;
  if (same && a.z < 2.0) return radianceAt(a, gas, outer, momentum, 16.0);
  if (same && a.z == 2.0) {
    b.y = unwrapAngle(a.y, b.y);
    c.y = unwrapAngle(a.y, c.y);
    d.y = unwrapAngle(a.y, d.y);
    vec2 delta = max(abs(a.xy - b.xy), max(abs(a.xy - c.xy), abs(a.xy - d.xy)));
    if (delta.x < .095 && delta.y < .105) {
      // The derivative of the bilinear hit radius gives a local disk
      // footprint without screen derivatives inside a divergent branch.
      vec2 gradient = vec2(mix(b.x - a.x, d.x - c.x, f.y), mix(c.x - a.x, d.x - b.x, f.x));
      float span = length(gradient) * uLensSize.x * pixel * (OUTER_DISK - INNER_DISK) / (outer - INNER_DISK);
      float footprint = clamp(span * 105.0, .8, 24.0);
      return radianceAt(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), gas, outer, momentum, footprint);
    }
  }
  // Average already-decoded radiance at silhouettes or image-order jumps.
  return mix(mix(radianceAt(a, gas, outer, momentum, 16.0), radianceAt(b, gas, outer, momentum, 16.0), f.x),
             mix(radianceAt(c, gas, outer, momentum, 16.0), radianceAt(d, gas, outer, momentum, 16.0), f.x), f.y);
}

#ifndef LENS_PASS
// Convolve narrow strands with a pixel footprint, preserving their energy.
float strand(float r, float radius, float pixel) {
  float variance = radius * radius + pixel * pixel / 6.0;
  return radius * inversesqrt(variance) * exp(-r * r / variance);
}

// Approximate unresolved higher-order disk images around the critical
// impact curve. Integrate their narrow profile over a screen pixel.
vec3 photonLight(vec3 angular, vec3 normal, float pixelSize) {
  float offset = length(angular) - CRITICAL_IMPACT;
  if (abs(offset) > .52) return vec3(0.0);
  float approach = clamp(.5 - .19 * dot(angular, normal), 0.0, 1.0);
  vec3 color = mix(vec3(1.0, .28, .064), vec3(1.0, .78, .43), approach);
  float ring = strand(offset - .012, .023, pixelSize);
  float halo = strand(offset - .048, .105, pixelSize);
  float shine = (ring * 2.1 + halo * .105) * (.36 + 1.35 * approach * approach);
  return color * shine;
}

// Project the disk normal into the lens plane, in horizon radii.
vec3 jetEmission(vec2 local, vec3 normal, float time, float seed, float opacity, float pixelSize) {
  if (uJetIntensity == 0.0) return vec3(0.0);
  vec3 axis = normal * uViewToSystem;
  float span = length(axis.xy);
  if (span < .08) return vec3(0.0);
  vec2 direction = axis.xy / span;
  vec2 point = local * uLensSpan;
  float along = dot(point, direction);
  float z = abs(along) / span;
  float side = dot(point, vec2(-direction.y, direction.x));
  float envelope = .12 + .056 * z;
  // Move the fade along the flow without stretching knots or changing their speed.
  float reach = .25 + .75 * uJetIntensity;
  if (z > 32.0 * reach || abs(along) < 2.35 || abs(side) > 3.8 * envelope) return vec3(0.0);

  // The fast spine and slower outer plasma arrive at different apparent speeds.
  float mu = sign(along) * axis.z;
  float delay = 1.0 - .88 * mu;
  float flow = z * delay - time * 10.0 + seed;
  float outerFlow = z * (1.0 - .55 * mu) - time * 6.25 + seed;
  float pulse = valueNoise(vec2(flow * .32, seed), 256.0);
  float eddy = valueNoise(vec2(outerFlow * .24, seed + 8.0), 256.0) - .5;

  // Standing compression zones get farther apart as the jet opens.
  float phase = 12.0 * log(1.0 + .14 * z) + seed;
  float shock = exp(5.5 * (cos(phase) - 1.0));
  float width = envelope * (1.0 - .25 * shock + .18 * eddy);
  float pixel = pixelSize / width;
  float x = side / width - .32 * eddy;
  float twist = .55 * outerFlow + .85 * eddy;
  float warp = valueNoise(vec2(outerFlow * .53, x * 2.3 + seed), 256.0) - .5;
  float r = x + .19 * warp;
  float fine = valueNoise(vec2(outerFlow * 1.4, r * 7.0 + seed), 256.0);
  float textureGain = 1.0 + .85 * warp + (fine - .5) * (1.0 - smoothstep(.08, .42, pixel));

  float knots = .38 + 2.5 * pulse * pulse * pulse + .6 * shock;
  float spine = strand(x - .09 * sin(twist), .22, pixel) * knots;
  float threads = strand(r - .52 * sin(twist), .115, pixel)
    + .76 * strand(r + .60 * sin(twist + .7), .14, pixel);
  float rim = strand(abs(r) - .84, .16, pixel);
  float sheath = exp(-1.6 * r * r);
  float halo = exp(-.42 * x * x);
  vec3 light = vec3(.83, .95, 1.0) * spine
    + vec3(.31, .66, 1.0) * threads * (.22 + .36 * pulse) * textureGain
    + vec3(.10, .36, 1.0) * (rim * .19 + sheath * (.34 + .38 * shock)) * textureGain
    + vec3(.15, .22, .62) * halo * .098;
  // Compress the Doppler contrast so the counterjet remains visible.
  float beam = min(3.2, 1.0 / (delay * delay));
  float fade = smoothstep(2.35, 3.65, abs(along)) * (1.0 - smoothstep(11.0 * reach, 32.0 * reach, z));
  float visibility = 1.0 - opacity * (1.0 - smoothstep(-.16, .16, mu));
  float brightness = uJetIntensity * uJetIntensity * uJetIntensity;
  return light * (brightness * beam * fade * visibility * 5.0 / (z + 1.0));
}

struct OpticalLayer {
  vec4 light;
  float depth;
};

OpticalLayer observeHole(sampler2D lensMap, sampler2D gas, vec2 screen, vec4 frame, vec4 lens, vec3 axisX, vec3 axisY, float outer) {
  vec2 local = (screen - frame.xy) / frame.zw;
  vec3 normal = cross(axisX, axisY);
  float pixelSize = 2.0 * uLensSpan / (frame.w * uImageHeight);
  if (max(abs(local.x), abs(local.y)) > 1.0) {
    return OpticalLayer(vec4(jetEmission(local, normal, uJetTime, outer, 0.0, pixelSize), 0.0), lens.z);
  }
  vec3 ray = normalize(uViewToSystem * vec3(local * uLensFrustum, -1.0));
  float inverseRadius = 1.0 / length(uObserver);
  vec3 radial = uObserver * inverseRadius;
  vec3 angular = cross(radial, ray) / (inverseRadius * sqrt(1.0 - inverseRadius));
  vec2 uv = local * .5 + .5;
  vec3 hit = unpackLens(texture2D(lensMap, uv));
  float depth = lens.z;
  if (hit.z == 2.0) {
    float radius = mix(INNER_DISK, OUTER_DISK, hit.x) * lens.w;
    float azimuth = (hit.y - .5) * (2.0 * PI);
    vec3 offset = radius * (cos(azimuth) * axisX + sin(azimuth) * axisY);
    depth += dot(offset, uViewToSystem[2]);
  }
  vec4 light = filteredRadiance(lensMap, gas, uv, outer, dot(angular, normal), 1.0 / (frame.w * uImageHeight));
  light.rgb += photonLight(angular, normal, pixelSize) * (1.0 - smoothstep(.025, .32, light.r));
  light.rgb += jetEmission(local, normal, uJetTime, outer, light.a, pixelSize);
  return OpticalLayer(light, depth);
}

float deflectionAt(float impact) {
  float offset = max(impact - CRITICAL_IMPACT, uDeflectionDomain.x);
  float unit = log(offset / uDeflectionDomain.x) / uDeflectionDomain.y;
  if (unit > 1.0) {
    float inverseImpact = 1.0 / impact;
    return inverseImpact * (2.0 + inverseImpact * (15.0 * PI / 16.0 + inverseImpact * 16.0 / 3.0));
  }
  float texel = (.5 + unit * (uDeflectionDomain.w - 1.0)) / uDeflectionDomain.w;
  vec2 angle = texture2D(uDeflection, vec2(texel, .5)).rg;
  return dot(angle, vec2(65280.0, 255.0)) * (uDeflectionDomain.z / 65535.0);
}

bool deflect(inout vec3 ray, vec3 crossing, vec4 lens) {
  vec3 offset = lens.xyz - crossing;
  vec3 inward = offset - ray * dot(ray, offset);
  float distance = length(inward);
  float impact = distance / lens.w;
  if (impact <= CRITICAL_IMPACT) return false;

  float angle = deflectionAt(impact);
  inward /= distance;
  ray = ray * cos(angle) + inward * sin(angle);
  return true;
}

struct BinaryRay {
  vec3 skyDirection;
  vec2 rearScreen;
  vec3 frontCrossing;
  vec3 between;
  vec3 rearCrossing;
  bool reachesRear;
  bool reachesSky;
  bool reachesBetween;
};

BinaryRay traceBinary(vec3 direction, vec4 front, vec4 rear, bool single) {
  vec3 frontCrossing = direction * (front.z / direction.z);
  bool escapes = deflect(direction, frontCrossing, front);
  bool reachesBetween = escapes && direction.z < -.0001;
  BinaryRay path = BinaryRay(direction, vec2(0.0), frontCrossing, direction, frontCrossing, false, escapes, reachesBetween);
  if (single || !reachesBetween) return path;

  path.rearCrossing = frontCrossing + direction * ((rear.z - frontCrossing.z) / direction.z);
  path.rearScreen = path.rearCrossing.xy / (-rear.z * uFrustum);
  path.reachesRear = true;
  path.reachesSky = deflect(direction, path.rearCrossing, rear);
  path.skyDirection = direction;
  return path;
}

vec2 projectRayAt(vec3 origin, vec3 segment, float depth) {
  vec3 crossing = origin + segment * ((depth - origin.z) / segment.z);
  return crossing.xy / (-depth * uFrustum);
}

bool intersectsRayBounds(vec2 a, vec2 b, vec4 bounds, vec2 guard) {
  return all(greaterThanEqual(max(a, b) + guard, bounds.xy))
    && all(lessThanEqual(min(a, b) - guard, bounds.zw));
}

bool intersectsRaySegment(vec3 origin, vec3 direction, vec4 depths, vec4 bounds) {
  if (depths.w == 0.0 || direction.z >= -.0001) return false;
  vec2 a = projectRayAt(origin, direction, depths.x);
  vec2 b = projectRayAt(origin, direction, depths.y);
  // Along a fixed ray segment the projected coordinates are affine in inverse depth.
  // Pad the endpoint hull for rounding in the exact per-source projection.
  vec2 guard = .00001 * (1.0 + max(abs(a), abs(b)) + abs(origin.xy / (depths.x * uFrustum)));
  return intersectsRayBounds(a, b, bounds, guard);
}

vec4 sampleOrbiter(int index, BinaryRay path, float front, float rear, bool single) {
  vec4 source = uOrbiterMetadata[index];
  vec2 screen = vScreen;
  if (source.x < front) {
    bool between = single || source.x >= rear;
    vec3 origin = between ? path.frontCrossing : path.rearCrossing;
    vec3 segment = between ? path.between : path.skyDirection;
    if (!path.reachesBetween || (!between && (!path.reachesRear || !path.reachesSky)) || segment.z >= -.0001) {
      return vec4(0.0);
    }
    vec3 crossing = origin + segment * ((source.x - origin.z) / segment.z);
    screen = crossing.xy / (-source.x * uFrustum);
  }
  vec4 bounds = uOrbiterBounds[index];
  vec2 local = (screen - bounds.xy) / (bounds.zw - bounds.xy);
  if (any(lessThan(local, vec2(0.0))) || any(greaterThan(local, vec2(1.0)))) return vec4(0.0);
  vec2 tile = vec2(mod(source.y, ATLAS_COLUMNS), floor(source.y / ATLAS_COLUMNS));
  vec2 uv = (tile + clamp(local, vec2(.5 / ATLAS_TILE), vec2(1.0 - .5 / ATLAS_TILE))) / vec2(ATLAS_COLUMNS, ATLAS_ROWS);
  return texture2D(uOrbiterAtlas, uv);
}

void blendLayer(inout vec3 radiance, inout float transmission, vec4 light) {
  radiance += transmission * light.rgb;
  transmission *= 1.0 - light.a;
}
#endif

void main() {
#ifdef LENS_PASS
  vec3 ray = normalize(uViewToSystem * vec3(vScreen * uLensFrustum, -1.0));
  gl_FragColor = trace(ray);
#else
  vec2 screen = vScreen;
  bool single = uSecondaryLens.w == 0.0;
  if (single) {
    vec2 offset = (screen - uPrimary.xy) * uFrustum;
    float radius = length((screen - uPrimary.xy) / uPrimary.zw);
    vec2 shear = vec2(dot(uMerger.zw, offset), dot(vec2(uMerger.w, -uMerger.z), offset));
    screen += shear * (1.0 - smoothstep(.18, .6, radius)) / uFrustum;
  }
  vec3 ray = normalize(vec3(screen * uFrustum, -1.0));
  bool minorFirst = !single && uSecondaryNear > .5;
  vec4 nearLens = minorFirst ? uSecondaryLens : uPrimaryLens;
  vec4 farLens = minorFirst ? uPrimaryLens : uSecondaryLens;
  BinaryRay path = traceBinary(ray, nearLens, farLens, single);
  OpticalLayer nearLight;
  OpticalLayer farLight = OpticalLayer(vec4(0.0), farLens.z);
  if (minorFirst) {
    nearLight = observeHole(uMinorLensMap, uMinorGas, screen, uSecondary, uSecondaryLens, uMinorDiskX, uMinorDiskY, uMinorOuter);
    nearLight.light.rgb *= uMerger.y;
    if (path.reachesRear) {
      farLight = observeHole(uLensMap, uMajorGas, path.rearScreen, uPrimary, uPrimaryLens, uMajorDiskX, uMajorDiskY, uMajorOuter);
      farLight.light.rgb *= uMerger.x;
    }
  } else {
    nearLight = observeHole(uLensMap, uMajorGas, screen, uPrimary, uPrimaryLens, uMajorDiskX, uMajorDiskY, uMajorOuter);
    nearLight.light.rgb *= uMerger.x;
    if (path.reachesRear) {
      farLight = observeHole(uMinorLensMap, uMinorGas, path.rearScreen, uSecondary, uSecondaryLens, uMinorDiskX, uMinorDiskY, uMinorOuter);
      farLight.light.rgb *= uMerger.y;
    }
  }

  vec3 skyDirection = uViewToSystem * path.skyDirection;
  vec2 skyUV = skyCoordinates(skyDirection);
  vec2 skyDx = dFdx(skyUV * STAR_GRID);
  vec2 skyDy = dFdy(skyUV * STAR_GRID);
  float skyArea = abs(dot(ray, cross(dFdx(ray), dFdy(ray)))) * (STAR_GRID.x * STAR_GRID.y / (4.0 * PI));
  vec3 sky = path.reachesSky ? distantSky(skyDirection, skyUV, skyDx, skyDy, skyArea) : vec3(0.0);
  if (path.reachesRear && farLight.depth > nearLight.depth) {
    OpticalLayer first = nearLight;
    nearLight = farLight;
    farLight = first;
  }
  vec3 radiance = vec3(0.0);
  float transmission = 1.0;
  bool drewNear = false;
  bool drewFar = false;
  int covered = 0;
  vec4 frontDepth = uOrbiterDepthRanges[0];
  vec4 middleDepth = uOrbiterDepthRanges[1];
  vec4 rearDepth = uOrbiterDepthRanges[2];
  bool frontSource = frontDepth.w > 0.0
    && intersectsRayBounds(vScreen, vScreen, uOrbiterRayBounds[0], vec2(.00001));
  bool middleSource = path.reachesBetween && intersectsRaySegment(path.frontCrossing, path.between, middleDepth, uOrbiterRayBounds[1]);
  bool rearSource = path.reachesRear && path.reachesSky
    && intersectsRaySegment(path.rearCrossing, path.skyDirection, rearDepth, uOrbiterRayBounds[2]);
  int first = int(frontSource ? frontDepth.z : middleSource ? middleDepth.z : rearDepth.z);
  int end = int(rearSource ? rearDepth.w : middleSource ? middleDepth.w : frontSource ? frontDepth.w : 0.0);
  for (int index = first; index < end; index++) {
    if (!middleSource && index >= int(middleDepth.z) && index < int(middleDepth.w)) {
      continue;
    }
    vec4 source = uOrbiterMetadata[index];
    if (transmission < .001) break;
    if (!drewNear && nearLight.depth >= source.x) {
      blendLayer(radiance, transmission, nearLight.light);
      drewNear = true;
    }
    if (!drewFar && farLight.depth >= source.x) {
      blendLayer(radiance, transmission, farLight.light);
      drewFar = true;
    }
    if (transmission < .001) break;
    vec4 image = sampleOrbiter(index, path, nearLens.z, farLens.z, single);
    if (source.z > 0.0 && transmission * max(image.a, max(image.r, max(image.g, image.b))) > .07) {
      covered |= 1 << (int(source.z) - 1);
    }
    if (source.w > .5) image.a = 0.0;
    blendLayer(radiance, transmission, image);
  }
  if (!drewNear) blendLayer(radiance, transmission, nearLight.light);
  if (!drewFar) blendLayer(radiance, transmission, farLight.light);
  radiance += transmission * sky;
  // Square-root encoding retains dark values on portable RGBA8 targets.
  opticalColor = vec4(sqrt(clamp(radiance * .125, 0.0, 1.0)), 1.0);
  // The high bit keeps occupied pixels nonzero when filtering even the smallest ID.
  int tagged = covered == 0 ? 0 : COVERAGE_OCCUPIED | covered;
  orbiterCoverage = vec4(float(tagged) / 255.0, 0.0, 0.0, 1.0);
#endif
}
