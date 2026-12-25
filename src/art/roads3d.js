import * as THREE from 'three';
import { mergeNormalized } from './texUtils.js';

function extractPts(obj) {
  const raw = obj?.p ?? obj?.points ?? obj?.coords ?? obj?.polygon ?? (Array.isArray(obj) ? obj : []);
  return raw.map((pt) => (Array.isArray(pt) ? { x: pt[0], z: pt[1] } : { x: pt.x ?? 0, z: pt.z ?? 0 }));
}

/**
 * Build a subdivided terrain-conforming ribbon BufferGeometry between two parallel edge polylines.
 */
function buildRibbonGeo(pts, halfW, yOffset, groundAt, uvScale = 0.08, stepDist = 4.0) {
  const positions = [];
  const uvs = [];
  let accumDist = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;

    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.max(1, Math.ceil(len / stepDist));

    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const x0 = a.x + dx * t0;
      const z0 = a.z + dz * t0;
      const x1 = a.x + dx * t1;
      const z1 = a.z + dz * t1;

      const l0x = x0 - nx * halfW;
      const l0z = z0 - nz * halfW;
      const r0x = x0 + nx * halfW;
      const r0z = z0 + nz * halfW;

      const l1x = x1 - nx * halfW;
      const l1z = z1 - nz * halfW;
      const r1x = x1 + nx * halfW;
      const r1z = z1 + nz * halfW;

      const yL0 = groundAt(l0x, l0z) + yOffset;
      const yR0 = groundAt(r0x, r0z) + yOffset;
      const yL1 = groundAt(l1x, l1z) + yOffset;
      const yR1 = groundAt(r1x, r1z) + yOffset;

      const v0 = (accumDist + len * t0) * uvScale;
      const v1 = (accumDist + len * t1) * uvScale;
      const uW = halfW * 2 * uvScale;

      // Two triangles (CCW facing +Y)
      positions.push(
        l0x, yL0, l0z,
        l1x, yL1, l1z,
        r0x, yR0, r0z,

        r0x, yR0, r0z,
        l1x, yL1, l1z,
        r1x, yR1, r1z
      );
      uvs.push(
        0, v0,
        0, v1,
        uW, v0,

        uW, v0,
        0, v1,
        uW, v1
      );
    }
    accumDist += len;
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a 3D raised curb strip (top + road-facing vertical lip) along one side of a road.
 */
function buildCurbStripGeo(pts, offsetFromCenter, curbW, curbTopY, roadY, groundAt, stepDist = 4.0) {
  const positions = [];
  const uvs = [];
  const sign = Math.sign(offsetFromCenter) || 1;
  const innerOff = offsetFromCenter;
  const outerOff = offsetFromCenter + sign * curbW;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;

    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.max(1, Math.ceil(len / stepDist));

    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const x0 = a.x + dx * t0;
      const z0 = a.z + dz * t0;
      const x1 = a.x + dx * t1;
      const z1 = a.z + dz * t1;

      const i0x = x0 + nx * innerOff;
      const i0z = z0 + nz * innerOff;
      const o0x = x0 + nx * outerOff;
      const o0z = z0 + nz * outerOff;

      const i1x = x1 + nx * innerOff;
      const i1z = z1 + nz * innerOff;
      const o1x = x1 + nx * outerOff;
      const o1z = z1 + nz * outerOff;

      const g0 = groundAt(i0x, i0z);
      const g1 = groundAt(i1x, i1z);
      const top0 = g0 + curbTopY;
      const top1 = g1 + curbTopY;
      const bot0 = g0 + roadY;
      const bot1 = g1 + roadY;

      const v0 = t0 * len * 0.25;
      const v1 = t1 * len * 0.25;

      // Top face of curb
      if (sign > 0) {
        positions.push(
          i0x, top0, i0z, i1x, top1, i1z, o0x, top0, o0z,
          o0x, top0, o0z, i1x, top1, i1z, o1x, top1, o1z
        );
        // Vertical curb face facing the road
        positions.push(
          i0x, bot0, i0z, i1x, bot1, i1z, i0x, top0, i0z,
          i0x, top0, i0z, i1x, bot1, i1z, i1x, top1, i1z
        );
      } else {
        positions.push(
          o0x, top0, o0z, o1x, top1, o1z, i0x, top0, i0z,
          i0x, top0, i0z, o1x, top1, o1z, i1x, top1, i1z
        );
        positions.push(
          i0x, top0, i0z, i1x, top1, i1z, i0x, bot0, i0z,
          i0x, bot0, i0z, i1x, top1, i1z, i1x, bot1, i1z
        );
      }
      uvs.push(
        0, v0, 0, v1, 0.2, v0,
        0.2, v0, 0, v1, 0.2, v1,
        0, v0, 0, v1, 0.15, v0,
        0.15, v0, 0, v1, 0.15, v1
      );
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a triangulated flat polygon mesh in XZ at groundAt + yOffset.
 */
function buildAreaGeo(pts, yOffset, groundAt, uvScale = 0.08) {
  if (pts.length < 3) return null;
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI * 0.5);

  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, groundAt(x, z) + yOffset);
    uv.setXY(i, x * uvScale, z * uvScale);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build crisp 3D extruded road ribbons, raised concrete sidewalks/plazas,
 * 3D curbs, and thermoplastic crosswalks.
 * @param {Array<object>} roads
 * @param {Array<object>} areas
 * @param {(x: number, z: number) => number} [groundAt]
 * @param {object} [groundMaterials]
 * @returns {THREE.Group}
 */
export function build3DRoads(roads = [], areas = [], groundAt = () => 0, groundMaterials = {}) {
  const group = new THREE.Group();
  group.name = 'roads3d';

  const mats = {
    asphalt: groundMaterials.asphalt ?? new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.9 }),
    sidewalk: groundMaterials.sidewalk ?? new THREE.MeshStandardMaterial({ color: 0xa8a69e, roughness: 0.88 }),
    crosswalk: groundMaterials.crosswalk ?? new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.72 }),
    curb: groundMaterials.curb ?? new THREE.MeshStandardMaterial({ color: 0x999892, roughness: 0.86 }),
    parkGrass: groundMaterials.parkGrass ?? new THREE.MeshStandardMaterial({ color: 0x4b7438, roughness: 0.94 }),
  };

  const asphaltGeos = [];
  const curbGeos = [];
  const sidewalkGeos = [];
  const crosswalkGeos = [];
  const grassGeos = [];

  const carTypes = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street']);
  for (const road of roads) {
    const kind = String(road.t ?? road.kind ?? '').toLowerCase();
    if (kind && !carTypes.has(kind)) continue;
    const pts = extractPts(road);
    if (pts.length < 2) continue;
    const halfW = (road.width ?? road.w ?? 8.0) * 0.5;

    const roadGeo = buildRibbonGeo(pts, halfW, 0.14, groundAt, 0.09, 2.5);
    if (roadGeo) asphaltGeos.push(roadGeo);

    // Left & right raised 3D concrete curbs + flanking sidewalk strips
    for (const side of [-1, 1]) {
      const curbGeo = buildCurbStripGeo(pts, side * halfW, 0.24, 0.28, 0.12, groundAt, 2.5);
      if (curbGeo) curbGeos.push(curbGeo);

      const swPts = [];
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const dx = next.x - prev.x;
        const dz = next.z - prev.z;
        const l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l;
        const nz = dx / l;
        const swOff = (halfW + 1.25) * side;
        swPts.push({ x: pts[i].x + nx * swOff, z: pts[i].z + nz * swOff });
      }
      const swGeo = buildRibbonGeo(swPts, 1.05, 0.25, groundAt, 0.14, 2.5);
      if (swGeo) sidewalkGeos.push(swGeo);
    }

    // Zebra crosswalk bars near start & end of road segments
    for (const endIdx of [0, pts.length - 1]) {
      const p0 = pts[endIdx];
      const p1 = pts[endIdx === 0 ? 1 : pts.length - 2];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz);
      if (len < 6) continue;
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      const cx = p0.x + ux * 2.2;
      const cz = p0.z + uz * 2.2;

      const stripes = Math.max(3, Math.floor((halfW * 1.7) / 0.95));
      for (let s = 0; s < stripes; s++) {
        const lat = ((s + 0.5) / stripes - 0.5) * (halfW * 1.65);
        const sx = cx + nx * lat;
        const sz = cz + nz * lat;
        const bar = new THREE.PlaneGeometry(0.45, 2.2);
        bar.rotateX(-Math.PI * 0.5);
        bar.rotateY(Math.atan2(ux, uz));
        bar.translate(sx, groundAt(sx, sz) + 0.18, sz);
        crosswalkGeos.push(bar);
      }
    }
  }

  for (const area of areas) {
    const pts = extractPts(area);
    if (pts.length < 3) continue;
    const t = String(area.type ?? 'sidewalk').toLowerCase();
    if (t.includes('park') || t.includes('grass') || t.includes('green')) {
      const gGeo = buildAreaGeo(pts, 0.03, groundAt, 0.08);
      if (gGeo) grassGeos.push(gGeo);
    } else if (t.includes('crosswalk')) {
      const cGeo = buildAreaGeo(pts, 0.06, groundAt, 0.25);
      if (cGeo) crosswalkGeos.push(cGeo);
    } else {
      const sGeo = buildAreaGeo(pts, 0.15, groundAt, 0.12);
      if (sGeo) sidewalkGeos.push(sGeo);
    }
  }

  const addLayer = (geos, mat, name, receiveShadow = true) => {
    if (geos.length === 0) return;
    const mesh = new THREE.Mesh(mergeNormalized(geos), mat);
    mesh.name = name;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  };

  addLayer(asphaltGeos, mats.asphalt, 'asphaltRoads');
  addLayer(curbGeos, mats.curb, 'concreteCurbs');
  addLayer(sidewalkGeos, mats.sidewalk, 'concreteSidewalks');
  addLayer(crosswalkGeos, mats.crosswalk, 'crosswalks', false);
  addLayer(grassGeos, mats.parkGrass, 'parkGrassAreas');

  return group;
}
