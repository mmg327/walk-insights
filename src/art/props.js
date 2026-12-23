import * as THREE from 'three';
import { mergeNormalized, mulberry32 } from './texUtils.js';

function getXZ(item) {
  if (Array.isArray(item)) return { x: item[0] ?? 0, z: item[1] ?? 0 };
  return {
    x: item.x ?? item.pos?.[0] ?? 0,
    z: item.z ?? item.pos?.[1] ?? 0,
  };
}

/**
 * 1. Instanced multi-part cobra-head streetlights.
 * @param {Array<object>} poles
 * @param {(x: number, z: number) => number} [groundAt]
 * @returns {{ group: THREE.Group, lensMat: THREE.MeshStandardMaterial }}
 */
export function buildStreetlights(poles = [], groundAt = () => 0) {
  const group = new THREE.Group();
  group.name = 'streetlights';

  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfff5e0,
    emissive: new THREE.Color(0xffe0a8),
    emissiveIntensity: 1.6,
    roughness: 0.18,
    metalness: 0.1,
  });

  if (!poles || poles.length === 0) return { group, lensMat };

  // Build unit-height-scaled (base at y=0, luminaire at y=7.5m) cobra-head geometry
  const metalParts = [];

  // Flanged base pedestal
  const basePlate = new THREE.CylinderGeometry(0.24, 0.28, 0.12, 8);
  basePlate.translate(0, 0.06, 0);
  metalParts.push(basePlate);

  const pedestal = new THREE.CylinderGeometry(0.14, 0.2, 0.75, 8);
  pedestal.translate(0, 0.48, 0);
  metalParts.push(pedestal);

  // Tapered main pole shaft
  const shaft = new THREE.CylinderGeometry(0.065, 0.12, 6.2, 10);
  shaft.translate(0, 3.9, 0);
  metalParts.push(shaft);

  // Collar clamp
  const collar = new THREE.CylinderGeometry(0.085, 0.085, 0.18, 10);
  collar.translate(0, 6.75, 0);
  metalParts.push(collar);

  // Curved mast arm reaching out +X
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 6.75, 0),
    new THREE.Vector3(0.55, 7.22, 0),
    new THREE.Vector3(1.35, 7.46, 0),
    new THREE.Vector3(2.05, 7.42, 0),
  ]);
  const armGeo = new THREE.TubeGeometry(armCurve, 12, 0.042, 8, false);
  metalParts.push(armGeo);

  // Sculpted cobra-head luminaire housing
  const neck = new THREE.BoxGeometry(0.28, 0.11, 0.18);
  neck.translate(2.15, 7.42, 0);
  metalParts.push(neck);

  const hood = new THREE.SphereGeometry(0.28, 12, 8);
  hood.scale(1.45, 0.36, 0.88);
  hood.translate(2.42, 7.45, 0);
  metalParts.push(hood);

  const bodyGeo = mergeNormalized(metalParts);

  // Emissive LED lens tucked under the cobra-head
  const lensGeo = new THREE.CylinderGeometry(0.2, 0.18, 0.04, 12);
  lensGeo.scale(1.3, 1.0, 0.78);
  lensGeo.translate(2.46, 7.36, 0);

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x3b4248,
    metalness: 0.78,
    roughness: 0.34,
  });

  const bodyInst = new THREE.InstancedMesh(bodyGeo, poleMat, poles.length);
  const lensInst = new THREE.InstancedMesh(lensGeo, lensMat, poles.length);
  bodyInst.castShadow = true;
  bodyInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < poles.length; i++) {
    const p = poles[i];
    const { x, z } = getXZ(p);
    const gy = groundAt(x, z);
    const yaw = p.yaw ?? p.angle ?? (i % 4) * (Math.PI * 0.5);
    const scaleY = p.h ? p.h / 7.5 : 1.0;

    dummy.position.set(x, gy, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, scaleY, 1);
    dummy.updateMatrix();
    bodyInst.setMatrixAt(i, dummy.matrix);
    lensInst.setMatrixAt(i, dummy.matrix);
  }
  bodyInst.instanceMatrix.needsUpdate = true;
  lensInst.instanceMatrix.needsUpdate = true;

  group.add(bodyInst, lensInst);
  return { group, lensMat };
}

/**
 * 2. Instanced mast-arm traffic signal assemblies.
 * @param {Array<object>} signals
 * @param {(x: number, z: number) => number} [groundAt]
 * @returns {THREE.Group}
 */
export function buildTrafficSignals(signals = [], groundAt = () => 0) {
  const group = new THREE.Group();
  group.name = 'trafficSignals';

  const redMat = new THREE.MeshStandardMaterial({
    color: 0xff2b20,
    emissive: new THREE.Color(0xff2b20),
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xffaa14,
    emissive: new THREE.Color(0xff9900),
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x1ee66b,
    emissive: new THREE.Color(0x1ee66b),
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  group.userData.lensMats = { red: redMat, amber: amberMat, green: greenMat };

  if (!signals || signals.length === 0) return group;

  const poleParts = [];
  const headParts = [];
  const redParts = [];
  const amberParts = [];
  const greenParts = [];

  // Vertical pole & base
  const base = new THREE.CylinderGeometry(0.28, 0.32, 0.16, 10);
  base.translate(0, 0.08, 0);
  poleParts.push(base);

  const vPole = new THREE.CylinderGeometry(0.11, 0.17, 6.2, 10);
  vPole.translate(0, 3.1, 0);
  poleParts.push(vPole);

  // Pedestrian signal box on pole
  const pedBox = new THREE.BoxGeometry(0.32, 0.38, 0.28);
  pedBox.translate(0.22, 2.55, 0);
  headParts.push(pedBox);

  // Cantilevered horizontal mast arm along +X
  const mastArm = new THREE.CylinderGeometry(0.065, 0.11, 5.4, 10);
  mastArm.rotateZ(-Math.PI * 0.5);
  mastArm.translate(2.7, 5.75, 0);
  poleParts.push(mastArm);

  // Two 3-lens signal heads suspended along mast arm
  const headOffsets = [2.6, 4.6];
  for (const hx of headOffsets) {
    const bracket = new THREE.CylinderGeometry(0.03, 0.03, 0.25, 6);
    bracket.translate(hx, 5.62, 0);
    poleParts.push(bracket);

    // Signal housing + backplate
    const housing = new THREE.BoxGeometry(0.36, 0.96, 0.28);
    housing.translate(hx, 5.05, 0);
    headParts.push(housing);

    const backplate = new THREE.BoxGeometry(0.46, 1.06, 0.04);
    backplate.translate(hx, 5.05, -0.14);
    headParts.push(backplate);

    // 3 lenses (top=red, mid=amber, bot=green) + visors
    const lensYs = [5.33, 5.05, 4.77];
    const lensTargets = [redParts, amberParts, greenParts];
    for (let k = 0; k < 3; k++) {
      const ly = lensYs[k];
      const visor = new THREE.CylinderGeometry(0.11, 0.11, 0.18, 10, 1, true, -Math.PI * 0.65, Math.PI * 1.3);
      visor.rotateX(Math.PI * 0.5);
      visor.translate(hx, ly, 0.18);
      headParts.push(visor);

      const lens = new THREE.CylinderGeometry(0.09, 0.09, 0.04, 12);
      lens.rotateX(Math.PI * 0.5);
      lens.translate(hx, ly, 0.14);
      lensTargets[k].push(lens);
    }
  }

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x2f353a,
    metalness: 0.78,
    roughness: 0.36,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0x1e2226,
    metalness: 0.35,
    roughness: 0.55,
  });

  const poleInst = new THREE.InstancedMesh(mergeNormalized(poleParts), poleMat, signals.length);
  const headInst = new THREE.InstancedMesh(mergeNormalized(headParts), headMat, signals.length);
  const redInst = new THREE.InstancedMesh(mergeNormalized(redParts), redMat, signals.length);
  const amberInst = new THREE.InstancedMesh(mergeNormalized(amberParts), amberMat, signals.length);
  const greenInst = new THREE.InstancedMesh(mergeNormalized(greenParts), greenMat, signals.length);

  poleInst.castShadow = true;
  headInst.castShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i];
    const { x, z } = getXZ(s);
    const gy = groundAt(x, z);
    const yaw = s.yaw ?? s.angle ?? (i % 4) * (Math.PI * 0.5);
    dummy.position.set(x, gy, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();

    poleInst.setMatrixAt(i, dummy.matrix);
    headInst.setMatrixAt(i, dummy.matrix);
    redInst.setMatrixAt(i, dummy.matrix);
    amberInst.setMatrixAt(i, dummy.matrix);
    greenInst.setMatrixAt(i, dummy.matrix);
  }

  for (const inst of [poleInst, headInst, redInst, amberInst, greenInst]) {
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  return group;
}

/**
 * Build sculpted multi-part vehicle geometries using ExtrudeGeometry side-profile silhouettes
 * (wheel-arch cutouts, sloped hood, raked windshield, curved roofline, side mirrors, grille,
 * multi-spoke alloy wheels, and emissive headlight/taillight lenses).
 */
function buildSculptedVehicle(isSuv = false) {
  const bodyParts = [];
  const glassParts = [];
  const tireParts = [];
  const rimParts = [];
  const headLightParts = [];
  const tailLightParts = [];

  const halfL = isSuv ? 2.28 : 2.18;
  const halfW = isSuv ? 0.88 : 0.82;
  const wheelR = isSuv ? 0.38 : 0.33;
  const wheelZ = isSuv ? 1.44 : 1.36;
  const archR = wheelR + 0.08;

  // Side profile in XY (X = Z along car length from rear -halfL to front +halfL, Y = height)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-halfL, 0.28);
  // Rear wheel arch cutout
  bodyShape.lineTo(-wheelZ - archR, 0.28);
  bodyShape.absarc(-wheelZ, 0.30, archR, Math.PI, 0, true);
  // Rocker panel to front wheel arch
  bodyShape.lineTo(wheelZ - archR, 0.28);
  bodyShape.absarc(wheelZ, 0.30, archR, Math.PI, 0, true);
  // Front bumper & sloped hood
  bodyShape.lineTo(halfL, 0.32);
  bodyShape.lineTo(halfL, 0.68);
  bodyShape.quadraticCurveTo(halfL - 0.15, isSuv ? 0.86 : 0.74, 0.88, isSuv ? 0.94 : 0.82);
  // Raked windshield -> roofline -> fastback/SUV rear
  if (isSuv) {
    bodyShape.lineTo(0.24, 1.56);
    bodyShape.quadraticCurveTo(-0.5, 1.60, -1.78, 1.54);
    bodyShape.lineTo(-halfL + 0.08, 0.98);
    bodyShape.lineTo(-halfL, 0.52);
  } else {
    bodyShape.lineTo(0.22, 1.34);
    bodyShape.quadraticCurveTo(-0.42, 1.40, -1.25, 1.16);
    bodyShape.lineTo(-1.98, 0.86);
    bodyShape.lineTo(-halfL, 0.58);
  }
  bodyShape.closePath();

  const bodyExtrude = new THREE.ExtrudeGeometry(bodyShape, {
    depth: halfW * 2,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 3,
    curveSegments: 10,
  });
  // Extrude is along +Z; center Z then rotate +90deg around Y so profile X -> +Z forward
  bodyExtrude.translate(0, 0, -halfW);
  bodyExtrude.rotateY(-Math.PI * 0.5);
  bodyParts.push(bodyExtrude);

  // Side mirrors & roof rails (SUV)
  for (const sx of [-1, 1]) {
    const mirror = new THREE.BoxGeometry(0.16, 0.09, 0.12);
    mirror.translate(sx * (halfW + 0.11), isSuv ? 0.98 : 0.86, 0.62);
    bodyParts.push(mirror);
    if (isSuv) {
      const rail = new THREE.BoxGeometry(0.05, 0.05, 1.85);
      rail.translate(sx * 0.66, 1.62, -0.58);
      bodyParts.push(rail);
    }
  }

  // Front grille
  const grille = new THREE.BoxGeometry(1.12, isSuv ? 0.28 : 0.2, 0.06);
  grille.translate(0, isSuv ? 0.56 : 0.48, halfL + 0.05);
  rimParts.push(grille);

  // Sculpted tinted cabin glasshouse (ExtrudeGeometry inset narrower than body)
  const glassShape = new THREE.Shape();
  if (isSuv) {
    glassShape.moveTo(-1.74, 0.96);
    glassShape.lineTo(0.84, 0.96);
    glassShape.lineTo(0.22, 1.51);
    glassShape.quadraticCurveTo(-0.5, 1.55, -1.72, 1.49);
  } else {
    glassShape.moveTo(-1.42, 0.86);
    glassShape.lineTo(0.82, 0.84);
    glassShape.lineTo(0.20, 1.29);
    glassShape.quadraticCurveTo(-0.42, 1.35, -1.18, 1.12);
  }
  glassShape.closePath();

  const glassExtrude = new THREE.ExtrudeGeometry(glassShape, {
    depth: (halfW - 0.06) * 2,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 8,
  });
  glassExtrude.translate(0, 0, -(halfW - 0.06));
  glassExtrude.rotateY(-Math.PI * 0.5);
  glassParts.push(glassExtrude);

  // 4 multi-spoke alloy wheels
  const tireW = isSuv ? 0.26 : 0.23;
  const wheelPos = [
    [-(halfW + 0.02), wheelR, wheelZ],
    [halfW + 0.02, wheelR, wheelZ],
    [-(halfW + 0.02), wheelR, -wheelZ],
    [halfW + 0.02, wheelR, -wheelZ],
  ];
  for (const [wx, wy, wz] of wheelPos) {
    const tire = new THREE.CylinderGeometry(wheelR, wheelR, tireW, 18);
    tire.rotateZ(Math.PI * 0.5);
    tire.translate(wx, wy, wz);
    tireParts.push(tire);

    // Outer alloy rim ring + hub + 5 spokes
    const rim = new THREE.CylinderGeometry(wheelR * 0.62, wheelR * 0.62, tireW + 0.015, 14);
    rim.rotateZ(Math.PI * 0.5);
    rim.translate(wx, wy, wz);
    rimParts.push(rim);

    for (let sp = 0; sp < 5; sp++) {
      const ang = (sp / 5) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(tireW + 0.03, wheelR * 0.54, 0.035);
      spoke.rotateX(ang);
      spoke.translate(wx, wy, wz);
      rimParts.push(spoke);
    }
  }

  // Sleek wrap-around headlight & taillight lenses
  for (const sx of [-1, 1]) {
    const hl = new THREE.BoxGeometry(0.34, 0.11, 0.09);
    hl.rotateY(sx * 0.15);
    hl.translate(sx * (halfW - 0.22), isSuv ? 0.72 : 0.62, halfL + 0.02);
    headLightParts.push(hl);

    const tl = new THREE.BoxGeometry(0.36, 0.12, 0.09);
    tl.rotateY(-sx * 0.12);
    tl.translate(sx * (halfW - 0.22), isSuv ? 0.78 : 0.68, -halfL - 0.01);
    tailLightParts.push(tl);
  }

  return {
    bodyGeo: mergeNormalized(bodyParts),
    glassGeo: mergeNormalized(glassParts),
    tireGeo: mergeNormalized(tireParts),
    rimGeo: mergeNormalized(rimParts),
    headLightGeo: mergeNormalized(headLightParts),
    tailLightGeo: mergeNormalized(tailLightParts),
  };
}

function createCarGeometries() {
  return buildSculptedVehicle(false);
}

function createSuvGeometries() {
  return buildSculptedVehicle(true);
}

/**
 * Build transit bus shelter geometries (steel frame, curved glass roof/back, bench, ad panel).
 */
function createBusShelterGeometries() {
  const frameParts = [];
  const glassParts = [];
  const benchParts = [];
  const adParts = [];

  // 4 vertical steel posts
  for (const px of [-1.45, 1.45]) {
    for (const pz of [-0.55, 0.55]) {
      const post = new THREE.CylinderGeometry(0.045, 0.05, 2.35, 8);
      post.translate(px, 1.175, pz);
      frameParts.push(post);
    }
    const crossBar = new THREE.BoxGeometry(0.07, 0.07, 1.28);
    crossBar.translate(px, 2.35, 0);
    frameParts.push(crossBar);
  }

  // Roof front & rear beams
  for (const pz of [-0.62, 0.62]) {
    const beam = new THREE.BoxGeometry(3.15, 0.08, 0.08);
    beam.translate(0, 2.38, pz);
    frameParts.push(beam);
  }

  // Curved glass roof canopy
  const roofGlass = new THREE.CylinderGeometry(1.4, 1.4, 3.1, 12, 1, true, -0.52, 1.04);
  roofGlass.rotateZ(Math.PI * 0.5);
  roofGlass.translate(0, 1.22, 0);
  glassParts.push(roofGlass);

  // Tempered glass back wall
  const backGlass = new THREE.BoxGeometry(2.84, 2.05, 0.03);
  backGlass.translate(0, 1.2, -0.55);
  glassParts.push(backGlass);

  // Backlit transit map / ad display box on right end
  const adFrame = new THREE.BoxGeometry(0.14, 2.15, 1.15);
  adFrame.translate(1.52, 1.2, 0);
  frameParts.push(adFrame);

  const adPanel = new THREE.BoxGeometry(0.16, 1.65, 0.92);
  adPanel.translate(1.52, 1.22, 0);
  adParts.push(adPanel);

  // Integrated bench inside shelter
  const seat = new THREE.BoxGeometry(2.1, 0.06, 0.42);
  seat.translate(-0.2, 0.48, -0.25);
  benchParts.push(seat);
  for (const lx of [-1.0, 0.6]) {
    const leg = new THREE.BoxGeometry(0.06, 0.46, 0.36);
    leg.translate(lx, 0.23, -0.25);
    benchParts.push(leg);
  }

  return {
    frameGeo: mergeNormalized(frameParts),
    glassGeo: mergeNormalized(glassParts),
    benchGeo: mergeNormalized(benchParts),
    adGeo: mergeNormalized(adParts),
  };
}

/**
 * Build street bollard geometry (cast-iron post + reflective collar).
 */
function createBollardGeometries() {
  const bodyParts = [];
  const collarParts = [];

  const base = new THREE.CylinderGeometry(0.1, 0.12, 0.08, 10);
  base.translate(0, 0.04, 0);
  bodyParts.push(base);

  const shaft = new THREE.CylinderGeometry(0.075, 0.08, 0.78, 12);
  shaft.translate(0, 0.43, 0);
  bodyParts.push(shaft);

  const dome = new THREE.SphereGeometry(0.075, 10, 8);
  dome.translate(0, 0.82, 0);
  bodyParts.push(dome);

  const collar = new THREE.CylinderGeometry(0.079, 0.079, 0.07, 12);
  collar.translate(0, 0.7, 0);
  collarParts.push(collar);

  return {
    bodyGeo: mergeNormalized(bodyParts),
    collarGeo: mergeNormalized(collarParts),
  };
}

/**
 * Build street trash/recycling bin geometry.
 */
function createTrashBinGeometry() {
  const parts = [];
  const body = new THREE.CylinderGeometry(0.24, 0.22, 0.82, 12);
  body.translate(0, 0.41, 0);
  parts.push(body);

  const rim = new THREE.CylinderGeometry(0.26, 0.26, 0.06, 12);
  rim.translate(0, 0.83, 0);
  parts.push(rim);

  const hood = new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  hood.scale(1, 0.65, 1);
  hood.translate(0, 0.96, 0);
  parts.push(hood);

  return mergeNormalized(parts);
}

/**
 * Build cast-iron & hardwood park/sidewalk bench geometries.
 */
function createBenchGeometries() {
  const frameParts = [];
  const woodParts = [];

  // Two scrolled iron side frames
  for (const sx of [-0.75, 0.75]) {
    const legF = new THREE.BoxGeometry(0.06, 0.44, 0.06);
    legF.translate(sx, 0.22, 0.24);
    frameParts.push(legF);

    const legB = new THREE.BoxGeometry(0.06, 0.86, 0.06);
    legB.rotateX(-0.14);
    legB.translate(sx, 0.42, -0.24);
    frameParts.push(legB);

    const arm = new THREE.BoxGeometry(0.07, 0.05, 0.54);
    arm.translate(sx, 0.62, 0);
    frameParts.push(arm);
  }

  // 4 seat slats + 3 backrest slats
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.BoxGeometry(1.7, 0.04, 0.1);
    slat.translate(0, 0.44, -0.16 + i * 0.12);
    woodParts.push(slat);
  }
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.BoxGeometry(1.7, 0.1, 0.04);
    slat.rotateX(-0.14);
    slat.translate(0, 0.6 + i * 0.13, -0.23 - i * 0.018);
    woodParts.push(slat);
  }

  return {
    frameGeo: mergeNormalized(frameParts),
    woodGeo: mergeNormalized(woodParts),
  };
}

/**
 * Build detailed cast-iron fire hydrant geometry.
 */
function createHydrantGeometry() {
  const parts = [];
  const base = new THREE.CylinderGeometry(0.16, 0.19, 0.12, 10);
  base.translate(0, 0.06, 0);
  parts.push(base);

  const barrel = new THREE.CylinderGeometry(0.12, 0.13, 0.56, 12);
  barrel.translate(0, 0.4, 0);
  parts.push(barrel);

  const collar = new THREE.CylinderGeometry(0.15, 0.15, 0.07, 12);
  collar.translate(0, 0.68, 0);
  parts.push(collar);

  const dome = new THREE.SphereGeometry(0.13, 12, 8);
  dome.scale(1, 0.75, 1);
  dome.translate(0, 0.74, 0);
  parts.push(dome);

  const nut = new THREE.CylinderGeometry(0.035, 0.04, 0.07, 5);
  nut.translate(0, 0.85, 0);
  parts.push(nut);

  // Side hose nozzles
  const sideNoz = new THREE.CylinderGeometry(0.055, 0.055, 0.36, 8);
  sideNoz.rotateZ(Math.PI * 0.5);
  sideNoz.translate(0, 0.52, 0);
  parts.push(sideNoz);

  // Front steamer nozzle
  const frontNoz = new THREE.CylinderGeometry(0.07, 0.07, 0.14, 10);
  frontNoz.rotateX(Math.PI * 0.5);
  frontNoz.translate(0, 0.46, 0.14);
  parts.push(frontNoz);

  return mergeNormalized(parts);
}

/**
 * Extract polyline points from a road object.
 */
function extractRoadPoints(road) {
  const raw = road.points ?? road.coords ?? road.path ?? (Array.isArray(road) ? road : []);
  return raw.map((pt) => (Array.isArray(pt) ? { x: pt[0], z: pt[1] } : { x: pt.x ?? 0, z: pt.z ?? 0 }));
}

/**
 * 3. Instanced sleek parked cars, benches, and fire hydrants along roads and areas.
 * @param {Array<object>} roads
 * @param {Array<object>} areas
 * @param {(x: number, z: number) => number} [groundAt]
 * @returns {THREE.Group}
 */
export function buildStreetFurniture(roads = [], areas = [], groundAt = () => 0) {
  const group = new THREE.Group();
  group.name = 'streetFurniture';
  const rng = mulberry32(5555);

  const carPlacements = [];
  const suvPlacements = [];
  const benchPlacements = [];
  const hydrantPlacements = [];
  const shelterPlacements = [];
  const bollardPlacements = [];
  const binPlacements = [];

  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    const pts = extractRoadPoints(road);
    const halfW = (road.width ?? 8.0) * 0.5;
    if (pts.length < 2) continue;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 8) continue;

      const yaw = Math.atan2(dx, dz);
      const nx = -dz / segLen;
      const nz = dx / segLen;

      // Parked sedans & SUVs along curb lane
      const carStep = 14 + rng() * 10;
      for (let d = 5; d < segLen - 5; d += carStep) {
        if (rng() < 0.52) {
          const side = rng() < 0.5 ? 1 : -1;
          const offset = Math.max(2.0, halfW - 1.35) * side;
          const cx = a.x + (dx / segLen) * d + nx * offset;
          const cz = a.z + (dz / segLen) * d + nz * offset;
          const entry = { x: cx, z: cz, yaw: side > 0 ? yaw : yaw + Math.PI };
          if (rng() < 0.36) suvPlacements.push(entry);
          else carPlacements.push(entry);
        }
      }

      // Bus shelter on wider roads
      if (segLen > 24 && i % 2 === 0 && rng() < 0.45) {
        const side = rIdx % 2 === 0 ? 1 : -1;
        const offset = (halfW + 1.85) * side;
        shelterPlacements.push({
          x: a.x + dx * 0.5 + nx * offset,
          z: a.z + dz * 0.5 + nz * offset,
          yaw: yaw + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5),
        });
      }

      // Benches along sidewalk edge
      if (segLen > 14 && rng() < 0.65) {
        const t = 0.25 + rng() * 0.5;
        const side = rng() < 0.5 ? 1 : -1;
        const offset = (halfW + 1.45) * side;
        benchPlacements.push({
          x: a.x + dx * t + nx * offset,
          z: a.z + dz * t + nz * offset,
          yaw: yaw + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5),
        });
      }

      // Bollards near crosswalk corners
      if (segLen > 12) {
        for (const side of [-1, 1]) {
          if (rng() < 0.55) {
            const offset = (halfW + 0.55) * side;
            bollardPlacements.push({
              x: a.x + (dx / segLen) * 2.5 + nx * offset,
              z: a.z + (dz / segLen) * 2.5 + nz * offset,
              yaw,
            });
          }
        }
      }

      // Trash bins along sidewalk
      if (segLen > 16 && rng() < 0.55) {
        const side = rng() < 0.5 ? 1 : -1;
        const offset = (halfW + 1.1) * side;
        binPlacements.push({
          x: a.x + dx * 0.72 + nx * offset,
          z: a.z + dz * 0.72 + nz * offset,
          yaw,
        });
      }

      // Fire hydrants near corners
      if (i === 0 || rng() < 0.22) {
        const side = rIdx % 2 === 0 ? 1 : -1;
        const offset = (halfW + 0.75) * side;
        hydrantPlacements.push({
          x: a.x + (dx / segLen) * 3.0 + nx * offset,
          z: a.z + (dz / segLen) * 3.0 + nz * offset,
          yaw,
        });
      }
    }
  }

  // Also scatter benches inside park/plaza areas if provided
  for (const area of areas) {
    const cx = area.x ?? area.center?.[0];
    const cz = area.z ?? area.center?.[1];
    if (cx !== undefined && cz !== undefined) {
      benchPlacements.push({ x: cx + (rng() - 0.5) * 4, z: cz + (rng() - 0.5) * 4, yaw: rng() * Math.PI * 2 });
    }
  }

  const dummy = new THREE.Object3D();

  const spawnVehicles = (placements, geo, palette) => {
    if (placements.length === 0) return;
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.62, roughness: 0.24 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x15222e, metalness: 0.18, roughness: 0.08 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.85, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xbec5cc, roughness: 0.28, metalness: 0.88 });
    const hlMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e8,
      emissive: new THREE.Color(0xfff0cc),
      emissiveIntensity: 0.45,
      roughness: 0.15,
    });
    const tlMat = new THREE.MeshStandardMaterial({
      color: 0xb81818,
      emissive: new THREE.Color(0xd91c1c),
      emissiveIntensity: 0.4,
      roughness: 0.2,
    });

    const n = placements.length;
    const bodyInst = new THREE.InstancedMesh(geo.bodyGeo, bodyMat, n);
    const glassInst = new THREE.InstancedMesh(geo.glassGeo, glassMat, n);
    const tireInst = new THREE.InstancedMesh(geo.tireGeo, tireMat, n);
    const rimInst = new THREE.InstancedMesh(geo.rimGeo, rimMat, n);
    const hlInst = new THREE.InstancedMesh(geo.headLightGeo, hlMat, n);
    const tlInst = new THREE.InstancedMesh(geo.tailLightGeo, tlMat, n);
    bodyInst.castShadow = true;
    bodyInst.receiveShadow = true;

    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const c = placements[i];
      dummy.position.set(c.x, groundAt(c.x, c.z), c.z);
      dummy.rotation.set(0, c.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      for (const inst of [bodyInst, glassInst, tireInst, rimInst, hlInst, tlInst]) {
        inst.setMatrixAt(i, dummy.matrix);
      }
      color.setHex(palette[Math.floor(rng() * palette.length)]);
      bodyInst.setColorAt(i, color);
    }

    for (const inst of [bodyInst, glassInst, tireInst, rimInst, hlInst, tlInst]) {
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
  };

  // --- Instanced Parked Sedans & SUVs ---
  spawnVehicles(
    carPlacements,
    createCarGeometries(),
    [0xd8dde2, 0x2c343e, 0x8a959e, 0x1e385b, 0x6b1d24, 0x2b4a3e, 0xebeef2]
  );
  spawnVehicles(
    suvPlacements,
    createSuvGeometries(),
    [0x24282e, 0xcfd5db, 0x1f352e, 0x4a3b31, 0x1b2d45, 0x8e969e]
  );

  // --- Instanced Bus Shelters ---
  if (shelterPlacements.length > 0) {
    const shGeo = createBusShelterGeometries();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x384047, metalness: 0.78, roughness: 0.32 });
    const shGlassMat = new THREE.MeshStandardMaterial({
      color: 0x8bb6c9,
      transparent: true,
      opacity: 0.42,
      roughness: 0.08,
      metalness: 0.15,
      side: THREE.DoubleSide,
    });
    const shBenchMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.7 });
    const adMat = new THREE.MeshStandardMaterial({
      color: 0xf0ead8,
      emissive: new THREE.Color(0xffe8ba),
      emissiveIntensity: 0.55,
      roughness: 0.35,
    });
    const n = shelterPlacements.length;
    const fInst = new THREE.InstancedMesh(shGeo.frameGeo, frameMat, n);
    const gInst = new THREE.InstancedMesh(shGeo.glassGeo, shGlassMat, n);
    const bInst = new THREE.InstancedMesh(shGeo.benchGeo, shBenchMat, n);
    const aInst = new THREE.InstancedMesh(shGeo.adGeo, adMat, n);
    fInst.castShadow = true;

    for (let i = 0; i < n; i++) {
      const s = shelterPlacements[i];
      dummy.position.set(s.x, groundAt(s.x, s.z), s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      for (const inst of [fInst, gInst, bInst, aInst]) inst.setMatrixAt(i, dummy.matrix);
    }
    for (const inst of [fInst, gInst, bInst, aInst]) {
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
  }

  // --- Instanced Benches ---
  if (benchPlacements.length > 0) {
    const benchGeo = createBenchGeometries();
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x222629, metalness: 0.72, roughness: 0.45 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4f2b, metalness: 0.05, roughness: 0.68 });
    const n = benchPlacements.length;

    const frameInst = new THREE.InstancedMesh(benchGeo.frameGeo, ironMat, n);
    const woodInst = new THREE.InstancedMesh(benchGeo.woodGeo, woodMat, n);
    frameInst.castShadow = true;
    woodInst.castShadow = true;

    for (let i = 0; i < n; i++) {
      const b = benchPlacements[i];
      dummy.position.set(b.x, groundAt(b.x, b.z), b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      frameInst.setMatrixAt(i, dummy.matrix);
      woodInst.setMatrixAt(i, dummy.matrix);
    }
    frameInst.instanceMatrix.needsUpdate = true;
    woodInst.instanceMatrix.needsUpdate = true;
    group.add(frameInst, woodInst);
  }

  // --- Instanced Bollards ---
  if (bollardPlacements.length > 0) {
    const bolGeo = createBollardGeometries();
    const bolMat = new THREE.MeshStandardMaterial({ color: 0x23272b, metalness: 0.65, roughness: 0.42 });
    const colMat = new THREE.MeshStandardMaterial({
      color: 0xf2b705,
      emissive: new THREE.Color(0x553d00),
      roughness: 0.3,
    });
    const n = bollardPlacements.length;
    const bInst = new THREE.InstancedMesh(bolGeo.bodyGeo, bolMat, n);
    const cInst = new THREE.InstancedMesh(bolGeo.collarGeo, colMat, n);
    bInst.castShadow = true;
    for (let i = 0; i < n; i++) {
      const b = bollardPlacements[i];
      dummy.position.set(b.x, groundAt(b.x, b.z), b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
    }
    bInst.instanceMatrix.needsUpdate = true;
    cInst.instanceMatrix.needsUpdate = true;
    group.add(bInst, cInst);
  }

  // --- Instanced Trash Bins ---
  if (binPlacements.length > 0) {
    const binGeo = createTrashBinGeometry();
    const binMat = new THREE.MeshStandardMaterial({ color: 0x2c3633, metalness: 0.55, roughness: 0.48 });
    const n = binPlacements.length;
    const binInst = new THREE.InstancedMesh(binGeo, binMat, n);
    binInst.castShadow = true;
    for (let i = 0; i < n; i++) {
      const b = binPlacements[i];
      dummy.position.set(b.x, groundAt(b.x, b.z), b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      binInst.setMatrixAt(i, dummy.matrix);
    }
    binInst.instanceMatrix.needsUpdate = true;
    group.add(binInst);
  }

  // --- Instanced Fire Hydrants ---
  if (hydrantPlacements.length > 0) {
    const hydGeo = createHydrantGeometry();
    const hydMat = new THREE.MeshStandardMaterial({ color: 0xc92820, metalness: 0.35, roughness: 0.48 });
    const n = hydrantPlacements.length;
    const hydInst = new THREE.InstancedMesh(hydGeo, hydMat, n);
    hydInst.castShadow = true;

    for (let i = 0; i < n; i++) {
      const h = hydrantPlacements[i];
      dummy.position.set(h.x, groundAt(h.x, h.z), h.z);
      dummy.rotation.set(0, h.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hydInst.setMatrixAt(i, dummy.matrix);
    }
    hydInst.instanceMatrix.needsUpdate = true;
    group.add(hydInst);
  }

  group.userData.counts = {
    cars: carPlacements.length,
    suvs: suvPlacements.length,
    shelters: shelterPlacements.length,
    benches: benchPlacements.length,
    bollards: bollardPlacements.length,
    bins: binPlacements.length,
    hydrants: hydrantPlacements.length,
  };
  return group;
}
