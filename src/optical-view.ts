import { Matrix3, Matrix4, Quaternion, Vector2, Vector3, Vector4 } from "three";
import type { Group, PerspectiveCamera } from "three";

export const bloomScales = [4, 8, 16, 32] as const;
export const observerRadius = 36;
const lensSpan = 10.95;
const lensSine = lensSpan / observerRadius * Math.sqrt(1 - 1 / observerRadius);
export const lensFrustum = Math.tan(Math.asin(lensSine));
export const lensLinearSpan = observerRadius * lensFrustum / Math.sqrt(1 - 1 / observerRadius);
// The Schwarzschild critical impact parameter in units of the horizon radius.
export const shadowToLensSpan = Math.sqrt(27) / (2 * lensLinearSpan);

export function createOpticalView() {
  const orientation = new Quaternion();
  const viewToSystem = new Matrix3();
  const observer = new Vector3();
  const frustum = new Vector2();
  const primaryFrame = new Vector4();
  const secondaryFrame = new Vector4();
  const primaryLens = new Vector4();
  const secondaryLens = new Vector4();
  const rotation = new Matrix4();
  const pointInView = new Vector3();
  const projected = new Vector3();
  let secondaryNear = false;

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
    orientation, viewToSystem, observer, frustum, primaryFrame, secondaryFrame, primaryLens, secondaryLens,
    get secondaryNear() { return secondaryNear; },
    update(camera: PerspectiveCamera, system: Group, primary: Vector3, secondary: Vector3, primaryRadius: number, secondaryRadius: number) {
      orientation.copy(system.quaternion).invert();
      camera.updateMatrixWorld();
      const majorDepth = projectHole(primary, primaryRadius, camera, system, primaryFrame, primaryLens);
      if (secondaryRadius > 0) {
        const minorDepth = projectHole(secondary, secondaryRadius, camera, system, secondaryFrame, secondaryLens);
        secondaryNear = minorDepth < majorDepth;
      } else {
        secondaryFrame.set(-4, -4, 0, 0);
        secondaryLens.set(0, 0, 0, 0);
        secondaryNear = false;
      }
      frustum.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
    },
    updateOrientation() {
      rotation.makeRotationFromQuaternion(orientation);
      observer.set(0, 0, observerRadius).applyQuaternion(orientation);
      viewToSystem.setFromMatrix4(rotation);
    },
    lensSize(width: number, moving: boolean, compact: boolean) {
      const required = Math.max(primaryFrame.z, secondaryFrame.z) * width;
      return moving ? 222 : Math.max(compact ? 490 : 650, Math.min(890, Math.ceil(required / 32) * 32));
    },
  };
}

export function shouldResizeLens(current: number, requested: number, moving: boolean) {
  return moving ? current !== requested : current < 490 || Math.abs(current - requested) >= 96;
}
