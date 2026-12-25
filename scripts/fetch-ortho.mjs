// Downloads 2x2 grid of 2048x2048 high-res aerial orthophotos (Esri World Imagery / DRCOG)
// aligned exactly to public/data/world.json bounds -> public/data/ortho/tile_{col}_{row}.jpg
import fs from 'node:fs';
import path from 'node:path';

const world = JSON.parse(fs.readFileSync(path.resolve('public/data/world.json'), 'utf8'));
const { minLon, maxLon, minLat, maxLat } = world.bounds;
const OUT = path.resolve('public/data/ortho');
fs.mkdirSync(OUT, { recursive: true });

const GRID = 2; // 2x2 = 4096x4096 (~0.36m/px over 1.5km x 1.5km)
const SIZE = 2048;
const BASE_URL = 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export';

const dLon = (maxLon - minLon) / GRID;
const dLat = (maxLat - minLat) / GRID;

async function fetchTile(params, outPath, label) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}?${params}`, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 10000) throw new Error(`Too small (${buf.length} bytes)`);
      fs.writeFileSync(outPath, buf);
      console.log(`  Wrote ${label} (${(buf.length / 1024).toFixed(0)} KB)`);
      return;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
}

const jobs = [];
for (let row = 0; row < GRID; row++) {
  for (let col = 0; col < GRID; col++) {
    const x0 = minLon + col * dLon;
    const x1 = x0 + dLon;
    const y1 = maxLat - row * dLat;
    const y0 = y1 - dLat;
    const params = new URLSearchParams({
      bbox: `${x0},${y0},${x1},${y1}`,
      bboxSR: '4326',
      imageSR: '4326',
      size: `${SIZE},${SIZE}`,
      format: 'jpg',
      f: 'image',
    });
    jobs.push(fetchTile(params, path.join(OUT, `tile_${col}_${row}.jpg`), `tile_${col}_${row}.jpg`));
  }
}

// Surrounding 6km x 6km context aerial for natural horizon
{
  const padLon = (maxLon - minLon) * 1.5;
  const padLat = (maxLat - minLat) * 1.5;
  const params = new URLSearchParams({
    bbox: `${minLon - padLon},${minLat - padLat},${maxLon + padLon},${maxLat + padLat}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: '2048,2048',
    format: 'jpg',
    f: 'image',
  });
  jobs.push(fetchTile(params, path.join(OUT, 'context.jpg'), 'context.jpg'));
}

await Promise.all(jobs);
console.log('All aerial orthophotos ready!');
