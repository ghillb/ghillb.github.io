import { expect, test } from "bun:test";
import { createTurbulence, downsample, turbulenceSize } from "../src/turbulence";

test("the two renderers receive the same periodic noise and star field", () => {
  const first = createTurbulence();
  const second = createTurbulence();
  expect(first.length).toBe(turbulenceSize ** 2 * 4);
  expect(first.every((byte, i) => byte === second[i])).toBe(true);
  for (let channel = 0; channel < 4; channel++) {
    expect(first.some((byte, i) => i % 4 === channel && byte > 128)).toBe(true);
    expect(first.some((byte, i) => i % 4 === channel && byte < 128)).toBe(true);
  }
});

test("mip generation averages the right four samples in each channel", () => {
  const input = Uint8Array.from({ length: 64 }, (_, i) => i);
  const small = downsample(input, 4);
  expect([...small]).toEqual([10, 11, 12, 13, 18, 19, 20, 21, 42, 43, 44, 45, 50, 51, 52, 53]);
  expect([...downsample(small, 2)]).toEqual([30, 31, 32, 33]);
});
