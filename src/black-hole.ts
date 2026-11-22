import type { MergerOptics } from "./merger";
import {
  Camera, LinearFilter, Mesh, NearestFilter, PlaneGeometry, Quaternion,
  Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderTarget,
} from "three";
import type { Group, LineBasicMaterial, PerspectiveCamera, Vector3, WebGLRenderer } from "three";
import fragmentShader from "./accretion.frag?raw";
import opticsShader from "./optics.frag?raw";
import { createGas, type DiskStyle } from "./gas";
import { createDeflectionTable } from "./lensing";

import { createOpticalView, lensFrustum, shouldResizeLens } from "./optical-view";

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
  const view = createOpticalView();
  const lensMap = lensTarget();
  const minorLensMap = lensTarget();
  const imageTarget = () => new WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  const beauty = imageTarget();
  const horizontal = imageTarget();
  const bloom = imageTarget();
  const uniforms = {
    uObserver: { value: view.observer },
    uViewToSystem: { value: view.viewToSystem },
    uFrustum: { value: view.frustum },
    uLensFrustum: { value: new Vector2(lensFrustum, lensFrustum) },
    uLensMap: { value: lensMap.texture },
    uMinorLensMap: { value: minorLensMap.texture },
    uDiskX: { value: primaryDisk.x.clone() },
    uDiskY: { value: primaryDisk.y.clone() },
    uMajorNormal: { value: primaryDisk.normal },
    uMinorNormal: { value: secondaryDisk.normal },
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
  };
  const screen = new Scene();
  const screenCamera = new Camera();
  const geometry = new PlaneGeometry(2, 2);
  const settings = { uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false };
  const raycast = new ShaderMaterial({ ...settings, defines: { LENS_PASS: 1 } });
  const radiance = new ShaderMaterial(settings);
  const postUniforms = {
    uImage: { value: beauty.texture },
    uBloom: { value: bloom.texture },
    uStep: { value: new Vector2() },
  };
  const postSettings = {
    uniforms: postUniforms, vertexShader, fragmentShader: opticsShader, depthTest: false, depthWrite: false,
  };
  const prefilter = new ShaderMaterial({ ...postSettings, defines: { BLOOM_PASS: 1, BLOOM_PREFILTER: 1 } });
  const blur = new ShaderMaterial({ ...postSettings, defines: { BLOOM_PASS: 1 } });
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

  function pass(renderer: WebGLRenderer, target: WebGLRenderTarget | null, shader: ShaderMaterial) {
    quad.material = shader;
    renderer.setRenderTarget(target);
    renderer.render(screen, screenCamera);
  }

  function invalidate() {
    lastOrientation.set(0, 0, 0, 0);
    lastTime = -1;
  }

  return {
    view,
    get gas() { return gas; },
    setClassicSky(classic: boolean) {
      uniforms.uClassicSky.value = Number(classic);
      lastTime = -1;
    },
    setDiskStyle(style: DiskStyle, tick: number) {
      const next = createGas(style, undefined, tick);
      const previous = gas;
      gas = next;
      uniforms.uMajorNormal.value = next.profile.primary.normal;
      uniforms.uMinorNormal.value = next.profile.secondary.normal;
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
      uniforms.uSecondaryNear.value = view.secondaryNear ? 1 : 0;
      uniforms.uMerger.value.set(merger?.primaryEmission ?? 1, merger?.secondaryEmission ?? 1, merger?.shearX ?? 0, merger?.shearY ?? 0);

      const mapWidth = view.lensSize(drawingBuffer.x, moving, compact);
      const qualityChanged = shouldResizeLens(lensMap.width, mapWidth, moving);
      const lensStale = qualityChanged || !lastOrientation.equals(view.orientation);
      if (lensStale) {
        if (qualityChanged) {
          lensMap.setSize(mapWidth, mapWidth);
          minorLensMap.setSize(mapWidth, mapWidth);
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
      const bloomWidth = Math.max(1, Math.round(imageWidth / 4));
      const bloomHeight = Math.max(1, Math.round(imageHeight / 4));
      const sizeChanged = beauty.width !== imageWidth || beauty.height !== imageHeight;
      if (sizeChanged) {
        beauty.setSize(imageWidth, imageHeight);
        horizontal.setSize(bloomWidth, bloomHeight);
        bloom.setSize(bloomWidth, bloomHeight);
      }

      const positionChanged = !previousPrimary.equals(uniforms.uPrimary.value) || !previousSecondary.equals(uniforms.uSecondary.value);
      if (lensStale || sizeChanged || positionChanged || time !== lastTime || beautyScale !== lastBeautyScale) {
        previousPrimary.copy(uniforms.uPrimary.value);
        previousSecondary.copy(uniforms.uSecondary.value);
        lastBeautyScale = beautyScale;
        lastTime = time;
        pass(renderer, beauty, radiance);
        postUniforms.uImage.value = beauty.texture;
        postUniforms.uStep.value.set(1.55 / bloomWidth, 0);
        pass(renderer, horizontal, prefilter);
        postUniforms.uImage.value = horizontal.texture;
        postUniforms.uStep.value.set(0, 1.55 / bloomHeight);
        pass(renderer, bloom, blur);
      }
      postUniforms.uImage.value = beauty.texture;
      pass(renderer, null, output);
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
      prefilter.dispose();
      blur.dispose();
      output.dispose();
      deflection.texture.dispose();
      lensMap.dispose();
      minorLensMap.dispose();
      beauty.dispose();
      horizontal.dispose();
      bloom.dispose();
    },
  };
}
