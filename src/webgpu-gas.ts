import { Vector3 } from "three";
import { binaryAt } from "./dynamics";
import { createGas, gasProfiles, gasSubsteps, radialStep, type DiskStyle, type GasLayout, type TidalMotion } from "./gas";
import source from "./gas-compute.wgsl?raw";

const maxSteps = 16;

export function createWebGpuGas(
  device: GPUDevice, style: DiskStyle, layout: GasLayout, startTick = 0,
) {
  const profile = gasProfiles[style];
  const { primary: primaryDisk, secondary: secondaryDisk, tidal } = profile;
  const { angularCells, radialCells, particlesPerDisk } = layout;
  const particleCount = particlesPerDisk * 2;
  const params = new ArrayBuffer((2 + 1 + 1 + maxSteps * 2) * 16);
  const floats = new Float32Array(params);
  const integers = new Uint32Array(params);
  floats.set([
    primaryDisk.mass, primaryDisk.horizon, primaryDisk.horizon * primaryDisk.outer, primaryDisk.companionMass,
    secondaryDisk.mass, secondaryDisk.horizon, secondaryDisk.horizon * secondaryDisk.outer, secondaryDisk.companionMass,
  ]);
  integers[8] = particlesPerDisk;
  integers.set([angularCells, radialCells], 12);

  const particles = device.createBuffer({
    label: "Gas tracers",
    size: particleCount * 16,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  });
  const settings = device.createBuffer({
    label: "Gas settings",
    size: params.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const bins = device.createBuffer({
    label: "Gas density and heat bins",
    size: (angularCells + Number(tidal)) * radialCells * 2 * 8,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const emission = device.createTexture({
    label: "Gas emission",
    size: [angularCells, radialCells, 2],
    format: "rgba8unorm",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  const bindingLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "2d-array" } },
    ],
  });
  const module = device.createShaderModule({ label: "Gas compute", code: source });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindingLayout] });
  const pipeline = (entryPoint: string, constants: Record<string, number> = { tidal: Number(tidal) }) =>
    device.createComputePipeline({ label: entryPoint, layout: pipelineLayout, compute: { module, entryPoint, constants } });
  const integrate = pipeline("integrate", { tidal: Number(tidal), stepTime: radialStep });
  const deposit = pipeline("deposit");
  const densityWave = tidal ? pipeline("measureDensityWave", {}) : undefined;
  const publish = pipeline("publish");
  const emissionView = emission.createView({ dimension: "2d-array" });
  const bindings = device.createBindGroup({ layout: bindingLayout, entries: [
    { binding: 0, resource: { buffer: particles } },
    { binding: 1, resource: { buffer: settings } },
    { binding: 2, resource: { buffer: bins } },
    { binding: 3, resource: emissionView },
  ] });

  const major = new Vector3();
  const minor = new Vector3();
  const relative = new Vector3();
  let firstSubstep = 0;
  let motion: TidalMotion | undefined;
  let pending = 0;
  let reconstruct = true;
  let initialSeed: ReturnType<ReturnType<typeof createGas>["snapshot"]> | undefined;
  let pendingSeed: typeof initialSeed;

  function seedAt(tick: number) {
    if (tick === 0 && initialSeed) return initialSeed;
    const cpu = createGas(style, layout, tick);
    const seed = cpu.snapshot();
    cpu.dispose();
    if (tick === 0) initialSeed = seed;
    return seed;
  }

  function reset(tick = 0) {
    firstSubstep = 0;
    pending = 0;
    reconstruct = true;
    pendingSeed = seedAt(tick);
  }
  reset(startTick);

  return {
    emissionView, particles, emission, module, reset, layout, profile,
    step(tick: number, currentMotion?: TidalMotion) {
      motion = currentMotion;
      if (pending === 0) firstSubstep = tick * gasSubsteps;
      pending += gasSubsteps;
    },
    publish() { reconstruct = true; },
    record(encoder: GPUCommandEncoder) {
      if (!pending && !reconstruct) return;
      if (pending > maxSteps) throw new Error("Gas compute exceeded the fixed frame step budget.");
      // A style switch can discard this gas before it submits a frame.
      if (pendingSeed) {
        const [primary, secondary] = pendingSeed;
        device.queue.writeBuffer(particles, 0, primary as Float32Array<ArrayBuffer>);
        device.queue.writeBuffer(particles, primary.byteLength, secondary as Float32Array<ArrayBuffer>);
        pendingSeed = undefined;
      }
      for (let step = 0; step < pending; step++) {
        const time = (firstSubstep + step + .5) * radialStep;
        const strength = motion ? motion(time, major, minor) : 1;
        if (!motion) binaryAt(time, major, minor);
        relative.subVectors(minor, major);
        floats.set([relative.dot(primaryDisk.x), relative.dot(primaryDisk.y), relative.dot(primaryDisk.normal) ** 2, strength], 16 + step * 8);
        relative.negate();
        floats.set([relative.dot(secondaryDisk.x), relative.dot(secondaryDisk.y), relative.dot(secondaryDisk.normal) ** 2, strength], 20 + step * 8);
      }
      integers[9] = pending;
      integers[10] = firstSubstep;
      device.queue.writeBuffer(settings, 0, params);
      const particleGroups = Math.ceil(particleCount / 128);
      if (pending) {
        const pass = encoder.beginComputePass({ label: "Integrate gas" });
        pass.setBindGroup(0, bindings);
        pass.setPipeline(integrate);
        pass.dispatchWorkgroups(particleGroups);
        pass.end();
      }
      if (reconstruct) {
        encoder.clearBuffer(bins);
        const pass = encoder.beginComputePass({ label: "Reconstruct gas emission" });
        pass.setBindGroup(0, bindings);
        pass.setPipeline(deposit);
        pass.dispatchWorkgroups(particleGroups);
        if (densityWave) {
          pass.setPipeline(densityWave);
          pass.dispatchWorkgroups(Math.ceil(radialCells / 32), 2);
        }
        pass.setPipeline(publish);
        pass.dispatchWorkgroups(Math.ceil(angularCells / 8), Math.ceil(radialCells / 8), 2);
        pass.end();
      }
      pending = 0;
      reconstruct = false;
    },
    dispose() {
      particles.destroy();
      settings.destroy();
      bins.destroy();
      emission.destroy();
    },
  };
}
