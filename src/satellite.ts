import {
  AdditiveBlending, BufferGeometry, CylinderGeometry, EdgesGeometry, Group, InstancedMesh,
  Mesh, MeshBasicMaterial, Object3D, OctahedronGeometry, Vector3,
} from "three";
import { type OrbitalContact } from "./contacts";

type Point = [number, number, number];

export function createSatellite(contact: OrbitalContact) {
  const satellite = new Group();
  const model = new Group();
  const primary = new MeshBasicMaterial({
    color: 0xffd498, opacity: .92, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const secondary = new MeshBasicMaterial({
    color: 0x8dbdff, opacity: .58, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const surface = new MeshBasicMaterial({
    color: 0xef8b40, opacity: .19, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const light = new MeshBasicMaterial({ color: 0xfff6df });

  // A one-pixel WebGL line disappears when a lensed atlas tile is minified.
  // Give the trusses a world-space width, with one instanced draw per frame.
  const rod = new CylinderGeometry(1, 1, 1, 6);
  function truss(lines: BufferGeometry, material: MeshBasicMaterial, width: number) {
    const points = lines.getAttribute("position");
    const struts = new InstancedMesh(rod, material, points.count / 2);
    const pose = new Object3D();
    const axis = new Vector3(0, 1, 0);
    const a = new Vector3();
    const b = new Vector3();
    for (let i = 0; i < points.count; i += 2) {
      a.fromBufferAttribute(points, i);
      b.fromBufferAttribute(points, i + 1);
      pose.position.lerpVectors(a, b, .5);
      pose.scale.set(width, b.distanceTo(a), width);
      pose.quaternion.setFromUnitVectors(axis, b.sub(a).normalize());
      pose.updateMatrix();
      struts.setMatrixAt(i / 2, pose.matrix);
    }
    lines.dispose();
    return struts;
  }

  function shell(geometry: BufferGeometry, material = primary) {
    const group = new Group();
    group.add(new Mesh(geometry, surface), truss(new EdgesGeometry(geometry), material, .026));
    model.add(group);
    return group;
  }

  function strokes(points: Point[], material = primary) {
    const geometry = new BufferGeometry().setFromPoints(points.map((point) => new Vector3(...point)));
    model.add(truss(geometry, material, .043));
  }

  if (contact.shape === "compute") {
    // Two interlocking polyhedra around the processing core.
    shell(new OctahedronGeometry(1.09)).scale.set(1, 1.10, 1);
    const inner = shell(new OctahedronGeometry(.86), secondary);
    inner.rotation.set(.64, .39, .54);
    const core = new Mesh(new OctahedronGeometry(.34), light);
    core.rotation.set(.64, .39, .54);
    model.add(core);
    model.rotation.set(.24, .31, .16);
  } else if (contact.shape === "relay") {
    // A trunk that splits into two offset branches.
    const root: Point = [-.84, -.48, .12];
    const fork: Point = [-.34, .04, .04];
    const upper: Point = [.16, .83, -.18];
    const right: Point = [.94, .20, .30];
    strokes([root, fork, fork, upper, fork, right]);
    for (const point of [root, upper, right]) {
      const terminal = shell(new OctahedronGeometry(.29));
      terminal.position.set(...point);
      const core = new Mesh(new OctahedronGeometry(.12), light);
      core.position.set(...point);
      model.add(core);
    }
    const junction = new Mesh(new OctahedronGeometry(.18), light);
    junction.position.set(...fork);
    model.add(junction);
    model.rotation.set(.14, .09, -.11);
  } else {
    // The transmitter is framed by two open signal arcs.
    const transmitter = shell(new OctahedronGeometry(.62));
    transmitter.scale.set(.70, 1, .70);
    transmitter.position.y = -.33;
    const signal = new Mesh(new OctahedronGeometry(.15), light);
    signal.position.y = .24;
    model.add(signal);
    for (const radius of [.51, .88]) {
      const arc: Point[] = [];
      for (let index = 0; index < 12; index++) {
        const from = (index / 12 - .5) * 2.05;
        const to = ((index + 1) / 12 - .5) * 2.05;
        arc.push([radius * Math.sin(from), .24 + radius * Math.cos(from), 0]);
        arc.push([radius * Math.sin(to), .24 + radius * Math.cos(to), 0]);
      }
      strokes(arc, radius < .6 ? primary : secondary);
    }
    strokes([[-.30, -.87, .12], [.30, -.87, .12]], secondary);
    model.rotation.set(.21, -.17, -.13);
  }

  satellite.add(model);
  satellite.scale.setScalar(contact.size);
  return {
    group: satellite,
    scan(time: number, locked: boolean) {
      const pulse = .5 + .5 * Math.sin(time * 2.1 + contact.phase);
      primary.opacity = locked ? 1 : .77 + .15 * pulse;
      secondary.opacity = locked ? .95 : .7 + .13 * pulse;
      surface.opacity = locked ? .28 : .19;
    },
  };
}
