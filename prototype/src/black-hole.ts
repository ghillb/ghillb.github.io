import {
  Camera, LinearFilter, Matrix3, Matrix4, Mesh, NearestFilter, PlaneGeometry, Quaternion,
  Scene, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget,
} from "three";
import type { DataTexture, Group, LineBasicMaterial, PerspectiveCamera, WebGLRenderer } from "three";
import fragmentShader from "./accretion.frag?raw";
import opticsShader from "./optics.frag?raw";
import { primaryDisk, secondaryDisk } from "./gas";
import { createDeflectionTable } from "./lensing";

const observerRadius = 36;
const lensSpan = 10.95;
const lensSine = lensSpan / observerRadius * Math.sqrt(1 - 1 / observerRadius);
const lensFrustum = Math.tan(Math.asin(lensSine));
const lensLinearSpan = observerRadius * lensFrustum / Math.sqrt(1 - 1 / observerRadius);

const vertexShader = `
  varying vec2 vScreen;
  void main() {
    vScreen = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function createBlackHole(gas: readonly [DataTexture, DataTexture]) {
  const lensTarget = () => new WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  const deflection = createDeflectionTable();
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
    uObserver: { value: new Vector3() },
    uViewToSystem: { value: new Matrix3() },
    uFrustum: { value: new Vector2() },
    uLensFrustum: { value: new Vector2(lensFrustum, lensFrustum) },
    uLensMap: { value: lensMap.texture },
    uMinorLensMap: { value: minorLensMap.texture },
    uDiskX: { value: new Vector3() },
    uDiskY: { value: new Vector3() },
    uMajorNormal: { value: primaryDisk.normal },
    uMinorNormal: { value: secondaryDisk.normal },
    uMajorGas: { value: gas[0] },
    uMinorGas: { value: gas[1] },
    uDiskOuter: { value: primaryDisk.outer },
    uMajorOuter: { value: primaryDisk.outer },
    uMinorOuter: { value: secondaryDisk.outer },
    uLensSize: { value: new Vector2(1, 1) },
    uDeflection: { value: deflection.texture },
    uDeflectionDomain: { value: deflection.domain },
    uPrimaryLens: { value: new Vector4() },
    uSecondaryLens: { value: new Vector4() },
    uPrimary: { value: new Vector4() },
    uSecondary: { value: new Vector4() },
    uSecondaryNear: { value: 0 },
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

  const inverse = new Quaternion();
  const lastOrientation = new Quaternion(0, 0, 0, 0);
  const rotation = new Matrix4();
  const drawingBuffer = new Vector2();
  const pointInView = new Vector3();
  const projected = new Vector3();
  const previousPrimary = new Vector4();
  const previousSecondary = new Vector4();
  let lastTime = -1;
  let lastBeautyScale = 1;

  function pass(renderer: WebGLRenderer, target: WebGLRenderTarget | null, shader: ShaderMaterial) {
    quad.material = shader;
    renderer.setRenderTarget(target);
    renderer.render(screen, screenCamera);
  }

  function projectHole(hole: Vector3, radius: number, camera: PerspectiveCamera, system: Group, frame: Vector4, lens: Vector4) {
    projected.copy(hole).applyMatrix4(system.matrixWorld);
    pointInView.copy(projected).applyMatrix4(camera.matrixWorldInverse);
    projected.project(camera);
    const depth = -pointInView.z;
    const size = lensLinearSpan * radius / depth;
    lens.set(pointInView.x, pointInView.y, pointInView.z, radius);
    frame.set(projected.x, projected.y, size * camera.projectionMatrix.elements[0], size * camera.projectionMatrix.elements[5]);
    return depth;
  }

  return {
    render(
      renderer: WebGLRenderer, camera: PerspectiveCamera, system: Group,
      primary: Vector3, secondary: Vector3, time: number, moving: boolean, compact: boolean, beautyScale = 1,
    ) {
      inverse.copy(system.quaternion).invert();
      renderer.getDrawingBufferSize(drawingBuffer);
      camera.updateMatrixWorld();

      const majorDepth = projectHole(primary, primaryDisk.horizon, camera, system, uniforms.uPrimary.value, uniforms.uPrimaryLens.value);
      const minorDepth = projectHole(secondary, secondaryDisk.horizon, camera, system, uniforms.uSecondary.value, uniforms.uSecondaryLens.value);
      uniforms.uSecondaryNear.value = minorDepth < majorDepth ? 1 : 0;
      uniforms.uFrustum.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);

      // Each lens lookup uses a distant observer and its own disk plane.
      // Translating and scaling their images does not require new geodesics.
      const majorWidth = uniforms.uPrimary.value.z * drawingBuffer.x;
      const minorWidth = uniforms.uSecondary.value.z * drawingBuffer.x;
      const required = Math.max(majorWidth, minorWidth);
      const mapWidth = moving ? 222 : Math.max(compact ? 490 : 650, Math.min(890, Math.ceil(required / 32) * 32));
      const qualityChanged = moving ? lensMap.width !== mapWidth : lensMap.width < 490
        || Math.abs(lensMap.width - mapWidth) >= 96;
      const lensStale = qualityChanged || !lastOrientation.equals(inverse);
      if (lensStale) {
        if (qualityChanged) {
          lensMap.setSize(mapWidth, mapWidth);
          minorLensMap.setSize(mapWidth, mapWidth);
        }
        lastOrientation.copy(inverse);
        rotation.makeRotationFromQuaternion(inverse);
        uniforms.uObserver.value.set(0, 0, observerRadius).applyQuaternion(inverse);
        uniforms.uViewToSystem.value.setFromMatrix4(rotation);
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
    invalidate() {
      lastOrientation.set(0, 0, 0, 0);
      lastTime = -1;
    },
    dispose() {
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
