export const orbiterCount = 5;
export const coverageBlock = 8;
const orbiterMask = (1 << orbiterCount) - 1;

export interface OrbiterImage {
  x: number;
  y: number;
  diameter: number;
}

export interface TrackedOrbiterImage extends OrbiterImage {
  centerX: number;
  centerY: number;
}

interface CoverageSize {
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

type Images = (TrackedOrbiterImage | null)[];

export function findOrbiterImages(bytes: Uint8Array, queue: Int32Array, size: CoverageSize, previous: Images): Images {
  const { width, height, sourceWidth, sourceHeight } = size;
  const largest: Images = Array(orbiterCount).fill(null);
  const followed: Images = Array(orbiterCount).fill(null);
  const largestAreas = new Int32Array(orbiterCount);
  const followedAreas = new Int32Array(orbiterCount);
  const followScores = Array<number>(orbiterCount).fill(Infinity);
  const supportRadius = coverageBlock * .85;

  // Each bit has independent connected components. Visit empty cells only once.
  for (let cell = 0; cell < width * height; cell++) {
    while (bytes[cell * 4] & orbiterMask) {
      const mask = bytes[cell * 4] & orbiterMask;
      const bit = mask & -mask;
      const index = 31 - Math.clz32(bit);
      const prior = previous[index];
      const priorX = prior ? (prior.x + 1) * sourceWidth / 2 : 0;
      const priorY = prior ? (prior.y + 1) * sourceHeight / 2 : 0;
      const followRadius = Math.max(3 * coverageBlock, Math.min(6 * coverageBlock, (prior?.diameter ?? 0) * sourceHeight / 2));
      bytes[cell * 4] &= ~bit;
      let length = 1;
      let sumX = 0;
      let sumY = 0;
      let distanceToPrior = Infinity;
      let minX = width, maxX = 0, minY = height, maxY = 0;
      queue[0] = cell;
      for (let cursor = 0; cursor < length; cursor++) {
        const next = queue[cursor];
        const x = next % width;
        const y = Math.floor(next / width);
        const matches = bytes[next * 4 + 3] === index;
        const sampleX = Math.min(sourceWidth - .5, (x + (matches ? bytes[next * 4 + 1] / 255 : .5)) * coverageBlock);
        const sampleY = Math.min(sourceHeight - .5, (y + (matches ? bytes[next * 4 + 2] / 255 : .5)) * coverageBlock);
        sumX += sampleX;
        sumY += sampleY;
        if (prior) distanceToPrior = Math.min(distanceToPrior, (sampleX - priorX) ** 2 + (sampleY - priorY) ** 2);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        for (let iy = Math.max(0, y - 1); iy <= Math.min(y + 1, height - 1); iy++) {
          for (let ix = Math.max(0, x - 1); ix <= Math.min(x + 1, width - 1); ix++) {
            const neighbour = iy * width + ix;
            if (!(bytes[neighbour * 4] & bit)) continue;
            bytes[neighbour * 4] &= ~bit;
            queue[length++] = neighbour;
          }
        }
      }

      // A lone bright cell should not steal the anchor from a nearby image.
      const score = distanceToPrior + (2 * coverageBlock) ** 2 / length;
      const follows = !!prior && distanceToPrior <= followRadius ** 2 && score < followScores[index];
      const growsLargest = length > largestAreas[index];
      if (!follows && !growsLargest) continue;

      const centerX = sumX / length;
      const centerY = sumY / length;
      const centerNdcX = centerX / sourceWidth * 2 - 1;
      const centerNdcY = centerY / sourceHeight * 2 - 1;
      const diameter = (Math.max(maxX - minX, maxY - minY) + 1) * coverageBlock / sourceHeight;
      const centerMotionX = prior ? (centerNdcX - prior.centerX) * sourceWidth / 2 : 0;
      const centerMotionY = prior ? (centerNdcY - prior.centerY) * sourceHeight / 2 : 0;
      const motion = Math.hypot(centerMotionX, centerMotionY);
      const carryScale = motion > followRadius ? followRadius / motion : 1;
      // Preserve the offset around a ring while letting compact images catch up during a drag.
      const carryX = priorX + centerMotionX * carryScale;
      const carryY = priorY + centerMotionY * carryScale;
      const bias = motion <= coverageBlock ? .35 : 0;
      const settleX = centerX + Math.max(-coverageBlock, Math.min(coverageBlock, priorX - centerX)) * bias;
      const settleY = centerY + Math.max(-coverageBlock, Math.min(coverageBlock, priorY - centerY)) * bias;
      let distanceToCenter = Infinity;
      let distanceToSettle = Infinity;
      let distanceToCarry = Infinity;
      let nearestCenterX = centerX, nearestCenterY = centerY;
      let nearestCarryX = carryX, nearestCarryY = carryY;
      for (let cursor = 0; cursor < length; cursor++) {
        const next = queue[cursor];
        const matches = bytes[next * 4 + 3] === index;
        const x = Math.min(sourceWidth - .5, (next % width + (matches ? bytes[next * 4 + 1] / 255 : .5)) * coverageBlock);
        const y = Math.min(sourceHeight - .5, (Math.floor(next / width) + (matches ? bytes[next * 4 + 2] / 255 : .5)) * coverageBlock);
        const centerDistance = (x - centerX) ** 2 + (y - centerY) ** 2;
        if (centerDistance < distanceToCenter) {
          distanceToCenter = centerDistance;
          nearestCenterX = x;
          nearestCenterY = y;
        }
        if (follows) {
          distanceToSettle = Math.min(distanceToSettle, (x - settleX) ** 2 + (y - settleY) ** 2);
          const carryDistance = (x - carryX) ** 2 + (y - carryY) ** 2;
          if (carryDistance < distanceToCarry) {
            distanceToCarry = carryDistance;
            nearestCarryX = x;
            nearestCarryY = y;
          }
        }
      }

      if (growsLargest) {
        largestAreas[index] = length;
        const centered = distanceToCenter <= supportRadius ** 2;
        largest[index] = {
          x: (centered ? centerNdcX : nearestCenterX / sourceWidth * 2 - 1),
          y: (centered ? centerNdcY : nearestCenterY / sourceHeight * 2 - 1),
          centerX: centerNdcX, centerY: centerNdcY, diameter,
        };
      }

      if (follows) {
        // Keep a ring's anchor on the same arc when the centroid crosses the shadow.
        const priorOffsetX = (prior.x - prior.centerX) * sourceWidth / 2;
        const priorOffsetY = (prior.y - prior.centerY) * sourceHeight / 2;
        const canCenter = priorOffsetX ** 2 + priorOffsetY ** 2 <= (2 * coverageBlock) ** 2
          && distanceToSettle <= supportRadius ** 2;
        const carrySupported = distanceToCarry <= supportRadius ** 2;
        const x = canCenter ? settleX : carrySupported ? carryX : nearestCarryX;
        const y = canCenter ? settleY : carrySupported ? carryY : nearestCarryY;
        followScores[index] = score;
        followedAreas[index] = length;
        followed[index] = {
          x: x / sourceWidth * 2 - 1, y: y / sourceHeight * 2 - 1,
          centerX: centerNdcX, centerY: centerNdcY, diameter,
        };
      }
    }
  }
  // Release faint fragments as their tracked image fades and a clear image remains.
  return largest.map((image, index) =>
    followedAreas[index] >= Math.min(8, Math.ceil(largestAreas[index] * .15)) ? followed[index] ?? image : image);
}
