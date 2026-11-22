import { describe, expect, test } from "bun:test";
import { coverageBlock, findOrbiterImages, type TrackedOrbiterImage } from "../src/orbiter-tracking";

const width = 64;
const height = 48;
const size = { width, height, sourceWidth: width*coverageBlock, sourceHeight: height*coverageBlock };
const queue = new Int32Array(width*height);
const rectangle = (left: number, top: number, w: number, h: number) =>
  Array.from({length: w*h}, (_, i) => [left+i%w, top+Math.floor(i/w)]);
function next(cells: number[][], previous: (TrackedOrbiterImage | null)[] = []) {
  const bytes = new Uint8Array(width*height*4);
  for (const [x,y] of cells) bytes.set([1,128,128,0], 4*(x+y*width));
  return findOrbiterImages(bytes,queue,size,previous);
}
const pixelsApart = (first: TrackedOrbiterImage, second: TrackedOrbiterImage) => Math.hypot(
  (first.x-second.x)*size.sourceWidth/2, (first.y-second.y)*size.sourceHeight/2,
);
describe("lensed image tracking", () => {
  test("follows a visible image while a disconnected image grows larger", () => {
    const left = rectangle(10,21,4,4);
    const right = rectangle(31,21,6,4);
    const initial = next([...left,...rectangle(33,22,4,2)]);
    const alternating = next([...rectangle(11,21,2,4),...right],initial);
    expect(alternating[0]!.x).toBeLessThan(-.5);
    expect(pixelsApart(initial[0]!,alternating[0]!)).toBeLessThan(coverageBlock*2);
    const replacement = next([[11, 22], ...right], alternating);
    expect(replacement[0]!.x).toBeGreaterThan(0);
    expect(next([],replacement)[0]).toBeNull();
  });

  test("keeps a supported arc instead of jumping across an empty ring center", () => {
    const perimeter = rectangle(24,16,13,13).filter(([x,y])=>[24,36].includes(x)||[16,28].includes(y));
    let tracked = next(perimeter);
    const first = tracked[0]!;
    for (let i=0; i<8; i++) {
      const farSide = first.y > 0 ? 16 : 28;
      const cells = perimeter.filter(([x,y]) => x!==30 || y!==(i%2 ? farSide : 44-farSide));
      tracked = next(cells,tracked);
      expect(pixelsApart(first,tracked[0]!)).toBeLessThan(coverageBlock*2);
      expect(Math.hypot((tracked[0]!.x-tracked[0]!.centerX)*size.sourceWidth/2,
        (tracked[0]!.y-tracked[0]!.centerY)*size.sourceHeight/2)).toBeGreaterThan(coverageBlock*4);
    }
  });
});
