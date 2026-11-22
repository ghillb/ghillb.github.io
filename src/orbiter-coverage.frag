uniform sampler2D uCoverageSource;
layout(location = 0) out vec4 coverage;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * COVERAGE_BLOCK;
  ivec2 limit = textureSize(uCoverageSource, 0);
  int mask = 0;
  int representative = 255;
  vec2 total = vec2(0.0);
  float count = 0.0;
  // Any occupied texel contributes at least one quarter of the high tag bit.
  // Only fetch exact ID bits in groups with a nonzero bilinear sample.
  vec2 texel = 1.0 / vec2(limit);
  for (int y = 0; y < COVERAGE_BLOCK; y += 2) {
    for (int x = 0; x < COVERAGE_BLOCK; x += 2) {
      ivec2 corner = base + ivec2(x, y);
      if (corner.x >= limit.x || corner.y >= limit.y) continue;
      if (textureLod(uCoverageSource, (vec2(corner) + 1.0) * texel, 0.0).r == 0.0) continue;
      for (int dy = 0; dy < 2; dy++) {
        for (int dx = 0; dx < 2; dx++) {
          ivec2 pixel = corner + ivec2(dx, dy);
          if (pixel.x >= limit.x || pixel.y >= limit.y) continue;
          int ids = int(round(texelFetch(uCoverageSource, pixel, 0).r * 255.0)) & (COVERAGE_OCCUPIED - 1);
          if (ids == 0) continue;
          mask |= ids;
          int index = 0;
          while ((ids & (1 << index)) == 0) index++;
          if (index < representative) {
            representative = index;
            total = vec2(0.0);
            count = 0.0;
          }
          if (index == representative) {
            total += vec2(x + dx, y + dy) + .5;
            count += 1.0;
          }
        }
      }
    }
  }
  vec2 offset = total / (max(1.0, count) * float(COVERAGE_BLOCK));
  coverage = vec4(float(mask) / 255.0, offset, float(representative) / 255.0);
}
