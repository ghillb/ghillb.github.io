import kernelUrl from "./gas-step.wasm?url&inline";

interface KernelExports {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  advance(
    matter: number, radii: number, gravity: number, reinjected: number, count: number, tidal: number,
    step: number, inner: number, outer: number, horizon: number, mass: number, companionX: number,
    companionY: number, normalSquared: number, companionMass: number, tideX: number, tideY: number, census: number,
  ): number;
}

let compiledKernel: WebAssembly.Module | null | undefined;

function loadKernel() {
  if (compiledKernel !== undefined) return compiledKernel;
  try {
    const encoded = kernelUrl.slice(kernelUrl.indexOf(",") + 1);
    compiledKernel = new WebAssembly.Module(Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)));
  } catch {
    // Browsers without SIMD or permission to compile Wasm use the same JavaScript integrator.
    compiledKernel = null;
  }
  return compiledKernel;
}

export function createGasKernel(particles: number, tidal: boolean, inner: number, outer: number, horizon: number, mass: number) {
  const binary = loadKernel();
  if (!binary) return undefined;

  let kernel: KernelExports;
  let matterAt: number;
  let radiiAt: number;
  let gravityAt: number;
  let censusAt: number;
  let reinjectedAt: number;
  try {
    kernel = new WebAssembly.Instance(binary).exports as unknown as KernelExports;
    matterAt = Number(kernel.__heap_base.value);
    radiiAt = matterAt + particles * 32;
    gravityAt = radiiAt + particles * 8;
    censusAt = gravityAt + particles * 8;
    reinjectedAt = censusAt + 16;
    const missing = reinjectedAt + particles * 4 - kernel.memory.buffer.byteLength;
    if (missing > 0) kernel.memory.grow(Math.ceil(missing / 65536));
  } catch (error: unknown) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
  const { buffer } = kernel.memory;
  const matter = new Float64Array(buffer, matterAt, particles * 4);
  const radii = new Float64Array(buffer, radiiAt, particles);
  const gravity = new Float64Array(buffer, gravityAt, particles);
  const census = new Float64Array(buffer, censusAt, 2);
  const reinjected = new Int32Array(buffer, reinjectedAt, particles);
  return {
    matter, radii, gravity, census, reinjected,
    advance(step: number, companionX: number, companionY: number, normalSquared: number, companionMass: number, tideX: number, tideY: number) {
      return kernel.advance(matterAt, radiiAt, gravityAt, reinjectedAt, particles, Number(tidal), step,
        inner, outer, horizon, mass, companionX, companionY, normalSquared, companionMass, tideX, tideY, censusAt);
    },
  };
}
