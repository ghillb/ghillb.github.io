// One periodic field for both renderers. Each octave interpolates the same
// random lattice at twice the frequency. Pack large eddies, fine turbulence,
// grain and the unresolved star population into a single filtered lookup.
export const turbulenceSize = 256;

export function createTurbulence() {
  const size = turbulenceSize;
  let state = 391287;
  const lattice = new Float32Array(size * size);
  for (let i = 0; i < lattice.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    lattice[i] = state / 4294967296;
  }

  const bulk = new Float32Array(lattice.length);
  const detail = new Float32Array(lattice.length);
  const fade = (t: number) => t * t * (3 - 2 * t);
  for (let frequency = 4; frequency <= size; frequency *= 2) {
    const amplitude = (4 / frequency) ** .68;
    const mask = frequency - 1;
    const offset = (frequency * 157) & (size - 1);
    for (let y = 0; y < size; y++) {
      const row = y * frequency / size;
      const a = (Math.floor(row) + offset) % size * size;
      const b = (((Math.floor(row) + 1) & mask) + offset) % size * size;
      const fy = fade(row % 1);
      for (let x = 0; x < size; x++) {
        const col = x * frequency / size;
        const left = Math.floor(col);
        const right = (left + 1) & mask;
        const fx = fade(col % 1);
        const top = lattice[a + left] * (1 - fx) + lattice[a + right] * fx;
        const bottom = lattice[b + left] * (1 - fx) + lattice[b + right] * fx;
        const sample = (top * (1 - fy) + bottom * fy - .5) * amplitude;
        const index = y * size + x;
        bulk[index] += sample;
        if (frequency >= 32) detail[index] += sample;
      }
    }
  }

  const bytes = new Uint8ClampedArray(lattice.length * 4);
  for (let i = 0; i < lattice.length; i++) {
    bytes[i * 4] = 128 + bulk[i] * 151;
    bytes[i * 4 + 1] = 128 + detail[i] * 560;
    bytes[i * 4 + 2] = lattice[i] * 255;
    bytes[i * 4 + 3] = 255 * Math.max(0, (lattice[i] - .971) / .029) ** 3;
  }
  return new Uint8Array(bytes.buffer);
}

// WebGPU has no automatic mip generation. Filter repeated samples in linear
// space so a distant patch of stars preserves its average light.
export function downsample(source: Uint8Array, size: number) {
  const smaller = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const row = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = row + c;
        const b = a + size * 4;
        smaller[y * size + x * 2 + c] = Math.round((source[a] + source[a + 4] + source[b] + source[b + 4]) / 4);
      }
    }
  }
  return smaller;
}
