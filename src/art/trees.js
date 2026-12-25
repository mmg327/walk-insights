import * as THREE from 'three';
import {
  createCanvas,
  heightToNormalTexture,
  makeCanvasTexture,
  mergeNormalized,
  mulberry32,
  tileFbm2D,
} from './texUtils.js';

/**
 * Generate tileable bark PBR material (albedo + normal + roughness).
 */
function createBarkMaterial() {
  const size = 256;
  const albedo = createCanvas(size);
  const rough = createCanvas(size);
  const height = new Float32Array(size * size);
  const rng = mulberry32(701);

  const aImg = albedo.ctx.createImageData(size, size);
  const rImg = rough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Stretched vertical bark ridges
      const furrow = tileFbm2D(u * 2.2, v * 0.45, 8, 4, 709);
      const fine = tileFbm2D(u * 4, v * 2, 16, 3, 719);
      const h = Math.max(0, Math.min(1, furrow * 0.72 + fine * 0.28));
      height[y * size + x] = h;

      const lichen = fine > 0.72 && furrow > 0.52 ? 1 : 0;
      const base = 42 + h * 58 + (rng() - 0.5) * 8;
      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.min(255, base * 1.12 + lichen * 18);
      aImg.data[idx + 1] = Math.min(255, base * 0.96 + lichen * 26);
      aImg.data[idx + 2] = Math.min(255, base * 0.8 + lichen * 10);
      aImg.data[idx + 3] = 255;

      const rv = Math.floor(210 + (1 - h) * 35);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true, repeatX: 2, repeatY: 4 }),
    normalMap: heightToNormalTexture(height, size, 2.4, { repeatX: 2, repeatY: 4 }),
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false, repeatX: 2, repeatY: 4 }),
    roughness: 0.94,
    metalness: 0.0,
  });
}

/**
 * Generate 512x512 crisp alpha-cutout deciduous leaf-cluster texture.
 */
function createLeafClusterTexture() {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  const rng = mulberry32(808);
  ctx.clearRect(0, 0, size, size);

  // Subtle central twigs
  ctx.strokeStyle = '#3f3526';
  ctx.lineCap = 'round';
  // Draw fine dark-brown radiating branchlets
  ctx.strokeStyle = '#3d2e1e';
  ctx.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (rng() - 0.5) * 0.28;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.5);
    const bx = size * 0.5 + Math.cos(a) * size * 0.36;
    const by = size * 0.5 + Math.sin(a) * size * 0.36;
    ctx.lineTo(bx, by);
    ctx.stroke();
    // sub-twigs
    for (const sgn of [-1, 1]) {
      const sa = a + sgn * (0.45 + rng() * 0.3);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(size * 0.5 + Math.cos(a) * size * 0.18, size * 0.5 + Math.sin(a) * size * 0.18);
      ctx.lineTo(size * 0.5 + Math.cos(a) * size * 0.18 + Math.cos(sa) * size * 0.16, size * 0.5 + Math.sin(a) * size * 0.18 + Math.sin(sa) * size * 0.16);
      ctx.stroke();
    }
  }

  // Draw 340 small, crisp real-scale oak/elm leaves in a natural lacy botanical cluster
  const leafCount = 340;
  for (let i = 0; i < leafCount; i++) {
    const radial = Math.pow(rng(), 0.62) * (size * 0.43);
    const theta = rng() * Math.PI * 2;
    const cx = size * 0.5 + Math.cos(theta) * radial;
    const cy = size * 0.5 + Math.sin(theta) * radial;
    const len = 13 + rng() * 14;
    const wid = len * (0.52 + rng() * 0.22);
    const rot = theta + (rng() - 0.5) * 1.6;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);

    const depth = i / leafCount;
    const g = Math.floor(96 + depth * 68 + (rng() - 0.5) * 26);
    const r = Math.floor(g * (0.64 + rng() * 0.18));
    const b = Math.floor(g * (0.34 + rng() * 0.10));

    ctx.beginPath();
    ctx.moveTo(-len * 0.45, 0);
    ctx.bezierCurveTo(-len * 0.15, -wid, len * 0.25, -wid * 0.72, len * 0.55, 0);
    ctx.bezierCurveTo(len * 0.25, wid * 0.72, -len * 0.15, wid, -len * 0.45, 0);
    ctx.closePath();

    const grad = ctx.createLinearGradient(-len * 0.45, 0, len * 0.55, 0);
    grad.addColorStop(0, `rgb(${Math.max(18, r - 20)},${Math.max(26, g - 24)},${Math.max(10, b - 10)})`);
    grad.addColorStop(1, `rgb(${Math.min(255, r + 22)},${Math.min(255, g + 22)},${Math.min(255, b + 10)})`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  return makeCanvasTexture(canvas, { srgb: true, wrap: THREE.ClampToEdgeWrapping });
}

/**
 * Generate 512x512 alpha-cutout conifer needle-spray texture.
 */
function createConiferSprayTexture() {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  const rng = mulberry32(909);
  ctx.clearRect(0, 0, size, size);

  // Branchlet sprays radiating from center-bottom
  const sprays = 14;
  for (let s = 0; s < sprays; s++) {
    const baseAngle = -Math.PI * 0.5 + (s / (sprays - 1) - 0.5) * 2.1;
    const bx0 = size * 0.5;
    const by0 = size * 0.72;
    const len = size * (0.34 + rng() * 0.24);
    const bx1 = bx0 + Math.cos(baseAngle) * len;
    const by1 = by0 + Math.sin(baseAngle) * len;

    // Woody twig
    ctx.strokeStyle = '#4a3828';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(bx0, by0);
    ctx.lineTo(bx1, by1);
    ctx.stroke();

    // Dense needles along twig
    const steps = 38;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const px = bx0 + (bx1 - bx0) * t;
      const py = by0 + (by1 - by0) * t;
      for (const side of [-1, 1]) {
        const na = baseAngle + side * (0.55 + rng() * 0.35);
        const nl = (16 + rng() * 14) * (1 - t * 0.35);
        const g = Math.floor(82 + t * 44 + (rng() - 0.5) * 22);
        const r = Math.floor(g * 0.48);
        const b = Math.floor(g * 0.58);
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl);
        ctx.stroke();
      }
    }
  }

  return makeCanvasTexture(canvas, { srgb: true, wrap: THREE.ClampToEdgeWrapping });
}

/**
 * Create a slightly cupped leaf card with outward-biased normals for volumetric canopy shading.
 */
function makeCuppedCard(w, h, centerOut = new THREE.Vector3(0, 1, 0)) {
  const geo = new THREE.PlaneGeometry(w, h, 2, 2);
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r2 = (x / w) ** 2 + (y / h) ** 2;
    pos.setZ(i, -r2 * Math.min(w, h) * 0.22);
  }
  geo.computeVertexNormals();
  // Blend normals toward outward canopy normal for soft volumetric lighting
  const n = new THREE.Vector3();
  const out = centerOut.clone().normalize();
  for (let i = 0; i < norm.count; i++) {
    n.fromBufferAttribute(norm, i).lerp(out, 0.55).normalize();
    norm.setXYZ(i, n.x, n.y, n.z);
  }
  return geo;
}

/**
 * Build a curved, tapered organic branch/trunk tube along a CatmullRomCurve3.
 */
function makeTaperedBranch(points, rBase, rTip, radialSegs = 7, tubularSegs = 8) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, 1.0, radialSegs, false);
  const pos = geo.getAttribute('position');
  const ringCount = radialSegs + 1;
  for (let s = 0; s <= tubularSegs; s++) {
    const t = s / tubularSegs;
    const center = curve.getPointAt(t);
    const radius = rBase * (1 - t) + rTip * t;
    for (let r = 0; r < ringCount; r++) {
      const idx = s * ringCount + r;
      const vx = pos.getX(idx) - center.x;
      const vy = pos.getY(idx) - center.y;
      const vz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + vx * radius, center.y + vy * radius, center.z + vz * radius);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Add radial AO vertex darkening near the inner trunk/crown center.
 */
function applyRadialAO(geo, center = new THREE.Vector3(0, 0.65, 0), maxDist = 0.75) {
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - center.x;
    const dy = pos.getY(i) - center.y;
    const dz = pos.getZ(i) - center.z;
    const d = Math.hypot(dx, dy, dz);
    const ao = 0.46 + 0.54 * Math.min(1.0, d / maxDist);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Inject vertex wind-sway animation driven by `mat.userData.uTime`.
 */
function applyWindSwayShader(mat, uTime) {
  mat.userData.uTime = uTime;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float swayMask = smoothstep(0.22, 0.98, position.y);
        #ifdef USE_INSTANCING
          vec3 instOffset = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 instOffset = vec3(0.0);
        #endif
        float phase = uTime * 1.45 + instOffset.x * 0.23 + instOffset.z * 0.19 + position.x * 2.1;
        transformed.x += sin(phase) * 0.032 * swayMask;
        transformed.z += cos(phase * 0.83) * 0.024 * swayMask;`
      );
  };
  return mat;
}

/**
 * Build naturally proportioned unit-height (height=1, crownRadius~0.42) deciduous wood + foliage geometries.
 */
function buildDeciduousGeometries() {
  const rng = mulberry32(1111);
  const woodParts = [];

  // Multi-segment curved organic trunk (0 to 0.56 height, realistic slender proportions)
  woodParts.push(
    makeTaperedBranch(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.008, 0.18, -0.006),
        new THREE.Vector3(-0.01, 0.36, 0.008),
        new THREE.Vector3(0.005, 0.56, 0.0),
      ],
      0.032,
      0.014,
      8,
      7
    )
  );

  // 5 curved primary limbs reaching out into the crown
  for (let i = 0; i < 5; i++) {
    const yaw = (i / 5) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const startY = 0.38 + (i % 2) * 0.07;
    const reach = 0.18 + rng() * 0.08;
    const tipY = 0.72 + rng() * 0.14;
    const cx = Math.cos(yaw);
    const cz = Math.sin(yaw);

    woodParts.push(
      makeTaperedBranch(
        [
          new THREE.Vector3(0, startY, 0),
          new THREE.Vector3(cx * reach * 0.45, startY + 0.12, cz * reach * 0.45),
          new THREE.Vector3(cx * reach, tipY, cz * reach),
        ],
        0.013,
        0.004,
        6,
        5
      )
    );
  }

  // 34 intersecting cupped botanical leaf-sprig cards (1:1 aspect ratio, NEVER stretched!)
  const foliageParts = [];
  const cardCount = 34;
  for (let i = 0; i < cardCount; i++) {
    const phi = Math.acos(1 - 2 * ((i + 0.5) / cardCount));
    const theta = i * 2.3999632 + (rng() - 0.5) * 0.3;
    const rad = i < 8 ? 0.11 + rng() * 0.09 : 0.21 + rng() * 0.16;

    const cx = Math.sin(phi) * Math.cos(theta) * rad;
    const cz = Math.sin(phi) * Math.sin(theta) * rad;
    const cy = 0.70 + Math.cos(phi) * 0.24 + (rng() - 0.5) * 0.04;

    const cardSize = 0.28 + rng() * 0.12;
    const outDir = new THREE.Vector3(cx, cy - 0.68, cz);
    if (outDir.lengthSq() < 0.001) outDir.set(0, 1, 0);
    const card = makeCuppedCard(cardSize, cardSize, outDir);

    card.rotateX((rng() - 0.5) * 1.4);
    card.rotateY(rng() * Math.PI * 2);
    card.rotateZ((rng() - 0.5) * 0.9);
    card.translate(cx, cy, cz);
    foliageParts.push(card);
  }

  const foliageGeo = applyRadialAO(mergeNormalized(foliageParts), new THREE.Vector3(0, 0.68, 0), 0.38);

  return {
    woodGeo: mergeNormalized(woodParts),
    foliageGeo,
  };
}

/**
 * Build naturally proportioned unit-height (height=1, crownRadius~0.28) conifer wood + foliage geometries.
 */
function buildConiferGeometries() {
  const rng = mulberry32(2222);
  const trunk = new THREE.CylinderGeometry(0.008, 0.028, 0.94, 7, 2);
  trunk.translate(0, 0.47, 0);

  const foliageParts = [];
  const tiers = 8;
  for (let tier = 0; tier < tiers; tier++) {
    const frac = tier / (tiers - 1);
    const y = 0.22 + frac * 0.74;
    const tierR = (1 - frac * 0.84) * 0.28;
    const cardsInTier = Math.max(3, Math.round(7 - frac * 3));

    for (let c = 0; c < cardsInTier; c++) {
      const yaw = (c / cardsInTier) * Math.PI * 2 + tier * 0.75;
      const cardW = tierR * 1.25;
      const cardH = Math.min(cardW * 0.95, 0.18 + (1 - frac) * 0.08);
      const outDir = new THREE.Vector3(Math.cos(yaw), 0.35, Math.sin(yaw));
      const card = makeCuppedCard(cardW, cardH, outDir);
      card.rotateX(-0.48 - frac * 0.25);
      card.rotateY(yaw);
      card.translate(Math.cos(yaw) * tierR * 0.42, y, Math.sin(yaw) * tierR * 0.42);
      foliageParts.push(card);
    }
  }

  return {
    woodGeo: mergeNormalized([trunk]),
    foliageGeo: mergeNormalized(foliageParts),
  };
}

/**
 * Normalize a tree input entry to { x, z, h, r, isConifer }.
 */
function parseTreeEntry(entry, index) {
  const x = Array.isArray(entry) ? entry[0] : entry.x ?? entry.pos?.[0] ?? 0;
  const z = Array.isArray(entry) ? entry[1] : entry.z ?? entry.pos?.[1] ?? 0;
  const h = Math.max(3.0, Number(entry.h ?? entry.height ?? 8.5 + (index % 5) * 0.9));
  const r = Math.max(1.4, Number(entry.r ?? entry.radius ?? h * 0.36));
  const typeStr = String(entry.type ?? entry.species ?? '').toLowerCase();
  const isConifer =
    typeStr.includes('conifer') ||
    typeStr.includes('pine') ||
    typeStr.includes('spruce') ||
    typeStr.includes('evergreen') ||
    (typeStr === '' && index % 6 === 5);
  return { x, z, h, r, isConifer };
}

/**
 * Build instanced, lifelike deciduous & conifer street trees respecting LiDAR height `h`
 * and canopy radius `r`.
 * @param {Array<object>} trees
 * @param {(x: number, z: number) => number} [groundAt]
 * @returns {THREE.Group}
 */
export function buildRealisticTrees(trees = [], groundAt = () => 0) {
  const group = new THREE.Group();
  group.name = 'realisticTrees';
  if (!trees || trees.length === 0) return group;

  const deciduousList = [];
  const coniferList = [];
  for (let i = 0; i < trees.length; i++) {
    const parsed = parseTreeEntry(trees[i], i);
    if (parsed.isConifer) coniferList.push(parsed);
    else deciduousList.push(parsed);
  }

  const barkMat = createBarkMaterial();
  const uTime = { value: 0.0 };
  group.userData.uTime = uTime;
  group.userData.treeMats = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const rng = mulberry32(3333);

  const deciduousPalette = [
    0x4b7a38, 0x58893f, 0x3f6b32, 0x679444, 0x537d41, 0x769842,
  ];
  const coniferPalette = [
    0x274d32, 0x2d5939, 0x21442c, 0x315f41,
  ];

  if (deciduousList.length > 0) {
    const { woodGeo, foliageGeo } = buildDeciduousGeometries();
    const leafMat = applyWindSwayShader(
      new THREE.MeshStandardMaterial({
        map: createLeafClusterTexture(),
        alphaTest: 0.45,
        side: THREE.DoubleSide,
        vertexColors: true,
        roughness: 0.72,
        metalness: 0.0,
      }),
      uTime
    );
    group.userData.treeMats.push(leafMat);

    const trunkInst = new THREE.InstancedMesh(woodGeo, barkMat, deciduousList.length);
    const crownInst = new THREE.InstancedMesh(foliageGeo, leafMat, deciduousList.length);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;

    for (let i = 0; i < deciduousList.length; i++) {
      const t = deciduousList[i];
      const gy = groundAt(t.x, t.z);
      dummy.position.set(t.x, gy - 0.08, t.z);
      dummy.rotation.set((rng() - 0.5) * 0.05, rng() * Math.PI * 2, (rng() - 0.5) * 0.05);
      const sy = Math.min(20, t.h);
      const sx = sy * THREE.MathUtils.clamp(t.r / (sy * 0.42), 0.82, 1.22);
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      crownInst.setMatrixAt(i, dummy.matrix);

      color.setHex(deciduousPalette[Math.floor(rng() * deciduousPalette.length)]);
      color.offsetHSL((rng() - 0.5) * 0.03, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.06);
      crownInst.setColorAt(i, color);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;

    group.add(trunkInst, crownInst);
  }

  if (coniferList.length > 0) {
    const { woodGeo, foliageGeo } = buildConiferGeometries();
    const needleMat = applyWindSwayShader(
      new THREE.MeshStandardMaterial({
        map: createConiferSprayTexture(),
        alphaTest: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.78,
        metalness: 0.0,
      }),
      uTime
    );
    group.userData.treeMats.push(needleMat);

    const trunkInst = new THREE.InstancedMesh(woodGeo, barkMat, coniferList.length);
    const crownInst = new THREE.InstancedMesh(foliageGeo, needleMat, coniferList.length);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;

    for (let i = 0; i < coniferList.length; i++) {
      const t = coniferList[i];
      const gy = groundAt(t.x, t.z);
      dummy.position.set(t.x, gy - 0.08, t.z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const sy = Math.min(22, t.h);
      const sx = sy * THREE.MathUtils.clamp(t.r / (sy * 0.30), 0.82, 1.18);
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      crownInst.setMatrixAt(i, dummy.matrix);

      color.setHex(coniferPalette[Math.floor(rng() * coniferPalette.length)]);
      color.offsetHSL((rng() - 0.5) * 0.02, 0, (rng() - 0.5) * 0.05);
      crownInst.setColorAt(i, color);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;

    group.add(trunkInst, crownInst);
  }

  group.userData.deciduousCount = deciduousList.length;
  group.userData.coniferCount = coniferList.length;
  return group;
}
