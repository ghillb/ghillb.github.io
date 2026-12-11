import type { MergerOptics } from "./merger";
import { Quaternion, Vector2, Vector4 } from "three";
import type { Group, LineBasicMaterial, PerspectiveCamera, Vector3, WebGLRenderer } from "three";
import { defaultDiskStyle, gasProfiles, type DiskStyle } from "./gas";
import { createTurbulence, downsample, turbulenceSize } from "./turbulence";
import { createDeflectionTable } from "./lensing";
import { bloomScales, createOpticalView, lensFrustum, lensLinearSpan, shouldResizeLens } from "./optical-view";
import { createWebGpuGas } from "./webgpu-gas";
import accretion from "./accretion.wgsl?raw";
import optics from "./optics.wgsl?raw";

function initialise(device: GPUDevice, format: GPUTextureFormat, canvas: HTMLCanvasElement, context: GPUCanvasContext, highQuality: boolean) {
  const dragLensSize = highQuality ? 320 : 222;
  function createDiskGas(style: DiskStyle, tick: number) {
    const { layout } = gasProfiles[style];
    const sized = highQuality
      ? { particlesPerDisk: layout.particlesPerDisk * 4, angularCells: layout.angularCells * 2, radialCells: layout.radialCells * 2 }
      : layout;
    return createWebGpuGas(device, style, sized, tick);
  }
  let gas = createDiskGas(defaultDiskStyle, 0);
  const view = createOpticalView();
  const drawingBuffer = new Vector2();
  const lastOrientation = new Quaternion(0, 0, 0, 0);
  const previousPrimary = new Vector4();
  const previousSecondary = new Vector4();
  const values = new Float32Array(64);
  const frame = device.createBuffer({ size: values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const deflection = createDeflectionTable();
  const { data, width } = deflection.texture.image;
  const deflectionTexture = device.createTexture({
    size: [width, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: deflectionTexture }, data as Uint8Array<ArrayBuffer>, { bytesPerRow: width * 4 }, [width, 1]);
  deflection.texture.dispose();

  const turbulence = device.createTexture({
    size: [turbulenceSize, turbulenceSize], format: "rgba8unorm", mipLevelCount: 1 + Math.log2(turbulenceSize),
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let pixels: Uint8Array = createTurbulence();
  for (let size = turbulenceSize, mipLevel = 0; size >= 1; size /= 2, mipLevel++) {
    device.queue.writeTexture({ texture: turbulence, mipLevel }, pixels as Uint8Array<ArrayBuffer>,
      { bytesPerRow: size * 4 }, [size, size]);
    if (size > 1) pixels = downsample(pixels, size);
  }
  const repeatSampler = device.createSampler({
    minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat",
  });
  const smoothSampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const gasSampler = device.createSampler({ minFilter: "linear", magFilter: "linear", addressModeU: "repeat" });
  const accretionModule = device.createShaderModule({ label: "Schwarzschild optics and binary deflection", code: accretion });
  const opticsModule = device.createShaderModule({ label: "Orbit archive postprocessing", code: optics });
  const pipeline = (module: GPUShaderModule, entryPoint: string, formats: GPUTextureFormat[] = ["rgba8unorm"]) => device.createRenderPipeline({
    label: entryPoint,
    layout: "auto",
    vertex: { module, entryPoint: "fullScreen" },
    fragment: { module, entryPoint, targets: formats.map((target) => ({ format: target })) },
  });
  const lensPass = pipeline(accretionModule, "lens", ["rgba8unorm", "rgba8unorm"]);
  const radiancePass = pipeline(accretionModule, "radiance");
  const prefilterPass = pipeline(opticsModule, "prefilter");
  const reducePass = pipeline(opticsModule, "reduce");
  const expandPass = pipeline(opticsModule, "expand");
  const outputPass = pipeline(opticsModule, "output", [format]);
  const lensBindings = device.createBindGroup({
    layout: lensPass.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: frame } }],
  });

  function target(label: string, width: number, height: number) {
    const texture = device.createTexture({
      label, size: [width, height], format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return { texture, view: texture.createView() };
  }

  let lenses: { major: ReturnType<typeof target>; minor: ReturnType<typeof target> } | undefined;
  type Target = ReturnType<typeof target>;
  type BloomStep = { pass: GPURenderPipeline; bindings: GPUBindGroup; output: Target };
  let images: { beauty: Target; bloom: BloomStep[] } | undefined;
  let radianceBindings: GPUBindGroup;
  let outputBindings: GPUBindGroup;
  let lensWidth = 0;
  let imageWidth = 0;
  let imageHeight = 0;
  let lastTime = -1;
  let classicSky = false;
  let galaxyIntensity = 1;
  let jetIntensity = 1;

  function bindRadiance() {
    if (!lenses) return;
    radianceBindings = device.createBindGroup({
      layout: radiancePass.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame } },
        { binding: 1, resource: lenses.major.view },
        { binding: 2, resource: lenses.minor.view },
        { binding: 3, resource: gas.emissionView },
        { binding: 4, resource: deflectionTexture.createView() },
        { binding: 5, resource: gasSampler },
        { binding: 6, resource: smoothSampler },
        { binding: 7, resource: turbulence.createView() },
        { binding: 8, resource: repeatSampler },
      ],
    });
  }

  function opticsBindings(pass: GPURenderPipeline, image: GPUTextureView, bloom?: GPUTextureView) {
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: image },
      { binding: 2, resource: smoothSampler },
    ];
    if (bloom) entries.push({ binding: 1, resource: bloom });
    return device.createBindGroup({ layout: pass.getBindGroupLayout(0), entries });
  }

  function resizeLens(size: number) {
    lenses?.major.texture.destroy();
    lenses?.minor.texture.destroy();
    lenses = { major: target("Primary lens", size, size), minor: target("Secondary lens", size, size) };
    lensWidth = size;
    bindRadiance();
  }

  function releaseImages() {
    images?.beauty.texture.destroy();
    for (const step of images?.bloom ?? []) step.output.texture.destroy();
  }

  function resizeImage(width: number, height: number) {
    releaseImages();
    const beauty = target("Binary radiance", width, height);
    const bloom: BloomStep[] = [];
    function level(scale: number) {
      return target("Optical scatter", Math.max(1, Math.round(width / scale)), Math.max(1, Math.round(height / scale)));
    }
    let source = beauty;
    for (const scale of bloomScales) {
      const pass = source === beauty ? prefilterPass : reducePass;
      const output = level(scale);
      bloom.push({ pass, bindings: opticsBindings(pass, source.view), output });
      source = output;
    }
    for (let i = bloomScales.length - 2; i >= 0; i--) {
      const output = level(bloomScales[i]);
      const bindings = opticsBindings(expandPass, source.view, bloom[i].output.view);
      bloom.push({ pass: expandPass, bindings, output });
      source = output;
    }
    images = { beauty, bloom };
    outputBindings = opticsBindings(outputPass, beauty.view, source.view);
    imageWidth = width;
    imageHeight = height;
  }

  function draw(encoder: GPUCommandEncoder, pass: GPURenderPipeline, bindings: GPUBindGroup, ...outputs: GPUTextureView[]) {
    const render = encoder.beginRenderPass({
      colorAttachments: outputs.map((view) => ({ view, loadOp: "clear", storeOp: "store" })),
    });
    render.setPipeline(pass);
    render.setBindGroup(0, bindings);
    render.draw(3);
    render.end();
  }

  function writeFrame(time: number, merger?: MergerOptics) {
    const { primary: primaryDisk, secondary: secondaryDisk, tidal } = gas.profile;
    const matrix = view.viewToSystem.elements;
    values.set(matrix.slice(0, 3), 0);
    values.set(matrix.slice(3, 6), 4);
    values.set(matrix.slice(6, 9), 8);
    view.observer.toArray(values, 12);
    values[15] = lensLinearSpan;
    values.set([view.frustum.x, view.frustum.y, lensFrustum, galaxyIntensity], 16);
    view.primaryFrame.toArray(values, 20);
    view.secondaryFrame.toArray(values, 24);
    view.primaryLens.toArray(values, 28);
    view.secondaryLens.toArray(values, 32);
    primaryDisk.x.toArray(values, 36);
    values[39] = primaryDisk.outer;
    primaryDisk.y.toArray(values, 40);
    values[43] = imageHeight;
    secondaryDisk.x.toArray(values, 44);
    values[47] = secondaryDisk.outer;
    secondaryDisk.y.toArray(values, 48);
    values[51] = jetIntensity;
    deflection.domain.toArray(values, 52);
    values[56] = view.secondaryNear ? 1 : 0;
    values[57] = Number(tidal);
    values[58] = Number(classicSky);
    values[59] = time;
    values[60] = merger?.primaryEmission ?? 1;
    values[61] = merger?.secondaryEmission ?? 1;
    values[62] = merger?.shearX ?? 0;
    values[63] = merger?.shearY ?? 0;
    device.queue.writeBuffer(frame, 0, values);
  }

  function invalidate() {
    lastOrientation.set(0, 0, 0, 0);
    lastTime = -1;
  }

  return {
    kind: "webgpu" as const,
    canvas, device, dragLensSize, highQuality, view,
    get gas() { return gas; },
    modules: [accretionModule, opticsModule, gas.module],
    setGalaxyIntensity(intensity: number) {
      galaxyIntensity = intensity;
      lastTime = -1;
    },
    setJetIntensity(intensity: number) {
      jetIntensity = intensity;
      lastTime = -1;
    },
    setClassicSky(classic: boolean) {
      classicSky = classic;
      lastTime = -1;
    },
    setDiskStyle(style: DiskStyle, tick: number) {
      const next = createDiskGas(style, tick);
      const previous = gas;
      gas = next;
      bindRadiance();
      invalidate();
      previous.dispose();
    },
    render(
      renderer: WebGLRenderer, camera: PerspectiveCamera, system: Group,
      primary: Vector3, secondary: Vector3, time: number, moving: boolean, compact: boolean, beautyScale = 1, merger?: MergerOptics,
    ) {
      const { primary: primaryDisk, secondary: secondaryDisk } = gas.profile;
      renderer.getDrawingBufferSize(drawingBuffer);
      if (canvas.width !== drawingBuffer.x || canvas.height !== drawingBuffer.y) {
        canvas.width = drawingBuffer.x;
        canvas.height = drawingBuffer.y;
      }
      view.update(
        camera, system, primary, secondary,
        primaryDisk.horizon * (merger?.primaryScale ?? 1),
        secondaryDisk.horizon * (merger?.secondaryScale ?? 1),
      );
      const mapWidth = moving ? dragLensSize : view.lensSize(drawingBuffer.x, false, compact);
      const sizeChanged = shouldResizeLens(lensWidth, mapWidth, moving);
      const lensStale = sizeChanged || !lastOrientation.equals(view.orientation);
      if (sizeChanged) resizeLens(mapWidth);
      if (lensStale) {
        lastOrientation.copy(view.orientation);
        view.updateOrientation();
      }

      const width = Math.max(1, Math.round(drawingBuffer.x * beautyScale));
      const height = Math.max(1, Math.round(drawingBuffer.y * beautyScale));
      const imageStale = imageWidth !== width || imageHeight !== height;
      if (imageStale) resizeImage(width, height);
      if (!images || !lenses) return;

      const encoder = device.createCommandEncoder();
      gas.record(encoder);
      if (lensStale || imageStale || time !== lastTime || !previousPrimary.equals(view.primaryFrame) || !previousSecondary.equals(view.secondaryFrame)) {
        writeFrame(time, merger);
        previousPrimary.copy(view.primaryFrame);
        previousSecondary.copy(view.secondaryFrame);
        lastTime = time;
        if (lensStale) draw(encoder, lensPass, lensBindings, lenses.major.view, lenses.minor.view);
        draw(encoder, radiancePass, radianceBindings, images.beauty.view);
        for (const step of images.bloom) draw(encoder, step.pass, step.bindings, step.output.view);
      }
      draw(encoder, outputPass, outputBindings, context.getCurrentTexture().createView());
      device.queue.submit([encoder.finish()]);
    },
    fadeGuide(material: LineBasicMaterial) {
      // The Three.js overlay is a separate WebGL canvas. Mask its guides
      // around the visible disk footprints without a GPU-to-CPU readback.
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uGuideSize = { value: drawingBuffer };
        shader.uniforms.uGuideMajor = { value: view.primaryFrame };
        shader.uniforms.uGuideMinor = { value: view.secondaryFrame };
        shader.fragmentShader = `
          uniform vec2 uGuideSize;
          uniform vec4 uGuideMajor;
          uniform vec4 uGuideMinor;
          float diskGuideMask(vec2 screen, vec4 image) {
            return smoothstep(.36, .63, length((screen - image.xy) / max(image.zw, vec2(.0001))));
          }
        ` + shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `vec2 screen = gl_FragCoord.xy / uGuideSize * 2.0 - 1.0;
           diffuseColor.a *= diskGuideMask(screen, uGuideMajor) * diskGuideMask(screen, uGuideMinor);
           #include <opaque_fragment>`,
        );
      };
    },
    invalidate,
    async finish() { await device.queue.onSubmittedWorkDone(); },
    dispose() {
      frame.destroy();
      deflectionTexture.destroy();
      turbulence.destroy();
      gas.dispose();
      lenses?.major.texture.destroy();
      lenses?.minor.texture.destroy();
      releaseImages();
      context.unconfigure();
      canvas.remove();
      device.destroy();
    },
  };
}

export async function createWebGpuOptics(requestHighQuality = false) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "low-power" });
  if (!adapter) throw new Error("No WebGPU adapter is available in this browser.");
  const canvas = document.createElement("canvas");
  canvas.className = "webgpu-scene";
  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("This browser did not create a WebGPU canvas.");
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque", colorSpace: "srgb" });

  device.pushErrorScope("validation");
  try {
    const optics = initialise(device, format, canvas, context, requestHighQuality && !adapter.info.isFallbackAdapter);
    const compilation = await Promise.all(optics.modules.map((shader) => shader.getCompilationInfo()));
    const validation = await device.popErrorScope();
    const errors = compilation.flatMap((shader) => shader.messages.filter((message) => message.type === "error"));
    if (errors.length) throw new Error(errors.map((error) => error.message).join("\n"));
    if (validation) throw new Error(validation.message);
    const { vendor, architecture, description, isFallbackAdapter } = adapter.info;
    return { ...optics, adapter: { vendor, architecture, description, isFallbackAdapter } };
  } catch (error) {
    context.unconfigure();
    device.destroy();
    throw error;
  }
}
