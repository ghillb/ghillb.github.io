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
  light *= smoothstep(.34, 1.64, peak);
#endif
  return light;
}

void main() {
  vec2 uv = vScreen * .5 + .5;
#ifdef BLOOM_PASS
  // Separable, quarter-resolution optical spill. The main image stays sharp.
  vec3 color = sampleLight(uv) * .227027;
  color += (sampleLight(uv + uStep * 1.384615) + sampleLight(uv - uStep * 1.384615)) * .316216;
  color += (sampleLight(uv + uStep * 3.230769) + sampleLight(uv - uStep * 3.230769)) * .070270;
  gl_FragColor = vec4(sqrt(clamp(color * .125, 0.0, 1.0)), 1.0);
#else
  vec3 radiance = decode(texture2D(uImage, uv).rgb);
  vec3 bloom = decode(texture2D(uBloom, uv).rgb);
  vec3 color = 1.0 - exp(-(radiance + bloom * .18));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
#endif
}
