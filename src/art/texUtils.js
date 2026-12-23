import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Deterministic 32-bit PRNG (Mulberry32).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fast 2D integer lattice hash returning [0, 1).
 * @param {number} ix
 * @param {number} iy
 * @param {number} seed
 * @returns {number}
 */
export function hash2(ix, iy, seed = 1337) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Tileable 2D value noise with quintic interpolation.
 * @param {number} x
 * @param {number} y
 * @param {number} period
 * @param {number} seed
 * @returns {number}
 */
export function tileNoise2D(x, y, period, seed = 1337) {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const x0 = ix % period;
  const y0 = iy % period;
  const x1 = (ix + 1) % period;
  const y1 = (iy + 1) % period;

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Tileable 2D Fractal Brownian Motion in [0, 1].
 * @param {number} u Normalized [0, 1]
 * @param {number} v Normalized [0, 1]
 * @param {number} baseFreq
 * @param {number} octaves
 * @param {number} seed
 * @returns {number}
 */
export function tileFbm2D(u, v, baseFreq = 8, octaves = 4, seed = 1337) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise2D(u * freq, v * freq, freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/**
 * Create an offscreen 2D canvas and context.
 * @param {number} size
 * @returns {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D }}
 */
export function createCanvas(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

/**
 * Wrap a canvas in a configured THREE.CanvasTexture.
 * @param {HTMLCanvasElement} canvas
 * @param {object} [opts]
 * @returns {THREE.CanvasTexture}
 */
export function makeCanvasTexture(canvas, opts = {}) {
  const {
    srgb = false,
    repeatX = 1,
    repeatY = 1,
    wrap = THREE.RepeatWrapping,
    anisotropy = 8,
  } = opts;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generate a tileable tangent-space normal map CanvasTexture from a Float32Array heightfield.
 * @param {Float32Array} height Height values in [0, 1] of length size*size
 * @param {number} size
 * @param {number} strength
 * @param {object} [texOpts]
 * @returns {THREE.CanvasTexture}
 */
export function heightToNormalTexture(height, size, strength = 2.5, texOpts = {}) {
  const { canvas, ctx } = createCanvas(size);
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const tl = height[ym * size + xm];
      const t = height[ym * size + x];
      const tr = height[ym * size + xp];
      const l = height[y * size + xm];
      const r = height[y * size + xp];
      const bl = height[yp * size + xm];
      const b = height[yp * size + x];
      const br = height[yp * size + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return makeCanvasTexture(canvas, { ...texOpts, srgb: false });
}

/**
 * Safely merge an array of BufferGeometries by converting indexed geometries
 * to non-indexed and ensuring consistent position/normal/uv attributes.
 * @param {THREE.BufferGeometry[]} geometries
 * @returns {THREE.BufferGeometry}
 */
export function mergeNormalized(geometries) {
  const prepared = geometries.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.getAttribute('normal')) {
      nonIdx.computeVertexNormals();
    }
    if (!nonIdx.getAttribute('uv')) {
      const count = nonIdx.getAttribute('position').count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    // Strip extra attributes like tangent/color if inconsistent across parts
    for (const key of Object.keys(nonIdx.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        nonIdx.deleteAttribute(key);
      }
    }
    return nonIdx;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  return merged;
}
