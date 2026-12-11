@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;

struct Screen {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn fullScreen(@builtin(vertex_index) index: u32) -> Screen {
  let xy = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - vec2f(1.0);
  return Screen(vec4f(xy, 0.0, 1.0), vec2f(xy.x, -xy.y) * .5 + vec2f(.5));
}

fn decode(encoded: vec3f) -> vec3f { return encoded * encoded * 8.0; }

fn sampleLight(uv: vec2f, prefilter: bool) -> vec3f {
  var light = decode(textureSampleLevel(image, linearSampler, uv, 0.0).rgb);
  if (prefilter) {
    let peak = max(light.r, max(light.g, light.b));
    light *= smoothstep(.16, 1.24, peak);
  }
  return light;
}

fn quadrants(uv: vec2f, step: vec2f, prefilter: bool) -> vec3f {
  let diagonal = step * vec2f(1.0, -1.0);
  return sampleLight(uv - step, prefilter) + sampleLight(uv + step, prefilter)
    + sampleLight(uv - diagonal, prefilter) + sampleLight(uv + diagonal, prefilter);
}

fn encode(light: vec3f) -> vec4f {
  return vec4f(sqrt(clamp(light * .125, vec3f(0.0), vec3f(1.0))), 1.0);
}

@fragment fn prefilter(input: Screen) -> @location(0) vec4f {
  let step = vec2f(1.0) / vec2f(textureDimensions(image));
  return encode(.25 * quadrants(input.uv, step, true));
}

@fragment fn reduce(input: Screen) -> @location(0) vec4f {
  let step = vec2f(.5) / vec2f(textureDimensions(image));
  return encode(.25 * quadrants(input.uv, step, false));
}

@fragment fn expand(input: Screen) -> @location(0) vec4f {
  let step = vec2f(.78) / vec2f(textureDimensions(image));
  let x = vec2f(2.0 * step.x, 0.0);
  let y = vec2f(0.0, 2.0 * step.y);
  let uv = input.uv;
  let light = (2.0 * quadrants(uv, step, false)
    + sampleLight(uv - x, false) + sampleLight(uv + x, false)
    + sampleLight(uv - y, false) + sampleLight(uv + y, false)) / 12.0;
  let finer = decode(textureSampleLevel(glow, linearSampler, uv, 0.0).rgb);
  return encode(mix(light, finer, .27));
}

@fragment fn output(input: Screen) -> @location(0) vec4f {
  let light = decode(textureSampleLevel(image, linearSampler, input.uv, 0.0).rgb);
  let bloom = decode(textureSampleLevel(glow, linearSampler, input.uv, 0.0).rgb);
  let exposure = .025 + .975 * smoothstep(.0, .0034, light.r + light.g + light.b);
  let color = vec3f(1.0) - exp(-(light + bloom * vec3f(.30, .218, .18) * exposure));
  let srgb = select(1.055 * pow(color, vec3f(1.0 / 2.4)) - vec3f(.055), color * 12.92, color <= vec3f(.0031308));
  return vec4f(srgb, 1.0);
}
