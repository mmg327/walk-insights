import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HeightField, buildTerrainMesh, buildBuildings, buildInsightsProps, Collider } from './world.js';
import { Player } from './player.js';
import { Environment } from './env.js';
import { MiniMap } from './minimap.js';

const $ = (id) => document.getElementById(id);
const setLoad = (msg, f) => { $('load-msg').textContent = msg; $('load-bar').style.width = Math.round(f * 100) + '%'; };
const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function main() {
  setLoad('Downloading ARPA-I INSIGHTS city…', 0.08);
  const [data, hbuf] = await Promise.all([
    fetch('./data/world.json').then((r) => r.json()),
    fetch('./data/height.bin').then((r) => r.arrayBuffer()),
  ]);
  const hf = new HeightField(data.height, data.bounds, new Int16Array(hbuf));

  $('title').textContent = data.city || 'Walk INSIGHTS 3D';
  $('load-title').textContent = data.city || 'Walk INSIGHTS 3D';

  const isMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 768;
  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const aspect = innerWidth / innerHeight;
  const camera = new THREE.PerspectiveCamera(aspect < 0.8 ? 75 : 60, aspect, 0.1, 25000);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.45, 0.92));
  composer.addPass(new OutputPass());

  addEventListener('resize', () => {
    const a = innerWidth / innerHeight;
    camera.fov = a < 0.8 ? 75 : 60;
    camera.aspect = a;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight, false);
    composer.setSize(innerWidth, innerHeight);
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

  setLoad('Building 3D streets & curbs…', 0.28);
  await tick();
  const terrain = buildTerrainMesh(data, hf);
  scene.add(terrain.group);

  setLoad('Raising PBR buildings & parallax interiors…', 0.55);
  await tick();
  const bld = buildBuildings(data, hf);
  scene.add(bld.group);
  world.collider = new Collider(bld.colliders);

  setLoad('Placing LiDAR trees, lights, signals & cars…', 0.78);
  await tick();
  const props = buildInsightsProps(data, hf);
  scene.add(props.group);

  setLoad('Configuring sky & atmosphere…', 0.92);
  await tick();
  const env = new Environment(scene, renderer, isMobile);
  const player = new Player(scene, camera, canvas, world);
  const start = data.landmarks?.[0] || { x: 0, z: 0 };
  player.teleport(start.x, start.z, 0.3);

  const qp = new URLSearchParams(location.search);
  if (qp.has('hour')) env.hour = Number(qp.get('hour')) || env.hour;
  if (qp.get('rain') === '1') env.setRain(true);
  if (qp.has('dist')) player.dist = Number(qp.get('dist')) || player.dist;
  if (qp.get('fly') === '1') player.toggleFly();

  const mini = new MiniMap(data, $('minimap'), $('bigmap-c'));
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');

  let toastT = 0;
  const toast = (html) => { $('toast').innerHTML = html; $('toast').classList.add('show'); toastT = 4; };
  toast(`${data.city}<small>Powered by USDOT ARPA-I INSIGHTS 85 pts/m² LiDAR</small>`);
  const visited = new Set();
  const speeds = [1, 10, 60, 0];
  let speedIdx = 0;

  const toggleBigMap = () => {
    const bm = $('bigmap');
    bm.classList.toggle('hidden');
    if (!bm.classList.contains('hidden')) mini.drawBig(player.pos.x, player.pos.z);
  };
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') { env.setRain(!env.raining); $('btn-rain').classList.toggle('active', env.raining); toast(env.raining ? 'Rain on 🌧️' : 'Clear skies ☀️'); }
    if (e.code === 'KeyT') { speedIdx = (speedIdx + 1) % speeds.length; env.timeScale = speeds[speedIdx]; toast(env.timeScale ? `Time ×${env.timeScale}` : 'Time paused'); }
    if (e.code === 'BracketRight') env.hour = (env.hour + 1) % 24;
    if (e.code === 'BracketLeft') env.hour = (env.hour + 23) % 24;
    if (e.code === 'KeyH') $('help').classList.toggle('hidden');
    if (e.code === 'KeyM') toggleBigMap();
  });
  $('minimap').addEventListener('click', toggleBigMap);
  $('btn-map').addEventListener('click', toggleBigMap);
  $('btn-view').addEventListener('click', () => {
    player.toggleView();
    $('btn-view').classList.toggle('active', player.firstPerson);
    toast(player.firstPerson ? 'First-person view' : 'Third-person view');
  });
  $('btn-rain').addEventListener('click', () => {
    env.setRain(!env.raining);
    $('btn-rain').classList.toggle('active', env.raining);
    toast(env.raining ? 'Rain on 🌧️' : 'Clear skies ☀️');
  });
  $('btn-hour').addEventListener('click', () => { env.hour = (env.hour + 2) % 24; });
  $('btn-jog').addEventListener('click', () => {
    player.jogToggle = !player.jogToggle;
    $('btn-jog').classList.toggle('active', player.jogToggle);
  });
  player.onFlyChange = (f) => {
    $('btn-fly').classList.toggle('active', f);
    $('fly-btns').classList.toggle('hidden', !f);
    toast(f ? 'Flight mode! 🕊️<small>Space/C (or ▲/▼) to climb &amp; dive</small>' : 'Back on foot');
  };
  $('btn-fly').addEventListener('click', () => player.toggleFly());
  const holdBtn = (el, onChange) => {
    el.addEventListener('touchstart', (e) => { e.preventDefault(); onChange(true); }, { passive: false });
    el.addEventListener('touchend', () => onChange(false));
    el.addEventListener('touchcancel', () => onChange(false));
    el.addEventListener('mousedown', () => onChange(true));
    addEventListener('mouseup', () => onChange(false));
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
    env.update(dt, player.pos, {
      groundMats: terrain.groundMats,
      facadeMats: bld.facadeMats,
      lensMats: props.lensMats,
    });
    if (props.trees?.userData?.uTime) props.trees.userData.uTime.value = performance.now() * 0.001;
    for (const fm of bld.facadeMats) if (fm.userData?.uInteriorBoost) fm.userData.uInteriorBoost.value = 0.7 + env.night * 1.4;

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
