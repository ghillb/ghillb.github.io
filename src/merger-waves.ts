import {
  AdditiveBlending, DataTexture, DataUtils, DoubleSide, HalfFloatType, LinearFilter, Matrix4, Mesh, PlaneGeometry,
  RGBAFormat, ShaderMaterial, Vector3,
} from "three";
import { mergerDuration, waveAt, waveRadius, waveSpeed } from "./merger";

const vertexShader = `
  uniform sampler2D uStrain;
  uniform float uRadius;
  varying vec2 vPlane;

  void main() {
    vPlane = position.xy;
    float radius = length(vPlane);
    vec2 axes = vPlane / max(radius, .0001);
    vec2 quadrupole = vec2(axes.x * axes.x - axes.y * axes.y, 2. * axes.x * axes.y);
    vec3 wave = texture2D(uStrain, vec2(radius / uRadius, .5)).rgb;
    vec2 strain = wave.rg * wave.b;
    float displacement = dot(strain, quadrupole) * smoothstep(1., 3., radius) / (1. + .35 * radius);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlane, .48 * displacement, 1.);
  }
`;

const fragmentShader = `
  uniform sampler2D uStrain;
  uniform float uRadius;
  uniform float uCore;
  varying vec2 vPlane;

  void main() {
    float radius = length(vPlane);
    vec2 axes = vPlane / max(radius, .0001);
    vec2 quadrupole = vec2(axes.x * axes.x - axes.y * axes.y, 2. * axes.x * axes.y);
    vec3 wave = texture2D(uStrain, vec2(radius / uRadius, .5)).rgb;
    // The local phase gradient converts phase into distance in screen
    // pixels. Broad shoulders trail each crest as the chirp tightens.
    float phase = dot(wave.rg, vec2(-quadrupole.y, quadrupole.x));
    float strain = dot(wave.rg, quadrupole);
    float pixel = max(.001, length(vec2(dFdx(phase), dFdy(phase))));
    float width = sqrt(.00012 + pixel * pixel * .74);
    float edge = phase / width;
    float crest = exp(-.72 * edge * edge);
    float tail = phase * sign(strain);
    float veil = exp(-tail * tail / mix(.012, .15, smoothstep(-.08, .08, tail)));
    float haze = exp(-5. * phase * phase);
    float amplitude = wave.b;
    float envelope = amplitude * (1. - smoothstep(.48, 1.1, pixel)) / (1. + .105 * radius);
    float mask = smoothstep(uCore, uCore + 2.2, radius)
      * (1. - smoothstep(uRadius - 4., uRadius, radius));
    float light = envelope * (.56 * crest + .41 * veil + .12 * haze);
    gl_FragColor = vec4(vec3(1., .76, .52), light * mask);
    #include <colorspace_fragment>
  }
`;

export function createMergerWaves() {
  const samples = 1024;
  const data = new Uint16Array(samples * 4);
  const strain = new DataTexture(data, samples, 1, RGBAFormat, HalfFloatType);
  strain.minFilter = strain.magFilter = LinearFilter;
  const material = new ShaderMaterial({
    uniforms: { uStrain: { value: strain }, uRadius: { value: waveRadius }, uCore: { value: 2.5 } },
    vertexShader, fragmentShader,
    transparent: true, side: DoubleSide, depthWrite: false, blending: AdditiveBlending,
  });
  const mesh = new Mesh(new PlaneGeometry(2 * waveRadius, 2 * waveRadius, 144, 144), material);
  mesh.rotation.x = Math.acos(.62);
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  const displayTransform = new Matrix4();
  let lastAge = -1;

  return {
    mesh,
    draw(age: number, phase: number, scale: Vector3, primaryScale: number) {
      mesh.visible = age > 0 && age < mergerDuration;
      if (!mesh.visible) {
        lastAge = -1;
        return;
      }
      // Scale the orbital plane in the same world axes as the disks and satellites.
      mesh.matrix.makeRotationX(mesh.rotation.x).premultiply(displayTransform.makeScale(scale.x, scale.y, scale.z));
      mesh.matrixWorldNeedsUpdate = true;
      if (lastAge === age) return;
      lastAge = age;
      material.uniforms.uCore.value = 2.55 * primaryScale;
      for (let index = 0; index < samples; index++) {
        const radius = (index + .5) / samples * waveRadius;
        const wave = waveAt(age - radius / waveSpeed);
        const angle = wave.phase + 2 * phase;
        // Store a unit phasor independently of brightness. Quantizing the
        // attenuated strain made the faint inspiral jump between angles.
        data[index * 4] = DataUtils.toHalfFloat(Math.cos(angle));
        data[index * 4 + 1] = DataUtils.toHalfFloat(Math.sin(angle));
        data[index * 4 + 2] = DataUtils.toHalfFloat(wave.amplitude);
      }
      strain.needsUpdate = true;
    },
    dispose() { strain.dispose(); },
  };
}
