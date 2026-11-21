import {
  AdditiveBlending, BufferGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3,
} from "three";
import { hologramColor, type OrbitalContact } from "./contacts";

type Point = [number, number, number];

export function createSatellite(contact: OrbitalContact) {
  const satellite = new Group();
  const model = new Group();
  const primary = new LineBasicMaterial({
    color: hologramColor, opacity: .92, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const secondary = new LineBasicMaterial({
    color: 0xf57837, opacity: .58, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const surface = new MeshBasicMaterial({
    color: 0xda6326, opacity: .19, transparent: true, blending: AdditiveBlending, depthWrite: false,
  });
  const light = new MeshBasicMaterial({ color: 0xffd3a4 });

  function shell(geometry: BufferGeometry, material = primary) {
    const group = new Group();
    group.add(new Mesh(geometry, surface), new LineSegments(new EdgesGeometry(geometry), material));
    model.add(group);
    return group;
  }

  function strokes(points: Point[], material = primary) {
    const geometry = new BufferGeometry().setFromPoints(points.map((point) => new Vector3(...point)));
    model.add(new LineSegments(geometry, material));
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
      secondary.opacity = locked ? .82 : .46 + .12 * pulse;
      surface.opacity = locked ? .28 : .19;
    },
  };
}
