import * as THREE from 'three';
import { mergeNormalized, mulberry32 } from './texUtils.js';

function createTrafficCarGeo(isSuv) {
  const s = new THREE.Shape();
  if (isSuv) {
    s.moveTo(-2.3, 0.34);
    s.lineTo(-2.22, 0.86);
    s.lineTo(-1.35, 1.02);
    s.lineTo(-0.78, 1.66);
    s.lineTo(1.72, 1.64);
    s.lineTo(2.18, 1.02);
    s.lineTo(2.26, 0.36);
    s.closePath();
  } else {
    s.moveTo(-2.25, 0.28);
    s.lineTo(-2.15, 0.78);
    s.lineTo(-1.15, 0.92);
    s.lineTo(-0.48, 1.44);
    s.lineTo(0.88, 1.44);
    s.lineTo(1.55, 0.96);
    s.lineTo(2.22, 0.84);
    s.lineTo(2.25, 0.3);
    s.closePath();
  }
  const w = isSuv ? 1.88 : 1.78;
  const body = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 });
  body.translate(0, 0, -w / 2);
  body.rotateY(-Math.PI / 2); // forward = +Z

  const wheelParts = [];
  const wr = isSuv ? 0.38 : 0.33;
  const wGeo = new THREE.CylinderGeometry(wr, wr, 0.24, 12);
  wGeo.rotateZ(Math.PI / 2);
  for (const sx of [-w / 2 + 0.04, w / 2 - 0.04])
    for (const sz of [-1.38, 1.38]) {
      const wg = wGeo.clone();
      wg.translate(sx, wr, sz);
      wheelParts.push(wg);
    }

  const headParts = [];
  const tailParts = [];
  for (const sx of [-0.62, 0.62]) {
    const h = new THREE.BoxGeometry(0.32, 0.14, 0.08);
    h.translate(sx, isSuv ? 0.76 : 0.66, 2.26);
    headParts.push(h);
    const t = new THREE.BoxGeometry(0.36, 0.14, 0.08);
    t.translate(sx, isSuv ? 0.84 : 0.72, -2.26);
    tailParts.push(t);
  }

  return {
    bodyGeo: mergeNormalized([body]),
    wheelGeo: mergeNormalized(wheelParts),
    headGeo: mergeNormalized(headParts),
    tailGeo: mergeNormalized(tailParts),
  };
}

/**
 * Creates animated instanced downtown traffic along major road segments.
 */
export function buildTraffic(roads, groundAt, count = 42) {
  const rng = mulberry32(4207);
  const segs = [];
  const driveable = new Set(['primary', 'secondary', 'tertiary', 'trunk', 'unclassified']);
  for (const r of roads || []) {
    if (!driveable.has(r.kind || r.t)) continue;
    const pts = r.pts || r.p;
    if (!pts || pts.length < 2) continue;
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    if (total > 55) segs.push({ pts, total, w: r.width || 10 });
  }
  if (!segs.length) return { group: new THREE.Group(), update() {}, lightMats: [] };

  const cars = [];
  const palette = [0x1c222b, 0xdedede, 0x8e959c, 0x263f63, 0x7c2026, 0x3b483d, 0x45454a, 0xc9b99b, 0x15181c];
  for (let i = 0; i < count; i++) {
    const seg = segs[Math.floor(rng() * segs.length)];
    cars.push({
      seg,
      dir: rng() < 0.5 ? 1 : -1,
      dist: rng() * seg.total,
      speed: 7.5 + rng() * 6.5, // ~17-31 mph
      laneOff: 1.85 + rng() * 0.4,
      color: new THREE.Color(palette[Math.floor(rng() * palette.length)]),
      isSuv: rng() < 0.45,
    });
  }

  const sedans = cars.filter((c) => !c.isSuv);
  const suvs = cars.filter((c) => c.isSuv);
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24, metalness: 0.65, envMapIntensity: 1.35 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.85, metalness: 0.15 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff8e6, emissive: 0xfff0cc, emissiveIntensity: 0.4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x991111, emissive: 0xff2222, emissiveIntensity: 0.5 });

  const batches = [];
  for (const [list, isSuv] of [[sedans, false], [suvs, true]]) {
    if (!list.length) continue;
    const g = createTrafficCarGeo(isSuv);
    const body = new THREE.InstancedMesh(g.bodyGeo, bodyMat, list.length);
    const wheel = new THREE.InstancedMesh(g.wheelGeo, wheelMat, list.length);
    const head = new THREE.InstancedMesh(g.headGeo, headMat, list.length);
    const tail = new THREE.InstancedMesh(g.tailGeo, tailMat, list.length);
    body.castShadow = body.receiveShadow = true;
    wheel.castShadow = true;
    list.forEach((c, i) => body.setColorAt(i, c.color));
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    group.add(body, wheel, head, tail);
    batches.push({ list, meshes: [body, wheel, head, tail] });
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  function sampleSeg(seg, d, dir, laneOff) {
    const pts = seg.pts;
    let rem = Math.max(0, Math.min(seg.total, d));
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      if (rem <= len || i === pts.length - 2) {
        const t = len > 1e-4 ? Math.min(1, rem / len) : 0;
        const dx = ((bx - ax) / (len || 1)) * dir;
        const dz = ((bz - az) / (len || 1)) * dir;
        // right-hand lane offset
        const rx = -dz, rz = dx;
        const x = ax + (bx - ax) * t + rx * laneOff;
        const z = az + (bz - az) * t + rz * laneOff;
        const yaw = Math.atan2(dx, dz);
        return { x, z, yaw };
      }
      rem -= len;
    }
    return { x: pts[0][0], z: pts[0][1], yaw: 0 };
  }

  function update(dt, night = 0) {
    headMat.emissiveIntensity = 0.4 + night * 3.8;
    tailMat.emissiveIntensity = 0.6 + night * 3.0;
    for (const batch of batches) {
      for (let i = 0; i < batch.list.length; i++) {
        const c = batch.list[i];
        c.dist += c.speed * c.dir * dt;
        if (c.dist > c.seg.total) c.dist = 0;
        if (c.dist < 0) c.dist = c.seg.total;
        const st = sampleSeg(c.seg, c.dist, c.dir, c.laneOff);
        const y = groundAt(st.x, st.z);
        pos.set(st.x, y, st.z);
        q.setFromAxisAngle(up, st.yaw);
        m.compose(pos, q, s);
        for (const mesh of batch.meshes) mesh.setMatrixAt(i, m);
      }
      for (const mesh of batch.meshes) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(0, 0);
  return { group, update, lightMats: [headMat, tailMat] };
}
