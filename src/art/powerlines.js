import * as THREE from 'three';
import { mergeNormalized } from './texUtils.js';

function extractLinePoints(line) {
  const raw = line.p ?? line.points ?? line.coords ?? (Array.isArray(line) ? line : []);
  return raw.map((pt) => (Array.isArray(pt) ? { x: pt[0], z: pt[1] } : { x: pt.x ?? 0, z: pt.z ?? 0 }));
}

/**
 * Build realistic utility poles with crossarms, ceramic insulators, and
 * smooth catenary-sagging overhead wires.
 * @param {Array<{ p: Array<[number, number]>, h?: number }>} lines
 * @param {(x: number, z: number) => number} [groundAt]
 * @returns {THREE.Group}
 */
export function buildPowerLines(lines = [], groundAt = () => 0) {
  const group = new THREE.Group();
  group.name = 'powerLines';
  if (!lines || lines.length === 0) return group;

  // Deduplicate poles by quantized XZ key so junctions don't double-spawn
  const poleMap = new Map();
  const wireGeometries = [];

  for (const line of lines) {
    const pts = extractLinePoints(line);
    if (pts.length < 2) continue;
    const poleH = line.h ?? 10.5;

    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const yaw = Math.atan2(tx, tz);

      const key = `${Math.round(curr.x * 2)}_${Math.round(curr.z * 2)}`;
      if (!poleMap.has(key)) {
        poleMap.set(key, { x: curr.x, z: curr.z, h: poleH, yaw });
      }

      // Build catenary wires to next point
      if (i < pts.length - 1) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const spanLen = Math.hypot(dx, dz);
        if (spanLen < 0.5) continue;

        const dirX = dx / spanLen;
        const dirZ = dz / spanLen;
        const perpX = -dirZ;
        const perpZ = dirX;

        const ya = groundAt(a.x, a.z) + poleH;
        const yb = groundAt(b.x, b.z) + poleH;
        const sag = Math.min(1.35, Math.max(0.22, spanLen * 0.032));

        // 3 phase conductors on crossarm + 1 lower neutral cable
        const offsets = [
          { lat: -0.9, dy: 0.14 },
          { lat: 0.0, dy: 0.14 },
          { lat: 0.9, dy: 0.14 },
          { lat: 0.0, dy: -1.15, sagMul: 0.85 },
        ];

        const segs = Math.max(6, Math.min(14, Math.ceil(spanLen / 4)));
        for (const off of offsets) {
          const curvePts = [];
          const sMag = sag * (off.sagMul ?? 1.0);
          for (let s = 0; s <= segs; s++) {
            const t = s / segs;
            const px = a.x + dx * t + perpX * off.lat;
            const pz = a.z + dz * t + perpZ * off.lat;
            // Parabolic catenary approximation: 4*t*(1-t) peaks at 1.0 at midspan
            const py = ya + (yb - ya) * t + off.dy - 4 * t * (1 - t) * sMag;
            curvePts.push(new THREE.Vector3(px, py, pz));
          }
          const curve = new THREE.CatmullRomCurve3(curvePts);
          wireGeometries.push(new THREE.TubeGeometry(curve, segs, 0.022, 5, false));
        }
      }
    }
  }

  // Build instanced utility poles (wood pole + crossarm + steel braces + ceramic insulators)
  const poles = Array.from(poleMap.values());
  if (poles.length > 0) {
    const woodParts = [];
    const steelParts = [];
    const insParts = [];

    // Tapered wooden pole (unit height = 10.5m)
    const shaft = new THREE.CylinderGeometry(0.11, 0.18, 10.5, 10);
    shaft.translate(0, 5.25, 0);
    woodParts.push(shaft);

    // Crossarm perpendicular to wire (+X)
    const crossarm = new THREE.BoxGeometry(2.2, 0.12, 0.12);
    crossarm.translate(0, 10.1, 0);
    woodParts.push(crossarm);

    // Diagonal steel braces
    for (const sx of [-1, 1]) {
      const brace = new THREE.BoxGeometry(0.03, 0.72, 0.03);
      brace.rotateZ(sx * 0.78);
      brace.translate(sx * 0.34, 9.82, 0.07);
      steelParts.push(brace);
    }

    // 3 ceramic pin insulators on crossarm + 1 neutral spool on pole
    for (const ix of [-0.9, 0.0, 0.9]) {
      const pin = new THREE.CylinderGeometry(0.038, 0.052, 0.16, 8);
      pin.translate(ix, 10.22, 0);
      insParts.push(pin);
    }
    const neutralSpool = new THREE.CylinderGeometry(0.045, 0.045, 0.1, 8);
    neutralSpool.rotateZ(Math.PI * 0.5);
    neutralSpool.translate(0.14, 9.35, 0);
    insParts.push(neutralSpool);

    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x5c4632,
      roughness: 0.92,
      metalness: 0.02,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x5a6268,
      roughness: 0.45,
      metalness: 0.78,
    });
    const insMat = new THREE.MeshStandardMaterial({
      color: 0xd2e2e6,
      roughness: 0.18,
      metalness: 0.1,
    });

    const woodInst = new THREE.InstancedMesh(mergeNormalized(woodParts), woodMat, poles.length);
    const steelInst = new THREE.InstancedMesh(mergeNormalized(steelParts), steelMat, poles.length);
    const insInst = new THREE.InstancedMesh(mergeNormalized(insParts), insMat, poles.length);
    woodInst.castShadow = true;
    woodInst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < poles.length; i++) {
      const p = poles[i];
      const gy = groundAt(p.x, p.z);
      dummy.position.set(p.x, gy - 0.1, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, p.h / 10.5, 1);
      dummy.updateMatrix();
      woodInst.setMatrixAt(i, dummy.matrix);
      steelInst.setMatrixAt(i, dummy.matrix);
      insInst.setMatrixAt(i, dummy.matrix);
    }
    woodInst.instanceMatrix.needsUpdate = true;
    steelInst.instanceMatrix.needsUpdate = true;
    insInst.instanceMatrix.needsUpdate = true;
    group.add(woodInst, steelInst, insInst);
  }

  // Merge all overhead wires into a single draw call
  if (wireGeometries.length > 0) {
    const wireMat = new THREE.MeshStandardMaterial({
      color: 0x1e2226,
      roughness: 0.42,
      metalness: 0.75,
    });
    const wireMesh = new THREE.Mesh(mergeNormalized(wireGeometries), wireMat);
    wireMesh.castShadow = false;
    group.add(wireMesh);
  }

  group.userData.poleCount = poles.length;
  group.userData.wireSpanCount = wireGeometries.length / 4;
  return group;
}
