import * as THREE from 'three';
import { createFacadeMaterials } from './art/facades.js';
import { buildRealisticTrees } from './art/trees.js';
import { buildStreetlights, buildTrafficSignals, buildStreetFurniture } from './art/props.js';
import { buildPowerLines } from './art/powerlines.js';
import { buildRoofDetails } from './art/roofDetails.js';
import { createRoadAndGroundMaterials } from './art/groundMaterials.js';
import { build3DRoads } from './art/roads3d.js';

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

// Micro-asphalt grain & puddle map layered over the real 36cm aerial orthophoto
function groundDetailTex(size = 256) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2, v = (y / size) * Math.PI * 2;
      const puddle = Math.sin(u * 2 + 0.4) * Math.cos(v * 2 - 0.7) + 0.5 * Math.sin(u * 3 - v * 2);
      const grain = 122 + (Math.random() - 0.5) * 34;
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, grain));
      data[i + 1] = Math.max(0, Math.min(255, Math.round((puddle * 0.5 + 0.5) * 255)));
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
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

async function loadTexture(loader, url, aniso) {
  return new Promise((resolve, reject) => {
    loader.load(url, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = aniso;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      resolve(tex);
    }, undefined, reject);
  });
}

// ------------------------------------------------------------ 2x2 Real Aerial Orthophoto Terrain
export async function buildTerrainMesh(data, hf, renderer) {
  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const detailTex = groundDetailTex(256);

  const N = 2;
  const tileTextures = [];
  const groundMats = [];

  const [t00, t10, t01, t11, ctxTex] = await Promise.all([
    loadTexture(loader, './data/ortho/tile_0_0.jpg', aniso),
    loadTexture(loader, './data/ortho/tile_1_0.jpg', aniso),
    loadTexture(loader, './data/ortho/tile_0_1.jpg', aniso),
    loadTexture(loader, './data/ortho/tile_1_1.jpg', aniso),
    loadTexture(loader, './data/ortho/context.jpg', aniso),
  ]);
  tileTextures.push([t00, t10], [t01, t11]);

  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) {
      const i0 = Math.floor((col * (hf.w - 1)) / N);
      const i1 = Math.floor(((col + 1) * (hf.w - 1)) / N);
      const j0 = Math.floor((row * (hf.h - 1)) / N);
      const j1 = Math.floor(((row + 1) * (hf.h - 1)) / N);
      const nx = i1 - i0 + 1, nz = j1 - j0 + 1;
      const pos = new Float32Array(nx * nz * 3);
      const uv = new Float32Array(nx * nz * 2);
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i;
          const gi = i0 + i, gj = j0 + j;
          pos[k * 3] = hf.minX + gi * hf.grid;
          pos[k * 3 + 1] = hf.raw(gi, gj);
          pos[k * 3 + 2] = hf.minZ + gj * hf.grid;
          uv[k * 2] = i / (nx - 1);
          uv[k * 2 + 1] = 1 - j / (nz - 1);
        }
      }
      const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
      let q = 0;
      for (let j = 0; j < nz - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
          idx[q++] = a; idx[q++] = c; idx[q++] = b;
          idx[q++] = b; idx[q++] = c; idx[q++] = d;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        map: tileTextures[row][col],
        roughness: 0.92,
        metalness: 0.02,
      });
      mat.userData.uRain = { value: 0 };
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uDetail = { value: detailTex };
        shader.uniforms.uRain = mat.userData.uRain;
        shader.fragmentShader = 'uniform sampler2D uDetail;\nuniform float uRain;\n' + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           float gCoarse = texture2D(uDetail, vMapUv * 180.0).r;
           float gFine = texture2D(uDetail, vMapUv * 640.0).r;
           diffuseColor.rgb *= (0.86 + gCoarse * 0.14 + gFine * 0.14);`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float puddle = smoothstep(0.62 - uRain * 0.25, 0.85 - uRain * 0.2, texture2D(uDetail, vMapUv * 30.0).g) * uRain;
           roughnessFactor = mix(roughnessFactor, 0.07, puddle);`,
        );
      };

      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      group.add(mesh);
      groundMats.push(mat);
    }
  }

  // Surrounding 6km x 6km Denver metro aerial horizon skirt (sitting just below terrain perimeter)
  const b = data.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const edgeY = hf.at(cx, cz) - 4.0;
  const ctxMat = new THREE.MeshStandardMaterial({ map: ctxTex, roughness: 0.96, metalness: 0 });
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), ctxMat);
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.set(cx, edgeY, cz);
  group.add(skirt);

  // Crisp 3D PBR asphalt roads, raised 3D granite curbs, concrete sidewalks, and zebra crosswalks
  // Pass areas=[] so parks, lawns & plazas retain the real 36cm aerial orthophoto!
  const roadMaterials = createRoadAndGroundMaterials();
  for (const m of [roadMaterials.sidewalk, roadMaterials.crosswalk, roadMaterials.curb]) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
  }
  const roadList = (data.roads || []).map((r) => ({ ...r, t: r.kind, w: r.width || 9, p: r.pts }));
  const roads3d = build3DRoads(roadList, [], (x, z) => hf.at(x, z), roadMaterials);
  group.add(roads3d);
  groundMats.push(roadMaterials.asphalt);

  // Far plains skirt beyond 6km
  const far = new THREE.Mesh(
    new THREE.PlaneGeometry(36000, 36000),
    new THREE.MeshStandardMaterial({ color: 0x7d8074, roughness: 1 }),
  );
  far.rotation.x = -Math.PI / 2;
  far.position.set(cx, edgeY - 2, cz);
  group.add(far);

  return { group, groundMats, contextTex: ctxTex };
}

// ------------------------------------------------------------ Buildings + Storefronts + Aerial & LiDAR 3D Roofs
export function buildBuildings(data, hf, contextTex, lidarRoofs = []) {
  const matMap = createFacadeMaterials();
  const styles = ['glassTower', 'bronzeTower', 'silverTower', 'historicBrick', 'concreteOffice', 'limestoneCivic', 'retailStorefront'];
  const buckets = Object.fromEntries(styles.map((s) => [s, { pos: [], nor: [], uv: [], col: [] }]));
  const roofs = { pos: [], nor: [], uv: [], col: [] };
  const domeRoofs = { pos: [], nor: [], uv: [] }; // metallic gold dome on State Capitol
  const parapets = { pos: [], nor: [], col: [] };
  const roofRects = [];
  const colliders = [];
  const tmp = new THREE.Color();

  const bBounds = data.bounds;
  const ctxMinX = bBounds.minX - (bBounds.maxX - bBounds.minX) * 1.5;
  const ctxSpanX = (bBounds.maxX - bBounds.minX) * 4;
  const ctxMinZ = bBounds.minZ - (bBounds.maxZ - bBounds.minZ) * 1.5;
  const ctxSpanZ = (bBounds.maxZ - bBounds.minZ) * 4;
  const roofUV = (x, z) => [(x - ctxMinX) / ctxSpanX, 1 - (z - ctxMinZ) / ctxSpanZ];

  const roofById = new Map();
  for (const r of lidarRoofs || []) roofById.set(r.id, r);

  const pushWallBand = (W, poly, y0, y1, base, col, vOff, floorH = 3.6) => {
    let u = 0;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const u0 = u / 2.7, u1 = (u + len) / 2.7;
      const v0 = (y0 - base) / floorH + vOff, v1 = (y1 - base) / floorH + vOff;
      W.pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
      for (let k = 0; k < 6; k++) { W.nor.push(nx, 0, nz); W.col.push(col.r, col.g, col.b); }
      W.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
      u += len;
    }
  };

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
    if (!isFinite(base)) base = b.groundY || 1600;

    const isCapitol = b.name && /state capitol building/i.test(b.name);
    const isCivic = isCapitol || (b.name && /capitol|city and county|mcnichols|library|courthouse|mint|cathedral/i.test(b.name)) || b.type === 'civic' || b.type === 'public' || b.type === 'government';

    let style = 'concreteOffice';
    if (isCivic) style = 'limestoneCivic';
    else if (totalH > 40) {
      style = seed < 0.34 ? 'glassTower' : seed < 0.64 ? 'bronzeTower' : seed < 0.86 ? 'silverTower' : 'concreteOffice';
    } else if (b.type === 'retail' || b.type === 'commercial') {
      style = seed < 0.55 ? 'historicBrick' : 'limestoneCivic';
    } else if (totalH < 24) {
      style = seed < 0.56 ? 'historicBrick' : seed < 0.82 ? 'limestoneCivic' : 'concreteOffice';
    } else {
      style = seed < 0.28 ? 'glassTower' : seed < 0.52 ? 'bronzeTower' : seed < 0.72 ? 'concreteOffice' : 'historicBrick';
    }
    const floorH = 3.2 + (seed * 0.9);

    tmp.setHSL(seed * 0.06, 0.05, 0.91 + seed * 0.09);
    const col = tmp.clone();
    const storeCol = new THREE.Color(0xf6f3ee);
    const parapetCol = new THREE.Color(0x9a968e).lerp(col, 0.35);

    const tiers = b.tiers && b.tiers.length ? b.tiers : [{ height: totalH, inset: 0 }];
    const lidarRoof = roofById.get(b.id);

    // Colliders on ground footprint
    for (let i = 0; i < p.length; i++) {
      const [ax, az] = p[i], [bx, bz] = p[(i + 1) % p.length];
      colliders.push(ax, az, bx, bz);
    }

    let curBottom = base - 1.2;
    let top = base;
    let topPoly = p;

    for (let ti = 0; ti < tiers.length; ti++) {
      const tier = tiers[ti];
      const poly = tier.inset > 0 ? insetPoly(p, tier.inset) : p;
      const tierTop = base + Math.max(3.5, tier.height);
      if (tierTop <= curBottom + 0.5) continue;
      topPoly = poly;
      top = tierTop;

      // Ground-floor retail storefront band (first 4.6m) on commercial/downtown buildings
      // Note: uv is divided by 8 later, so pass v in [0..8] for exactly 1 non-repeating storefront bay height
      if (ti === 0 && !isCivic && tierTop - base >= 7.5) {
        const gfTop = base + 4.6;
        let u = 0;
        for (let i = 0; i < poly.length; i++) {
          const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 0.01) continue;
          const nx = -(bz - az) / len, nz = (bx - ax) / len;
          const u0 = (u / 4.2), u1 = ((u + len) / 4.2);
          const Ws = buckets.retailStorefront;
          Ws.pos.push(ax, curBottom, az, bx, curBottom, bz, bx, gfTop, bz, ax, curBottom, az, bx, gfTop, bz, ax, gfTop, az);
          for (let k = 0; k < 6; k++) { Ws.nor.push(nx, 0, nz); Ws.col.push(storeCol.r, storeCol.g, storeCol.b); }
          Ws.uv.push(u0, 0, u1, 0, u1, 8, u0, 0, u1, 8, u0, 8);
          u += len;
        }
        pushWallBand(buckets[style], poly, gfTop, tierTop, base, col, Math.floor(seed * 8), floorH);
      } else {
        pushWallBand(buckets[style], poly, curBottom, tierTop, base, col, Math.floor(seed * 8), floorH);
      }
      curBottom = tierTop;
    }

    // 3D Parapet trim along roof edge (gives sunlit rim highlight)
    if (!lidarRoof) {
      const pTop = top + 0.55;
      for (let i = 0; i < topPoly.length; i++) {
        const [ax, az] = topPoly[i], [bx, bz] = topPoly[(i + 1) % topPoly.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        parapets.pos.push(ax, top, az, bx, top, bz, bx, pTop, bz, ax, top, az, bx, pTop, bz, ax, pTop, az);
        for (let k = 0; k < 6; k++) { parapets.nor.push(nx, 0, nz); parapets.col.push(parapetCol.r, parapetCol.g, parapetCol.b); }
      }
    }

    // Reconstructed 3D LiDAR Roof Surface (if available in roofs.json), else aerial-textured roof cap
    if (lidarRoof && lidarRoof.z && lidarRoof.w >= 3 && lidarRoof.h >= 3) {
      const { x0, z0, step, w: rw, h: rh, z: rz } = lidarRoof;
      const pushTri = (ax, ay, az, bx, by, bz, cx, cy, cz, isDome) => {
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const [uA, vA] = roofUV(ax, az), [uB, vB] = roofUV(bx, bz), [uC, vC] = roofUV(cx, cz);
        if (isDome) {
          domeRoofs.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
          for (let k = 0; k < 3; k++) domeRoofs.nor.push(nx, ny, nz);
          domeRoofs.uv.push(uA, vA, uB, vB, uC, vC);
        } else {
          roofs.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
          for (let k = 0; k < 3; k++) { roofs.nor.push(nx, ny, nz); roofs.col.push(1, 1, 1); }
          roofs.uv.push(uA, vA, uB, vB, uC, vC);
        }
      };

      for (let j = 0; j < rh - 1; j++) {
        for (let i = 0; i < rw - 1; i++) {
          const za = rz[j * rw + i], zb = rz[j * rw + i + 1];
          const zc = rz[(j + 1) * rw + i], zd = rz[(j + 1) * rw + i + 1];
          if (za < 0 || zb < 0 || zc < 0 || zd < 0) continue;
          const xa = x0 + i * step, xb = xa + step;
          const zza = z0 + j * step, zzb = zza + step;
          const ya = base + za, yb = base + zb, yc = base + zc, yd = base + zd;
          const isDome = isCapitol && Math.max(za, zb, zc, zd) > 42;
          pushTri(xa, ya, zza, xa, yc, zzb, xb, yb, zza, isDome);
          pushTri(xb, yb, zza, xa, yc, zzb, xb, yd, zzb, isDome);
        }
      }
    }

    // Flat cap: tall towers get clean architectural concrete/gravel color (avoids aerial lean artifacts),
    // low/mid buildings & LiDAR roofs get real aerial roof photography!
    const useAerialCap = !!(lidarRoof || totalH <= 38);
    const contour = topPoly.map(([x, z]) => new THREE.Vector2(x, z));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
    for (const [ia, ib, ic] of tris) {
      let A = topPoly[ia], B = topPoly[ib], C = topPoly[ic];
      const cross = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
      if (cross < 0) { const t = B; B = C; C = t; }
      if (useAerialCap) {
        roofs.pos.push(A[0], top, A[1], B[0], top, B[1], C[0], top, C[1]);
        const [uA, vA] = roofUV(A[0], A[1]), [uB, vB] = roofUV(B[0], B[1]), [uC, vC] = roofUV(C[0], C[1]);
        roofs.uv.push(uA, vA, uB, vB, uC, vC);
        for (let k = 0; k < 3; k++) { roofs.nor.push(0, 1, 0); roofs.col.push(1, 1, 1); }
      } else {
        parapets.pos.push(A[0], top, A[1], B[0], top, B[1], C[0], top, C[1]);
        for (let k = 0; k < 3; k++) { parapets.nor.push(0, 1, 0); parapets.col.push(0.42, 0.43, 0.45); }
      }
    }
    if (!lidarRoof && area > 220 && tris.length) {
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

  // Real aerial-photographed roofs (including 3D LiDAR roofs!)
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofs.pos, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofs.nor, 3));
  roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofs.uv, 2));
  roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofs.col, 3));
  const roofMat = new THREE.MeshStandardMaterial({ map: contextTex, roughness: 0.85, metalness: 0.05 });
  const rm = new THREE.Mesh(roofGeo, roofMat);
  rm.castShadow = true; rm.receiveShadow = true;
  group.add(rm);

  if (domeRoofs.pos.length) {
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(domeRoofs.pos, 3));
    dGeo.setAttribute('normal', new THREE.Float32BufferAttribute(domeRoofs.nor, 3));
    dGeo.setAttribute('uv', new THREE.Float32BufferAttribute(domeRoofs.uv, 2));
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6be53, roughness: 0.18, metalness: 0.92, envMapIntensity: 1.8 });
    const dm = new THREE.Mesh(dGeo, goldMat);
    dm.castShadow = true; dm.receiveShadow = true;
    group.add(dm);
  }

  if (parapets.pos.length) {
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(parapets.pos, 3));
    pGeo.setAttribute('normal', new THREE.Float32BufferAttribute(parapets.nor, 3));
    pGeo.setAttribute('color', new THREE.Float32BufferAttribute(parapets.col, 3));
    const pm = new THREE.Mesh(pGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
    pm.castShadow = true; pm.receiveShadow = true;
    group.add(pm);
  }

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
