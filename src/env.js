import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CSM } from 'three/addons/csm/CSM.js';

export class Environment {
  constructor(scene, renderer, camera, mobile = false) {
    this.scene = scene;
    this.renderer = renderer;
    this.hour = 15.2;
    this.timeScale = 1;
    this.raining = false;
    this.rainAmt = 0;

    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    scene.add(this.sky);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3.2; u.rayleigh.value = 1.35; u.mieCoefficient.value = 0.0035; u.mieDirectionalG.value = 0.82;

    this.hemi = new THREE.HemisphereLight(0xb8d4f8, 0x5c5346, 0.88);
    scene.add(this.hemi);

    // Local warm downtown streetlamp bounce light at night so character & wet pavement stay richly lit
    this.streetGlow = new THREE.PointLight(0xffcb88, 0, 55, 1.5);
    scene.add(this.streetGlow);

    // Cascaded Shadow Maps for crisp street-level shadows AND skyline shadows
    this.csm = new CSM({
      maxFar: mobile ? 380 : 680,
      cascades: mobile ? 2 : 3,
      mode: 'practical',
      parent: scene,
      shadowMapSize: mobile ? 1024 : 2048,
      lightDirection: new THREE.Vector3(-0.6, -0.7, -0.35).normalize(),
      lightIntensity: 2.35,
      camera,
      shadowBias: -0.00035,
    });
    this.csm.fade = true;
    for (const l of this.csm.lights) {
      l.shadow.normalBias = 0.45;
    }

    // Crisp Mile-High Colorado atmospheric haze (subtle, never milky whiteout)
    scene.fog = new THREE.FogExp2(0x9cbcd9, 0.00032);

    // Stars
    const sp = new Float32Array(1800 * 3);
    for (let i = 0; i < 1800; i++) {
      const v = new THREE.Vector3().randomDirection();
      v.y = Math.abs(v.y) + 0.05;
      v.normalize().multiplyScalar(9000);
      sp.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 14, sizeAttenuation: true, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    scene.add(this.stars);

    // Rain
    const N = mobile ? 4500 : 9000;
    this.rainBox = 70;
    const rp = new Float32Array(N * 6);
    this.rainSeeds = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.rainSeeds[i * 3] = Math.random() * this.rainBox;
      this.rainSeeds[i * 3 + 1] = Math.random() * 40;
      this.rainSeeds[i * 3 + 2] = Math.random() * this.rainBox;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0.45, depthWrite: false }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);
    this.rainFall = 0;

    this.sunDir = new THREE.Vector3();
    this.night = 0;
    this.audio = null;

    // Live Sky IBL via PMREMGenerator
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
    this.iblScene = new THREE.Scene();
    this.iblSky = new Sky();
    this.iblSky.scale.setScalar(1000);
    this.iblScene.add(this.iblSky);
    this.envRT = null;
    this.lastIblHour = -99;
    this.lastIblRain = -99;
  }

  setupMaterials(root) {
    const seen = new Set();
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (seen.has(m) || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) continue;
        seen.add(m);
        const prevCompile = m.onBeforeCompile;
        const hasCustom = prevCompile && prevCompile !== THREE.Material.prototype.onBeforeCompile;
        this.csm.setupMaterial(m);
        if (hasCustom) {
          const csmCompile = m.onBeforeCompile;
          const prevKey = m.customProgramCacheKey?.bind(m);
          m.onBeforeCompile = (shader, renderer) => {
            prevCompile.call(m, shader, renderer);
            csmCompile.call(m, shader, renderer);
          };
          m.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|csm|${m.uuid}`;
        }
      }
    });
  }

  setRain(on) {
    this.raining = on;
    this.ensureAudio();
  }

  ensureAudio() {
    if (this.audio) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.05 * w) / 1.05; d[i] = last * 3 + w * 0.15; }
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 2200;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filt).connect(gain).connect(ctx.destination);
      src.start();
      this.audio = { ctx, gain };
    } catch { this.audio = { gain: null }; }
  }

  update(dt, focus, opts = {}) {
    const { groundMats = [], facadeMats = [], lensMats = [] } = opts;
    this.hour = (this.hour + (dt * this.timeScale * 24) / (24 * 60)) % 24;
    this.rainAmt += ((this.raining ? 1 : 0) - this.rainAmt) * Math.min(1, dt * 0.6);
    const r = this.rainAmt;

    const t = ((this.hour - 6) / 12) * Math.PI;
    this.sunDir.set(Math.cos(t), Math.sin(t) * 0.82, Math.sin(Math.max(0, t)) * 0.45 + 0.22).normalize();
    const elev = this.sunDir.y;
    const day = THREE.MathUtils.smoothstep(elev, -0.1, 0.14);
    this.night = 1 - day;
    const golden = THREE.MathUtils.smoothstep(elev, -0.02, 0.08) * (1 - THREE.MathUtils.smoothstep(elev, 0.12, 0.35));

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.rayleigh.value = 1.35 + r * 1.8;
    u.turbidity.value = 3.2 + r * 12;
    u.mieCoefficient.value = 0.0035 + r * 0.015;

    this.csm.lightDirection.copy(this.sunDir).negate();
    const sunCol = new THREE.Color(0xfffaf2).lerp(new THREE.Color(0xff9448), golden);
    const sunInt = day * 2.55 * (1 - r * 0.7);
    for (const l of this.csm.lights) {
      l.color.copy(sunCol);
      l.intensity = sunInt;
      l.castShadow = day > 0.05;
    }
    this.csm.update();

    this.hemi.color.set(0xb8d4f8).lerp(new THREE.Color(0x2d3f60), this.night);
    this.hemi.groundColor.set(0x5a5042).lerp(new THREE.Color(0x232632), this.night);
    this.hemi.intensity = THREE.MathUtils.lerp(0.88, 0.68, this.night) * (1 - r * 0.14);

    this.streetGlow.position.set(focus.x, focus.y + 6.5, focus.z);
    this.streetGlow.intensity = this.night * (18 + r * 8);

    const fogDay = new THREE.Color(0x9cbcd9).lerp(new THREE.Color(0xdca984), golden * 0.55);
    const fogCol = fogDay.lerp(new THREE.Color(0x0b111c), this.night).lerp(new THREE.Color(this.night > 0.5 ? 0x161c24 : 0x7b8790), r * 0.72);
    this.scene.fog.color.copy(fogCol);
    this.scene.fog.density = 0.00028 + r * 0.0028 + this.night * 0.00035;
    this.renderer.setClearColor(fogCol);
    // Punchy filmic exposure so skies stay blue and sunlit materials never blow out
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.76, 0.66, r) * THREE.MathUtils.lerp(1, 0.82, this.night);

    if (Math.abs(this.hour - this.lastIblHour) > 0.1 || Math.abs(r - this.lastIblRain) > 0.08) {
      this.lastIblHour = this.hour;
      this.lastIblRain = r;
      const iu = this.iblSky.material.uniforms;
      iu.sunPosition.value.copy(this.sunDir);
      iu.rayleigh.value = u.rayleigh.value;
      iu.turbidity.value = u.turbidity.value;
      iu.mieCoefficient.value = u.mieCoefficient.value;
      iu.mieDirectionalG.value = u.mieDirectionalG.value;
      const nextRT = this.pmrem.fromScene(this.iblScene, 0.04);
      this.scene.environment = nextRT.texture;
      this.scene.environmentIntensity = THREE.MathUtils.lerp(0.82, 0.28, this.night) * (1 - r * 0.3);
      this.envRT?.dispose();
      this.envRT = nextRT;
    }

    this.stars.material.opacity = Math.max(0, this.night - 0.3) * (1 - r);
    this.stars.position.copy(focus);

    for (const fm of facadeMats) fm.emissiveIntensity = this.night * 2.1;
    for (const lm of lensMats) lm.emissiveIntensity = this.night * 4.2;
    for (const gm of groundMats) {
      if (gm.userData?.uRain) gm.userData.uRain.value = r;
      gm.roughness = 0.92 - r * 0.42;
    }

    this.rain.visible = r > 0.02;
    if (this.rain.visible) {
      this.rain.material.opacity = 0.45 * r;
      this.rainFall += dt * 14;
      const pos = this.rain.geometry.attributes.position.array;
      const B = this.rainBox, s = this.rainSeeds;
      const ox = focus.x - B / 2, oz = focus.z - B / 2;
      const count = Math.floor((s.length / 3) * r);
      for (let i = 0; i < s.length / 3; i++) {
        const k = i * 6;
        if (i >= count) { pos[k + 1] = pos[k + 4] = -1e4; continue; }
        const x = ox + ((((s[i * 3] - ox) % B) + B) % B);
        const z = oz + ((((s[i * 3 + 2] - oz) % B) + B) % B);
        const y = focus.y - 6 + ((((s[i * 3 + 1] - this.rainFall) % 40) + 40) % 40);
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
        pos[k + 3] = x + 0.04; pos[k + 4] = y + 0.7; pos[k + 5] = z + 0.02;
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
    if (this.audio?.gain) this.audio.gain.gain.value = r * 0.35;
  }

  clockString() {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    const ap = h < 12 ? 'AM' : 'PM';
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${ap}`;
  }
}
