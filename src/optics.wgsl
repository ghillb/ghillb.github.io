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
    light *= smoothstep(.34, 1.64, peak);
  }
  return light;
}

fn blur(uv: vec2f, step: vec2f, prefilter: bool) -> vec4f {
  var light = sampleLight(uv, prefilter) * .227027;
  light += (sampleLight(uv + step * 1.384615, prefilter) + sampleLight(uv - step * 1.384615, prefilter)) * .316216;
  light += (sampleLight(uv + step * 3.230769, prefilter) + sampleLight(uv - step * 3.230769, prefilter)) * .070270;
  return vec4f(sqrt(clamp(light * .125, vec3f(0.0), vec3f(1.0))), 1.0);
}

@fragment fn horizontal(input: Screen) -> @location(0) vec4f {
  let width = max(1.0, floor(f32(textureDimensions(image).x) / 4.0 + .5));
  return blur(input.uv, vec2f(1.55 / width, 0.0), true);
}

@fragment fn vertical(input: Screen) -> @location(0) vec4f {
  return blur(input.uv, vec2f(0.0, 1.55 / f32(textureDimensions(image).y)), false);
}

@fragment fn output(input: Screen) -> @location(0) vec4f {
  let light = decode(textureSampleLevel(image, linearSampler, input.uv, 0.0).rgb);
  let bloom = decode(textureSampleLevel(glow, linearSampler, input.uv, 0.0).rgb);
  let color = vec3f(1.0) - exp(-(light + bloom * .18));
  let srgb = select(1.055 * pow(color, vec3f(1.0 / 2.4)) - vec3f(.055), color * 12.92, color <= vec3f(.0031308));
  return vec4f(srgb, 1.0);
}
