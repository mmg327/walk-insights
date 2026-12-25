import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { N8AOPass } from 'n8ao';
import { HeightField, buildTerrainMesh, buildBuildings, buildInsightsProps, Collider } from './world.js';
import { buildTraffic } from './art/traffic.js';
import { Player } from './player.js';
import { Environment } from './env.js';
import { MiniMap } from './minimap.js';

const $ = (id) => document.getElementById(id);
const setLoad = (msg, f) => { $('load-msg').textContent = msg; $('load-bar').style.width = Math.round(f * 100) + '%'; };
const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function main() {
  setLoad('Downloading ARPA-I INSIGHTS city…', 0.08);
  const [data, hbuf, lidarRoofs] = await Promise.all([
    fetch('./data/world.json').then((r) => r.json()),
    fetch('./data/height.bin').then((r) => r.arrayBuffer()),
    fetch('./data/roofs.json').then((r) => (r.ok ? r.json() : [])).catch(() => []),
  ]);
  const hf = new HeightField(data.height, data.bounds, new Int16Array(hbuf));

  $('title').textContent = data.city || 'Walk INSIGHTS 3D';
  $('load-title').textContent = data.city || 'Walk INSIGHTS 3D';

  const qp = new URLSearchParams(location.search);
  const isMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 768;
  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const aspect = innerWidth / innerHeight;
  const camera = new THREE.PerspectiveCamera(aspect < 0.8 ? 75 : 58, aspect, 0.25, 18000);

  const composer = new EffectComposer(renderer);
  // Screen-space ambient occlusion (renders beauty pass internally -> no redundant RenderPass!)
  const n8ao = new N8AOPass(scene, camera, innerWidth, innerHeight);
  n8ao.configuration.aoRadius = 4.2;
  n8ao.configuration.distanceFalloff = 1.0;
  n8ao.configuration.intensity = 2.4;
  n8ao.configuration.aoSamples = isMobile ? 8 : 12;
  n8ao.configuration.denoiseSamples = isMobile ? 4 : 6;
  n8ao.configuration.halfRes = true;
  n8ao.configuration.gammaCorrection = false;
  composer.addPass(n8ao);

  // Tasteful bloom: threshold > 1.15 so sunlit ground/shoes NEVER glow, only night lights & neon
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.28, 0.4, 1.18));
  composer.addPass(new OutputPass());

  addEventListener('resize', () => {
    const a = innerWidth / innerHeight;
    camera.fov = a < 0.8 ? 75 : 58;
    camera.aspect = a;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight, false);
    composer.setSize(innerWidth, innerHeight);
    n8ao?.setSize(innerWidth, innerHeight);
  });

  const world = {
    bounds: data.bounds,
    ground: (x, z) => hf.at(x, z),
    collide: (x, z, r) => (world.collider ? world.collider.resolve(x, z, r) : [x, z]),
    walkable: (x, z) => {
      const b = data.bounds;
      return x >= b.minX + 5 && x <= b.maxX - 5 && z >= b.minZ + 5 && z <= b.maxZ - 5;
    },
  };

  setLoad('Loading 36cm aerial orthophoto ground…', 0.28);
  await tick();
  const terrain = await buildTerrainMesh(data, hf, renderer);
  scene.add(terrain.group);

  setLoad('Reconstructing LiDAR 3D roofs & PBR facades…', 0.55);
  await tick();
  const bld = buildBuildings(data, hf, terrain.contextTex, lidarRoofs);
  scene.add(bld.group);
  world.collider = new Collider(bld.colliders);

  setLoad('Placing LiDAR trees, lights, signals & traffic…', 0.78);
  await tick();
  const props = buildInsightsProps(data, hf);
  scene.add(props.group);
  const traffic = buildTraffic(data.roads, (x, z) => hf.at(x, z), isMobile ? 24 : 44);
  scene.add(traffic.group);

  setLoad('Configuring Cascaded Shadows & sky…', 0.92);
  await tick();
  const env = new Environment(scene, renderer, camera, isMobile);
  env.setupMaterials(scene);

  const player = new Player(scene, camera, canvas, world);
  // Spawn on the open sunlit Broadway & Civic Center promenade looking east-northeast at the State Capitol & skyline!
  player.teleport(112, 248, -1.35);

  if (qp.has('x') && qp.has('z')) {
    player.teleport(Number(qp.get('x')), Number(qp.get('z')), qp.has('yaw') ? Number(qp.get('yaw')) : -1.25);
  }
  if (qp.has('hour')) env.hour = Number(qp.get('hour')) || env.hour;
  if (qp.get('rain') === '1') env.setRain(true);
  if (qp.has('dist')) player.dist = Number(qp.get('dist')) || player.dist;

  const mini = new MiniMap(data, $('minimap'), $('bigmap-c'));
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');

  let toastT = 0;
  const toast = (html) => { $('toast').innerHTML = html; $('toast').classList.add('show'); toastT = 4; };
  toast(`${data.city}<small>Civic Center Park · USDOT ARPA-I INSIGHTS LiDAR + Aerial</small>`);
  const visited = new Set();
  const speeds = [1, 10, 60, 0];
  let speedIdx = 0;

  const toggleBigMap = () => {
    const bm = $('bigmap');
    bm.classList.toggle('hidden');
    if (!bm.classList.contains('hidden')) mini.drawBig(player.pos.x, player.pos.z);
  };
  const syncRainUI = () => {
    $('btn-rain').classList.toggle('active', env.raining);
    $('d-rain')?.classList.toggle('active', env.raining);
  };
  const syncViewUI = () => {
    $('btn-view').classList.toggle('active', player.firstPerson);
    $('d-view')?.classList.toggle('active', player.firstPerson);
  };
  const doRain = () => { env.setRain(!env.raining); syncRainUI(); toast(env.raining ? 'Rain on 🌧️' : 'Clear skies ☀️'); };
  const doView = () => { player.toggleView(); syncViewUI(); toast(player.firstPerson ? 'First-person view' : 'Third-person view'); };

  addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') doRain();
    if (e.code === 'KeyT') { speedIdx = (speedIdx + 1) % speeds.length; env.timeScale = speeds[speedIdx]; toast(env.timeScale ? `Time ×${env.timeScale}` : 'Time paused'); }
    if (e.code === 'BracketRight') env.hour = (env.hour + 1) % 24;
    if (e.code === 'BracketLeft') env.hour = (env.hour + 23) % 24;
    if (e.code === 'KeyH') $('help').classList.toggle('hidden');
    if (e.code === 'KeyM') toggleBigMap();
  });
  $('minimap').addEventListener('click', toggleBigMap);
  $('btn-map').addEventListener('click', toggleBigMap);
  $('d-map').addEventListener('click', toggleBigMap);
  $('btn-view').addEventListener('click', doView);
  $('d-view').addEventListener('click', doView);
  $('btn-rain').addEventListener('click', doRain);
  $('d-rain').addEventListener('click', doRain);
  $('btn-hour').addEventListener('click', () => { env.hour = (env.hour + 2) % 24; });
  $('d-hour').addEventListener('click', () => { env.hour = (env.hour + 2) % 24; });
  $('btn-jog').addEventListener('click', () => {
    player.jogToggle = !player.jogToggle;
    $('btn-jog').classList.toggle('active', player.jogToggle);
  });
  player.onFlyChange = (f) => {
    $('btn-fly').classList.toggle('active', f);
    $('d-fly')?.classList.toggle('active', f);
    $('fly-btns').classList.toggle('hidden', !f);
    toast(f ? 'Flight mode! 🕊️<small>Space/C or E/Q (▲/▼ on mobile) to climb &amp; dive</small>' : 'Back on foot');
  };
  $('d-fly').addEventListener('click', () => player.toggleFly());
  const JUMPS = {
    civic: () => { if (player.flying) player.toggleFly(); player.teleport(112, 248, -1.35); toast('Civic Center Park'); },
    capitol: () => { if (player.flying) player.toggleFly(); player.teleport(175, 251, -1.57); toast('Colorado State Capitol'); },
    downtown: () => { if (player.flying) player.toggleFly(); player.teleport(95, -80, 0.15); toast('Broadway & 16th St'); },
    museum: () => { if (player.flying) player.toggleFly(); player.teleport(-12, 465, 1.5); toast('Denver Art Museum'); },
    skyline: () => {
      if (!player.flying) player.toggleFly();
      player.teleport(-110, 330, -0.65);
      player.pos.y = world.ground(-110, 330) + 95;
      player.camera.position.set(-116, player.pos.y + 4, 338);
      toast('Skyline Flyover 🕊️');
    },
  };
  document.querySelectorAll('#quickbar [data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => JUMPS[btn.dataset.jump]?.());
  });
  if (qp.get('fly') === '1') {
    player.toggleFly();
    if (qp.has('alt')) {
      player.pos.y = world.ground(player.pos.x, player.pos.z) + Number(qp.get('alt'));
      player.camera.position.y = player.pos.y + 4;
    }
  }
  $('btn-fly').addEventListener('click', () => player.toggleFly());
  const holdBtn = (el, onChange) => {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); onChange(true); });
    el.addEventListener('pointerup', () => onChange(false));
    el.addEventListener('pointercancel', () => onChange(false));
    el.addEventListener('lostpointercapture', () => onChange(false));
  };
  holdBtn($('btn-up'), (v) => (player.flyUp = v));
  holdBtn($('btn-down'), (v) => (player.flyDown = v));

  const joy = $('joy'), knob = $('joy-knob');
  let joyId = null;
  const updateJoy = (t) => {
    const r = joy.getBoundingClientRect();
    const maxR = r.width * 0.42;
    let dx = t.clientX - (r.left + r.width / 2);
    let dy = t.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    player.joyX = dx / maxR;
    player.joyY = -dy / maxR;
  };
  const resetJoy = () => { joyId = null; knob.style.transform = ''; player.joyX = 0; player.joyY = 0; };
  joy.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (joyId === null) { const t = e.changedTouches[0]; joyId = t.identifier; updateJoy(t); }
  }, { passive: false });
  joy.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.touches) if (t.identifier === joyId) { updateJoy(t); break; }
  }, { passive: false });
  joy.addEventListener('touchend', (e) => { for (const t of e.changedTouches) if (t.identifier === joyId) resetJoy(); });
  joy.addEventListener('touchcancel', resetJoy);

  $('bigmap-c').addEventListener('click', (e) => {
    const [x, z] = mini.bigToWorld(e);
    if (world.walkable(x, z)) { player.teleport(x, z); $('bigmap').classList.add('hidden'); }
  });

  const clock = new THREE.Clock();
  let hudT = 0;
  function frame() {
    const dt = Math.min(clock.getDelta(), 0.1);
    player.update(dt);
    traffic.update(dt, env.night);
    env.update(dt, player.pos, {
      groundMats: terrain.groundMats,
      facadeMats: bld.facadeMats,
      lensMats: props.lensMats,
    });
    if (props.trees?.userData?.uTime) props.trees.userData.uTime.value = performance.now() * 0.001;
    for (const fm of bld.facadeMats) if (fm.userData?.uInteriorBoost) fm.userData.uInteriorBoost.value = 0.75 + env.night * 1.5;

    hudT -= dt;
    if (hudT <= 0) {
      hudT = 0.25;
      $('clock').textContent = env.clockString();
      $('weather').textContent = env.raining ? '🌧️ Rain' : env.night > 0.5 ? '🌙 Clear' : '☀️ Clear';
      const alt = Math.max(0, Math.round(player.pos.y - world.ground(player.pos.x, player.pos.z)));
      $('alt').textContent = player.flying ? `🕊️ ${alt}m` : '';
      let near = null, nd = Infinity;
      for (const l of data.landmarks || []) {
        const d = Math.hypot(player.pos.x - l.x, player.pos.z - l.z);
        if (d < 45 && d < nd) { nd = d; near = l; }
      }
      $('place').textContent = near ? '📍 ' + near.name : '';
      if (near && !visited.has(near.name)) {
        visited.add(near.name);
        toast(`${near.name}<small>${visited.size}/${data.landmarks.length} landmarks</small>`);
      }
    }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('show'); }
    mini.draw(player.pos.x, player.pos.z, player.firstPerson ? player.heading : player.yaw);
    composer.render();
    requestAnimationFrame(frame);
  }
  frame();
  window.__game = { player, env, data, hf, scene, camera, renderer };
}

main().catch((e) => {
  console.error(e);
  setLoad('Something went wrong: ' + e.message, 1);
});
