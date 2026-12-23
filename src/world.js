import * as THREE from 'three';
import { createFacadeMaterials } from './art/facades.js';
import { buildRealisticTrees } from './art/trees.js';
import { buildStreetlights, buildTrafficSignals, buildStreetFurniture } from './art/props.js';
import { buildPowerLines } from './art/powerlines.js';
import { createRoadAndGroundMaterials } from './art/groundMaterials.js';
import { build3DRoads } from './art/roads3d.js';
import { buildRoofDetails } from './art/roofDetails.js';

export function hash(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967295;
}

const signedArea = (p) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
};

const polyBox = (p) => {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, z] of p) { if (x < a) a = x; if (z < b) b = z; if (x > c) c = x; if (z > d) d = z; }
  return [a, b, c, d];
};

function insetPoly(p, d) {
  const cx = p.reduce((s, v) => s + v[0], 0) / p.length;
  const cz = p.reduce((s, v) => s + v[1], 0) / p.length;
  return p.map(([x, z]) => {
    const dx = x - cx, dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const scale = Math.max(0.25, (len - d) / len);
    return [cx + dx * scale, cz + dz * scale];
  });
}

export class HeightField {
  constructor(meta, bounds, i16) {
    this.w = meta.w; this.h = meta.h; this.grid = meta.grid;
    this.minX = bounds.minX; this.minZ = bounds.minZ;
    this.d = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) this.d[i] = i16[i] * meta.scale;
  }
  raw(i, j) {
    i = Math.max(0, Math.min(this.w - 1, i)); j = Math.max(0, Math.min(this.h - 1, j));
    return this.d[j * this.w + i];
  }
  at(x, z) {
    const gx = (x - this.minX) / this.grid, gz = (z - this.minZ) / this.grid;
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    const a = this.raw(i, j), b = this.raw(i + 1, j), c = this.raw(i, j + 1), d = this.raw(i + 1, j + 1);
    if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }
}

export function buildTerrainMesh(data, hf) {
  const group = new THREE.Group();
  const { w, h, grid } = hf;
  const pos = new Float32Array(w * h * 3);
  const uv = new Float32Array(w * h * 2);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      pos[k * 3] = hf.minX + i * grid;
      pos[k * 3 + 1] = hf.raw(i, j);
      pos[k * 3 + 2] = hf.minZ + j * grid;
      uv[k * 2] = (i * grid) / 16;
      uv[k * 2 + 1] = (j * grid) / 16;
    }
  const idx = new Uint32Array((w - 1) * (h - 1) * 6);
  let q = 0;
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b;
      idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();

  const groundMaterials = createRoadAndGroundMaterials();
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x6f6c64, roughness: 0.94, metalness: 0.02 });
  const mesh = new THREE.Mesh(geo, baseMat);
  mesh.receiveShadow = true;
  group.add(mesh);

  // Crisp 3D extruded roads, raised curbs, sidewalks, crosswalks, parks
  const roads = (data.roads || []).map((r) => ({ ...r, t: r.kind, w: r.width || 9, p: r.pts }));
  const areas = (data.areas || []).map((a) => ({ ...a, k: a.kind, p: a.polygon }));
  const roads3d = build3DRoads(roads, areas, (x, z) => hf.at(x, z), groundMaterials);
  group.add(roads3d);

  // Outer horizon skirt so the world doesn't end abruptly
  const b = data.bounds;
  const skirt = new THREE.Mesh(
    new THREE.PlaneGeometry(24000, 24000),
    new THREE.MeshStandardMaterial({ color: 0x5c6354, roughness: 1 }),
  );
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.set((b.minX + b.maxX) / 2, -2.5, (b.minZ + b.maxZ) / 2);
  group.add(skirt);

  return { group, groundMaterials, groundMats: [baseMat, groundMaterials.asphalt, groundMaterials.sidewalk] };
}

export function buildBuildings(data, hf) {
  const matMap = createFacadeMaterials();
  const styles = ['glassTower', 'historicBrick', 'concreteOffice', 'limestoneCivic', 'retailStorefront'];
  const buckets = Object.fromEntries(styles.map((s) => [s, { pos: [], nor: [], uv: [], col: [] }]));
  const roofs = { pos: [], nor: [], col: [] };
  const roofRects = [];
  const colliders = [];
  const tmp = new THREE.Color();

  for (let bi = 0; bi < (data.buildings || []).length; bi++) {
    const b = data.buildings[bi];
    let p = b.polygon;
    if (!p || p.length < 3) continue;
    let area = signedArea(p);
    if (area > 0) { p = p.slice().reverse(); area = -area; }
    area = -area;
    const seed = hash(bi * 7919 + 13);
    const totalH = Math.max(3.5, b.height || (b.levels ? b.levels * 3.6 : 12 + seed * 14));

    let base = Infinity;
    for (const [x, z] of p) base = Math.min(base, hf.at(x, z));
    if (!isFinite(base)) base = b.groundY || 0;

    let style = 'concreteOffice';
    if (totalH > 45) style = seed < 0.72 ? 'glassTower' : 'concreteOffice';
    else if (b.type === 'retail' || b.type === 'commercial') style = seed < 0.55 ? 'retailStorefront' : 'historicBrick';
    else if (b.type === 'civic' || b.type === 'public' || b.type === 'government' || b.type === 'museum') style = 'limestoneCivic';
    else if (totalH < 24) style = seed < 0.45 ? 'historicBrick' : seed < 0.75 ? 'retailStorefront' : 'limestoneCivic';
    else style = seed < 0.4 ? 'glassTower' : seed < 0.7 ? 'concreteOffice' : 'historicBrick';

    tmp.setHSL(seed * 0.07, 0.06, 0.88 + seed * 0.12);
    const col = tmp.clone();
    const roofCol = new THREE.Color(0x4b4e52).lerp(col, 0.2);

    const tiers = b.tiers && b.tiers.length
      ? b.tiers
      : [{ height: totalH, inset: 0 }];

    const W = buckets[style];
    let curBottom = base - 1.0;
    let top = base;
    let topPoly = p;

    for (let ti = 0; ti < tiers.length; ti++) {
      const tier = tiers[ti];
      const poly = tier.inset > 0 ? insetPoly(p, tier.inset) : p;
      const tierTop = base + Math.max(3, tier.height);
      if (tierTop <= curBottom + 0.5) continue;
      topPoly = poly;
      top = tierTop;

      let u = 0;
      const floorH = 3.6;
      const vOff = Math.floor(seed * 8);
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        const u0 = u / 3.2, u1 = (u + len) / 3.2;
        const v0 = (curBottom - base) / floorH + vOff, v1 = (tierTop - base) / floorH + vOff;
        W.pos.push(ax, curBottom, az, bx, curBottom, bz, bx, tierTop, bz, ax, curBottom, az, bx, tierTop, bz, ax, tierTop, az);
        for (let k = 0; k < 6; k++) { W.nor.push(nx, 0, nz); W.col.push(col.r, col.g, col.b); }
        W.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
        u += len;
        if (ti === 0) colliders.push(ax, az, bx, bz);
      }
      curBottom = tierTop;
    }

    const contour = topPoly.map(([x, z]) => new THREE.Vector2(x, z));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
    for (const [ia, ib, ic] of tris) {
      let A = topPoly[ia], B = topPoly[ib], C = topPoly[ic];
      const cross = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
      if (cross < 0) { const t = B; B = C; C = t; }
      roofs.pos.push(A[0], top, A[1], B[0], top, B[1], C[0], top, C[1]);
      for (let k = 0; k < 3; k++) { roofs.nor.push(0, 1, 0); roofs.col.push(roofCol.r, roofCol.g, roofCol.b); }
    }
    if (area > 180 && tris.length) {
      const [bx0, bz0, bx1, bz1] = polyBox(topPoly);
      roofRects.push({ x: (bx0 + bx1) / 2, z: (bz0 + bz1) / 2, w: (bx1 - bx0) * 0.65, d: (bz1 - bz0) * 0.65, y: top });
    }
  }

  const group = new THREE.Group();
  const facadeMats = [];
  for (const s of styles) {
    const W = buckets[s];
    if (!W.pos.length) continue;
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(W.pos, 3));
    wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(W.nor, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(W.uv.map((v) => v / 8), 2));
    wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(W.col, 3));
    const mat = matMap[s];
    mat.vertexColors = true;
    facadeMats.push(mat);
    const wm = new THREE.Mesh(wallGeo, mat);
    wm.castShadow = true; wm.receiveShadow = true;
    group.add(wm);
  }
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofs.pos, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofs.nor, 3));
  roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofs.col, 3));
  const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const rm = new THREE.Mesh(roofGeo, roofMat);
  rm.castShadow = true; rm.receiveShadow = true;
  group.add(rm);
  group.add(buildRoofDetails(roofRects));

  return { group, facadeMats, colliders: new Float32Array(colliders) };
}

export function buildInsightsProps(data, hf) {
  const groundAt = (x, z) => hf.at(x, z);
  const group = new THREE.Group();
  const lensMats = [];

  const trees = buildRealisticTrees(data.trees || [], groundAt);
  group.add(trees);

  const poles = (data.lightPoles || []).map((p) => ({ x: p.x, z: p.z }));
  const lights = buildStreetlights(poles, groundAt);
  group.add(lights.group);
  if (lights.lensMat) lensMats.push(lights.lensMat);

  const sigs = buildTrafficSignals(data.trafficSignals || [], groundAt);
  group.add(sigs);

  const roads = (data.roads || []).map((r) => ({ ...r, t: r.kind, w: r.width || 9, p: r.pts }));
  const areas = (data.areas || []).map((a) => ({ ...a, k: a.kind, p: a.polygon }));
  const furn = buildStreetFurniture(roads, areas, groundAt);
  group.add(furn);

  if (data.powerLines?.length) {
    const lines = data.powerLines.map((pl) => ({ p: pl.pts.map(([x, z]) => [x, z]), h: 11 }));
    group.add(buildPowerLines(lines, groundAt));
  }

  return { group, trees, lensMats };
}

export class Collider {
  constructor(segs, cell = 16) {
    this.s = segs; this.cell = cell; this.map = new Map();
    for (let k = 0; k < segs.length; k += 4) {
      const x0 = Math.min(segs[k], segs[k + 2]) - 1, x1 = Math.max(segs[k], segs[k + 2]) + 1;
      const z0 = Math.min(segs[k + 1], segs[k + 3]) - 1, z1 = Math.max(segs[k + 1], segs[k + 3]) + 1;
      for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++)
        for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
          const key = i * 100000 + j;
          let a = this.map.get(key);
          if (!a) this.map.set(key, (a = []));
          a.push(k);
        }
    }
  }
  resolve(x, z, r) {
    for (let iter = 0; iter < 3; iter++) {
      const list = this.map.get(Math.floor(x / this.cell) * 100000 + Math.floor(z / this.cell));
      if (!list) break;
      let moved = false;
      for (const k of list) {
        const ax = this.s[k], az = this.s[k + 1], bx = this.s[k + 2], bz = this.s[k + 3];
        const dx = bx - ax, dz = bz - az;
        const l2 = dx * dx + dz * dz;
        let t = l2 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = ax + dx * t, pz = az + dz * t;
        const ex = x - px, ez = z - pz;
        const d = Math.hypot(ex, ez);
        if (d < r && d > 1e-6) { x = px + (ex / d) * r; z = pz + (ez / d) * r; moved = true; }
      }
      if (!moved) break;
    }
    return [x, z];
  }
}
