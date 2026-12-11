import type { MergerOptics } from "./merger";
import {
  Camera, DataTexture, GLSL3, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Mesh, NearestFilter, PlaneGeometry, Quaternion, RedFormat,
  Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderTarget, type Texture,
} from "three";
import type { Group, LineBasicMaterial, PerspectiveCamera, Vector3, WebGLRenderer } from "three";
import fragmentShader from "./accretion.frag?raw";
import opticsShader from "./optics.frag?raw";
import coverageShader from "./orbiter-coverage.frag?raw";
import { atlasColumns, atlasRows, coverageBlock, sourceCount, tileSize, type OrbiterImages } from "./orbiter-images";
import { createGas, type DiskStyle } from "./gas";
import { createTurbulence, turbulenceSize } from "./turbulence";
import { createDeflectionTable } from "./lensing";

import { bloomScales, createOpticalView, lensFrustum, lensLinearSpan, shouldResizeLens } from "./optical-view";

const vertexShader = `
  varying vec2 vScreen;
  void main() {
    vScreen = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function createBlackHole() {
  let gas = createGas();
  const { primary: primaryDisk, secondary: secondaryDisk } = gas.profile;
  const lensTarget = () => new WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  const deflection = createDeflectionTable();
  const turbulence = new DataTexture(createTurbulence(), turbulenceSize, turbulenceSize);
  turbulence.wrapS = turbulence.wrapT = RepeatWrapping;
  turbulence.minFilter = LinearMipmapLinearFilter;
  turbulence.magFilter = LinearFilter;
  turbulence.generateMipmaps = true;
  turbulence.needsUpdate = true;
  const view = createOpticalView();
  const settledLenses = [lensTarget(), lensTarget()] as const;
  const dragLenses = [lensTarget(), lensTarget()] as const;
  let [lensMap, minorLensMap] = settledLenses;
  const imageTarget = (count = 1) => new WebGLRenderTarget(1, 1, {
    count,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  const beauty = imageTarget(2);
  beauty.textures[1].format = RedFormat;
  const down = bloomScales.map(() => imageTarget());
  const up = bloomScales.slice(0, -1).map(() => imageTarget());
  const uniforms = {
    uTurbulence: { value: turbulence },
    uLensSpan: { value: lensLinearSpan },
    uImageHeight: { value: 1 },
    uGalaxyIntensity: { value: 1 },
    uJetIntensity: { value: 1 },
    uJetTime: { value: 0 },
    uObserver: { value: view.observer },
    uViewToSystem: { value: view.viewToSystem },
    uFrustum: { value: view.frustum },
    uLensFrustum: { value: new Vector2(lensFrustum, lensFrustum) },
    uLensMap: { value: lensMap.texture },
    uMinorLensMap: { value: minorLensMap.texture },
    uDiskX: { value: primaryDisk.x.clone() },
    uDiskY: { value: primaryDisk.y.clone() },
    uMajorDiskX: { value: primaryDisk.x },
    uMajorDiskY: { value: primaryDisk.y },
    uMinorDiskX: { value: secondaryDisk.x },
    uMinorDiskY: { value: secondaryDisk.y },
    uMajorGas: { value: gas.textures[0] },
    uMinorGas: { value: gas.textures[1] },
    uDiskOuter: { value: primaryDisk.outer },
    uMajorOuter: { value: primaryDisk.outer },
    uMinorOuter: { value: secondaryDisk.outer },
    uLensSize: { value: new Vector2(1, 1) },
    uDeflection: { value: deflection.texture },
    uDeflectionDomain: { value: deflection.domain },
    uPrimaryLens: { value: view.primaryLens },
    uSecondaryLens: { value: view.secondaryLens },
    uPrimary: { value: view.primaryFrame },
    uSecondary: { value: view.secondaryFrame },
    uSecondaryNear: { value: 0 },
    uTidalDisk: { value: Number(gas.profile.tidal) },
    uClassicSky: { value: 0 },
    uMerger: { value: new Vector4(1, 1, 0, 0) },
    uOrbiterAtlas: { value: null as Texture | null },
    uOrbiterBounds: { value: Array.from({ length: sourceCount }, () => new Vector4()) },
    uOrbiterMetadata: { value: Array.from({ length: sourceCount }, () => new Vector4()) },
    uOrbiterDepthRanges: { value: Array.from({ length: 3 }, () => new Vector4()) },
    uOrbiterRayBounds: { value: Array.from({ length: 3 }, () => new Vector4()) },
  };
  const screen = new Scene();
  const screenCamera = new Camera();
  const geometry = new PlaneGeometry(2, 2);
  const settings = { uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false };
  const raycast = new ShaderMaterial({ ...settings, defines: { LENS_PASS: 1 } });
  const radiance = new ShaderMaterial({
    ...settings, glslVersion: GLSL3, defines: {
      COVERAGE_OCCUPIED: 128, SOURCE_COUNT: sourceCount, ATLAS_TILE: tileSize.toFixed(1),
      ATLAS_COLUMNS: atlasColumns.toFixed(1), ATLAS_ROWS: atlasRows.toFixed(1),
    },
  });
  const coverage = new ShaderMaterial({
    uniforms: { uCoverageSource: { value: beauty.textures[1] } },
    vertexShader, fragmentShader: coverageShader, glslVersion: GLSL3,
    defines: { COVERAGE_BLOCK: coverageBlock, COVERAGE_OCCUPIED: 128 }, depthTest: false, depthWrite: false,
  });
  const postUniforms = {
    uImage: { value: beauty.texture },
    uBloom: { value: up[0].texture },
    uStep: { value: new Vector2() },
  };
  const postSettings = {
    uniforms: postUniforms, vertexShader, fragmentShader: opticsShader, depthTest: false, depthWrite: false,
  };
  const prefilter = new ShaderMaterial({ ...postSettings, defines: { BLOOM_PASS: 1, BLOOM_PREFILTER: 1 } });
  const reduce = new ShaderMaterial({ ...postSettings, defines: { BLOOM_PASS: 1 } });
  const expand = new ShaderMaterial({ ...postSettings, defines: { BLOOM_PASS: 1, BLOOM_UP: 1 } });
  const output = new ShaderMaterial(postSettings);
  const quad = new Mesh(geometry, output);
  quad.frustumCulled = false;
  screen.add(quad);

  const lastOrientation = new Quaternion(0, 0, 0, 0);
  const drawingBuffer = new Vector2();
  const previousPrimary = new Vector4();
  const previousSecondary = new Vector4();
  let lastTime = -1;
  let lastBeautyScale = 1;
  let lastOrbiterLensing = false;
  let orbiters: OrbiterImages | undefined;

  function pass(renderer: WebGLRenderer, target: WebGLRenderTarget | null, shader: ShaderMaterial) {
    quad.material = shader;
    renderer.setRenderTarget(target);
    renderer.render(screen, screenCamera);
  }

  function scatter(renderer: WebGLRenderer) {
    let source = beauty;
    for (const target of down) {
      postUniforms.uImage.value = source.texture;
      postUniforms.uStep.value.set(.25 / target.width, .25 / target.height);
      reduce.uniformsNeedUpdate = true;
      pass(renderer, target, source === beauty ? prefilter : reduce);
      source = target;
    }
    for (let i = up.length - 1; i >= 0; i--) {
      postUniforms.uImage.value = source.texture;
      postUniforms.uBloom.value = down[i].texture;
      postUniforms.uStep.value.set(.78 / source.width, .78 / source.height);
      expand.uniformsNeedUpdate = true;
      pass(renderer, up[i], expand);
      source = up[i];
    }
    postUniforms.uImage.value = beauty.texture;
    postUniforms.uBloom.value = source.texture;
  }

  function invalidate() {
    lastOrientation.set(0, 0, 0, 0);
    lastTime = -1;
  }

  return {
    view,
    setOrbiters(next: OrbiterImages) {
      orbiters = next;
      uniforms.uOrbiterAtlas.value = next.atlas.texture;
      uniforms.uOrbiterBounds.value = next.bounds;
      uniforms.uOrbiterMetadata.value = next.metadata;
      uniforms.uOrbiterDepthRanges.value = next.depthRanges;
      uniforms.uOrbiterRayBounds.value = next.rayBounds;
      lastTime = -1;
    },
    get gas() { return gas; },
    setGalaxyIntensity(intensity: number) {
      uniforms.uGalaxyIntensity.value = intensity;
      lastTime = -1;
    },
    setJetIntensity(intensity: number) {
      uniforms.uJetIntensity.value = intensity;
      lastTime = -1;
    },
    setClassicSky(classic: boolean) {
      uniforms.uClassicSky.value = Number(classic);
      lastTime = -1;
    },
    setDiskStyle(style: DiskStyle, tick: number) {
      const next = createGas(style, undefined, tick);
      const previous = gas;
      gas = next;
      uniforms.uMajorDiskX.value = next.profile.primary.x;
      uniforms.uMajorDiskY.value = next.profile.primary.y;
      uniforms.uMinorDiskX.value = next.profile.secondary.x;
      uniforms.uMinorDiskY.value = next.profile.secondary.y;
      uniforms.uMajorGas.value = next.textures[0];
      uniforms.uMinorGas.value = next.textures[1];
      uniforms.uMajorOuter.value = next.profile.primary.outer;
      uniforms.uMinorOuter.value = next.profile.secondary.outer;
      uniforms.uTidalDisk.value = Number(next.profile.tidal);
      invalidate();
      previous.dispose();
    },
    render(
      renderer: WebGLRenderer, camera: PerspectiveCamera, system: Group,
      primary: Vector3, secondary: Vector3, time: number, moving: boolean, compact: boolean, beautyScale = 1, merger?: MergerOptics,
    ) {
      const { primary: primaryDisk, secondary: secondaryDisk } = gas.profile;
      renderer.getDrawingBufferSize(drawingBuffer);
      view.update(
        camera, system, primary, secondary,
        primaryDisk.horizon * (merger?.primaryScale ?? 1),
        secondaryDisk.horizon * (merger?.secondaryScale ?? 1),
      );
      uniforms.uJetTime.value = time;
      uniforms.uSecondaryNear.value = view.secondaryNear ? 1 : 0;
      uniforms.uMerger.value.set(merger?.primaryEmission ?? 1, merger?.secondaryEmission ?? 1, merger?.shearX ?? 0, merger?.shearY ?? 0);

      const mapWidth = view.lensSize(drawingBuffer.x, moving, compact);
      const qualityChanged = shouldResizeLens(lensMap.width, mapWidth, moving);
      const lensStale = qualityChanged || !lastOrientation.equals(view.orientation);
      if (lensStale) {
        if (qualityChanged) {
          // Entering or leaving a drag selects a target pair. Reuse its storage
          // when the requested dimensions match the previous visit.
          [lensMap, minorLensMap] = moving ? dragLenses : settledLenses;
          lensMap.setSize(mapWidth, mapWidth);
          minorLensMap.setSize(mapWidth, mapWidth);
          uniforms.uLensMap.value = lensMap.texture;
          uniforms.uMinorLensMap.value = minorLensMap.texture;
        }
        lastOrientation.copy(view.orientation);
        view.updateOrientation();
        uniforms.uLensSize.value.set(lensMap.width, lensMap.height);
        uniforms.uDiskX.value.copy(primaryDisk.x);
        uniforms.uDiskY.value.copy(primaryDisk.y);
        uniforms.uDiskOuter.value = primaryDisk.outer;
        pass(renderer, lensMap, raycast);
        uniforms.uDiskX.value.copy(secondaryDisk.x);
        uniforms.uDiskY.value.copy(secondaryDisk.y);
        uniforms.uDiskOuter.value = secondaryDisk.outer;
        pass(renderer, minorLensMap, raycast);
      }

      const imageWidth = Math.max(1, Math.round(drawingBuffer.x * beautyScale));
      const imageHeight = Math.max(1, Math.round(drawingBuffer.y * beautyScale));
      uniforms.uImageHeight.value = imageHeight;
      const sizeChanged = beauty.width !== imageWidth || beauty.height !== imageHeight;
      if (sizeChanged) {
        beauty.setSize(imageWidth, imageHeight);
        bloomScales.forEach((scale, i) => {
          const w = Math.max(1, Math.round(imageWidth / scale));
          const h = Math.max(1, Math.round(imageHeight / scale));
          down[i].setSize(w, h);
          up[i]?.setSize(w, h);
        });
        orbiters?.coverage.setSize(Math.ceil(imageWidth / coverageBlock), Math.ceil(imageHeight / coverageBlock));
      }

      const positionChanged = !previousPrimary.equals(uniforms.uPrimary.value) || !previousSecondary.equals(uniforms.uSecondary.value);
      const activeOrbiters = orbiters?.enabled ? orbiters : undefined;
      const orbiterLensing = !!activeOrbiters;
      const redraw = lensStale || sizeChanged || positionChanged || time !== lastTime || beautyScale !== lastBeautyScale
        || orbiterLensing !== lastOrbiterLensing || activeOrbiters?.dirty;
      if (redraw) {
        previousPrimary.copy(uniforms.uPrimary.value);
        previousSecondary.copy(uniforms.uSecondary.value);
        lastBeautyScale = beautyScale;
        lastTime = time;
        lastOrbiterLensing = orbiterLensing;
        activeOrbiters?.capture(renderer, camera, view, imageHeight);
        pass(renderer, beauty, radiance);
        scatter(renderer);
      }
      pass(renderer, null, output);
      if (activeOrbiters) {
        // Fence the readback after the full-screen passes to avoid waiting on them next frame.
        if (redraw) pass(renderer, activeOrbiters.coverage, coverage);
        activeOrbiters.queueCoverage(renderer, imageWidth, imageHeight, Boolean(redraw));
        renderer.setRenderTarget(null);
      }
    },
    fadeGuide(material: LineBasicMaterial) {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uGuideImage = { value: beauty.texture };
        shader.uniforms.uGuideSize = { value: drawingBuffer };
        shader.fragmentShader = "uniform sampler2D uGuideImage; uniform vec2 uGuideSize;\n" + shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `vec3 observed = texture2D(uGuideImage, gl_FragCoord.xy / uGuideSize).rgb;
           diffuseColor.a *= 1.0 - smoothstep(.06, .28, max(observed.r, max(observed.g, observed.b))) * .98;
           #include <opaque_fragment>`,
        );
      };
    },
    invalidate,
    dispose() {
      gas.dispose();
      geometry.dispose();
      raycast.dispose();
      radiance.dispose();
      coverage.dispose();
      prefilter.dispose();
      reduce.dispose();
      expand.dispose();
      output.dispose();
      deflection.texture.dispose();
      turbulence.dispose();
      for (const target of settledLenses) target.dispose();
      for (const target of dragLenses) target.dispose();
      beauty.dispose();
      for (const target of [...down, ...up]) target.dispose();
    },
  };
}
