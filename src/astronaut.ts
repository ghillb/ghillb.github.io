import {
  CapsuleGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  SphereGeometry, type BufferGeometry, type Material,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { binaryInclination } from "./dynamics";

export const astronautOrbit = { radius: 10.45, inclination: binaryInclination, phase: 5.5 };

export function createAstronaut() {
  const group = new Group();
  const model = new Group();
  group.add(model);
  group.scale.setScalar(.216);

  const suit = new MeshStandardMaterial({ color: 0xf3f6ff, roughness: .48 });
  const trim = new MeshStandardMaterial({ color: 0xf36c24, roughness: .54 });
  const joints = new MeshStandardMaterial({ color: 0x1a2231, roughness: .76 });
  const visor = new MeshStandardMaterial({ color: 0x4a2316, emissive: 0x150b0a, roughness: .23, metalness: .27 });
  const reflection = new MeshBasicMaterial({ color: 0xfff5dc });
  const indicator = new MeshBasicMaterial({ color: 0x65eaff });
  const surfaces = [suit, trim, joints, visor, reflection, indicator].map(material => ({
    material, color: material.color.clone(),
  }));
  let previousFade = 0;
  const sphere = new SphereGeometry(1, 18, 12);
  const joint = new CapsuleGeometry(.14, .33, 5, 12);
  const roundedBox = new RoundedBoxGeometry(1, 1, 1, 2, .19);

  function part(parent: Group, geometry: BufferGeometry, material: Material,
    x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }

  part(model, roundedBox, suit, 0, .25, 0, .68, .82, .42);
  part(model, roundedBox, joints, 0, -.18, .012, .52, .17, .40);
  part(model, roundedBox, trim, 0, .28, -.20, .66, .72, .36);
  part(model, roundedBox, suit, 0, .28, -.37, .53, .57, .13);
  part(model, roundedBox, joints, 0, .30, .224, .33, .23, .08);
  part(model, roundedBox, indicator, 0, .33, .267, .16, .032, .014);

  part(model, sphere, trim, 0, .67, 0, .29, .12, .26);
  part(model, sphere, suit, 0, .93, .018, .37, .37, .33);
  part(model, sphere, trim, 0, .94, .23, .312, .238, .163);
  part(model, sphere, visor, 0, .936, .269, .278, .203, .146);
  const glint = part(model, sphere, reflection, -.081, 1.025, .392, .094, .025, .013);
  glint.rotation.z = .19;
  const horizon = part(model, sphere, indicator, .052, .879, .407, .156, .011, .009);
  horizon.rotation.z = -.16;
  part(model, sphere, reflection, .074, 1.006, .401, .025, .022, .015);

  for (const side of [-1, 1]) {
    part(model, sphere, joints, side * .347, .93, 0, .067, .105, .123);
    part(model, sphere, trim, side * .378, .93, .014, .036, .072, .078);

    const arm = new Group();
    arm.position.set(side * .32, .47, .025);
    arm.rotation.z = side < 0 ? -.80 : .43;
    arm.rotation.x = side < 0 ? -.38 : -.16;
    model.add(arm);
    part(arm, sphere, suit, 0, 0, 0, .155, .16, .154);
    part(arm, joint, suit, 0, -.18, 0, 1, .74, .97);
    part(arm, sphere, trim, 0, -.31, .006, .122, .091, .116);

    const forearm = new Group();
    forearm.position.set(0, -.32, .012);
    forearm.rotation.x = side < 0 ? -1.0 : -.54;
    forearm.rotation.z = .10 * side;
    arm.add(forearm);
    part(forearm, joint, suit, 0, -.11, 0, .90, .53, .96);
    part(forearm, sphere, joints, 0, -.244, .014, .109, .093, .103);
    part(forearm, sphere, trim, 0, -.285, .028, .095, .075, .093);

    const leg = new Group();
    leg.position.set(side * .17, -.21, .005);
    leg.rotation.set(side < 0 ? -.26 : .19, 0, side * .18);
    model.add(leg);
    part(leg, joint, suit, 0, -.15, 0, 1.12, .78, 1.09);
    part(leg, sphere, trim, 0, -.33, .039, .13, .118, .123);

    const shin = new Group();
    shin.position.set(0, -.36, .008);
    shin.rotation.x = side < 0 ? .36 : .49;
    leg.add(shin);
    part(shin, joint, suit, 0, -.13, 0, .96, .65, .98);
    part(shin, roundedBox, joints, 0, -.31, .051, .25, .19, .38);
    part(shin, roundedBox, trim, 0, -.382, .053, .245, .067, .38);
  }

  const light = new DirectionalLight(0xffd8b8, 3.2);
  light.position.set(-3, 5, 6);
  const fill = new HemisphereLight(0xb8deff, 0x7d89bc, 1.95);

  return {
    group, light, fill,
    draw(time: number, fade: number) {
      group.visible = fade < 1;
      if (previousFade !== fade) {
        for (const { material, color } of surfaces) {
          material.color.setRGB(color.r, color.g * (1 - fade) ** 3, color.b * (1 - fade) ** 6);
          material.opacity = 1 - fade ** 2;
          if (material.transparent !== (fade > 0)) {
            material.transparent = fade > 0;
            material.needsUpdate = true;
          }
        }
        previousFade = fade;
      }
      model.rotation.set(-.15 + .13 * Math.sin(time * .31), .22 + .61 * Math.sin(time * .23),
        -.24 + .20 * Math.sin(time * .41));
    },
  };
}
