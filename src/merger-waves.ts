import {
  AdditiveBlending, DataTexture, DoubleSide, LinearFilter, Matrix4, Mesh, PlaneGeometry, RGBAFormat, ShaderMaterial, Vector3,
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
    vec2 strain = texture2D(uStrain, vec2(radius / uRadius, .5)).rg * 2. - 1.;
    float displacement = dot(strain, quadrupole) * smoothstep(1., 3., radius) / (1. + .35 * radius);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlane, .92 * displacement, 1.);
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
    float strain = dot(wave.rg * 2. - 1., quadrupole);
    float compression = strain / max(wave.b, .016);
    float slope = max(.008, fwidth(compression));
    float ridge = smoothstep(.77 - slope, 1., abs(compression));
    float crest = smoothstep(.95 - .45 * slope, .997, abs(compression));
    float light = wave.b * (ridge * .22 + crest * .21 + .05 * abs(compression))
      / (1. + .17 * radius);
    vec2 gridDistance = abs(fract((vPlane + .48 * strain * axes) * .70 + .5) - .5);
    vec2 width = max(vec2(.001), .7 * fwidth(vPlane * .70));
    vec2 grid = 1. - smoothstep(vec2(0.), width, gridDistance);
    float guide = max(grid.x, grid.y) * wave.b * .10 / (1. + .16 * radius);
    float mask = smoothstep(uCore, uCore + 1.7, radius)
      * (1. - smoothstep(uRadius - 3., uRadius, radius));
    vec3 color = mix(vec3(.48, .21, .083), vec3(1., .71, .39), smoothstep(.05, .6, wave.b));
    color = mix(color, vec3(.78, .58, .40), smoothstep(0., .9, compression) * .62);
    gl_FragColor = vec4(color, (light + guide) * mask);
    #include <colorspace_fragment>
  }
`;

export function createMergerWaves() {
  const samples = 512;
  const data = new Uint8Array(samples * 4);
  const strain = new DataTexture(data, samples, 1, RGBAFormat);
  strain.minFilter = strain.magFilter = LinearFilter;
  const material = new ShaderMaterial({
    uniforms: { uStrain: { value: strain }, uRadius: { value: waveRadius }, uCore: { value: 2.5 } },
    vertexShader, fragmentShader,
    transparent: true, side: DoubleSide, depthWrite: false, blending: AdditiveBlending,
  });
  const mesh = new Mesh(new PlaneGeometry(2 * waveRadius, 2 * waveRadius, 96, 96), material);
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
        data[index * 4] = Math.round(127.5 * (1 + wave.amplitude * Math.cos(angle)));
        data[index * 4 + 1] = Math.round(127.5 * (1 + wave.amplitude * Math.sin(angle)));
        data[index * 4 + 2] = Math.round(255 * wave.amplitude);
      }
      strain.needsUpdate = true;
    },
    dispose() { strain.dispose(); },
  };
}
