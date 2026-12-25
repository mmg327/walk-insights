import * as THREE from 'three';
import {
  createCanvas,
  heightToNormalTexture,
  makeCanvasTexture,
  mulberry32,
  tileFbm2D,
} from './texUtils.js';

const SIZE = 512;

function createPBRBuffers() {
  const albedo = createCanvas(SIZE);
  const rough = createCanvas(SIZE);
  const metal = createCanvas(SIZE);
  const emissive = createCanvas(SIZE);
  const height = new Float32Array(SIZE * SIZE);
  height.fill(0.5);

  // Initialize roughness=0.5, metalness=0, emissive=black
  rough.ctx.fillStyle = 'rgb(128,128,128)';
  rough.ctx.fillRect(0, 0, SIZE, SIZE);
  metal.ctx.fillStyle = 'rgb(0,0,0)';
  metal.ctx.fillRect(0, 0, SIZE, SIZE);
  emissive.ctx.fillStyle = 'rgb(0,0,0)';
  emissive.ctx.fillRect(0, 0, SIZE, SIZE);

  return { albedo, rough, metal, emissive, height };
}

function fillHeightRect(height, x0, y0, w, h, val) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(SIZE, Math.ceil(x0 + w));
  const yEnd = Math.min(SIZE, Math.ceil(y0 + h));
  for (let y = yStart; y < yEnd; y++) {
    const row = y * SIZE;
    for (let x = xStart; x < xEnd; x++) {
      height[row + x] = val;
    }
  }
}

/**
 * Inject a tangent-space ray-box parallax interior-mapping shader into a facade material
 * so glass windows reveal 3D rooms (floor, ceiling, back wall, blinds, lights) that shift
 * dynamically with viewing angle.
 */
function applyInteriorMappingShader(mat, { cols = 4.0, rows = 4.0, depth = 1.6 } = {}) {
  const uInteriorBoost = { value: 1.0 };
  mat.userData.uInteriorBoost = uInteriorBoost;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uInteriorBoost = uInteriorBoost;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFacadeWorldPos;
        varying vec2 vFacadeUv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vFacadeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vFacadeUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uInteriorBoost;
        varying vec3 vFacadeWorldPos;
        varying vec2 vFacadeUv;

        float imHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        vec3 traceInteriorRoom(vec2 cellUv, vec2 roomId, vec3 rdTan, float roomDepth) {
          // Ray-box intersection inside [-1, 1] x [-1, 1] x [0, roomDepth]
          vec2 p2 = cellUv * 2.0 - 1.0;
          vec3 ro = vec3(p2, 0.0);
          vec3 rd = normalize(vec3(rdTan.x, rdTan.y, -max(0.18, abs(rdTan.z))));

          vec3 invRd = 1.0 / (rd + sign(rd) * 1e-4);
          vec3 tWall = vec3(
            (sign(rd.x) - ro.x) * invRd.x,
            (sign(rd.y) - ro.y) * invRd.y,
            (-roomDepth - ro.z) * invRd.z
          );
          float tMin = min(min(tWall.x, tWall.y), tWall.z);
          vec3 hit = ro + rd * tMin;

          float litSeed = imHash(roomId);
          float isLit = step(0.42, litSeed);
          float warm = step(0.45, imHash(roomId + 13.7));
          vec3 lightCol = mix(vec3(0.82, 0.92, 1.0), vec3(1.0, 0.80, 0.52), warm);

          vec3 col = vec3(0.06, 0.08, 0.11);
          // Back wall
          if (tWall.z <= tWall.x && tWall.z <= tWall.y) {
            float wallGrad = 0.55 + 0.45 * (hit.y * 0.5 + 0.5);
            float desk = step(hit.y, -0.35) * 0.45;
            col = mix(vec3(0.14, 0.15, 0.17), vec3(0.28, 0.27, 0.25) * wallGrad, 1.0 - desk);
            // Window blinds/art stripe on back wall
            col += lightCol * isLit * 0.45 * wallGrad;
          } else if (tWall.y <= tWall.x) {
            if (rd.y > 0.0) {
              // Ceiling with recessed luminaire troffer
              float troffer = step(abs(hit.x), 0.48) * step(abs(hit.z + roomDepth * 0.5), roomDepth * 0.28);
              col = vec3(0.22) + lightCol * troffer * isLit * 1.45;
            } else {
              // Floor
              col = vec3(0.11, 0.09, 0.08) + lightCol * isLit * 0.18;
            }
          } else {
            // Side walls
            float sideAO = 0.6 + 0.4 * (1.0 - abs(hit.z) / roomDepth);
            col = vec3(0.16, 0.17, 0.19) * sideAO + lightCol * isLit * 0.28 * sideAO;
          }

          float depthAO = clamp(1.0 - (-hit.z / roomDepth) * 0.35, 0.45, 1.0);
          return col * depthAO * (0.25 + 0.75 * isLit);
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Derive tangent frame from screen-space derivatives (works on all meshes)
          vec3 dPosDx = dFdx(vFacadeWorldPos);
          vec3 dPosDy = dFdy(vFacadeWorldPos);
          vec2 dUvDx = dFdx(vFacadeUv);
          vec2 dUvDy = dFdy(vFacadeUv);
          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewPosition);
          vec3 worldViewDir = normalize(cameraPosition - vFacadeWorldPos);

          float det = dUvDx.x * dUvDy.y - dUvDx.y * dUvDy.x;
          vec3 T = normalize((dPosDx * dUvDy.y - dPosDy * dUvDx.y) * sign(det + 1e-6));
          vec3 B = normalize((dPosDy * dUvDx.x - dPosDx * dUvDy.x) * sign(det + 1e-6));
          vec3 rdTan = vec3(dot(worldViewDir, T), dot(worldViewDir, B), dot(worldViewDir, N));

          vec2 grid = vec2(${cols.toFixed(1)}, ${rows.toFixed(1)});
          vec2 tiled = vFacadeUv * grid;
          vec2 roomId = floor(tiled);
          vec2 cellUv = fract(tiled);

          // Apply parallax interior only on smooth glass panes (low roughness & non-metallic frame)
          float glassMask = smoothstep(0.28, 0.12, roughnessFactor) * smoothstep(0.55, 0.35, metalnessFactor);
          vec3 interiorCol = traceInteriorRoom(cellUv, roomId, rdTan, ${depth.toFixed(2)});
          float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
          float trans = (1.0 - fresnel * 0.72) * glassMask * uInteriorBoost;

          diffuseColor.rgb = mix(diffuseColor.rgb, interiorCol, trans * 0.65);
          totalEmissiveRadiance = mix(totalEmissiveRadiance, interiorCol * 1.15, trans * 0.8);
        }`
      );
  };
  return mat;
}

function finalizeMaterial(buf, opts = {}) {
  const { normalScale = 1.2, emissiveIntensity = 0.85, roughness = 1.0, metalness = 1.0 } = opts;
  return new THREE.MeshStandardMaterial({
    map: makeCanvasTexture(buf.albedo.canvas, { srgb: true }),
    normalMap: heightToNormalTexture(buf.height, SIZE, normalScale * 2.2),
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: makeCanvasTexture(buf.rough.canvas, { srgb: false }),
    metalnessMap: makeCanvasTexture(buf.metal.canvas, { srgb: false }),
    emissiveMap: makeCanvasTexture(buf.emissive.canvas, { srgb: true }),
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity,
    roughness,
    metalness,
  });
}

/**
 * Draw interior office/room details (blinds, ceiling light bar, warm/cool glow).
 */
function drawWindowInterior(buf, x, y, w, h, rng, style = 'office') {
  const { albedo, rough, metal, emissive, height } = buf;
  const isLit = rng() < (style === 'retail' ? 0.88 : 0.46);
  const blindRatio = rng() < 0.55 ? 0.15 + rng() * 0.55 : 0;

  // Glass base
  const skyGrad = albedo.ctx.createLinearGradient(x, y, x, y + h);
  if (style === 'tower') {
    skyGrad.addColorStop(0, '#2a4d64');
    skyGrad.addColorStop(0.55, '#1b3549');
    skyGrad.addColorStop(1, '#122230');
  } else if (style === 'retail') {
    skyGrad.addColorStop(0, '#24303a');
    skyGrad.addColorStop(1, '#181e24');
  } else {
    skyGrad.addColorStop(0, '#22303c');
    skyGrad.addColorStop(1, '#141c24');
  }
  albedo.ctx.fillStyle = skyGrad;
  albedo.ctx.fillRect(x, y, w, h);

  // Subtle interior silhouettes
  if (isLit) {
    const warm = style === 'brick' || style === 'civic' || style === 'retail' || rng() < 0.55;
    const r = warm ? 255 : 210;
    const g = warm ? 205 + Math.floor(rng() * 30) : 230;
    const b = warm ? 135 + Math.floor(rng() * 35) : 255;
    const strength = style === 'retail' ? 0.78 + rng() * 0.2 : 0.42 + rng() * 0.48;

    const eGrad = emissive.ctx.createLinearGradient(x, y, x, y + h);
    eGrad.addColorStop(0, `rgba(${r},${g},${b},${(strength * 0.95).toFixed(2)})`);
    eGrad.addColorStop(0.45, `rgba(${r},${g},${b},${(strength * 0.72).toFixed(2)})`);
    eGrad.addColorStop(1, `rgba(${Math.floor(r * 0.7)},${Math.floor(g * 0.65)},${Math.floor(b * 0.6)},${(strength * 0.45).toFixed(2)})`);
    emissive.ctx.fillStyle = eGrad;
    emissive.ctx.fillRect(x + 1, y + 1, w - 2, h - 2);

    // Subtle warm tint on albedo too
    albedo.ctx.fillStyle = `rgba(${r},${g},${b},0.16)`;
    albedo.ctx.fillRect(x + 1, y + 1, w - 2, h - 2);

    // Ceiling luminaire bar
    emissive.ctx.fillStyle = `rgba(255,250,235,${Math.min(1, strength + 0.15).toFixed(2)})`;
    emissive.ctx.fillRect(x + w * 0.2, y + 3, w * 0.6, Math.max(2, h * 0.06));
  } else {
    // Unlit room: faint desk/curtain depth
    albedo.ctx.fillStyle = 'rgba(10, 16, 22, 0.35)';
    albedo.ctx.fillRect(x + 2, y + h * 0.55, w - 4, h * 0.43);
  }

  // Horizontal Venetian blinds
  if (blindRatio > 0) {
    const blindH = Math.floor(h * blindRatio);
    albedo.ctx.fillStyle = style === 'tower' ? 'rgba(180,192,202,0.38)' : 'rgba(215,205,188,0.45)';
    albedo.ctx.fillRect(x + 1, y + 1, w - 2, blindH);
    for (let sy = y + 3; sy < y + blindH; sy += 4) {
      albedo.ctx.fillStyle = 'rgba(25,30,36,0.28)';
      albedo.ctx.fillRect(x + 1, sy, w - 2, 1);
      if (isLit) {
        emissive.ctx.fillStyle = 'rgba(0,0,0,0.42)';
        emissive.ctx.fillRect(x + 1, sy - 2, w - 2, 2);
      }
    }
  }

  // Diagonal specular sky sheen on glass
  const sheen = albedo.ctx.createLinearGradient(x, y, x + w, y + h);
  sheen.addColorStop(0, 'rgba(190,225,245,0.14)');
  sheen.addColorStop(0.5, 'rgba(190,225,245,0.02)');
  sheen.addColorStop(1, 'rgba(255,255,255,0.08)');
  albedo.ctx.fillStyle = sheen;
  albedo.ctx.fillRect(x, y, w, h);

  // Glass PBR: smooth & moderately reflective
  rough.ctx.fillStyle = 'rgb(22,22,22)';
  rough.ctx.fillRect(x, y, w, h);
  metal.ctx.fillStyle = style === 'tower' ? 'rgb(72,72,72)' : 'rgb(38,38,38)';
  metal.ctx.fillRect(x, y, w, h);
  fillHeightRect(height, x, y, w, h, 0.25);
}

/**
 * 1. Modern glass curtain-wall tower.
 */
function buildGlassTower() {
  const buf = createPBRBuffers();
  const rng = mulberry32(101);
  const cols = 4;
  const rows = 4;
  const cellW = SIZE / cols;
  const cellH = SIZE / rows;

  // Base dark anodized aluminum frame
  buf.albedo.ctx.fillStyle = '#252c34';
  buf.albedo.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.rough.ctx.fillStyle = 'rgb(88,88,88)';
  buf.rough.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.metal.ctx.fillStyle = 'rgb(215,215,215)';
  buf.metal.ctx.fillRect(0, 0, SIZE, SIZE);
  fillHeightRect(buf.height, 0, 0, SIZE, SIZE, 0.85);

  for (let r = 0; r < rows; r++) {
    const cy = r * cellH;
    // Spandrel band at bottom of each floor
    const spandrelH = 26;
    const spGrad = buf.albedo.ctx.createLinearGradient(0, cy + cellH - spandrelH, 0, cy + cellH);
    spGrad.addColorStop(0, '#303b46');
    spGrad.addColorStop(1, '#1e252c');
    buf.albedo.ctx.fillStyle = spGrad;
    buf.albedo.ctx.fillRect(0, cy + cellH - spandrelH, SIZE, spandrelH);
    buf.rough.ctx.fillStyle = 'rgb(65,65,65)';
    buf.rough.ctx.fillRect(0, cy + cellH - spandrelH, SIZE, spandrelH);
    buf.metal.ctx.fillStyle = 'rgb(180,180,180)';
    buf.metal.ctx.fillRect(0, cy + cellH - spandrelH, SIZE, spandrelH);
    fillHeightRect(buf.height, 0, cy + cellH - spandrelH, SIZE, spandrelH, 0.68);

    for (let c = 0; c < cols; c++) {
      const cx = c * cellW;
      const pad = 6;
      const winW = cellW - pad * 2;
      const winH = cellH - spandrelH - pad * 2;
      drawWindowInterior(buf, cx + pad, cy + pad, winW, winH, rng, 'tower');

      // Thin secondary horizontal transom mullion
      const transY = cy + pad + Math.floor(winH * 0.28);
      buf.albedo.ctx.fillStyle = '#2b333c';
      buf.albedo.ctx.fillRect(cx + pad, transY, winW, 4);
      buf.emissive.ctx.fillStyle = '#000000';
      buf.emissive.ctx.fillRect(cx + pad, transY, winW, 4);
      buf.rough.ctx.fillStyle = 'rgb(85,85,85)';
      buf.rough.ctx.fillRect(cx + pad, transY, winW, 4);
      buf.metal.ctx.fillStyle = 'rgb(210,210,210)';
      buf.metal.ctx.fillRect(cx + pad, transY, winW, 4);
      fillHeightRect(buf.height, cx + pad, transY, winW, 4, 0.8);
    }
  }

  const mat = finalizeMaterial(buf, { normalScale: 1.15, emissiveIntensity: 0.9 });
  return applyInteriorMappingShader(mat, { cols: 4.0, rows: 4.0, depth: 1.65 });
}

/**
 * 2. Historic urban brick facade with mortar joints, stone sills/lintels, and sash windows.
 */
function buildHistoricBrick() {
  const buf = createPBRBuffers();
  const rng = mulberry32(202);

  // Mortar base
  buf.albedo.ctx.fillStyle = '#b9afa1';
  buf.albedo.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.rough.ctx.fillStyle = 'rgb(235,235,235)';
  buf.rough.ctx.fillRect(0, 0, SIZE, SIZE);
  fillHeightRect(buf.height, 0, 0, SIZE, SIZE, 0.35);

  // Running-bond brick courses
  const brickH = 12;
  const brickW = 32;
  const mortar = 2;
  const courses = Math.ceil(SIZE / brickH);
  for (let row = 0; row < courses; row++) {
    const y = row * brickH;
    const offset = (row % 2) * (brickW * 0.5);
    for (let x = -brickW; x < SIZE + brickW; x += brickW) {
      const bx = x + offset + mortar * 0.5;
      const by = y + mortar * 0.5;
      const bw = brickW - mortar;
      const bh = brickH - mortar;

      const tone = rng();
      const r = Math.floor(132 + tone * 44);
      const g = Math.floor(58 + tone * 26);
      const b = Math.floor(42 + tone * 18);
      buf.albedo.ctx.fillStyle = `rgb(${r},${g},${b})`;
      buf.albedo.ctx.fillRect(bx, by, bw, bh);

      const roughVal = Math.floor(195 + rng() * 40);
      buf.rough.ctx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
      buf.rough.ctx.fillRect(bx, by, bw, bh);
      fillHeightRect(buf.height, bx, by, bw, bh, 0.62 + rng() * 0.1);
    }
  }

  // Subtle grime/weathering pass
  for (let y = 0; y < SIZE; y += 2) {
    for (let x = 0; x < SIZE; x += 2) {
      const n = tileFbm2D(x / SIZE, y / SIZE, 6, 3, 211);
      if (n < 0.45) {
        buf.albedo.ctx.fillStyle = `rgba(35,28,24,${((0.45 - n) * 0.35).toFixed(2)})`;
        buf.albedo.ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  // 2x4 arched/linteled sash windows
  const cols = 4;
  const rows = 2;
  const cellW = SIZE / cols;
  const cellH = SIZE / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 26;
      const wy = r * cellH + 44;
      const ww = cellW - 52;
      const wh = cellH - 96;

      // Stone lintel & sill
      buf.albedo.ctx.fillStyle = '#cfc5b4';
      buf.albedo.ctx.fillRect(wx - 6, wy - 16, ww + 12, 14);
      buf.albedo.ctx.fillRect(wx - 6, wy + wh + 2, ww + 12, 12);
      fillHeightRect(buf.height, wx - 6, wy - 16, ww + 12, 14, 0.88);
      fillHeightRect(buf.height, wx - 6, wy + wh + 2, ww + 12, 12, 0.9);

      // Dark painted wood outer frame
      buf.albedo.ctx.fillStyle = '#24292d';
      buf.albedo.ctx.fillRect(wx, wy, ww, wh);
      fillHeightRect(buf.height, wx, wy, ww, wh, 0.55);

      drawWindowInterior(buf, wx + 6, wy + 6, ww - 12, wh - 12, rng, 'brick');

      // Sash meeting rail & vertical muntin
      const midY = wy + Math.floor(wh * 0.5);
      const midX = wx + Math.floor(ww * 0.5);
      buf.albedo.ctx.fillStyle = '#2d3338';
      buf.albedo.ctx.fillRect(wx + 6, midY - 2, ww - 12, 5);
      buf.albedo.ctx.fillRect(midX - 1, wy + 6, 3, wh - 12);
      buf.emissive.ctx.fillStyle = '#000000';
      buf.emissive.ctx.fillRect(wx + 6, midY - 2, ww - 12, 5);
      buf.emissive.ctx.fillRect(midX - 1, wy + 6, 3, wh - 12);
      fillHeightRect(buf.height, wx + 6, midY - 2, ww - 12, 5, 0.65);
    }
  }

  return finalizeMaterial(buf, { normalScale: 1.6, emissiveIntensity: 0.85 });
}

/**
 * 3. Precast concrete office building with panel seams, tie-holes, and punched ribbon windows.
 */
function buildConcreteOffice() {
  const buf = createPBRBuffers();
  const rng = mulberry32(303);

  // Precast concrete base with subtle aggregate noise
  const img = buf.albedo.ctx.createImageData(SIZE, SIZE);
  const rImg = buf.rough.ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n = tileFbm2D(x / SIZE, y / SIZE, 16, 4, 309);
      const speck = (rng() - 0.5) * 14;
      const v = Math.max(120, Math.min(205, 162 + (n - 0.5) * 34 + speck));
      const idx = (y * SIZE + x) * 4;
      img.data[idx] = v;
      img.data[idx + 1] = v - 2;
      img.data[idx + 2] = v - 6;
      img.data[idx + 3] = 255;

      const rv = Math.floor(175 + n * 55);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;

      buf.height[y * SIZE + x] = 0.7 + (n - 0.5) * 0.08;
    }
  }
  buf.albedo.ctx.putImageData(img, 0, 0);
  buf.rough.ctx.putImageData(rImg, 0, 0);

  // Panel seam grid (4x4)
  const cols = 4;
  const rows = 4;
  const cellW = SIZE / cols;
  const cellH = SIZE / rows;

  for (let r = 0; r < rows; r++) {
    const y = r * cellH;
    buf.albedo.ctx.fillStyle = '#5c5e60';
    buf.albedo.ctx.fillRect(0, y, SIZE, 3);
    fillHeightRect(buf.height, 0, y, SIZE, 3, 0.35);

    for (let c = 0; c < cols; c++) {
      const x = c * cellW;
      buf.albedo.ctx.fillStyle = '#5c5e60';
      buf.albedo.ctx.fillRect(x, 0, 3, SIZE);
      fillHeightRect(buf.height, x, 0, 3, SIZE, 0.35);

      // Deep punched window reveal
      const wx = x + 14;
      const wy = y + 26;
      const ww = cellW - 28;
      const wh = cellH - 54;

      // Shadowed concrete reveal
      buf.albedo.ctx.fillStyle = '#484b4e';
      buf.albedo.ctx.fillRect(wx - 4, wy - 5, ww + 8, wh + 10);
      fillHeightRect(buf.height, wx - 4, wy - 5, ww + 8, wh + 10, 0.42);

      // Aluminum frame
      buf.albedo.ctx.fillStyle = '#7b8289';
      buf.albedo.ctx.fillRect(wx, wy, ww, wh);
      buf.metal.ctx.fillStyle = 'rgb(190,190,190)';
      buf.metal.ctx.fillRect(wx, wy, ww, wh);
      buf.rough.ctx.fillStyle = 'rgb(90,90,90)';
      buf.rough.ctx.fillRect(wx, wy, ww, wh);

      drawWindowInterior(buf, wx + 4, wy + 4, ww - 8, wh - 8, rng, 'office');

      // Form-tie dimples on concrete spandrel
      buf.albedo.ctx.fillStyle = '#5b5d5f';
      buf.albedo.ctx.fillRect(x + 22, y + 12, 4, 4);
      buf.albedo.ctx.fillRect(x + cellW - 26, y + 12, 4, 4);
      fillHeightRect(buf.height, x + 22, y + 12, 4, 4, 0.4);
      fillHeightRect(buf.height, x + cellW - 26, y + 12, 4, 4, 0.4);
    }
  }

  return finalizeMaterial(buf, { normalScale: 1.3, emissiveIntensity: 0.85 });
}

/**
 * 4. Grand civic limestone facade with ashlar blocks, pilasters, and tall corniced windows.
 */
function buildLimestoneCivic() {
  const buf = createPBRBuffers();
  const rng = mulberry32(404);

  // Warm cream-buff ashlar limestone blocks
  const blockH = 32;
  const blockW = 64;
  for (let y = 0; y < SIZE; y += blockH) {
    const offset = ((y / blockH) % 2) * (blockW * 0.5);
    for (let x = -blockW; x < SIZE + blockW; x += blockW) {
      const bx = x + offset;
      const tone = (rng() - 0.5) * 16;
      const r = Math.floor(214 + tone);
      const g = Math.floor(204 + tone);
      const b = Math.floor(184 + tone);
      buf.albedo.ctx.fillStyle = `rgb(${r},${g},${b})`;
      buf.albedo.ctx.fillRect(bx + 1, y + 1, blockW - 2, blockH - 2);

      // Mortar seam
      buf.albedo.ctx.fillStyle = '#9e9585';
      buf.albedo.ctx.fillRect(bx, y, blockW, 2);
      buf.albedo.ctx.fillRect(bx, y, 2, blockH);

      fillHeightRect(buf.height, bx + 2, y + 2, blockW - 3, blockH - 3, 0.72 + (rng() - 0.5) * 0.04);
      fillHeightRect(buf.height, bx, y, blockW, 2, 0.45);
      fillHeightRect(buf.height, bx, y, 2, blockH, 0.45);

      const rv = Math.floor(188 + rng() * 30);
      buf.rough.ctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      buf.rough.ctx.fillRect(bx, y, blockW, blockH);
    }
  }

  // Classical pilasters & cornice bands
  buf.albedo.ctx.fillStyle = '#ded5c4';
  buf.albedo.ctx.fillRect(0, 0, SIZE, 18);
  buf.albedo.ctx.fillRect(0, SIZE * 0.5 - 8, SIZE, 16);
  fillHeightRect(buf.height, 0, 0, SIZE, 18, 0.92);
  fillHeightRect(buf.height, 0, SIZE * 0.5 - 8, SIZE, 16, 0.9);

  // Tall bronze-framed civic windows (3 cols x 2 rows)
  const cols = 3;
  const rows = 2;
  const cellW = SIZE / cols;
  const cellH = SIZE / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 34;
      const wy = r * cellH + 34;
      const ww = cellW - 68;
      const wh = cellH - 68;

      // Stone surround
      buf.albedo.ctx.fillStyle = '#e5dccb';
      buf.albedo.ctx.fillRect(wx - 8, wy - 10, ww + 16, 10);
      buf.albedo.ctx.fillRect(wx - 6, wy + wh, ww + 12, 10);
      fillHeightRect(buf.height, wx - 8, wy - 10, ww + 16, 10, 0.9);
      fillHeightRect(buf.height, wx - 6, wy + wh, ww + 12, 10, 0.9);

      // Bronze frame
      buf.albedo.ctx.fillStyle = '#3a3126';
      buf.albedo.ctx.fillRect(wx, wy, ww, wh);
      buf.metal.ctx.fillStyle = 'rgb(145,125,95)';
      buf.metal.ctx.fillRect(wx, wy, ww, wh);

      drawWindowInterior(buf, wx + 5, wy + 5, ww - 10, wh - 10, rng, 'civic');

      // Decorative bronze muntins
      const midX = wx + Math.floor(ww * 0.5);
      buf.albedo.ctx.fillStyle = '#3a3126';
      buf.albedo.ctx.fillRect(midX - 2, wy + 5, 4, wh - 10);
      buf.albedo.ctx.fillRect(wx + 5, wy + Math.floor(wh * 0.35), ww - 10, 3);
      buf.emissive.ctx.fillStyle = '#000000';
      buf.emissive.ctx.fillRect(midX - 2, wy + 5, 4, wh - 10);
      buf.emissive.ctx.fillRect(wx + 5, wy + Math.floor(wh * 0.35), ww - 10, 3);
    }
  }

  return finalizeMaterial(buf, { normalScale: 1.6, emissiveIntensity: 0.85 });
}

/**
 * 5. Refined urban ground-floor retail & lobby storefront (dark granite, bronze framing, recessed display glass).
 */
function buildRetailStorefront() {
  const buf = createPBRBuffers();
  const rng = mulberry32(505);

  // Architectural dark granite fascia & cornice band (top 20%)
  const signH = Math.floor(SIZE * 0.20);
  buf.albedo.ctx.fillStyle = '#2d3136';
  buf.albedo.ctx.fillRect(0, 0, SIZE, signH);
  buf.rough.ctx.fillStyle = 'rgb(155,155,155)';
  buf.rough.ctx.fillRect(0, 0, SIZE, signH);
  buf.metal.ctx.fillStyle = 'rgb(75,78,82)';
  buf.metal.ctx.fillRect(0, 0, SIZE, signH);
  fillHeightRect(buf.height, 0, 0, SIZE, signH, 0.78);

  // Subtle architectural stone reveal line + understated dark metal canopy overhang (y: signH to signH + 28)
  const canopyY = signH;
  const canopyH = 26;
  const canGrad = buf.albedo.ctx.createLinearGradient(0, canopyY, 0, canopyY + canopyH);
  canGrad.addColorStop(0, '#3a3f45');
  canGrad.addColorStop(0.7, '#22262b');
  canGrad.addColorStop(1, '#14171a');
  buf.albedo.ctx.fillStyle = canGrad;
  buf.albedo.ctx.fillRect(0, canopyY, SIZE, canopyH);
  buf.rough.ctx.fillStyle = 'rgb(115,115,115)';
  buf.rough.ctx.fillRect(0, canopyY, SIZE, canopyH);
  buf.metal.ctx.fillStyle = 'rgb(175,175,180)';
  buf.metal.ctx.fillRect(0, canopyY, SIZE, canopyH);
  fillHeightRect(buf.height, 0, canopyY, SIZE, canopyH, 0.94);

  const dispY = canopyY + canopyH;
  const kickH = 54;
  const dispH = SIZE - dispY - kickH;

  // Polished stone pilasters & anodized bronze mullions
  buf.albedo.ctx.fillStyle = '#3c3935';
  buf.albedo.ctx.fillRect(0, dispY, SIZE, dispH);
  buf.rough.ctx.fillStyle = 'rgb(145,145,145)';
  buf.rough.ctx.fillRect(0, dispY, SIZE, dispH);
  buf.metal.ctx.fillStyle = 'rgb(95,88,78)';
  buf.metal.ctx.fillRect(0, dispY, SIZE, dispH);
  fillHeightRect(buf.height, 0, dispY, SIZE, dispH, 0.78);

  // 3 tall architectural plate-glass storefront bays + transom bar
  const bays = 3;
  const bayW = SIZE / bays;
  for (let i = 0; i < bays; i++) {
    const wx = i * bayW + 18;
    const ww = bayW - 36;
    const wy = dispY + 12;
    const wh = dispH - 18;
    drawWindowInterior(buf, wx, wy, ww, wh, rng, 'office');

    // Fine bronze mullion & transom bar
    buf.albedo.ctx.fillStyle = '#252320';
    buf.albedo.ctx.fillRect(wx, wy + Math.floor(wh * 0.24), ww, 5);
    buf.albedo.ctx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
    buf.emissive.ctx.fillStyle = '#000000';
    buf.emissive.ctx.fillRect(wx, wy + Math.floor(wh * 0.24), ww, 5);
    buf.emissive.ctx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
  }

  // Soft canopy cast shadow across top of storefront glass
  const shGrad = buf.albedo.ctx.createLinearGradient(0, dispY, 0, dispY + 42);
  shGrad.addColorStop(0, 'rgba(0,0,0,0.52)');
  shGrad.addColorStop(1, 'rgba(0,0,0,0)');
  buf.albedo.ctx.fillStyle = shGrad;
  buf.albedo.ctx.fillRect(0, dispY, SIZE, 42);

  // Dark granite base plinth
  const kickY = SIZE - kickH;
  buf.albedo.ctx.fillStyle = '#383633';
  buf.albedo.ctx.fillRect(0, kickY, SIZE, kickH);
  buf.rough.ctx.fillStyle = 'rgb(155,155,155)';
  buf.rough.ctx.fillRect(0, kickY, SIZE, kickH);
  buf.metal.ctx.fillStyle = 'rgb(45,45,48)';
  buf.metal.ctx.fillRect(0, kickY, SIZE, kickH);
  fillHeightRect(buf.height, 0, kickY, SIZE, kickH, 0.74);

  const mat = finalizeMaterial(buf, { normalScale: 1.25, emissiveIntensity: 0.65 });
  return applyInteriorMappingShader(mat, { cols: 3.0, rows: 1.2, depth: 2.2 });
}

/**
 * 6. Smoked-bronze architectural curtain-wall tower (classic Denver high-rise aesthetic).
 */
function buildBronzeTower() {
  const buf = createPBRBuffers();
  const rng = mulberry32(606);
  const cols = 4, rows = 4;
  const cellW = SIZE / cols, cellH = SIZE / rows;

  buf.albedo.ctx.fillStyle = '#352d26';
  buf.albedo.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.rough.ctx.fillStyle = 'rgb(95,95,95)';
  buf.rough.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.metal.ctx.fillStyle = 'rgb(185,165,140)';
  buf.metal.ctx.fillRect(0, 0, SIZE, SIZE);
  fillHeightRect(buf.height, 0, 0, SIZE, SIZE, 0.8);

  for (let r = 0; r < rows; r++) {
    const sy = r * cellH;
    // Warm brushed-bronze spandrel band
    buf.albedo.ctx.fillStyle = '#473c32';
    buf.albedo.ctx.fillRect(0, sy, SIZE, 28);
    fillHeightRect(buf.height, 0, sy, SIZE, 28, 0.88);
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 7, wy = sy + 30;
      const ww = cellW - 14, wh = cellH - 36;
      drawWindowInterior(buf, wx, wy, ww, wh, rng, 'tower');
      // Subtle smoked-bronze glass tint
      buf.albedo.ctx.fillStyle = 'rgba(72, 54, 38, 0.28)';
      buf.albedo.ctx.fillRect(wx, wy, ww, wh);
    }
  }
  const mat = finalizeMaterial(buf, { normalScale: 1.25, emissiveIntensity: 1.0 });
  return applyInteriorMappingShader(mat, { cols: 4.0, rows: 4.0, depth: 1.7 });
}

/**
 * 7. Sleek silver-steel & sky-blue curtain-wall tower.
 */
function buildSilverTower() {
  const buf = createPBRBuffers();
  const rng = mulberry32(707);
  const cols = 6, rows = 4;
  const cellW = SIZE / cols, cellH = SIZE / rows;

  buf.albedo.ctx.fillStyle = '#a6b0b8';
  buf.albedo.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.rough.ctx.fillStyle = 'rgb(75,75,75)';
  buf.rough.ctx.fillRect(0, 0, SIZE, SIZE);
  buf.metal.ctx.fillStyle = 'rgb(215,220,225)';
  buf.metal.ctx.fillRect(0, 0, SIZE, SIZE);
  fillHeightRect(buf.height, 0, 0, SIZE, SIZE, 0.84);

  for (let r = 0; r < rows; r++) {
    const sy = r * cellH;
    buf.albedo.ctx.fillStyle = '#8b98a4';
    buf.albedo.ctx.fillRect(0, sy, SIZE, 20);
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 5, wy = sy + 22;
      const ww = cellW - 10, wh = cellH - 27;
      drawWindowInterior(buf, wx, wy, ww, wh, rng, 'tower');
      buf.albedo.ctx.fillStyle = 'rgba(130, 175, 205, 0.26)';
      buf.albedo.ctx.fillRect(wx, wy, ww, wh);
    }
  }
  const mat = finalizeMaterial(buf, { normalScale: 1.15, emissiveIntensity: 1.0 });
  return applyInteriorMappingShader(mat, { cols: 6.0, rows: 4.0, depth: 1.8 });
}

export function createFacadeMaterials() {
  return {
    glassTower: buildGlassTower(),
    bronzeTower: buildBronzeTower(),
    silverTower: buildSilverTower(),
    historicBrick: buildHistoricBrick(),
    concreteOffice: buildConcreteOffice(),
    limestoneCivic: buildLimestoneCivic(),
    retailStorefront: buildRetailStorefront(),
  };
}
