import * as THREE from 'three';

function makeMat(color, roughness = 0.72, metalness = 0.04) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function enableShadows(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Create a smooth LatheGeometry from [radius, y] profile points.
 */
function makeLathe(pts, segs = 14) {
  const vecs = pts.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(vecs, segs);
}

/**
 * Build a sculpted athletic sneaker using an ExtrudeGeometry side profile.
 */
function buildSculptedSneaker(mats) {
  const sneaker = new THREE.Group();
  sneaker.position.set(0, -0.835, 0.032);

  // Rubber sole side profile (X = Z forward, Y = up)
  const soleShape = new THREE.Shape();
  soleShape.moveTo(-0.125, -0.044);
  soleShape.lineTo(0.115, -0.044);
  soleShape.quadraticCurveTo(0.14, -0.036, 0.142, -0.015);
  soleShape.lineTo(-0.125, -0.012);
  soleShape.closePath();

  const soleGeo = new THREE.ExtrudeGeometry(soleShape, {
    depth: 0.102,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  soleGeo.translate(0, 0, -0.051);
  soleGeo.rotateY(-Math.PI * 0.5);
  sneaker.add(new THREE.Mesh(soleGeo, mats.sole));

  // Upper shoe silhouette (curved toe box, tongue, heel counter)
  const upperShape = new THREE.Shape();
  upperShape.moveTo(-0.118, -0.014);
  upperShape.lineTo(0.132, -0.014);
  upperShape.quadraticCurveTo(0.138, 0.022, 0.052, 0.042);
  upperShape.quadraticCurveTo(0.015, 0.068, -0.028, 0.065);
  upperShape.lineTo(-0.108, 0.058);
  upperShape.quadraticCurveTo(-0.128, 0.03, -0.118, -0.014);

  const upperGeo = new THREE.ExtrudeGeometry(upperShape, {
    depth: 0.092,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  upperGeo.translate(0, 0, -0.046);
  upperGeo.rotateY(-Math.PI * 0.5);
  sneaker.add(new THREE.Mesh(upperGeo, mats.sneaker));

  // Heel stabilizer accent
  const heel = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.045, 0.042), mats.sneakerAccent);
  heel.position.set(0, 0.012, -0.096);
  sneaker.add(heel);

  return sneaker;
}

/**
 * Build an articulated leg pivoted at the hip (local y=0 at hip, sole at y=-0.88).
 */
function buildLeg(sideSign, mats) {
  const leg = new THREE.Group();
  leg.name = sideSign < 0 ? 'legL' : 'legR';
  leg.position.set(sideSign * 0.105, 0.88, 0);

  // Smooth LatheGeometry leg silhouette (thigh -> knee -> calf -> ankle cuff)
  const legGeo = makeLathe(
    [
      [0.092, 0.0],
      [0.088, -0.14],
      [0.075, -0.32],
      [0.069, -0.43],
      [0.072, -0.54],
      [0.061, -0.68],
      [0.056, -0.78],
    ],
    14
  );
  const legMesh = new THREE.Mesh(legGeo, mats.jeans);
  leg.add(legMesh);

  // Turned denim cuff
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.06, 0.04, 14), mats.jeansCuff);
  cuff.position.y = -0.785;
  leg.add(cuff);

  leg.add(buildSculptedSneaker(mats));
  return leg;
}

/**
 * Build an articulated arm pivoted at the shoulder.
 */
function buildArm(sideSign, mats) {
  const arm = new THREE.Group();
  arm.name = sideSign < 0 ? 'armL' : 'armR';
  arm.position.set(sideSign * 0.228, 0.53, 0);

  // Smooth LatheGeometry jacket sleeve (deltoid -> bicep -> elbow -> forearm -> cuff)
  const upperGeo = makeLathe(
    [
      [0.01, 0.05],
      [0.066, 0.01],
      [0.062, -0.08],
      [0.053, -0.22],
      [0.049, -0.28],
    ],
    12
  );
  arm.add(new THREE.Mesh(upperGeo, mats.jacket));

  const forearmGeo = makeLathe(
    [
      [0.049, 0.0],
      [0.051, -0.06],
      [0.043, -0.18],
      [0.039, -0.24],
    ],
    12
  );
  const forearm = new THREE.Mesh(forearmGeo, mats.jacket);
  forearm.position.set(0, -0.26, 0);
  forearm.rotation.x = -0.14;
  arm.add(forearm);

  // Ribbed cuff & sculpted hand
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.035, 12), mats.jacketTrim);
  cuff.position.set(0, -0.505, 0.034);
  arm.add(cuff);

  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.037, 10, 8), mats.skin);
  palm.scale.set(0.7, 1.24, 0.92);
  palm.position.set(0, -0.558, 0.04);
  arm.add(palm);

  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.024, 4, 6), mats.skin);
  thumb.position.set(-sideSign * 0.022, -0.542, 0.06);
  thumb.rotation.z = sideSign * 0.45;
  arm.add(thumb);

  return arm;
}

/**
 * Create a well-proportioned, articulated human explorer character (~1.76m tall).
 * @returns {{
 *   g: THREE.Group,
 *   legL: THREE.Group,
 *   legR: THREE.Group,
 *   armL: THREE.Group,
 *   armR: THREE.Group,
 *   torso: THREE.Group,
 *   head: THREE.Group
 * }}
 */
export function createCharacter() {
  const g = new THREE.Group();
  g.name = 'explorerCharacter';

  const mats = {
    skin: makeMat(0xdcb090, 0.65, 0.02),
    hair: makeMat(0x2b211a, 0.85, 0.02),
    jacket: makeMat(0x2d4154, 0.72, 0.04),
    jacketTrim: makeMat(0x1f252c, 0.78, 0.05),
    jeans: makeMat(0x28364a, 0.86, 0.02),
    jeansCuff: makeMat(0x202b3b, 0.88, 0.02),
    sneaker: makeMat(0x36404a, 0.74, 0.04),
    sneakerAccent: makeMat(0x202730, 0.7, 0.06),
    sole: makeMat(0xd0d0cc, 0.72, 0.02),
    backpack: makeMat(0x785e46, 0.82, 0.04),
    packAccent: makeMat(0x4a392a, 0.78, 0.06),
    cap: makeMat(0x222932, 0.76, 0.04),
  };

  const legL = buildLeg(-1, mats);
  const legR = buildLeg(1, mats);
  g.add(legL, legR);

  // Torso (pivoted at hip y=0.88)
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.position.set(0, 0.88, 0);
  g.add(torso);

  // Smooth LatheGeometry jacket torso (hem -> waist -> chest -> shoulders)
  const torsoGeo = makeLathe(
    [
      [0.165, -0.02],
      [0.172, 0.08],
      [0.156, 0.22],
      [0.184, 0.38],
      [0.194, 0.50],
      [0.155, 0.57],
      [0.085, 0.59],
    ],
    16
  );
  const jacketMesh = new THREE.Mesh(torsoGeo, mats.jacket);
  jacketMesh.scale.set(1.16, 1.0, 0.76);
  torso.add(jacketMesh);

  // Front zipper storm flap
  const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.52, 0.022), mats.jacketTrim);
  zipper.position.set(0, 0.30, 0.142);
  torso.add(zipper);

  // Sculpted LatheGeometry jacket collar / folded hood
  const collarGeo = makeLathe(
    [
      [0.086, 0.57],
      [0.104, 0.61],
      [0.098, 0.65],
      [0.084, 0.65],
    ],
    14
  );
  const collar = new THREE.Mesh(collarGeo, mats.jacketTrim);
  collar.scale.set(1.06, 1.0, 0.94);
  torso.add(collar);

  // Sculpted ExtrudeGeometry backpack on back (-Z)
  const packShape = new THREE.Shape();
  packShape.moveTo(0.0, 0.12);
  packShape.lineTo(0.11, 0.12);
  packShape.quadraticCurveTo(0.15, 0.28, 0.13, 0.48);
  packShape.quadraticCurveTo(0.10, 0.56, 0.0, 0.54);
  packShape.closePath();

  const packGeo = new THREE.ExtrudeGeometry(packShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.024,
    bevelSegments: 3,
  });
  packGeo.translate(0, 0, -0.12);
  packGeo.rotateY(Math.PI * 0.5); // profile X -> -Z back
  const packMesh = new THREE.Mesh(packGeo, mats.backpack);
  packMesh.position.set(0, 0.03, -0.13);
  torso.add(packMesh);

  const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.18, 0.04), mats.packAccent);
  packPocket.position.set(0, 0.27, -0.28);
  torso.add(packPocket);

  for (const sx of [-0.11, 0.11]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.38, 0.25), mats.packAccent);
    strap.position.set(sx, 0.38, -0.02);
    torso.add(strap);
  }

  const armL = buildArm(-1, mats);
  const armR = buildArm(1, mats);
  torso.add(armL, armR);

  // Head (pivoted at neck y=0.61 above hip)
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 0.61, 0);
  torso.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.08, 12), mats.skin);
  neck.position.y = 0.03;
  head.add(neck);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.106, 16, 12), mats.skin);
  cranium.scale.set(0.92, 1.12, 0.98);
  cranium.position.y = 0.15;
  head.add(cranium);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.04, 6), mats.skin);
  nose.rotation.x = Math.PI * 0.45;
  nose.position.set(0, 0.145, 0.106);
  head.add(nose);

  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 6), mats.skin);
    ear.scale.set(0.45, 1.1, 0.7);
    ear.position.set(sx * 0.096, 0.15, -0.005);
    head.add(ear);
  }

  const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.104, 12, 10), mats.hair);
  hairBack.scale.set(0.94, 0.96, 0.9);
  hairBack.position.set(0, 0.165, -0.022);
  head.add(hairBack);

  const capCrown = new THREE.Mesh(
    new THREE.SphereGeometry(0.112, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.54),
    mats.cap
  );
  capCrown.scale.set(0.95, 0.95, 1.02);
  capCrown.position.set(0, 0.17, 0);
  head.add(capCrown);

  const capBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.11, 0.014, 14, 1, false, -1.05, 2.1), mats.cap);
  capBrim.scale.set(1.0, 1.0, 1.35);
  capBrim.position.set(0, 0.185, 0.052);
  capBrim.rotation.x = 0.12;
  head.add(capBrim);

  enableShadows(g);

  return { g, legL, legR, armL, armR, torso, head };
}
