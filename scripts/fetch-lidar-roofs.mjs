// Reconstructs true 3D LiDAR roof heightfields for Downtown Denver's major/landmark buildings
// directly from USDOT ARPA-I INSIGHTS 85 pts/m2 COPC tiles -> public/data/roofs.json
import fs from 'node:fs';
import path from 'node:path';
import { Copc } from 'copc';
import LazPerfModule from 'laz-perf';
import { parquetReadObjects } from 'hyparquet';
import proj4 from 'proj4';

const FT_US_TO_M = 1200 / 3937;
const EPSG_6430 =
  '+proj=lcc +lat_0=39.3333333333333 +lon_0=-105.5 +lat_1=40.7833333333333 +lat_2=39.7166666666667 +x_0=914401.8289 +y_0=304800.6096 +ellps=GRS80 +units=us-ft +no_defs +type=crs';
const toWgs84 = proj4(EPSG_6430, 'EPSG:4326');
const S3_BASE = 'https://arpa-i-insights.s3.amazonaws.com';
const GIS_INDEX_URL = `${S3_BASE}/labels/gis-surface/v1/index/gis-surface-labels-index.geoparquet`;

const world = JSON.parse(fs.readFileSync(path.resolve('public/data/world.json'), 'utf8'));
const { origin, mPerDeg } = world;
const lonLatToLocal = (lon, lat) => [(lon - origin.lon) * mPerDeg.lon, -(lat - origin.lat) * mPerDeg.lat];

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return Math.abs(a) / 2;
}

// Select top 45 notable/large buildings (including all landmarks + Civic Center + Downtown skyline)
const targets = world.buildings
  .map((b, idx) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of b.polygon) {
      if (x < x0) x0 = x; if (z < z0) z0 = z; if (x > x1) x1 = x; if (z > z1) z1 = z;
    }
    const area = polyArea(b.polygon);
    const iconic = b.name && /capitol|art museum|city and county|mcnichols|convention|republic|wells fargo|library|cathedral|mint|courthouse|civic/i.test(b.name);
    return { b, idx, x0, z0, x1, z1, area, score: (iconic ? 1e6 : 0) + area + (b.height || 0) * 80 };
  })
  .filter((t) => t.area > 350 || t.score >= 1e6)
  .sort((a, b) => b.score - a.score)
  .slice(0, 48);

console.log(`Selected ${targets.length} buildings for 3D LiDAR roof reconstruction.`);

// Build roof grids (2m step)
const STEP = 2;
for (const t of targets) {
  t.gw = Math.max(3, Math.ceil((t.x1 - t.x0) / STEP) + 1);
  t.gh = Math.max(3, Math.ceil((t.z1 - t.z0) / STEP) + 1);
  t.maxZ = new Float32Array(t.gw * t.gh).fill(-Infinity);
}

// Find intersecting COPC tiles from cached/remote index
const cacheIdx = path.resolve('scripts/.cache/gis-surface-index.parquet');
let indexBuf;
if (fs.existsSync(cacheIdx)) {
  indexBuf = fs.readFileSync(cacheIdx);
} else {
  const res = await fetch(GIS_INDEX_URL);
  indexBuf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(cacheIdx), { recursive: true });
  fs.writeFileSync(cacheIdx, indexBuf);
}
const ab = indexBuf.buffer.slice(indexBuf.byteOffset, indexBuf.byteOffset + indexBuf.byteLength);
const rows = await parquetReadObjects({
  file: { byteLength: ab.byteLength, slice: (s, e) => ab.slice(s, e) },
  columns: ['sortie', 'bbox', 'https_path'],
});

const tiles = [];
for (const r of rows) {
  if (r.sortie !== 'DRCOG' || !r.https_path || !r.bbox) continue;
  const [minLon, minLat, maxLon, maxLat] = typeof r.bbox === 'string' ? JSON.parse(r.bbox) : r.bbox;
  const [tx0, tz1] = lonLatToLocal(minLon, minLat);
  const [tx1, tz0] = lonLatToLocal(maxLon, maxLat);
  const hits = targets.filter((t) => !(t.x1 < tx0 || t.x0 > tx1 || t.z1 < tz0 || t.z0 > tz1));
  if (hits.length) {
    tiles.push({ url: r.https_path, hits });
  }
}
console.log(`Streaming ${tiles.length} COPC tiles overlapping target buildings...`);

const makeGetter = (url) => async (begin, end) => {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal: AbortSignal.timeout(25000) });
      if (!r.ok && r.status !== 206) throw new Error(`HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (a === 3) throw e;
      await new Promise((res) => setTimeout(res, 400 * (a + 1)));
    }
  }
};

const lazPerf = await LazPerfModule.createLazPerf();
let done = 0;
const CONCURRENCY = 8;
let idx = 0;
async function worker() {
  while (idx < tiles.length) {
    const tile = tiles[idx++];
    const getter = makeGetter(tile.url);
    try {
      const copc = await Copc.create(getter);
      const { nodes } = await Copc.loadHierarchyPage(getter, copc.info.rootHierarchyPage);
      for (const [key, node] of Object.entries(nodes)) {
        const depth = Number(key.split('-')[0]);
        if (depth > 2 || !node || node.pointCount <= 0) continue;
        const view = await Copc.loadPointDataView(getter, copc, node, { lazPerf });
        const getX = view.getter('X'), getY = view.getter('Y'), getZ = view.getter('Z');
        const step = depth === 2 ? 3 : 1;
        for (let i = 0; i < node.pointCount; i += step) {
          const [lon, lat] = toWgs84.forward([getX(i), getY(i)]);
          const [lx, lz] = lonLatToLocal(lon, lat);
          const elev = getZ(i) * FT_US_TO_M;
          for (const t of tile.hits) {
            if (lx < t.x0 || lx > t.x1 || lz < t.z0 || lz > t.z1) continue;
            const gi = Math.round((lx - t.x0) / STEP);
            const gj = Math.round((lz - t.z0) / STEP);
            if (gi >= 0 && gi < t.gw && gj >= 0 && gj < t.gh) {
              const k = gj * t.gw + gi;
              if (elev > t.maxZ[k] && elev < 1950) t.maxZ[k] = elev;
            }
          }
        }
      }
    } catch (e) {
      console.warn('Tile warn:', e.message);
    }
    done++;
    if (done % 10 === 0 || done === tiles.length) console.log(`  Processed ${done}/${tiles.length} tiles`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// Clean & serialize roof heightfields (height above ground, only cells inside polygon)
const hb = fs.readFileSync(path.resolve('public/data/height.bin'));
const hi16 = new Int16Array(hb.buffer, hb.byteOffset, hb.byteLength / 2);
const groundAt = (x, z) => {
  const i = Math.max(0, Math.min(world.height.w - 1, Math.round((x - world.bounds.minX) / world.height.grid)));
  const j = Math.max(0, Math.min(world.height.h - 1, Math.round((z - world.bounds.minZ) / world.height.grid)));
  return hi16[j * world.height.w + i] * world.height.scale;
};

const roofs = [];
for (const t of targets) {
  const { b, x0, z0, gw, gh, maxZ } = t;
  const gBase = b.groundY || groundAt((x0 + t.x1) / 2, (z0 + t.z1) / 2);
  const rel = new Float32Array(gw * gh).fill(-1);
  let validCnt = 0;
  for (let j = 0; j < gh; j++) {
    const z = z0 + j * STEP;
    for (let i = 0; i < gw; i++) {
      const x = x0 + i * STEP;
      if (!pointInPoly(x, z, b.polygon)) continue;
      const k = j * gw + i;
      if (maxZ[k] > gBase + 2.5) {
        rel[k] = Math.min(250, maxZ[k] - gBase);
        validCnt++;
      }
    }
  }
  if (validCnt < 6) continue;
  // Fill small holes inside polygon with neighbor average
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float32Array(rel);
    for (let j = 0; j < gh; j++)
      for (let i = 0; i < gw; i++) {
        const k = j * gw + i;
        if (rel[k] >= 0) continue;
        if (!pointInPoly(x0 + i * STEP, z0 + j * STEP, b.polygon)) continue;
        let s = 0, c = 0;
        for (const nk of [k - 1, k + 1, k - gw, k + gw]) if (nk >= 0 && nk < rel.length && rel[nk] >= 0) { s += rel[nk]; c++; }
        if (c > 0) next[k] = s / c;
      }
    rel.set(next);
  }
  // 1-pass median/despike so cranes or outlier hits don't create needles
  const smooth = new Float32Array(rel);
  for (let j = 1; j < gh - 1; j++)
    for (let i = 1; i < gw - 1; i++) {
      const k = j * gw + i;
      if (rel[k] < 0) continue;
      const vs = [];
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const v = rel[(j + dj) * gw + (i + di)];
          if (v >= 0) vs.push(v);
        }
      if (vs.length >= 3) {
        vs.sort((a, b) => a - b);
        smooth[k] = vs[vs.length >> 1];
      }
    }
  roofs.push({
    id: b.id,
    name: b.name || undefined,
    x0: +x0.toFixed(1),
    z0: +z0.toFixed(1),
    step: STEP,
    w: gw,
    h: gh,
    z: Array.from(smooth, (v) => (v < 0 ? -1 : Math.round(v * 10) / 10)),
  });
}

const outPath = path.resolve('public/data/roofs.json');
fs.writeFileSync(outPath, JSON.stringify(roofs));
console.log(`Wrote ${roofs.length} reconstructed 3D LiDAR roofs to ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)} KB)`);
