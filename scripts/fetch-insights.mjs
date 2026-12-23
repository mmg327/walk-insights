#!/usr/bin/env node
/**
 * USDOT ARPA-I INSIGHTS + OSM Data Pipeline for Walk Insights (3D City Explorer)
 *
 * Streams COPC LiDAR tiles from s3://arpa-i-insights (via HTTPS + Range requests)
 * for a 1.5 km x 1.5 km urban corridor in Downtown Denver (Civic Center / Capitol / 16th St),
 * combines with OSM Overpass vector footprints, and bakes:
 *   - public/data/height.bin  (Int16Array, 0.1m scale, 2m grid of ground LiDAR elevation)
 *   - public/data/world.json  (buildings with LiDAR roof heights & multi-tier profiles,
 *                              roads, sidewalks, crosswalks, areas, trees, lightPoles,
 *                              trafficSignals, powerLines, landmarks)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parquetReadObjects, asyncBufferFromUrl } from 'hyparquet';
import { Copc } from 'copc';
import * as LazPerfModule from 'laz-perf';
import proj4 from 'proj4';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'data');
const CACHE_DIR = path.join(__dirname, '.cache');

const S3_BASE = 'https://arpa-i-insights.s3.amazonaws.com/';
const FTUS_TO_M = 0.3048006096012192;

// EPSG:6430 - NAD83(2011) / Colorado North (ftUS)
const EPSG_6430 =
  '+proj=lcc +lat_0=39.3333333333333 +lon_0=-105.5 +lat_1=40.7833333333333 +lat_2=39.7166666666667 +x_0=914401.828803658 +y_0=304800.609601219 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs';

// Target 1.5 km x 1.5 km area: Downtown Denver (Civic Center / Capitol / 16th St Mall / Convention Center)
const ORIGIN = { lat: 39.7415, lon: -104.9885 };
const HALF_EXTENT = 750; // meters (+/- 750m = 1.5 km x 1.5 km)
const GRID_STEP = 2;     // meters per heightmap cell
const HEIGHT_SCALE = 0.1; // 0.1m per Int16 unit

const latRad = (ORIGIN.lat * Math.PI) / 180;
const M_PER_DEG = {
  lat: 111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad),
  lon: 111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad),
};

const BOUNDS = {
  minX: -HALF_EXTENT,
  maxX: HALF_EXTENT,
  minZ: -HALF_EXTENT,
  maxZ: HALF_EXTENT,
  minLon: ORIGIN.lon - HALF_EXTENT / M_PER_DEG.lon,
  maxLon: ORIGIN.lon + HALF_EXTENT / M_PER_DEG.lon,
  minLat: ORIGIN.lat - HALF_EXTENT / M_PER_DEG.lat,
  maxLat: ORIGIN.lat + HALF_EXTENT / M_PER_DEG.lat,
};

function lonLatToLocal(lon, lat) {
  return [
    (lon - ORIGIN.lon) * M_PER_DEG.lon,
    -(lat - ORIGIN.lat) * M_PER_DEG.lat,
  ];
}

function makeRangeGetter(url) {
  return async (begin, end) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { Range: `bytes=${begin}-${end - 1}` },
        });
        if (!res.ok && res.status !== 206) {
          throw new Error(`HTTP ${res.status} for ${url} (${begin}-${end})`);
        }
        return new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        if (attempt === 3) throw e;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let idx = 0;
  async function next() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
  return results;
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return Math.abs(a) * 0.5;
}

function polyCentroid(poly) {
  let sx = 0, sz = 0;
  for (const [x, z] of poly) {
    sx += x;
    sz += z;
  }
  return [sx / poly.length, sz / poly.length];
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor(p * (sortedArr.length - 1))));
  return sortedArr[idx];
}

// ============================================================================
// 1. Stream INSIGHTS GIS-Surface COPC LiDAR
// ============================================================================
async function streamGisSurfaceLidar(lazPerf) {
  console.log('1. Querying INSIGHTS gis-surface-labels-index.geoparquet...');
  const idxFile = await asyncBufferFromUrl({
    url: S3_BASE + 'labels/gis-surface/v1/index/gis-surface-labels-index.geoparquet',
  });
  const rows = await parquetReadObjects({
    file: idxFile,
    columns: ['id', 'sortie', 'bbox', 'https_path', 'pc:count'],
  });

  const tiles = rows.filter((r) => {
    if (r.sortie !== 'DRCOG') return false;
    const [x0, y0, x1, y1] = JSON.parse(r.bbox);
    return x1 >= BOUNDS.minLon && x0 <= BOUNDS.maxLon && y1 >= BOUNDS.minLat && y0 <= BOUNDS.maxLat;
  });

  console.log(`   Found ${tiles.length} GIS-Surface COPC tiles in Downtown Denver 1.5x1.5 km bbox.`);

  const W = Math.floor((BOUNDS.maxX - BOUNDS.minX) / GRID_STEP) + 1; // 751
  const H = Math.floor((BOUNDS.maxZ - BOUNDS.minZ) / GRID_STEP) + 1; // 751
  const N = W * H;

  // Per-cell ground elevation samples (capped) and non-ground heights
  const groundSamples = Array.from({ length: N }, () => []);
  const nonGroundMaxZ = new Float32Array(N).fill(-1e9);
  const nonGroundSamples = Array.from({ length: N }, () => []);
  const surfaceClassVotes = new Uint8Array(N); // 0=none, 1=other(2), 2=road(11), 3=sidewalk(64), 4=driveway(65)

  let totalStreamedPts = 0;
  let completed = 0;

  await runPool(tiles, 10, async (tile) => {
    const get = makeRangeGetter(tile.https_path);
    const copc = await Copc.create(get);
    const { nodes } = await Copc.loadHierarchyPage(get, copc.info.rootHierarchyPage);

    // Stream octree depth 0 and depth 1 nodes (~150k-250k pts/tile = ~10 pts/m2)
    const targetNodes = Object.entries(nodes)
      .filter(([key, node]) => node && (key.startsWith('0-') || key.startsWith('1-')))
      .map(([, node]) => node);

    for (const node of targetNodes) {
      const view = await Copc.loadPointDataView(get, copc, node, { lazPerf });
      const getX = view.getter('X');
      const getY = view.getter('Y');
      const getZ = view.getter('Z');
      const getCls = view.getter('Classification');

      const nPts = view.pointCount;
      totalStreamedPts += nPts;

      for (let i = 0; i < nPts; i++) {
        const xFt = getX(i);
        const yFt = getY(i);
        const zFt = getZ(i);
        const cls = getCls(i);

        const [lon, lat] = proj4(EPSG_6430, 'EPSG:4326', [xFt, yFt]);
        const [lx, lz] = lonLatToLocal(lon, lat);

        if (lx < BOUNDS.minX || lx > BOUNDS.maxX || lz < BOUNDS.minZ || lz > BOUNDS.maxZ) continue;

        const gx = Math.round((lx - BOUNDS.minX) / GRID_STEP);
        const gz = Math.round((lz - BOUNDS.minZ) / GRID_STEP);
        if (gx < 0 || gx >= W || gz < 0 || gz >= H) continue;
        const ci = gz * W + gx;
        const ym = zFt * FTUS_TO_M;

        if (cls === 2 || cls === 11 || cls === 64 || cls === 65) {
          if (groundSamples[ci].length < 24) groundSamples[ci].push(ym);
          const vote = cls === 11 ? 2 : cls === 64 ? 3 : cls === 65 ? 4 : 1;
          if (vote > surfaceClassVotes[ci]) surfaceClassVotes[ci] = vote;
        } else if (cls === 1) {
          if (ym > nonGroundMaxZ[ci]) nonGroundMaxZ[ci] = ym;
          if (nonGroundSamples[ci].length < 16) nonGroundSamples[ci].push(ym);
        }
      }
    }

    completed++;
    if (completed % 24 === 0 || completed === tiles.length) {
      console.log(`   Streamed ${completed}/${tiles.length} COPC tiles (${(totalStreamedPts / 1e6).toFixed(2)}M pts)...`);
    }
  });

  // Build ground heightmap (meters)
  const groundElev = new Float32Array(N);
  const hasGround = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const arr = groundSamples[i];
    if (arr.length > 0) {
      arr.sort((a, b) => a - b);
      groundElev[i] = percentile(arr, 0.35);
      hasGround[i] = 1;
    }
  }

  // Iterative neighbor fill for cells under buildings / missing ground
  let missing = 0;
  for (let i = 0; i < N; i++) if (!hasGround[i]) missing++;
  console.log(`   Ground cells populated: ${N - missing}/${N} (${((1 - missing / N) * 100).toFixed(1)}%). Interpolating ${missing} cells...`);

  const tmpElev = new Float32Array(N);
  const tmpHas = new Uint8Array(N);
  for (let pass = 0; pass < 40 && missing > 0; pass++) {
    tmpElev.set(groundElev);
    tmpHas.set(hasGround);
    let filledThisPass = 0;
    for (let z = 0; z < H; z++) {
      for (let x = 0; x < W; x++) {
        const i = z * W + x;
        if (hasGround[i]) continue;
        let sum = 0, cnt = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const nz = z + dz;
          if (nz < 0 || nz >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= W) continue;
            const ni = nz * W + nx;
            if (hasGround[ni]) {
              sum += groundElev[ni];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          tmpElev[i] = sum / cnt;
          tmpHas[i] = 1;
          filledThisPass++;
          missing--;
        }
      }
    }
    groundElev.set(tmpElev);
    hasGround.set(tmpHas);
    if (filledThisPass === 0) break;
  }

  // Convert to Int16Array (0.1m scale)
  const heightInt16 = new Int16Array(N);
  let minE = Infinity, maxE = -Infinity;
  for (let i = 0; i < N; i++) {
    const q = Math.round(groundElev[i] / HEIGHT_SCALE);
    heightInt16[i] = q;
    const m = q * HEIGHT_SCALE;
    if (m < minE) minE = m;
    if (m > maxE) maxE = m;
  }
  console.log(`   Elevation range: ${minE.toFixed(1)}m .. ${maxE.toFixed(1)}m (NAVD88)`);

  // Compute height-above-ground (CHM / DSM)
  const dsmRel = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (nonGroundMaxZ[i] > -1e8) {
      dsmRel[i] = Math.max(0, nonGroundMaxZ[i] - groundElev[i]);
    }
  }

  return {
    W,
    H,
    heightInt16,
    groundElev,
    dsmRel,
    nonGroundSamples,
    surfaceClassVotes,
    tileCount: tiles.length,
    totalStreamedPts,
  };
}

// ============================================================================
// 2. Stream INSIGHTS Manual-Semantic Tiles (Traffic Signals, Light Poles, Wires)
// ============================================================================
async function streamManualSemantic(lazPerf) {
  console.log('2. Querying INSIGHTS manual-semantic-labels-index.geoparquet...');
  const idxFile = await asyncBufferFromUrl({
    url: S3_BASE + 'labels/manual-semantic/v1/index/manual-semantic-labels-index.geoparquet',
  });
  const rows = await parquetReadObjects({
    file: idxFile,
    columns: [
      'id', 'sortie', 'bbox', 'https_path', 'proj:bbox',
      'norm:scale', 'norm:offset_x', 'norm:offset_y', 'norm:offset_z',
      'count:Infrastructure/Traffic Signal', 'count:Infrastructure/Light Pole', 'count:Infrastructure/Power Line',
    ],
  });

  const hits = rows.filter((r) => {
    if (r.sortie !== 'DRCOG') return false;
    const [x0, y0, x1, y1] = JSON.parse(r.bbox);
    return x1 >= BOUNDS.minLon && x0 <= BOUNDS.maxLon && y1 >= BOUNDS.minLat && y0 <= BOUNDS.maxLat;
  });

  console.log(`   Found ${hits.length} Manual-Semantic tile(s) in bbox: ${hits.map((h) => h.id).join(', ')}`);

  const signals = [];
  const poles = [];
  const wirePts = [];

  for (const tile of hits) {
    const get = makeRangeGetter(tile.https_path);
    const copc = await Copc.create(get);
    const { nodes } = await Copc.loadHierarchyPage(get, copc.info.rootHierarchyPage);

    // Manual-semantic tiles are normalized; denormalize using proj:bbox center & norm:scale
    // Actually: norm:offset_x/y/z in ftUS and norm:scale in ftUS!
    const ox = tile['norm:offset_x'];
    const oy = tile['norm:offset_y'];
    const oz = tile['norm:offset_z'];
    const sc = tile['norm:scale'];

    const sigPts = [];
    const polePts = [];

    const allNodes = Object.values(nodes).filter(Boolean);
    for (const node of allNodes) {
      const view = await Copc.loadPointDataView(get, copc, node, { lazPerf });
      const getX = view.getter('X');
      const getY = view.getter('Y');
      const getZ = view.getter('Z');
      const getCls = view.getter('Classification');

      for (let i = 0; i < view.pointCount; i++) {
        const cls = getCls(i);
        if (cls !== 64 && cls !== 65 && cls !== 14) continue;
        const xFt = getX(i) * sc + ox;
        const yFt = getY(i) * sc + oy;
        const zFt = getZ(i) * sc + oz;
        const [lon, lat] = proj4(EPSG_6430, 'EPSG:4326', [xFt, yFt]);
        const [lx, lz] = lonLatToLocal(lon, lat);
        const ym = zFt * FTUS_TO_M;

        if (cls === 64) sigPts.push([lx, lz, ym]);
        else if (cls === 65) polePts.push([lx, lz, ym]);
        else if (cls === 14) wirePts.push([lx, lz, ym]);
      }
    }

    // Spatial cluster points within 2.5m radius
    const cluster = (pts, radius = 2.5) => {
      const clusters = [];
      for (const [x, z, y] of pts) {
        let found = null;
        for (const c of clusters) {
          const dx = x - c.x, dz = z - c.z;
          if (dx * dx + dz * dz <= radius * radius) {
            found = c;
            break;
          }
        }
        if (found) {
          found.x = (found.x * found.n + x) / (found.n + 1);
          found.z = (found.z * found.n + z) / (found.n + 1);
          found.minY = Math.min(found.minY, y);
          found.maxY = Math.max(found.maxY, y);
          found.n++;
        } else {
          clusters.push({ x, z, minY: y, maxY: y, n: 1 });
        }
      }
      return clusters.filter((c) => c.n >= 5);
    };

    for (const c of cluster(sigPts, 3.0)) {
      signals.push({ x: +c.x.toFixed(2), z: +c.z.toFixed(2), y: +c.minY.toFixed(2), source: 'insights' });
    }
    for (const c of cluster(polePts, 2.0)) {
      poles.push({
        x: +c.x.toFixed(2),
        z: +c.z.toFixed(2),
        y: +c.minY.toFixed(2),
        height: +Math.max(4, Math.min(16, c.maxY - c.minY)).toFixed(2),
        source: 'insights',
      });
    }
  }

  console.log(`   Extracted from Manual-Semantic: ${signals.length} signals, ${poles.length} light poles, ${wirePts.length} wire pts`);
  return { signals, poles, wirePts };
}

// ============================================================================
// 3. Fetch OSM Overpass Data (Cached)
// ============================================================================
async function fetchOsmData() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheFile = path.join(CACHE_DIR, 'osm-denver.json');
  if (fs.existsSync(cacheFile)) {
    console.log('3. Using cached OSM Overpass data:', cacheFile);
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  }

  console.log('3. Querying OSM Overpass API for Downtown Denver...');
  const b = `${BOUNDS.minLat.toFixed(6)},${BOUNDS.minLon.toFixed(6)},${BOUNDS.maxLat.toFixed(6)},${BOUNDS.maxLon.toFixed(6)}`;
  const query = `[out:json][timeout:120];
(
  way["building"](${b});
  relation["building"](${b});
  way["highway"](${b});
  node["highway"="crossing"](${b});
  node["highway"="traffic_signals"](${b});
  node["highway"="street_lamp"](${b});
  node["natural"="tree"](${b});
  way["leisure"~"park|garden|playground"](${b});
  way["landuse"~"grass|recreation_ground|plaza"](${b});
  way["amenity"="parking"](${b});
  way["natural"="water"](${b});
  way["power"~"line|minor_line"](${b});
);
out body;
>;
out skel qt;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];

  let data = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = endpoints[attempt % endpoints.length];
    try {
      console.log(`   Overpass attempt ${attempt + 1} (${url})...`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': 'walk-insights/1.0',
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(125000),
      });
      const text = await res.text();
      if (res.ok && text.trim().startsWith('{')) {
        data = JSON.parse(text);
        break;
      }
      console.log(`   Overpass returned HTTP ${res.status} (${text.slice(0, 80).replace(/\s+/g, ' ')})`);
    } catch (e) {
      console.log(`   Overpass error: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
  }

  if (!data) throw new Error('All Overpass API attempts failed');
  fs.writeFileSync(cacheFile, JSON.stringify(data));
  console.log(`   Cached ${data.elements.length} OSM elements.`);
  return data;
}

// ============================================================================
// 4. Fuse LiDAR + OSM into World JSON
// ============================================================================
function sampleGround(lidar, x, z) {
  const gx = Math.min(lidar.W - 1, Math.max(0, Math.round((x - BOUNDS.minX) / GRID_STEP)));
  const gz = Math.min(lidar.H - 1, Math.max(0, Math.round((z - BOUNDS.minZ) / GRID_STEP)));
  return +lidar.groundElev[gz * lidar.W + gx].toFixed(2);
}

function buildWorld(lidar, manual, osm) {
  console.log('4. Fusing INSIGHTS LiDAR + OSM into world.json...');

  const nodes = new Map();
  const ways = new Map();
  const rels = [];

  for (const el of osm.elements) {
    if (el.type === 'node') nodes.set(el.id, el);
    else if (el.type === 'way') ways.set(el.id, el);
    else if (el.type === 'relation') rels.push(el);
  }

  const wayToLocal = (w) => {
    if (!w || !w.nodes) return [];
    const pts = [];
    for (const nid of w.nodes) {
      const n = nodes.get(nid);
      if (n) {
        const [x, z] = lonLatToLocal(n.lon, n.lat);
        pts.push([+x.toFixed(2), +z.toFixed(2)]);
      }
    }
    return pts;
  };

  // --- Buildings ---
  const buildingRaw = [];
  for (const w of ways.values()) {
    if (w.tags?.building) {
      const pts = wayToLocal(w);
      if (pts.length >= 4) {
        if (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
        if (pts.length >= 3) buildingRaw.push({ id: `w${w.id}`, tags: w.tags, polygon: pts });
      }
    }
  }
  for (const rel of rels) {
    if (rel.tags?.building && rel.members) {
      for (const m of rel.members) {
        if (m.type === 'way' && m.role === 'outer') {
          const w = ways.get(m.ref);
          const pts = wayToLocal(w);
          if (pts.length >= 4) {
            if (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
            if (pts.length >= 3) buildingRaw.push({ id: `r${rel.id}_${m.ref}`, tags: rel.tags, polygon: pts });
          }
        }
      }
    }
  }

  // Track which grid cells are inside any building
  const isBuildingCell = new Uint8Array(lidar.W * lidar.H);
  const buildings = [];

  for (const b of buildingRaw) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [px, pz] of b.polygon) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    if (maxX < BOUNDS.minX || minX > BOUNDS.maxX || maxZ < BOUNDS.minZ || minZ > BOUNDS.maxZ) continue;

    const area = polyArea(b.polygon);
    if (area < 12) continue;

    const [cx, cz] = polyCentroid(b.polygon);
    const groundY = sampleGround(lidar, cx, cz);

    // Sample LiDAR DSM heights inside footprint
    const gx0 = Math.max(0, Math.floor((minX - BOUNDS.minX) / GRID_STEP));
    const gx1 = Math.min(lidar.W - 1, Math.ceil((maxX - BOUNDS.minX) / GRID_STEP));
    const gz0 = Math.max(0, Math.floor((minZ - BOUNDS.minZ) / GRID_STEP));
    const gz1 = Math.min(lidar.H - 1, Math.ceil((maxZ - BOUNDS.minZ) / GRID_STEP));

    const cellHeights = [];
    for (let gz = gz0; gz <= gz1; gz++) {
      const wz = BOUNDS.minZ + gz * GRID_STEP;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = BOUNDS.minX + gx * GRID_STEP;
        if (pointInPoly(wx, wz, b.polygon)) {
          const ci = gz * lidar.W + gx;
          isBuildingCell[ci] = 1;
          if (lidar.dsmRel[ci] > 2.5) cellHeights.push(lidar.dsmRel[ci]);
        }
      }
    }

    cellHeights.sort((a, b) => a - b);
    const osmHeight = parseFloat(b.tags.height);
    const osmLevels = parseFloat(b.tags['building:levels']);
    let height = 0;

    if (cellHeights.length >= 3) {
      height = percentile(cellHeights, 0.9);
    } else if (!isNaN(osmHeight) && osmHeight > 0) {
      height = osmHeight;
    } else if (!isNaN(osmLevels) && osmLevels > 0) {
      height = osmLevels * 3.5;
    } else {
      height = 10;
    }
    height = +Math.max(3, Math.min(240, height)).toFixed(1);

    // Multi-tier roof profile detection from LiDAR DSM
    let tiers = undefined;
    if (cellHeights.length >= 12 && height > 14 && area > 200) {
      const hLow = percentile(cellHeights, 0.25);
      const hMid = percentile(cellHeights, 0.65);
      const hTop = percentile(cellHeights, 0.95);
      if (hTop - hLow > 5.0 && hLow >= 4.0) {
        tiers = [];
        tiers.push({ height: +hLow.toFixed(1), inset: 0 });
        if (hMid - hLow > 4.0 && hTop - hMid > 4.0) {
          tiers.push({ height: +hMid.toFixed(1), inset: 0.18 });
          tiers.push({ height: +hTop.toFixed(1), inset: 0.36 });
        } else {
          tiers.push({ height: +hTop.toFixed(1), inset: 0.25 });
        }
      }
    }

    const entry = {
      id: b.id,
      name: b.tags.name || undefined,
      type: b.tags.building !== 'yes' ? b.tags.building : undefined,
      polygon: b.polygon,
      height,
      groundY,
    };
    if (osmLevels > 0) entry.levels = osmLevels;
    if (tiers) entry.tiers = tiers;
    buildings.push(entry);
  }

  // --- Roads, Sidewalks, Crosswalks ---
  const ROAD_WIDTHS = {
    motorway: 14,
    trunk: 12,
    primary: 11,
    secondary: 9.5,
    tertiary: 8,
    residential: 6.5,
    unclassified: 6,
    service: 4.5,
    pedestrian: 5,
    footway: 2.2,
    cycleway: 2.4,
    path: 2,
    crosswalk: 3.2,
  };

  const roads = [];
  for (const w of ways.values()) {
    const hw = w.tags?.highway;
    if (!hw || !ROAD_WIDTHS[hw]) continue;
    const pts = wayToLocal(w);
    if (pts.length < 2) continue;
    const kind = hw === 'footway' && w.tags?.footway === 'crossing' ? 'crosswalk' : hw;
    roads.push({
      id: `w${w.id}`,
      name: w.tags.name || undefined,
      kind,
      width: ROAD_WIDTHS[kind] || 6,
      pts,
    });
  }

  // --- Areas (Parks, Plazas, Parking, Water) ---
  const areas = [];
  for (const w of ways.values()) {
    const t = w.tags || {};
    let kind = null;
    if (t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'playground' || t.landuse === 'grass' || t.landuse === 'recreation_ground') {
      kind = 'park';
    } else if (t.landuse === 'plaza' || t.place === 'square') {
      kind = 'plaza';
    } else if (t.amenity === 'parking') {
      kind = 'parking';
    } else if (t.natural === 'water') {
      kind = 'water';
    }
    if (!kind) continue;
    const pts = wayToLocal(w);
    if (pts.length >= 4) {
      if (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
      if (pts.length >= 3) areas.push({ id: `w${w.id}`, name: t.name || undefined, kind, polygon: pts });
    }
  }

  // --- Trees (OSM + LiDAR canopy enrichment & detection) ---
  const trees = [];
  const treeGrid = new Set();

  for (const n of nodes.values()) {
    if (n.tags?.natural !== 'tree') continue;
    const [x, z] = lonLatToLocal(n.lon, n.lat);
    if (x < BOUNDS.minX || x > BOUNDS.maxX || z < BOUNDS.minZ || z > BOUNDS.maxZ) continue;
    const gx = Math.min(lidar.W - 1, Math.max(0, Math.round((x - BOUNDS.minX) / GRID_STEP)));
    const gz = Math.min(lidar.H - 1, Math.max(0, Math.round((z - BOUNDS.minZ) / GRID_STEP)));
    const lidarH = lidar.dsmRel[gz * lidar.W + gx];
    const height = lidarH >= 3 && lidarH <= 28 ? +lidarH.toFixed(1) : 8.5;
    trees.push({
      x: +x.toFixed(2),
      z: +z.toFixed(2),
      y: sampleGround(lidar, x, z),
      height,
      radius: +(height * 0.35).toFixed(1),
      source: lidarH >= 3 ? 'osm+lidar' : 'osm',
    });
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        treeGrid.add(`${gx + dx},${gz + dz}`);
      }
    }
  }

  // Detect additional street/park trees from LiDAR non-ground canopy outside buildings & roads
  for (let gz = 2; gz < lidar.H - 2; gz += 3) {
    for (let gx = 2; gx < lidar.W - 2; gx += 3) {
      const ci = gz * lidar.W + gx;
      if (isBuildingCell[ci]) continue;
      if (lidar.surfaceClassVotes[ci] === 2) continue; // skip road surface
      if (treeGrid.has(`${gx},${gz}`)) continue;

      const h = lidar.dsmRel[ci];
      if (h < 3.5 || h > 24 || lidar.nonGroundSamples[ci].length < 4) continue;

      // Local peak check in 3x3
      let isPeak = true;
      for (let dz = -1; dz <= 1 && isPeak; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          if (lidar.dsmRel[(gz + dz) * lidar.W + (gx + dx)] > h) isPeak = false;
        }
      }
      if (!isPeak) continue;

      const wx = +(BOUNDS.minX + gx * GRID_STEP).toFixed(2);
      const wz = +(BOUNDS.minZ + gz * GRID_STEP).toFixed(2);
      trees.push({
        x: wx,
        z: wz,
        y: +lidar.groundElev[ci].toFixed(2),
        height: +h.toFixed(1),
        radius: +Math.min(6, Math.max(2, h * 0.32)).toFixed(1),
        source: 'lidar',
      });
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) treeGrid.add(`${gx + dx},${gz + dz}`);
      }
    }
  }

  // --- Light Poles & Traffic Signals (INSIGHTS Manual-Semantic + OSM) ---
  const lightPoles = [...manual.poles];
  const trafficSignals = [...manual.signals];

  for (const n of nodes.values()) {
    if (n.tags?.highway === 'street_lamp') {
      const [x, z] = lonLatToLocal(n.lon, n.lat);
      if (x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ) {
        lightPoles.push({ x: +x.toFixed(2), z: +z.toFixed(2), y: sampleGround(lidar, x, z), height: 8.5, source: 'osm' });
      }
    } else if (n.tags?.highway === 'traffic_signals') {
      const [x, z] = lonLatToLocal(n.lon, n.lat);
      if (x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ) {
        trafficSignals.push({ x: +x.toFixed(2), z: +z.toFixed(2), y: sampleGround(lidar, x, z), source: 'osm' });
      }
    }
  }

  // --- Power Lines ---
  const powerLines = [];
  for (const w of ways.values()) {
    if (w.tags?.power === 'line' || w.tags?.power === 'minor_line') {
      const pts = wayToLocal(w);
      if (pts.length >= 2) {
        powerLines.push({
          pts: pts.map(([x, z]) => [x, z, +(sampleGround(lidar, x, z) + 11).toFixed(2)]),
          source: 'osm',
        });
      }
    }
  }

  // --- Landmarks ---
  const landmarks = [];
  const seenLandmarks = new Set();
  for (const b of buildings) {
    if (!b.name) continue;
    if (
      /capitol|art museum|city and county|convention center|republic plaza|wells fargo|public library|civic center|cathedral|mint/i.test(
        b.name
      ) &&
      !seenLandmarks.has(b.name)
    ) {
      seenLandmarks.add(b.name);
      const [x, z] = polyCentroid(b.polygon);
      landmarks.push({
        name: b.name,
        kind: 'building',
        x: +x.toFixed(1),
        z: +z.toFixed(1),
        y: +(b.groundY + b.height).toFixed(1),
      });
    }
  }
  for (const a of areas) {
    if (a.name && /civic center|park|plaza/i.test(a.name) && !seenLandmarks.has(a.name)) {
      seenLandmarks.add(a.name);
      const [x, z] = polyCentroid(a.polygon);
      landmarks.push({
        name: a.name,
        kind: a.kind,
        x: +x.toFixed(1),
        z: +z.toFixed(1),
        y: sampleGround(lidar, x, z),
      });
    }
  }

  return {
    city: 'Denver, CO (Downtown / Civic Center)',
    origin: ORIGIN,
    mPerDeg: { lat: +M_PER_DEG.lat.toFixed(2), lon: +M_PER_DEG.lon.toFixed(2) },
    bounds: {
      minX: BOUNDS.minX,
      maxX: BOUNDS.maxX,
      minZ: BOUNDS.minZ,
      maxZ: BOUNDS.maxZ,
      minLon: +BOUNDS.minLon.toFixed(6),
      maxLon: +BOUNDS.maxLon.toFixed(6),
      minLat: +BOUNDS.minLat.toFixed(6),
      maxLat: +BOUNDS.maxLat.toFixed(6),
    },
    height: {
      w: lidar.W,
      h: lidar.H,
      grid: GRID_STEP,
      scale: HEIGHT_SCALE,
      baseElevation: 0,
    },
    buildings,
    roads,
    areas,
    trees,
    lightPoles,
    trafficSignals,
    powerLines,
    landmarks,
  };
}

// ============================================================================
// Main
// ============================================================================
async function main() {
  const t0 = Date.now();
  const lazPerf = await LazPerfModule.createLazPerf();

  const [lidar, manual, osm] = await Promise.all([
    streamGisSurfaceLidar(lazPerf),
    streamManualSemantic(lazPerf),
    fetchOsmData(),
  ]);

  const world = buildWorld(lidar, manual, osm);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const heightPath = path.join(OUT_DIR, 'height.bin');
  const worldPath = path.join(OUT_DIR, 'world.json');

  fs.writeFileSync(heightPath, Buffer.from(lidar.heightInt16.buffer));
  fs.writeFileSync(worldPath, JSON.stringify(world));

  const heightMB = (fs.statSync(heightPath).size / 1048576).toFixed(2);
  const worldMB = (fs.statSync(worldPath).size / 1048576).toFixed(2);

  console.log('\n=== BAKED OUTPUT SUMMARY ===');
  console.log(`City:            ${world.city}`);
  console.log(`Origin:          ${JSON.stringify(world.origin)}`);
  console.log(`Height grid:     ${world.height.w} x ${world.height.h} @ ${world.height.grid}m (${heightMB} MB)`);
  console.log(`World JSON:      ${worldMB} MB`);
  console.log(`Buildings:       ${world.buildings.length} (with multi-tier: ${world.buildings.filter((b) => b.tiers).length})`);
  console.log(`Roads/Paths:     ${world.roads.length}`);
  console.log(`Areas:           ${world.areas.length}`);
  console.log(`Trees:           ${world.trees.length}`);
  console.log(`Light Poles:     ${world.lightPoles.length}`);
  console.log(`Traffic Signals: ${world.trafficSignals.length}`);
  console.log(`Power Lines:     ${world.powerLines.length}`);
  console.log(`Landmarks:       ${world.landmarks.length}`);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
