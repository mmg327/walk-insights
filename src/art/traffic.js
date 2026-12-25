import * as THREE from 'three';
import { mergeNormalized, mulberry32 } from './texUtils.js';

/**
 * Build realistic multi-part sculpted sedan or SUV geometry with +Z = FRONT.
 * (Profile is drawn with +X = front hood, -X = rear trunk; rotateY(-PI/2) maps +X -> +Z!)
 */
function createTrafficCarGeo(isSuv) {
  const s = new THREE.Shape();
  if (isSuv) {
    // Rear (-X) -> Front (+X)
    s.moveTo(-2.22, 0.34);
    s.lineTo(-2.16, 1.02);
    s.lineTo(-1.72, 1.62);
    s.lineTo(0.68, 1.64);
    s.lineTo(1.26, 1.04);
    s.lineTo(2.14, 0.90);
    s.lineTo(2.26, 0.42);
    s.lineTo(2.22, 0.34);
    s.closePath();
  } else {
    // Rear (-X) -> Front (+X)
    s.moveTo(-2.24, 0.28);
    s.lineTo(-2.18, 0.84);
    s.lineTo(-1.52, 0.96);
    s.lineTo(-0.88, 1.42);
    s.lineTo(0.46, 1.43);
    s.lineTo(1.12, 0.94);
    s.lineTo(2.12, 0.80);
    s.lineTo(2.26, 0.40);
    s.lineTo(2.22, 0.28);
    s.closePath();
  }
  const w = isSuv ? 1.88 : 1.78;
  const body = new THREE.ExtrudeGeometry(s, {
    depth: w,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  body.translate(0, 0, -w / 2);
  body.rotateY(-Math.PI / 2); // +X (hood) -> +Z (forward!)

  // Separate reflective dark tinted glasshouse (windshield, side & rear windows)
  const glassParts = [];
  const gw = w - 0.14;
  if (isSuv) {
    const cabin = new THREE.BoxGeometry(gw, 0.50, 2.38);
    cabin.translate(0, 1.32, -0.34);
    glassParts.push(cabin);
    const wind = new THREE.BoxGeometry(gw - 0.06, 0.56, 0.10);
    wind.rotateX(-0.62);
    wind.translate(0, 1.31, 0.96);
    glassParts.push(wind);
  } else {
    const cabin = new THREE.BoxGeometry(gw, 0.44, 1.78);
    cabin.translate(0, 1.18, -0.18);
    glassParts.push(cabin);
    const wind = new THREE.BoxGeometry(gw - 0.06, 0.54, 0.09);
    wind.rotateX(-0.78);
    wind.translate(0, 1.16, 0.78);
    glassParts.push(wind);
    const rearW = new THREE.BoxGeometry(gw - 0.08, 0.50, 0.09);
    rearW.rotateX(0.76);
    rearW.translate(0, 1.16, -1.16);
    glassParts.push(rearW);
  }

  // Tires & separate alloy rims
  const tireParts = [];
  const rimParts = [];
  const wr = isSuv ? 0.38 : 0.33;
  const tireGeo = new THREE.CylinderGeometry(wr, wr, 0.25, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, 0.265, 10);
  rimGeo.rotateZ(Math.PI / 2);
  for (const sx of [-w / 2 - 0.01, w / 2 + 0.01]) {
    for (const sz of [-1.36, 1.36]) {
      const tg = tireGeo.clone(); tg.translate(sx, wr, sz); tireParts.push(tg);
      const rg = rimGeo.clone(); rg.translate(sx, wr, sz); rimParts.push(rg);
    }
  }
  // Dark front grille & rear bumper diffuser
  const grille = new THREE.BoxGeometry(w * 0.56, 0.24, 0.08);
  grille.translate(0, isSuv ? 0.62 : 0.52, 2.29);
  tireParts.push(grille);
  const bumper = new THREE.BoxGeometry(w * 0.96, 0.18, 0.10);
  bumper.translate(0, 0.38, -2.26);
  tireParts.push(bumper);

  // Headlights (+Z front!) & Taillights (-Z rear!)
  const headParts = [];
  const tailParts = [];
  for (const sx of [-w * 0.35, w * 0.35]) {
    const h = new THREE.BoxGeometry(0.34, 0.14, 0.08);
    h.translate(sx, isSuv ? 0.74 : 0.62, 2.28);
    headParts.push(h);
    const t = new THREE.BoxGeometry(0.38, 0.13, 0.08);
    t.translate(sx, isSuv ? 0.86 : 0.72, -2.27);
    tailParts.push(t);
  }

  return {
    bodyGeo: mergeNormalized([body]),
    glassGeo: mergeNormalized(glassParts),
    tireGeo: mergeNormalized(tireParts),
    rimGeo: mergeNormalized(rimParts),
    headGeo: mergeNormalized(headParts),
    tailGeo: mergeNormalized(tailParts),
  };
}

/**
 * Stitch short OSM road segments into continuous long city avenues so cars cruise smoothly
 * across the entire map instead of vanishing at block corners.
 */
function stitchAvenues(roads) {
  const driveable = new Set(['primary', 'secondary', 'tertiary', 'trunk']);
  const byName = new Map();
  for (const r of roads || []) {
    if (!driveable.has(r.kind || r.t)) continue;
    const pts = r.pts || r.p;
    if (!pts || pts.length < 2) continue;
    const key = r.name || `_anon_${Math.round(pts[0][0] / 40)}`;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(pts.slice());
  }

  const stitched = [];
  for (const [name, segList] of byName) {
    const pool = segList.map((p) => p.slice());
    while (pool.length) {
      let chain = pool.shift();
      let grew = true;
      while (grew) {
        grew = false;
        const head = chain[0], tail = chain[chain.length - 1];
        for (let i = 0; i < pool.length; i++) {
          const cand = pool[i];
          const c0 = cand[0], c1 = cand[cand.length - 1];
          if (Math.hypot(tail[0] - c0[0], tail[1] - c0[1]) < 12) {
            chain = chain.concat(cand.slice(1)); pool.splice(i, 1); grew = true; break;
          }
          if (Math.hypot(tail[0] - c1[0], tail[1] - c1[1]) < 12) {
            chain = chain.concat(cand.slice().reverse().slice(1)); pool.splice(i, 1); grew = true; break;
          }
          if (Math.hypot(head[0] - c1[0], head[1] - c1[1]) < 12) {
            chain = cand.slice(0, -1).concat(chain); pool.splice(i, 1); grew = true; break;
          }
          if (Math.hypot(head[0] - c0[0], head[1] - c0[1]) < 12) {
            chain = cand.slice().reverse().slice(0, -1).concat(chain); pool.splice(i, 1); grew = true; break;
          }
        }
      }
      // Compute cumulative arc length
      const cum = [0];
      for (let i = 1; i < chain.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(chain[i][0] - chain[i - 1][0], chain[i][1] - chain[i - 1][1]));
      }
      const total = cum[cum.length - 1];
      if (total > 220) stitched.push({ name, pts: chain, cum, total });
    }
  }
  return stitched;
}

export function buildTraffic(roads, groundAt, count = 44) {
  const rng = mulberry32(4207);
  const segs = stitchAvenues(roads);
  if (!segs.length) return { group: new THREE.Group(), update() {}, lightMats: [] };

  const cars = [];
  const palette = [
    0x1c222b, 0xe8eaed, 0x8f97a0, 0x203a5e, 0x801e24,
    0x334237, 0x45474d, 0xc4b59b, 0x16181c, 0x5c6873,
  ];
  for (let i = 0; i < count; i++) {
    const seg = segs[Math.floor(rng() * segs.length)];
    cars.push({
      seg,
      dir: rng() < 0.5 ? 1 : -1,
      dist: rng() * seg.total,
      speed: 8.0 + rng() * 5.5,
      laneOff: 1.9 + rng() * 0.35,
      color: new THREE.Color(palette[Math.floor(rng() * palette.length)]),
      isSuv: rng() < 0.45,
    });
  }

  const sedans = cars.filter((c) => !c.isSuv);
  const suvs = cars.filter((c) => c.isSuv);
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.22, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.4,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0d1520, roughness: 0.05, metalness: 0.25, clearcoat: 1.0, envMapIntensity: 1.8,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.88, metalness: 0.1 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc5cad0, roughness: 0.28, metalness: 0.85 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff8e6, emissive: 0xfff2cc, emissiveIntensity: 0.5 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xaa1111, emissive: 0xff2222, emissiveIntensity: 0.7 });

  const batches = [];
  for (const [list, isSuv] of [[sedans, false], [suvs, true]]) {
    if (!list.length) continue;
    const g = createTrafficCarGeo(isSuv);
    const body = new THREE.InstancedMesh(g.bodyGeo, bodyMat, list.length);
    const glass = new THREE.InstancedMesh(g.glassGeo, glassMat, list.length);
    const tire = new THREE.InstancedMesh(g.tireGeo, tireMat, list.length);
    const rim = new THREE.InstancedMesh(g.rimGeo, rimMat, list.length);
    const head = new THREE.InstancedMesh(g.headGeo, headMat, list.length);
    const tail = new THREE.InstancedMesh(g.tailGeo, tailMat, list.length);
    body.castShadow = body.receiveShadow = true;
    glass.castShadow = true;
    tire.castShadow = true;
    list.forEach((c, i) => body.setColorAt(i, c.color));
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    group.add(body, glass, tire, rim, head, tail);
    batches.push({ list, meshes: [body, glass, tire, rim, head, tail] });
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const pos = new THREE.Vector3(), euler = new THREE.Euler(0, 0, 0, 'YXZ');

  function sampleSeg(seg, d, dir, laneOff) {
    const pts = seg.pts, cum = seg.cum;
    const clamped = Math.max(0, Math.min(seg.total, d));
    let lo = 0, hi = pts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= clamped) lo = mid; else hi = mid - 1;
    }
    const ax = pts[lo][0], az = pts[lo][1], bx = pts[lo + 1][0], bz = pts[lo + 1][1];
    const segLen = Math.max(1e-4, cum[lo + 1] - cum[lo]);
    const t = Math.max(0, Math.min(1, (clamped - cum[lo]) / segLen));
    const dx = ((bx - ax) / segLen) * dir;
    const dz = ((bz - az) / segLen) * dir;
    // Right-hand driving lane offset
    const rx = -dz, rz = dx;
    const x = ax + (bx - ax) * t + rx * laneOff;
    const z = az + (bz - az) * t + rz * laneOff;
    const yaw = Math.atan2(dx, dz);
    const y0 = groundAt(x - dx * 1.5, z - dz * 1.5);
    const y1 = groundAt(x + dx * 1.5, z + dz * 1.5);
    const pitch = -Math.atan2(y1 - y0, 3.0);
    return { x, y: (y0 + y1) * 0.5, z, yaw, pitch };
  }

  function update(dt, night = 0) {
    headMat.emissiveIntensity = 0.5 + night * 4.0;
    tailMat.emissiveIntensity = 0.7 + night * 3.2;
    for (const batch of batches) {
      for (let i = 0; i < batch.list.length; i++) {
        const c = batch.list[i];
        c.dist += c.speed * c.dir * dt;
        if (c.dist > c.seg.total) c.dist -= c.seg.total;
        if (c.dist < 0) c.dist += c.seg.total;
        const st = sampleSeg(c.seg, c.dist, c.dir, c.laneOff);
        // Smoothly shrink in/out at avenue endpoints so cars never abruptly pop
        const edge = Math.min(c.dist, c.seg.total - c.dist);
        const sc = Math.min(1, edge / 10);
        pos.set(st.x, st.y, st.z);
        euler.set(st.pitch, st.yaw, 0, 'YXZ');
        q.setFromEuler(euler);
        s.setScalar(sc);
        m.compose(pos, q, s);
        for (const mesh of batch.meshes) mesh.setMatrixAt(i, m);
      }
      for (const mesh of batch.meshes) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(0, 0);
  return { group, update, lightMats: [headMat, tailMat] };
}
