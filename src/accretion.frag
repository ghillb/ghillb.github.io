uniform mat3 uViewToSystem;
uniform vec3 uObserver;
uniform vec2 uFrustum;
uniform vec2 uLensFrustum;
uniform sampler2D uLensMap;
uniform sampler2D uMinorLensMap;
uniform vec2 uLensSize;
uniform vec3 uDiskX;
uniform vec3 uDiskY;
uniform vec3 uMajorNormal;
uniform vec3 uMinorNormal;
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
uniform float uSecondaryNear;
uniform float uTidalDisk;
uniform float uClassicSky;
uniform vec4 uMerger;
varying vec2 vScreen;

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

const vec2 STAR_GRID = vec2(768.0, 384.0);

vec2 skyCoordinates(vec3 direction) {
  float longitude = abs(direction.x) + abs(direction.z) > .000001 ? atan(direction.x, -direction.z) : 0.0;
  return vec2(longitude / (2.0 * PI) + .5, direction.y * .5 + .5);
}

vec3 starAt(vec2 cell, vec2 position, vec2 dx, vec2 dy, float inverseDeterminant) {
  if (cell.y < 0.0 || cell.y >= STAR_GRID.y) return vec3(0.0);
  vec2 key = vec2(mod(cell.x, STAR_GRID.x), cell.y);
  float seed = hash(key);
  if (seed < .951) return vec3(0.0);
  vec2 center = cell + .20 + .60 * vec2(hash(key + 17.3), hash(key - 29.2));
  vec2 offset = center - position;
  vec2 pixels = vec2(offset.x * dy.y - offset.y * dy.x, dx.x * offset.y - dx.y * offset.x) * inverseDeterminant;
  float rank = (seed - .951) / .049;
  float width = .44 + .14 * rank;
  float response = exp(-.5 * dot(pixels, pixels) / (width * width));
  vec3 tint = mix(vec3(.64, .79, 1.0), vec3(1.0, .86, .70), hash(key + 43.7));
  return tint * response * (.010 + .51 * pow(rank, 4.0));
}

vec3 pointStars(vec2 position, vec2 dx, vec2 dy, float unlensedArea) {
  // Keep the footprint continuous across the longitude seam.
  dx.x -= STAR_GRID.x * round(dx.x / STAR_GRID.x);
  dy.x -= STAR_GRID.x * round(dy.x / STAR_GRID.x);
  float determinant = dx.x * dy.y - dx.y * dy.x;
  vec2 extent = 1.55 * (abs(dx) + abs(dy));
  float span = max(extent.x, extent.y);
  // Near a caustic, a pixel can cover too many cells for a local approximation.
  if (abs(determinant) < .000001 || span >= 1.60) return vec3(0.0);
  vec2 low = floor(position - extent + .20);
  vec2 high = floor(position + extent - .20);
  if (any(greaterThan(low, high))) return vec3(0.0);

  // Map subpixel source offsets through the inverse local sky Jacobian.
  float inverse = 1.0 / determinant;
  vec3 stars = vec3(0.0);
  for (float row = low.y; row <= high.y; row += 1.0) {
    for (float col = low.x; col <= high.x; col += 1.0) {
      stars += starAt(vec2(col, row), position, dx, dy, inverse);
    }
  }
  float magnification = clamp(sqrt(unlensedArea / abs(determinant)), .68, 2.25);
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

vec3 distantSky(vec3 direction, vec2 sky, vec2 dx, vec2 dy, float unlensedArea) {
  float dust = valueNoise(sky * vec2(80.0, 40.0) + 7.0, 80.0);
  float clouds = valueNoise(sky * vec2(29.0, 15.0) - 12.0, 29.0);
  float latitude = dot(direction, vec3(-.23, .958, .169)) * 13.0;
  float band = exp(-latitude * latitude) * (.24 + .76 * clouds);
  vec3 stars;
  if (uClassicSky > .5) {
    float fine = classicStarLayer(sky, 536.0, .908 - band * .065);
    float large = classicStarLayer(sky + .113, 274.0, .979);
    stars = fine * vec3(.093, .082, .078) * (1.0 + band * .62) + large * vec3(.26, .21, .17);
  } else {
    stars = pointStars(sky * STAR_GRID, dx, dy, unlensedArea) * (1.0 + band * .42);
  }
  vec3 blackSky = vec3(.0014, .0011, .00094);
  return blackSky * (.72 + .54 * clouds)
    + band * (.21 + .79 * dust * dust) * vec3(.0032, .0025, .0020)
    + stars;
}

// Density and temperature come from the numerical gas tracers, in the
// same disk coordinates as the geodesic intersection.
vec4 emitGas(sampler2D gas, float angle, float radius, float outer, float angularMomentum) {
  float radial = (radius - INNER_DISK) / (outer - INNER_DISK);
  vec2 samplePosition = vec2(angle / (2.0 * PI), radial);
  vec3 matter = texture2D(gas, samplePosition).rgb;
  float omega = inversesqrt(2.0 * radius * radius * radius);
  float shift = sqrt(max(.1, 1.0 - 1.5 / radius)) / max(.44, 1.0 + omega * angularMomentum);
  float beam = pow(clamp(shift, .39, 1.55), 3.0);
  if (uTidalDisk < .5) {
    float density = matter.r * smoothstep(0.0, .035, radial) * (1.0 - smoothstep(.91, 1.0, radial));
    float heat = clamp((matter.g - .082) * 3.9 * shift, 0.0, 1.0);
    vec3 ember = mix(vec3(.74, .067, .006), vec3(1.0, .37, .064), smoothstep(.13, .61, heat));
    vec3 spectrum = mix(ember, vec3(1.0, .84, .56), smoothstep(.57, 1.0, heat));
    return vec4(spectrum * density * beam * (2.05 + heat * 4.8), min(1.0, density * 3.0));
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
  vec3 ember = mix(vec3(.74, .055, .005), vec3(1.0, .26, .040), smoothstep(.13, .70, heat));
  vec3 spectrum = mix(ember, vec3(1.0, .70, .38), smoothstep(.68, .99, heat));
  float power = (.58 + 2.10 * viscousFlux) * (1.0 - .48 * trough) + crest * (2.9 + 1.5 * stirring);
  vec3 emission = spectrum * density * beam * power;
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

vec4 radianceAt(vec3 hit, sampler2D gas, float outer, float momentum) {
  if (hit.z == 2.0) {
    float radius = mix(INNER_DISK, OUTER_DISK, hit.x);
    return emitGas(gas, (hit.y - .5) * (2.0 * PI), radius, outer, momentum);
  }
  return hit.z == 0.0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0);
}

float unwrapAngle(float reference, float other) {
  return reference + fract(other - reference + .5) - .5;
}

vec4 filteredRadiance(sampler2D lensMap, sampler2D gas, vec2 uv, float outer, float momentum) {
  vec2 grid = uv * uLensSize - .5;
  vec2 f = fract(grid);
  vec2 texel = 1.0 / uLensSize;
  vec2 base = (floor(grid) + .5) * texel;
  vec3 a = unpackLens(texture2D(lensMap, base));
  vec3 b = unpackLens(texture2D(lensMap, base + vec2(texel.x, 0.0)));
  vec3 c = unpackLens(texture2D(lensMap, base + vec2(0.0, texel.y)));
  vec3 d = unpackLens(texture2D(lensMap, base + texel));
  bool same = a.z == b.z && a.z == c.z && a.z == d.z;
  if (same && a.z < 2.0) return radianceAt(a, gas, outer, momentum);
  if (same && a.z == 2.0) {
    b.y = unwrapAngle(a.y, b.y);
    c.y = unwrapAngle(a.y, c.y);
    d.y = unwrapAngle(a.y, d.y);
    vec2 delta = max(abs(a.xy - b.xy), max(abs(a.xy - c.xy), abs(a.xy - d.xy)));
    if (delta.x < .095 && delta.y < .105) {
      return radianceAt(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), gas, outer, momentum);
    }
  }
  // Average already-decoded radiance at silhouettes or image-order jumps.
  return mix(mix(radianceAt(a, gas, outer, momentum), radianceAt(b, gas, outer, momentum), f.x),
             mix(radianceAt(c, gas, outer, momentum), radianceAt(d, gas, outer, momentum), f.x), f.y);
}

vec4 observeHole(sampler2D lensMap, sampler2D gas, vec2 screen, vec4 frame, vec3 normal, float outer) {
  vec2 local = (screen - frame.xy) / frame.zw;
  if (max(abs(local.x), abs(local.y)) > 1.0) return vec4(0.0);
  vec3 ray = normalize(uViewToSystem * vec3(local * uLensFrustum, -1.0));
  float inverseRadius = 1.0 / length(uObserver);
  vec3 radial = uObserver * inverseRadius;
  vec3 angular = cross(radial, ray) / (inverseRadius * sqrt(1.0 - inverseRadius));
  return filteredRadiance(lensMap, gas, local * .5 + .5, outer, dot(angular, normal));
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
  bool reachesRear;
  bool reachesSky;
};

BinaryRay traceBinary(vec3 direction, vec4 front, vec4 rear) {
  vec3 crossing = direction * (front.z / direction.z);
  if (!deflect(direction, crossing, front)) {
    return BinaryRay(direction, vec2(0.0), false, false);
  }
  if (direction.z >= -.0001) {
    return BinaryRay(direction, vec2(0.0), false, true);
  }

  // The first bend changes the impact point at the second lens plane.
  crossing += direction * ((rear.z - crossing.z) / direction.z);
  vec2 rearScreen = crossing.xy / (-rear.z * uFrustum);
  bool escapes = deflect(direction, crossing, rear);
  return BinaryRay(direction, rearScreen, true, escapes);
}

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
  vec4 frontLight;
  vec4 rearLight = vec4(0.0);
  BinaryRay path;

  if (single) {
    vec3 direction = ray;
    bool escapes = deflect(direction, ray * (uPrimaryLens.z / ray.z), uPrimaryLens);
    path = BinaryRay(direction, vec2(0.0), false, escapes);
    frontLight = observeHole(uLensMap, uMajorGas, screen, uPrimary, uMajorNormal, uMajorOuter);
    frontLight.rgb *= uMerger.x;
  } else if (uSecondaryNear > .5) {
    path = traceBinary(ray, uSecondaryLens, uPrimaryLens);
    frontLight = observeHole(uMinorLensMap, uMinorGas, vScreen, uSecondary, uMinorNormal, uMinorOuter);
    frontLight.rgb *= uMerger.y;
    if (path.reachesRear) {
      rearLight = observeHole(uLensMap, uMajorGas, path.rearScreen, uPrimary, uMajorNormal, uMajorOuter);
      rearLight.rgb *= uMerger.x;
    }
  } else {
    path = traceBinary(ray, uPrimaryLens, uSecondaryLens);
    frontLight = observeHole(uLensMap, uMajorGas, vScreen, uPrimary, uMajorNormal, uMajorOuter);
    frontLight.rgb *= uMerger.x;
    if (path.reachesRear) {
      rearLight = observeHole(uMinorLensMap, uMinorGas, path.rearScreen, uSecondary, uMinorNormal, uMinorOuter);
      rearLight.rgb *= uMerger.y;
    }
  }

  vec3 skyDirection = uViewToSystem * path.skyDirection;
  vec2 skyUV = skyCoordinates(skyDirection);
  vec2 skyDx = dFdx(skyUV * STAR_GRID);
  vec2 skyDy = dFdy(skyUV * STAR_GRID);
  float skyArea = abs(dot(ray, cross(dFdx(ray), dFdy(ray)))) * (STAR_GRID.x * STAR_GRID.y / (4.0 * PI));
  vec3 sky = path.reachesSky ? distantSky(skyDirection, skyUV, skyDx, skyDy, skyArea) : vec3(0.0);
  vec3 radiance = frontLight.rgb + (1.0 - frontLight.a) * (rearLight.rgb + (1.0 - rearLight.a) * sky);
  // Square-root encoding retains dark values on portable RGBA8 targets.
  gl_FragColor = vec4(sqrt(clamp(radiance * .125, 0.0, 1.0)), 1.0);
#endif
}
