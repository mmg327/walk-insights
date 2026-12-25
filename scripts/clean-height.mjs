// Removes building-interior roof spikes and noise pits from public/data/height.bin
// while preserving genuine street/park elevation gradients from ARPA-I INSIGHTS LiDAR.
import fs from 'node:fs';
import path from 'node:path';

const worldPath = path.resolve('public/data/world.json');
const heightPath = path.resolve('public/data/height.bin');
const backupPath = path.resolve('scripts/.cache/height_raw.bin');
fs.mkdirSync(path.dirname(backupPath), { recursive: true });

if (!fs.existsSync(backupPath)) {
  fs.copyFileSync(heightPath, backupPath);
}

const world = JSON.parse(fs.readFileSync(worldPath, 'utf8'));
const rawBuf = fs.readFileSync(backupPath);
const i16 = new Int16Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength / 2);

const { w, h, grid, scale } = world.height;
const { minX, minZ } = world.bounds;
const elev = new Float32Array(w * h);
for (let k = 0; k < elev.length; k++) elev[k] = i16[k] * scale;

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// 1. Mark cells inside building footprints OR extreme local spikes/pits as needing interpolation
const mask = new Uint8Array(w * h); // 1 = valid street/ground cell, 0 = replace
mask.fill(1);

// Remove global outliers outside realistic Downtown Denver ground range (1586m..1616m)
for (let k = 0; k < elev.length; k++) {
  if (elev[k] < 1586 || elev[k] > 1616) mask[k] = 0;
}

// Mark building interiors (plus 1-cell border) so roof/interior returns don't form mounds
for (const b of world.buildings) {
  const poly = b.polygon;
  if (!poly || poly.length < 3) continue;
  let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
  for (const [x, z] of poly) {
    if (x < bx0) bx0 = x; if (z < bz0) bz0 = z;
    if (x > bx1) bx1 = x; if (z > bz1) bz1 = z;
  }
  const i0 = Math.max(0, Math.floor((bx0 - minX) / grid) - 1);
  const i1 = Math.min(w - 1, Math.ceil((bx1 - minX) / grid) + 1);
  const j0 = Math.max(0, Math.floor((bz0 - minZ) / grid) - 1);
  const j1 = Math.min(h - 1, Math.ceil((bz1 - minZ) / grid) + 1);
  for (let j = j0; j <= j1; j++) {
    const z = minZ + j * grid;
    for (let i = i0; i <= i1; i++) {
      const x = minX + i * grid;
      if (pointInPoly(x, z, poly)) mask[j * w + i] = 0;
    }
  }
}

// Also remove sharp local spikes (>2.2m above median of 5x5 valid neighborhood)
const tmp = new Float32Array(elev);
for (let j = 2; j < h - 2; j++) {
  for (let i = 2; i < w - 2; i++) {
    const k = j * w + i;
    if (!mask[k]) continue;
    const vals = [];
    for (let dj = -2; dj <= 2; dj++)
      for (let di = -2; di <= 2; di++) {
        const nk = (j + dj) * w + (i + di);
        if (mask[nk]) vals.push(tmp[nk]);
      }
    if (vals.length >= 5) {
      vals.sort((a, b) => a - b);
      const med = vals[vals.length >> 1];
      if (Math.abs(tmp[k] - med) > 2.0) mask[k] = 0;
    }
  }
}

// 2. Iteratively diffuse valid perimeter heights inward into masked building interiors (Laplace fill)
let filled = new Float32Array(elev);
let valid = new Uint8Array(mask);
for (let pass = 0; pass < 160; pass++) {
  let changed = 0;
  const next = new Float32Array(filled);
  const nextValid = new Uint8Array(valid);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (mask[k]) continue;
      let sum = 0, cnt = 0;
      if (i > 0 && valid[k - 1]) { sum += filled[k - 1]; cnt++; }
      if (i < w - 1 && valid[k + 1]) { sum += filled[k + 1]; cnt++; }
      if (j > 0 && valid[k - w]) { sum += filled[k - w]; cnt++; }
      if (j < h - 1 && valid[k + w]) { sum += filled[k + w]; cnt++; }
      if (cnt > 0) {
        next[k] = sum / cnt;
        if (!valid[k]) { nextValid[k] = 1; changed++; }
      }
    }
  }
  filled = next;
  valid = nextValid;
  if (changed === 0 && pass > 40) break;
}

// 3. Light 1-pass smoothing (preserving natural slopes without stair-stepping)
const out = new Float32Array(filled);
for (let j = 1; j < h - 1; j++) {
  for (let i = 1; i < w - 1; i++) {
    const k = j * w + i;
    out[k] = (filled[k] * 4 + filled[k - 1] + filled[k + 1] + filled[k - w] + filled[k + w]) / 8;
  }
}

let mn = Infinity, mx = -Infinity;
const outI16 = new Int16Array(w * h);
for (let k = 0; k < out.length; k++) {
  if (out[k] < mn) mn = out[k];
  if (out[k] > mx) mx = out[k];
  outI16[k] = Math.round(out[k] / scale);
}

fs.writeFileSync(heightPath, Buffer.from(outI16.buffer));
console.log(`Cleaned height.bin! Range: ${mn.toFixed(1)}m .. ${mx.toFixed(1)}m (previously 1564.6m..1639.4m)`);
