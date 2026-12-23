import * as THREE from 'three';
import { mergeNormalized, mulberry32 } from './texUtils.js';

/**
 * Build instanced rooftop HVAC unit geometry (unit resting at y=0).
 */
function createHvacGeometry() {
  const metalParts = [];
  const darkParts = [];

  // Main sheet-metal cabinet
  const cab = new THREE.BoxGeometry(2.2, 1.15, 1.5);
  cab.translate(0, 0.575, 0);
  metalParts.push(cab);

  // Mounting rails
  for (const sz of [-0.62, 0.62]) {
    const rail = new THREE.BoxGeometry(2.35, 0.14, 0.12);
    rail.translate(0, 0.07, sz);
    darkParts.push(rail);
  }

  // Raised fan shroud & exhaust grille on top
  const shroud = new THREE.CylinderGeometry(0.46, 0.5, 0.22, 14);
  shroud.translate(-0.45, 1.24, 0);
  metalParts.push(shroud);

  const grille = new THREE.CylinderGeometry(0.4, 0.4, 0.06, 14);
  grille.translate(-0.45, 1.34, 0);
  darkParts.push(grille);

  // Side intake louver recess
  const louver = new THREE.BoxGeometry(0.95, 0.65, 0.06);
  louver.translate(0.45, 0.62, 0.76);
  darkParts.push(louver);

  return {
    metalGeo: mergeNormalized(metalParts),
    darkGeo: mergeNormalized(darkParts),
  };
}

/**
 * Build instanced rooftop cooling fan / condenser unit geometry.
 */
function createCoolingFanGeometry() {
  const bodyParts = [];
  const darkParts = [];

  const base = new THREE.BoxGeometry(1.3, 0.82, 1.3);
  base.translate(0, 0.41, 0);
  bodyParts.push(base);

  const ring = new THREE.CylinderGeometry(0.5, 0.52, 0.16, 16, 1, true);
  ring.translate(0, 0.9, 0);
  bodyParts.push(ring);

  const fanCore = new THREE.CylinderGeometry(0.14, 0.14, 0.14, 10);
  fanCore.translate(0, 0.88, 0);
  darkParts.push(fanCore);

  // 4 fan blades
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.BoxGeometry(0.38, 0.02, 0.12);
    blade.rotateX(0.25);
    blade.rotateY((i * Math.PI) / 2);
    blade.translate(0, 0.88, 0);
    darkParts.push(blade);
  }

  return {
    bodyGeo: mergeNormalized(bodyParts),
    darkGeo: mergeNormalized(darkParts),
  };
}

/**
 * Build instanced rooftop communications antenna mast geometry.
 */
function createAntennaGeometry() {
  const metalParts = [];
  const beaconParts = [];

  const base = new THREE.CylinderGeometry(0.22, 0.28, 0.18, 8);
  base.translate(0, 0.09, 0);
  metalParts.push(base);

  const mast = new THREE.CylinderGeometry(0.045, 0.085, 4.4, 8);
  mast.translate(0, 2.2, 0);
  metalParts.push(mast);

  // 3 vertical sector antenna panels near top
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const panel = new THREE.BoxGeometry(0.18, 0.95, 0.08);
    panel.translate(0, 3.45, 0.18);
    panel.rotateY(a);
    metalParts.push(panel);
  }

  const beacon = new THREE.SphereGeometry(0.08, 8, 6);
  beacon.translate(0, 4.45, 0);
  beaconParts.push(beacon);

  return {
    metalGeo: mergeNormalized(metalParts),
    beaconGeo: mergeNormalized(beaconParts),
  };
}

/**
 * Populate building rooftops with instanced HVAC units, cooling fans, and antennas.
 * @param {Array<{ x: number, z: number, y: number, w: number, d: number, yaw?: number }>} roofRects
 * @returns {THREE.Group}
 */
export function buildRoofDetails(roofRects = []) {
  const group = new THREE.Group();
  group.name = 'roofDetails';
  if (!roofRects || roofRects.length === 0) return group;

  const rng = mulberry32(7777);
  const hvacList = [];
  const fanList = [];
  const antList = [];

  for (const rect of roofRects) {
    const cx = rect.x ?? rect.cx ?? 0;
    const cz = rect.z ?? rect.cz ?? 0;
    const ry = rect.y ?? rect.h ?? 0;
    const w = rect.w ?? rect.width ?? 10;
    const d = rect.d ?? rect.depth ?? 10;
    const yaw = rect.yaw ?? rect.angle ?? 0;

    if (w < 4 || d < 4) continue;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const placeLocal = (lx, lz) => ({
      x: cx + lx * cosY - lz * sinY,
      z: cz + lx * sinY + lz * cosY,
      y: ry,
    });

    const area = w * d;
    const hvacCount = Math.min(4, Math.max(1, Math.floor(area / 180)));
    for (let i = 0; i < hvacCount; i++) {
      const lx = (rng() - 0.5) * (w - 3.2);
      const lz = (rng() - 0.5) * (d - 2.6);
      const pos = placeLocal(lx, lz);
      hvacList.push({ ...pos, yaw: yaw + (rng() < 0.5 ? 0 : Math.PI * 0.5), scale: 0.85 + rng() * 0.35 });
    }

    const fanCount = Math.min(5, Math.floor(area / 120));
    for (let i = 0; i < fanCount; i++) {
      const lx = (rng() - 0.5) * (w - 2.4);
      const lz = (rng() - 0.5) * (d - 2.4);
      const pos = placeLocal(lx, lz);
      fanList.push({ ...pos, yaw, scale: 0.85 + rng() * 0.3 });
    }

    if (area > 140 && rng() < 0.65) {
      const lx = (rng() < 0.5 ? -1 : 1) * (w * 0.32);
      const lz = (rng() < 0.5 ? -1 : 1) * (d * 0.32);
      const pos = placeLocal(lx, lz);
      antList.push({ ...pos, yaw: rng() * Math.PI * 2, scale: 0.85 + rng() * 0.4 });
    }
  }

  const dummy = new THREE.Object3D();
  const sheetMat = new THREE.MeshStandardMaterial({ color: 0xbec4c9, metalness: 0.55, roughness: 0.46 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2f34, metalness: 0.45, roughness: 0.65 });

  if (hvacList.length > 0) {
    const { metalGeo, darkGeo } = createHvacGeometry();
    const mInst = new THREE.InstancedMesh(metalGeo, sheetMat, hvacList.length);
    const dInst = new THREE.InstancedMesh(darkGeo, darkMat, hvacList.length);
    mInst.castShadow = true;
    mInst.receiveShadow = true;
    for (let i = 0; i < hvacList.length; i++) {
      const it = hvacList[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.setScalar(it.scale);
      dummy.updateMatrix();
      mInst.setMatrixAt(i, dummy.matrix);
      dInst.setMatrixAt(i, dummy.matrix);
    }
    mInst.instanceMatrix.needsUpdate = true;
    dInst.instanceMatrix.needsUpdate = true;
    group.add(mInst, dInst);
  }

  if (fanList.length > 0) {
    const { bodyGeo, darkGeo } = createCoolingFanGeometry();
    const bInst = new THREE.InstancedMesh(bodyGeo, sheetMat, fanList.length);
    const dInst = new THREE.InstancedMesh(darkGeo, darkMat, fanList.length);
    bInst.castShadow = true;
    for (let i = 0; i < fanList.length; i++) {
      const it = fanList[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.setScalar(it.scale);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      dInst.setMatrixAt(i, dummy.matrix);
    }
    bInst.instanceMatrix.needsUpdate = true;
    dInst.instanceMatrix.needsUpdate = true;
    group.add(bInst, dInst);
  }

  if (antList.length > 0) {
    const { metalGeo, beaconGeo } = createAntennaGeometry();
    const antMat = new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 0.72, roughness: 0.34 });
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2a1a,
      emissive: new THREE.Color(0xff2a1a),
      emissiveIntensity: 1.4,
      roughness: 0.25,
    });
    const mInst = new THREE.InstancedMesh(metalGeo, antMat, antList.length);
    const bInst = new THREE.InstancedMesh(beaconGeo, beaconMat, antList.length);
    mInst.castShadow = true;
    for (let i = 0; i < antList.length; i++) {
      const it = antList[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.setScalar(it.scale);
      dummy.updateMatrix();
      mInst.setMatrixAt(i, dummy.matrix);
      bInst.setMatrixAt(i, dummy.matrix);
    }
    mInst.instanceMatrix.needsUpdate = true;
    bInst.instanceMatrix.needsUpdate = true;
    group.add(mInst, bInst);
  }

  group.userData.counts = {
    hvacs: hvacList.length,
    fans: fanList.length,
    antennas: antList.length,
  };
  return group;
}
