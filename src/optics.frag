uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform vec2 uStep;
varying vec2 vScreen;

vec3 decode(vec3 encoded) {
  return encoded * encoded * 8.0;
}

vec3 sampleLight(vec2 uv) {
  vec3 light = decode(texture2D(uImage, uv).rgb);
#ifdef BLOOM_PREFILTER
  float peak = max(light.r, max(light.g, light.b));
  light *= smoothstep(.16, 1.24, peak);
#endif
  return light;
}

void main() {
  vec2 uv = vScreen * .5 + .5;
#ifdef BLOOM_PASS
  // Cover all four quadrants of the source pixel footprint before decimation.
  vec2 diagonal = uStep * vec2(1.0, -1.0);
  vec3 light = sampleLight(uv - uStep) + sampleLight(uv + uStep)
    + sampleLight(uv - diagonal) + sampleLight(uv + diagonal);
#ifdef BLOOM_UP
  // Eight-point tent filter, then blend in the next finer octave.
  vec2 x = vec2(2.0 * uStep.x, 0.0);
  vec2 y = vec2(0.0, 2.0 * uStep.y);
  light = (2.0 * light + sampleLight(uv - x) + sampleLight(uv + x)
    + sampleLight(uv - y) + sampleLight(uv + y)) / 12.0;
  light = mix(light, decode(texture2D(uBloom, uv).rgb), .27);
#else
  light *= .25;
#endif
  gl_FragColor = vec4(sqrt(clamp(light * .125, 0.0, 1.0)), 1.0);
#else
  vec3 radiance = decode(texture2D(uImage, uv).rgb);
  vec3 spill = decode(texture2D(uBloom, uv).rgb);
  // Retain a deep black point inside the shadow, even next to a hot disk.
  float exposure = .025 + .975 * smoothstep(.0, .0034, radiance.r + radiance.g + radiance.b);
  vec3 color = 1.0 - exp(-(radiance + spill * vec3(.30, .218, .18) * exposure));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
#endif
}
