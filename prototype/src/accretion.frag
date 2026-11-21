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
uniform vec4 uPrimary;
uniform vec4 uSecondary;
uniform float uSecondaryNear;
varying vec2 vScreen;

const float PI = 3.14159265359;
const float OUTER_DISK = 8.8;
const float INNER_DISK = 3.0;
const float CRITICAL_IMPACT = 2.598076;

float hash(vec2 point) {
  vec3 p = fract(vec3(point.xyx) * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 blend = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(cell), hash(cell + vec2(1, 0)), blend.x),
    mix(hash(cell + vec2(0, 1)), hash(cell + vec2(1, 1)), blend.x),
    blend.y
  );
}

float starLayer(vec2 sky, float density, float threshold) {
  vec2 p = sky * density;
  vec2 cell = floor(p);
  float seed = hash(cell);
  if (seed < threshold) return 0.0;
  vec2 center = vec2(hash(cell + 17.3), hash(cell - 29.2)) * .68 + .16;
  vec2 d = fract(p) - center;
  float radius = dot(d, d);
  return exp(-radius * (52.0 + seed * 150.0)) * pow((seed - threshold) / (1.0 - threshold), 2.4);
}

vec3 distantSky(vec3 direction) {
  vec2 sky = direction.xy / (1.12 + .54 * abs(direction.z));
  float dust = valueNoise(sky * 16.0 + 7.0) * valueNoise(sky * 6.0 - 12.0);
  float fine = starLayer(sky, 295.0, .918);
  float large = starLayer(sky + .113, 138.0, .981);
  vec3 blackSky = vec3(.0018, .00135, .00112);
  return blackSky * (.63 + .76 * dust)
    + fine * vec3(.075, .049, .029)
    + large * vec3(.21, .161, .115);
}

// Density and temperature come from the numerical gas tracers, in the
// same disk coordinates as the geodesic intersection.
vec4 emitGas(sampler2D gas, float angle, float radius, float outer, float angularMomentum) {
  float radial = (radius - INNER_DISK) / (outer - INNER_DISK);
  vec2 samplePosition = vec2(angle / (2.0 * PI), radial);
  vec2 matter = texture2D(gas, samplePosition).rg;
  float edge = smoothstep(0.0, .035, radial) * (1.0 - smoothstep(.91, 1.0, radial));
  float density = matter.r * edge;
  float omega = inversesqrt(2.0 * radius * radius * radius);
  float shift = sqrt(max(.1, 1.0 - 1.5 / radius)) / max(.44, 1.0 + omega * angularMomentum);
  float beam = pow(clamp(shift, .39, 1.55), 3.0);
  float heat = clamp((matter.g - .082) * 3.9 * shift, 0.0, 1.0);
  vec3 ember = mix(vec3(.74, .067, .006), vec3(1.0, .37, .064), smoothstep(.13, .61, heat));
  vec3 spectrum = mix(ember, vec3(1.0, .84, .56), smoothstep(.57, 1.0, heat));
  vec3 emission = spectrum * density * beam * (2.05 + heat * 4.8);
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

  if (radialComponent >= 0.0 || impact > OUTER_DISK + 2.15) return packLens(ray.xy * .5 + .5, 1.0);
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
    if (nextU <= 0.0) {
      float escapedAngle = mix(polarAngle, nextAngle, u / (u - nextU));
      vec3 escaped = cos(escapedAngle) * radial + sin(escapedAngle) * tangent;
      return packLens(escaped.xy * .5 + .5, 1.0);
    }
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

vec4 observeHole(sampler2D lensMap, sampler2D gas, vec4 frame, vec3 normal, float outer) {
  vec2 local = (vScreen - frame.xy) / frame.zw;
  if (max(abs(local.x), abs(local.y)) > 1.0) return vec4(0.0);
  vec3 ray = normalize(uViewToSystem * vec3(local * uLensFrustum, -1.0));
  float inverseRadius = 1.0 / length(uObserver);
  vec3 radial = uObserver * inverseRadius;
  vec3 angular = cross(radial, ray) / (inverseRadius * sqrt(1.0 - inverseRadius));
  return filteredRadiance(lensMap, gas, local * .5 + .5, outer, dot(angular, normal));
}

vec3 bentSky(sampler2D lensMap, vec4 frame, vec3 unbent) {
  vec2 local = (vScreen - frame.xy) / frame.zw;
  // Deflect the background only around this compact patch. The two
  // spacetime solutions are independent, so no cross-lensing is applied.
  if (length(local) > .54) return unbent;
  vec3 hit = unpackLens(texture2D(lensMap, local * .5 + .5));
  if (hit.z != 1.0) return unbent;
  vec2 xy = hit.xy * 2.0 - 1.0;
  vec3 direction = vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy))));
  return mix(unbent, distantSky(direction), .50 * (1.0 - smoothstep(.32, .54, length(local))));
}

void main() {
#ifdef LENS_PASS
  vec3 ray = normalize(uViewToSystem * vec3(vScreen * uLensFrustum, -1.0));
  gl_FragColor = trace(ray);
#else
  vec3 ray = normalize(uViewToSystem * vec3(vScreen * uFrustum, -1.0));
  vec3 sky = distantSky(ray);
  if (uSecondaryNear > .5) {
    sky = bentSky(uMinorLensMap, uSecondary, bentSky(uLensMap, uPrimary, sky));
  } else {
    sky = bentSky(uLensMap, uPrimary, bentSky(uMinorLensMap, uSecondary, sky));
  }
  vec4 primary = observeHole(uLensMap, uMajorGas, uPrimary, uMajorNormal, uMajorOuter);
  vec4 secondary = observeHole(uMinorLensMap, uMinorGas, uSecondary, uMinorNormal, uMinorOuter);
  vec3 radiance;
  if (uSecondaryNear > .5) {
    radiance = secondary.rgb + (1.0 - secondary.a) * (primary.rgb + (1.0 - primary.a) * sky);
  } else {
    radiance = primary.rgb + (1.0 - primary.a) * (secondary.rgb + (1.0 - secondary.a) * sky);
  }
  // Square-root encoding retains dark values on portable RGBA8 targets.
  gl_FragColor = vec4(sqrt(clamp(radiance * .125, 0.0, 1.0)), 1.0);
#endif
}
