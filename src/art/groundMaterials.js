import * as THREE from 'three';
import {
  createCanvas,
  heightToNormalTexture,
  makeCanvasTexture,
  mulberry32,
  tileFbm2D,
} from './texUtils.js';

const SIZE = 512;

/**
 * 1. Tiling PBR asphalt with aggregate grain, normal, roughness, and rain puddle shader hook.
 */
function createAsphaltMaterial() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  const rng = mulberry32(4101);

  const aImg = albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = rough.ctx.createImageData(SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const macro = tileFbm2D(u, v, 6, 3, 4111);
      const med = tileFbm2D(u, v, 24, 3, 4127);
      const grit = rng();

      // Subtle dark aggregate mineral speckle
      const lum = 34 + macro * 18 + med * 12 + (grit - 0.5) * 20;
      const idx = (y * SIZE + x) * 4;
      aImg.data[idx] = Math.max(18, Math.min(95, lum));
      aImg.data[idx + 1] = Math.max(18, Math.min(96, lum + 1));
      aImg.data[idx + 2] = Math.max(20, Math.min(102, lum + 4));
      aImg.data[idx + 3] = 255;

      const h = macro * 0.35 + med * 0.35 + grit * 0.3;
      height[y * SIZE + x] = h;

      const rv = Math.floor(175 + (1 - macro) * 45 + (grit - 0.5) * 24);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  const mat = new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true, repeatX: 6, repeatY: 6 }),
    normalMap: heightToNormalTexture(height, SIZE, 2.1, { repeatX: 6, repeatY: 6 }),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false, repeatX: 6, repeatY: 6 }),
    roughness: 0.92,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // Rain puddle shader hook
  const uRain = { value: 0.0 };
  const uTime = { value: 0.0 };
  mat.userData.uRain = uRain;
  mat.userData.uTime = uTime;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRain = uRain;
    shader.uniforms.uTime = uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAsphaltWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vAsphaltWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRain;
        uniform float uTime;
        varying vec3 vAsphaltWorldPos;
        float puddleHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float puddleNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(puddleHash(i), puddleHash(i + vec2(1.0, 0.0)), u.x),
            mix(puddleHash(i + vec2(0.0, 1.0)), puddleHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uRain > 0.001) {
          float pN = puddleNoise(vAsphaltWorldPos.xz * 0.14) * 0.65
                   + puddleNoise(vAsphaltWorldPos.xz * 0.37) * 0.35;
          float puddleMask = smoothstep(0.62 - uRain * 0.28, 0.72 - uRain * 0.25, pN) * uRain;
          roughnessFactor = mix(roughnessFactor, 0.06, puddleMask);
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.55, uRain * 0.5);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uRain > 0.001) {
          float wN = puddleNoise(vAsphaltWorldPos.xz * 0.14) * 0.65
                   + puddleNoise(vAsphaltWorldPos.xz * 0.37) * 0.35;
          float wMask = smoothstep(0.62 - uRain * 0.28, 0.72 - uRain * 0.25, wN) * uRain;
          diffuseColor.rgb *= mix(1.0, 0.58, uRain * 0.45 + wMask * 0.4);
        }`
      );
  };

  return mat;
}

/**
 * 2. Tiling PBR concrete sidewalk with expansion-joint slabs and broom-finish grain.
 */
function createSidewalkMaterial() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  const rng = mulberry32(4201);

  const aImg = albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = rough.ctx.createImageData(SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const weather = tileFbm2D(u, v, 6, 3, 4211);
      const broom = tileFbm2D(u * 3, v * 0.5, 32, 2, 4219);
      const speck = (rng() - 0.5) * 10;

      // 2x2 concrete slab expansion joints
      const gx = x % 256;
      const gy = y % 256;
      const isJoint = gx < 3 || gx > 253 || gy < 3 || gy > 253;
      const isBevel = !isJoint && (gx < 7 || gx > 249 || gy < 7 || gy > 249);

      let lum = 166 + (weather - 0.5) * 26 + (broom - 0.5) * 12 + speck;
      let h = 0.72 + (broom - 0.5) * 0.08 + (rng() - 0.5) * 0.03;

      if (isJoint) {
        lum *= 0.56;
        h = 0.2;
      } else if (isBevel) {
        lum *= 0.88;
        h = 0.58;
      }

      const idx = (y * SIZE + x) * 4;
      aImg.data[idx] = Math.max(40, Math.min(230, lum + 3));
      aImg.data[idx + 1] = Math.max(40, Math.min(228, lum + 1));
      aImg.data[idx + 2] = Math.max(38, Math.min(222, lum - 4));
      aImg.data[idx + 3] = 255;

      height[y * SIZE + x] = h;
      const rv = isJoint ? 235 : Math.floor(185 + (1 - weather) * 35);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true, repeatX: 4, repeatY: 4 }),
    normalMap: heightToNormalTexture(height, SIZE, 2.2, { repeatX: 4, repeatY: 4 }),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false, repeatX: 4, repeatY: 4 }),
    roughness: 0.9,
    metalness: 0.0,
  });
}

/**
 * 3. Crisp thermoplastic white crosswalk stripe material with subtle asphalt wear.
 */
function createCrosswalkMaterial() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  const rng = mulberry32(4301);

  const aImg = albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = rough.ctx.createImageData(SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const grain = tileFbm2D(u, v, 16, 3, 4309);
      const scuff = tileFbm2D(u * 0.5, v * 2.5, 8, 3, 4321);
      const wear = scuff < 0.34 ? (0.34 - scuff) * 1.4 : 0;

      const lum = Math.max(150, Math.min(248, 236 - wear * 75 + (grain - 0.5) * 18 + (rng() - 0.5) * 10));
      const idx = (y * SIZE + x) * 4;
      aImg.data[idx] = lum;
      aImg.data[idx + 1] = lum - 1;
      aImg.data[idx + 2] = lum - 4;
      aImg.data[idx + 3] = 255;

      height[y * SIZE + x] = 0.65 + (grain - 0.5) * 0.16;
      const rv = Math.floor(135 + wear * 60 + grain * 28);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true }),
    normalMap: heightToNormalTexture(height, SIZE, 1.4),
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false }),
    roughness: 0.72,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

/**
 * 4. Raised 3D granite/concrete curb material.
 */
function createCurbMaterial() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  const rng = mulberry32(4401);

  const aImg = albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = rough.ctx.createImageData(SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const n = tileFbm2D(u, v, 12, 3, 4409);
      const isSeam = x % 256 < 4;
      const lum = isSeam ? 95 : 154 + (n - 0.5) * 28 + (rng() - 0.5) * 16;

      const idx = (y * SIZE + x) * 4;
      aImg.data[idx] = Math.max(50, Math.min(220, lum));
      aImg.data[idx + 1] = Math.max(50, Math.min(220, lum));
      aImg.data[idx + 2] = Math.max(50, Math.min(220, lum - 2));
      aImg.data[idx + 3] = 255;

      height[y * SIZE + x] = isSeam ? 0.25 : 0.7 + (n - 0.5) * 0.14;
      const rv = Math.floor(190 + n * 40);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true, repeatX: 2, repeatY: 1 }),
    normalMap: heightToNormalTexture(height, SIZE, 2.0, { repeatX: 2, repeatY: 1 }),
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false, repeatX: 2, repeatY: 1 }),
    roughness: 0.88,
    metalness: 0.0,
  });
}

/**
 * 5. Organic park turf grass material with multi-tone blades and micro-relief.
 */
function createParkGrassMaterial() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  const rng = mulberry32(4501);

  const aImg = albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = rough.ctx.createImageData(SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const patch = tileFbm2D(u, v, 6, 3, 4511);
      const blade = tileFbm2D(u, v, 48, 3, 4519);
      const micro = rng();

      const lush = patch * 0.55 + blade * 0.35 + micro * 0.1;
      const idx = (y * SIZE + x) * 4;
      aImg.data[idx] = Math.floor(54 + lush * 48 + (micro - 0.5) * 14);
      aImg.data[idx + 1] = Math.floor(88 + lush * 64 + (micro - 0.5) * 16);
      aImg.data[idx + 2] = Math.floor(38 + lush * 26 + (micro - 0.5) * 10);
      aImg.data[idx + 3] = 255;

      height[y * SIZE + x] = blade * 0.65 + micro * 0.35;
      const rv = Math.floor(205 + (1 - lush) * 38);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(albedo.canvas, { srgb: true, repeatX: 6, repeatY: 6 }),
    normalMap: heightToNormalTexture(height, SIZE, 1.9, { repeatX: 6, repeatY: 6 }),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: makeCanvasTexture(rough.canvas, { srgb: false, repeatX: 6, repeatY: 6 }),
    roughness: 0.94,
    metalness: 0.0,
  });
}

/**
 * Create tiling PBR road and ground materials.
 * @returns {{
 *   asphalt: THREE.MeshStandardMaterial,
 *   sidewalk: THREE.MeshStandardMaterial,
 *   crosswalk: THREE.MeshStandardMaterial,
 *   curb: THREE.MeshStandardMaterial,
 *   parkGrass: THREE.MeshStandardMaterial
 * }}
 */
export function createRoadAndGroundMaterials() {
  return {
    asphalt: createAsphaltMaterial(),
    sidewalk: createSidewalkMaterial(),
    crosswalk: createCrosswalkMaterial(),
    curb: createCurbMaterial(),
    parkGrass: createParkGrassMaterial(),
  };
}
