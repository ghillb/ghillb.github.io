import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, LinearFilter, Matrix4, NearestFilter,
  PerspectiveCamera, Points, Vector3, Vector4, WebGLRenderTarget,
  type Object3D, type Scene, type ShaderMaterial, type WebGLRenderer,
} from "three";
import type { createOpticalView } from "./optical-view";
import { findOrbiterImages, orbiterCount, type TrackedOrbiterImage } from "./orbiter-tracking";

export { coverageBlock, type OrbiterImage } from "./orbiter-tracking";

export const tileSize = 128;
export const atlasColumns = 4;
export const atlasRows = 3;
const dustBands = 5;
export const sourceCount = orbiterCount + dustBands;

interface CoverageRead {
  buffer: WebGLBuffer;
  size: number;
  fence?: WebGLSync;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  revision: number;
}

interface Source {
  slot: number;
  id: number;
  depth: number;
  bounds: Vector4;
  additive: boolean;
}

export function createOrbiterImages(
  scene: Scene, subjects: readonly { object: Object3D; radius: number; additive: boolean }[],
  dust: Points<BufferGeometry, ShaderMaterial>, lights: readonly Object3D[], schedule: () => void,
) {
  const atlas = new WebGLRenderTarget(tileSize * atlasColumns, tileSize * atlasRows, {
    minFilter: LinearFilter, magFilter: LinearFilter,
  });
  const coverage = new WebGLRenderTarget(1, 1, {
    depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter,
  });
  const bounds = Array.from({ length: sourceCount }, () => new Vector4());
  const metadata = Array.from({ length: sourceCount }, () => new Vector4());
  const depthRanges = Array.from({ length: 3 }, () => new Vector4());
  const rayBounds = Array.from({ length: 3 }, () => new Vector4());
  const dustPosition = dust.geometry.getAttribute("position");
  const dustEmission = dust.geometry.getAttribute("emission");
  const dustDepths = new Float32Array(dustPosition.count);
  const viewMatrix = new Matrix4();
  const cropped = new PerspectiveCamera();
  const crop = new Matrix4();
  const center = new Vector3();
  const clip = new Vector3();
  const clearColor = new Color();
  const layerMasks: { node: Object3D; direct: number; lensed: number }[] = [];
  const slots = subjects.map(({ object, additive }, slot): Source => {
    object.traverse((node) => {
      const direct = node.layers.mask;
      node.layers.set(slot + 1);
      layerMasks.push({ node, direct, lensed: node.layers.mask });
    });
    return { slot, id: slot + 1, additive, depth: 0, bounds: new Vector4() };
  });
  const dustRoots = Array.from({ length: dustBands }, (_, index) => {
    const slot = subjects.length + index;
    const position = new BufferAttribute(new Float32Array(dustPosition.count * 3), 3).setUsage(DynamicDrawUsage);
    const emission = new BufferAttribute(new Float32Array(dustPosition.count * 2), 2).setUsage(DynamicDrawUsage);
    const geometry = new BufferGeometry().setAttribute("position", position).setAttribute("emission", emission);
    const points = new Points(geometry, dust.material);
    points.frustumCulled = false;
    points.layers.set(slot + 1);
    dust.parent?.add(points);
    return { position, emission, geometry, source: { slot, id: 0, depth: 0, additive: true, bounds: new Vector4() } };
  });
  const directDustVisibility = dust.visible;
  dust.visible = false;
  for (const light of lights) {
    for (const { slot } of slots) light.layers.enable(slot + 1);
  }
  let images: (TrackedOrbiterImage | null)[] = Array(orbiterCount).fill(null);
  let coverageBytes = new Uint8Array(0);
  let imageCells = new Int32Array(0);
  let revision = 0;
  let displayedRevision = 0;
  let dirty = true;
  let enabled = true;
  let context: WebGL2RenderingContext | undefined;
  const reads: CoverageRead[] = [];
  let uncopied = false;

  function hideFailedCoverage(failedRevision: number) {
    if (failedRevision <= displayedRevision) return;
    displayedRevision = failedRevision;
    images.fill(null);
  }

  function clearCoverage() {
    if (context) {
      for (const read of reads) {
        if (read.fence) context.deleteSync(read.fence);
        context.deleteBuffer(read.buffer);
      }
    }
    context = undefined;
    reads.length = 0;
    uncopied = false;
    images.fill(null);
  }

  function dustSources(camera: PerspectiveCamera, view: ReturnType<typeof createOpticalView>, imageHeight: number) {
    viewMatrix.multiplyMatrices(camera.matrixWorldInverse, dust.matrixWorld);
    const count = dust.geometry.drawRange.count;
    let nearest = -Infinity;
    let farthest = Infinity;
    for (let index = 0; index < count; index++) {
      center.fromBufferAttribute(dustPosition, index).applyMatrix4(viewMatrix);
      dustDepths[index] = center.z;
      if (center.z >= -camera.near) continue;
      nearest = Math.max(nearest, center.z);
      farthest = Math.min(farthest, center.z);
    }
    if (!Number.isFinite(nearest)) return [];

    // Split the plume at each lens plane and subdivide the remaining depth.
    const cuts = [farthest, (2 * farthest + nearest) / 3, (farthest + 2 * nearest) / 3, nearest];
    for (const lens of [view.primaryLens, view.secondaryLens]) {
      if (lens.w > 0 && lens.z > farthest && lens.z < nearest) cuts.push(lens.z);
    }
    cuts.sort((a, b) => a - b);
    const counts = new Uint16Array(dustBands);
    const sums = new Float32Array(dustBands);
    for (const { source } of dustRoots) source.bounds.set(Infinity, Infinity, -Infinity, -Infinity);

    for (let index = 0; index < count; index++) {
      const z = dustDepths[index];
      if (z >= -camera.near) continue;
      let band = 0;
      while (band < cuts.length - 2 && z > cuts[band + 1]) band++;
      const root = dustRoots[band];
      const slot = counts[band]++;
      sums[band] += z;
      center.fromBufferAttribute(dustPosition, index);
      root.position.setXYZ(slot, center.x, center.y, center.z);
      root.emission.setXY(slot, dustEmission.getX(index), dustEmission.getY(index));
      clip.copy(center).applyMatrix4(viewMatrix).applyMatrix4(camera.projectionMatrix);
      const rect = root.source.bounds;
      rect.x = Math.min(rect.x, clip.x);
      rect.y = Math.min(rect.y, clip.y);
      rect.z = Math.max(rect.z, clip.x);
      rect.w = Math.max(rect.w, clip.y);
    }

    const sources: Source[] = [];
    const margin = 28 / imageHeight;
    for (const [index, root] of dustRoots.entries()) {
      const size = counts[index];
      root.geometry.setDrawRange(0, size);
      if (!size) continue;
      // Only the active prefix is drawn. Avoid uploading the unused capacity of each depth band.
      for (const attribute of [root.position, root.emission]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, size * attribute.itemSize);
        attribute.needsUpdate = true;
      }
      root.source.depth = sums[index] / size;
      const rect = root.source.bounds;
      rect.set(rect.x - margin / camera.aspect, rect.y - margin, rect.z + margin / camera.aspect, rect.w + margin);
      sources.push(root.source);
    }
    return sources;
  }

  return {
    atlas, coverage, bounds, metadata, depthRanges, rayBounds,
    get images() { return images; },
    get enabled() { return enabled; },
    setEnabled(next: boolean) {
      if (next === enabled) return;
      enabled = next;
      clearCoverage();
      for (const { node, direct, lensed } of layerMasks) node.layers.mask = enabled ? lensed : direct;
      dust.visible = !enabled && directDustVisibility;
      if (!enabled) {
        for (const source of metadata) source.set(0, 0, 0, 0);
        for (const range of depthRanges) range.set(0, 0, 0, 0);
      }
      dirty = enabled;
    },
    get dirty() { return dirty; },
    invalidate() { dirty = true; },
    capture(renderer: WebGLRenderer, camera: PerspectiveCamera, view: ReturnType<typeof createOpticalView>, imageHeight: number) {
      const sources = dustSources(camera, view, imageHeight);
      for (const [index, subject] of subjects.entries()) {
        if (!subject.object.visible) continue;
        const source = slots[index];
        subject.object.getWorldPosition(center).applyMatrix4(camera.matrixWorldInverse);
        if (center.z >= -camera.near - subject.radius || center.z <= -camera.far) continue;
        source.depth = center.z;
        clip.copy(center).applyMatrix4(camera.projectionMatrix);
        const range = Math.max(camera.near, -center.z - subject.radius);
        const halfHeight = (subject.radius * camera.projectionMatrix.elements[5] / range) * (1 + Math.abs(center.y / center.z))
          + 4 / imageHeight;
        const halfWidth = (subject.radius * camera.projectionMatrix.elements[0] / range) * (1 + Math.abs(center.x / center.z))
          + 4 / (imageHeight * camera.aspect);
        source.bounds.set(clip.x - halfWidth, clip.y - halfHeight, clip.x + halfWidth, clip.y + halfHeight);
        sources.push(source);
      }

      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0, 0);
      cropped.copy(camera, false);
      const dustHeight = dust.material.uniforms.uHeight;
      const originalDustHeight = dustHeight.value;
      dustHeight.value = tileSize;
      atlas.scissorTest = true;
      const front = Math.fround((view.secondaryNear ? view.secondaryLens : view.primaryLens).z);
      const rear = Math.fround((view.secondaryNear ? view.primaryLens : view.secondaryLens).z);
      const single = view.secondaryLens.w === 0;
      for (const range of depthRanges) range.set(0, 0, 0, 0);
      for (const rect of rayBounds) rect.set(Infinity, Infinity, -Infinity, -Infinity);
      sources.sort((left, right) => right.depth - left.depth);
      for (const [index, source] of sources.entries()) {
        const rect = source.bounds;
        const depth = Math.fround(source.depth);
        const group = depth >= front ? 0 : single || depth >= rear ? 1 : 2;
        const range = depthRanges[group];
        if (range.w === 0) range.set(depth, depth, index, index + 1);
        else {
          range.y = depth;
          range.w = index + 1;
        }
        const hull = rayBounds[group];
        hull.set(Math.min(hull.x, rect.x), Math.min(hull.y, rect.y), Math.max(hull.z, rect.z), Math.max(hull.w, rect.w));
        atlas.viewport.set((source.slot % atlasColumns) * tileSize, Math.floor(source.slot / atlasColumns) * tileSize, tileSize, tileSize);
        atlas.scissor.copy(atlas.viewport);
        renderer.setRenderTarget(atlas);
        renderer.clear();
        crop.set(
          2 / (rect.z - rect.x), 0, 0, -(rect.z + rect.x) / (rect.z - rect.x),
          0, 2 / (rect.w - rect.y), 0, -(rect.w + rect.y) / (rect.w - rect.y),
          0, 0, 1, 0,
          0, 0, 0, 1,
        );
        cropped.projectionMatrix.multiplyMatrices(crop, camera.projectionMatrix);
        cropped.projectionMatrixInverse.copy(cropped.projectionMatrix).invert();
        cropped.layers.set(source.slot + 1);
        renderer.render(scene, cropped);
        bounds[index].copy(rect);
        metadata[index].set(source.depth, source.slot, source.id, Number(source.additive));
      }
      for (let index = sources.length; index < sourceCount; index++) metadata[index].set(0, 0, 0, 0);
      dustHeight.value = originalDustHeight;
      renderer.setRenderTarget(null);
      renderer.setClearColor(clearColor, clearAlpha);
      dirty = false;
    },
    queueCoverage(renderer: WebGLRenderer, sourceWidth: number, sourceHeight: number, updated: boolean) {
      uncopied ||= updated;
      if (!uncopied) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      context = gl;
      let read = reads.find((slot) => !slot.fence);
      if (!read) {
        if (reads.length === 2) {
          // The latest reduced image is still in the target, including when paused.
          schedule();
          return;
        }
        const buffer = gl.createBuffer();
        if (!buffer) {
          uncopied = false;
          hideFailedCoverage(++revision);
          return;
        }
        read = { buffer, size: 0, width: 0, height: 0, sourceWidth: 0, sourceHeight: 0, revision: 0 };
        reads.push(read);
      }

      const { width, height } = coverage;
      const size = width * height * 4;
      renderer.setRenderTarget(coverage);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, read.buffer);
      if (read.size !== size) {
        // Avoid a redundant shadow copy in Chromium's fenced *_READ buffer path.
        // https://issues.chromium.org/issues/558254911
        gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_COPY);
        read.size = size;
      }
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      uncopied = false;
      if (!fence) {
        hideFailedCoverage(++revision);
        return;
      }
      read.fence = fence;
      read.width = width;
      read.height = height;
      read.sourceWidth = sourceWidth;
      read.sourceHeight = sourceHeight;
      read.revision = ++revision;
      gl.flush();
      schedule();
    },
    readCoverage() {
      const gl = context;
      if (!gl || gl.isContextLost()) return;
      let newest: CoverageRead | undefined;
      let pending = false;
      for (const read of reads) {
        if (!read.fence) continue;
        const status = gl.clientWaitSync(read.fence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          pending = true;
          continue;
        }
        gl.deleteSync(read.fence);
        read.fence = undefined;
        if (status === gl.WAIT_FAILED) hideFailedCoverage(read.revision);
        else if (!newest || read.revision > newest.revision) newest = read;
      }
      if (pending) schedule();
      if (!newest || newest.revision <= displayedRevision) return;

      const { size, width, height } = newest;
      if (coverageBytes.length !== size) {
        coverageBytes = new Uint8Array(size);
        imageCells = new Int32Array(width * height);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, newest.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, coverageBytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      images = findOrbiterImages(coverageBytes, imageCells, newest, images);
      displayedRevision = newest.revision;
    },
    clearCoverage,
    dispose() {
      clearCoverage();
      atlas.dispose();
      coverage.dispose();
    },
  };
}

export type OrbiterImages = ReturnType<typeof createOrbiterImages>;
