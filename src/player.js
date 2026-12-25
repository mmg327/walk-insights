import * as THREE from 'three';
import { createCharacter } from './art/character.js';

export class Player {
  constructor(scene, camera, dom, world) {
    this.scene = scene; this.camera = camera; this.dom = dom; this.world = world;
    this.char = createCharacter();
    scene.add(this.char.g);
    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.bank = 0;
    this.yaw = 0; this.pitch = 0.26; this.dist = 5.6;
    this.firstPerson = false;
    this.flying = false;
    this.phase = 0; this.speed = 0;
    this.vel = new THREE.Vector3();
    this.keys = new Set();
    this.dragging = false;
    this.joyX = 0; this.joyY = 0; this.jogToggle = false;
    this.flyUp = false; this.flyDown = false;

    addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') this.toggleView();
      if (e.code === 'KeyF') this.toggleFly();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('mousedown', (e) => {
      if (this.firstPerson) { dom.requestPointerLock?.(); return; }
      this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY;
    });
    addEventListener('mouseup', () => (this.dragging = false));
    addEventListener('mousemove', (e) => {
      let dx = 0, dy = 0;
      if (document.pointerLockElement === dom) { dx = e.movementX; dy = e.movementY; }
      else if (this.dragging) { dx = e.clientX - this.lastX; dy = e.clientY - this.lastY; this.lastX = e.clientX; this.lastY = e.clientY; }
      else return;
      this.yaw -= dx * 0.004;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.004 * (this.firstPerson ? -1 : 1), this.firstPerson ? -1.3 : -0.25, 1.45);
    });
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.firstPerson) return;
      this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(e.deltaY * 0.001), 2.2, 160);
    }, { passive: false });

    let lookId = null, lx = 0, ly = 0, pinchD = 0;
    const findTouch = (list, id) => { for (const t of list) if (t.identifier === id) return t; return null; };
    dom.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (e.touches.length === 2) {
        pinchD = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        lookId = null;
      } else if (e.touches.length === 1 && lookId === null) {
        const t = e.changedTouches[0];
        lookId = t.identifier; lx = t.clientX; ly = t.clientY;
      }
    }, { passive: false });
    dom.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinchD > 0 && !this.firstPerson) {
          this.dist = THREE.MathUtils.clamp(this.dist * (pinchD / Math.max(1, d)), 2.2, 160);
        }
        pinchD = d;
        return;
      }
      const t = findTouch(e.touches, lookId);
      if (!t) return;
      this.yaw -= (t.clientX - lx) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (t.clientY - ly) * 0.0045 * (this.firstPerson ? -1 : 1), this.firstPerson ? -1.3 : -0.25, 1.45);
      lx = t.clientX; ly = t.clientY;
    }, { passive: false });
    const endLook = (e) => {
      if (e.touches.length < 2) pinchD = 0;
      if (lookId !== null && !findTouch(e.touches, lookId)) lookId = null;
    };
    dom.addEventListener('touchend', endLook);
    dom.addEventListener('touchcancel', endLook);
  }

  toggleView() {
    this.firstPerson = !this.firstPerson;
    this.char.g.visible = !this.firstPerson;
    if (this.firstPerson) { this.yaw = this.heading; this.pitch = 0; }
    else { this.pitch = 0.26; if (document.pointerLockElement) document.exitPointerLock(); }
  }

  toggleFly() {
    this.flying = !this.flying;
    if (this.flying && this.pos.y < this.world.ground(this.pos.x, this.pos.z) + 1.5) {
      this.vel.y = 10;
      this.pos.y += 1.5;
    } else if (!this.flying) {
      this.vel.set(0, 0, 0);
      this.bank = 0;
    }
    this.onFlyChange?.(this.flying);
    return this.flying;
  }

  teleport(x, z, heading) {
    this.pos.set(x, this.world.ground(x, z) + (this.flying ? 30 : 0), z);
    this.vel.set(0, 0, 0);
    this.bank = 0;
    if (heading !== undefined) { this.heading = heading; this.yaw = heading; }
    const target = new THREE.Vector3(this.pos.x, this.pos.y + 1.5, this.pos.z);
    const off = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ).multiplyScalar(this.dist);
    this.camera.position.copy(target).add(off);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  update(dt) {
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fz += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fz -= 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
    fx += this.joyX; fz += this.joyY;
    const joyMag = Math.hypot(this.joyX, this.joyY);
    const moving = Math.hypot(fx, fz) > 0.08;
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || this.jogToggle || joyMag > 0.85;

    const c = this.char;
    let bob = 0;
    const damp = (rate) => 1 - Math.exp(-rate * dt);

    if (this.flying) {
      const gy = this.world.ground(this.pos.x, this.pos.z);
      const alt = Math.max(0, this.pos.y - gy);
      const baseSpeed = THREE.MathUtils.clamp(12 + alt * 0.28, 12, 54) * (run ? 2.2 : 1);
      let vy = 0;
      if (k.has('Space') || k.has('KeyE') || this.flyUp) vy += 1;
      if (k.has('KeyC') || k.has('KeyQ') || k.has('ControlLeft') || this.flyDown) vy -= 1;

      const wantVel = new THREE.Vector3();
      let turnDiff = 0;
      if (moving) {
        const len = Math.hypot(fx, fz);
        const aimPitch = this.firstPerson ? this.pitch : -(this.pitch - 0.26);
        const fwdX = -Math.sin(this.yaw) * Math.cos(aimPitch);
        const fwdY = Math.sin(aimPitch);
        const fwdZ = -Math.cos(this.yaw) * Math.cos(aimPitch);
        const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
        wantVel.set(
          (fwdX * fz + rightX * fx) / len,
          (fwdY * fz) / len,
          (fwdZ * fz + rightZ * fx) / len,
        ).multiplyScalar(baseSpeed);
        const wantH = Math.atan2(-wantVel.x, -wantVel.z);
        turnDiff = Math.atan2(Math.sin(wantH - this.heading), Math.cos(wantH - this.heading));
        this.heading += turnDiff * damp(this.firstPerson ? 25 : 9);
      }
      wantVel.y += vy * baseSpeed * 0.78;
      this.vel.lerp(wantVel, damp(6.5));
      this.pos.addScaledVector(this.vel, dt);
      const b = this.world.bounds;
      if (b) {
        this.pos.x = THREE.MathUtils.clamp(this.pos.x, b.minX + 10, b.maxX - 10);
        this.pos.z = THREE.MathUtils.clamp(this.pos.z, b.minZ + 10, b.maxZ - 10);
      }
      const gyNew = this.world.ground(this.pos.x, this.pos.z);
      this.pos.y = THREE.MathUtils.clamp(this.pos.y, gyNew + 0.5, gyNew + 650);

      // Smooth gliding pose with banking into turns
      const spd = this.vel.length();
      this.bank += (THREE.MathUtils.clamp(-turnDiff * 0.65, -0.45, 0.45) - this.bank) * damp(7);
      c.g.position.copy(this.pos);
      c.g.rotation.set(0, this.heading + Math.PI, this.bank, 'YXZ');
      c.torso.rotation.x = THREE.MathUtils.clamp(spd * 0.016, 0.08, 0.55);
      c.legL.rotation.x = c.legR.rotation.x = -c.torso.rotation.x * 0.55;
      c.armL.rotation.x = c.armR.rotation.x = -0.25;
      c.armL.rotation.z = -0.45; c.armR.rotation.z = 0.45;
    } else {
      const target = moving ? (run ? 4.4 : 1.75) : 0;
      this.speed += (target - this.speed) * damp(8);

      if (moving) {
        const len = Math.hypot(fx, fz);
        const fwdX = -Math.sin(this.yaw), fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
        const dx = (fwdX * fz + rightX * fx) / len, dz = (fwdZ * fz + rightZ * fx) / len;
        const want = Math.atan2(-dx, -dz);
        const diff = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
        this.heading += diff * damp(this.firstPerson ? 25 : 11);

        const step = this.speed * dt;
        const g0 = this.world.ground(this.pos.x, this.pos.z);
        let nx = this.pos.x + dx * step, nz = this.pos.z + dz * step;
        const slope = (this.world.ground(nx, nz) - g0) / Math.max(step, 1e-4);
        const slopeFactor = THREE.MathUtils.clamp(1 - slope * 0.9, 0.55, 1.15);
        nx = this.pos.x + dx * step * slopeFactor; nz = this.pos.z + dz * step * slopeFactor;
        [nx, nz] = this.world.collide(nx, nz, 0.35);
        if (this.world.walkable(nx, nz)) { this.pos.x = nx; this.pos.z = nz; }
      }
      const gy = this.world.ground(this.pos.x, this.pos.z);
      this.pos.y += (gy - this.pos.y) * damp(18);
      this.bank *= Math.exp(-10 * dt);

      c.g.position.copy(this.pos);
      c.g.rotation.set(0, this.heading + Math.PI, 0, 'YXZ');
      this.phase += dt * this.speed * (run ? 2.6 : 3.6);
      const amp = Math.min(1, this.speed / 1.75) * (run ? 0.92 : 0.52);
      const s = Math.sin(this.phase);
      c.legL.rotation.x = s * amp; c.legR.rotation.x = -s * amp;
      c.armL.rotation.x = -s * amp * 0.78; c.armR.rotation.x = s * amp * 0.78;
      c.armL.rotation.z = -0.05; c.armR.rotation.z = 0.05;
      bob = Math.abs(Math.cos(this.phase)) * 0.035 * amp;
      c.g.position.y += bob;
      c.torso.rotation.x = run ? 0.12 : 0.02;
    }

    const cam = this.camera;
    if (this.firstPerson) {
      this.heading = this.yaw;
      cam.position.set(this.pos.x, this.pos.y + 1.62 + bob, this.pos.z);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else {
      const target = new THREE.Vector3(this.pos.x, this.pos.y + 1.5, this.pos.z);
      const off = new THREE.Vector3(
        Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        Math.cos(this.yaw) * Math.cos(this.pitch),
      ).multiplyScalar(this.dist);
      const p = target.clone().add(off);
      const gmin = this.world.ground(p.x, p.z) + 0.6;
      if (p.y < gmin) p.y = gmin;
      // Lock tightly during flight to eliminate high-speed dt-induced rubber-band jitter!
      if (this.flying) {
        cam.position.copy(p);
      } else {
        cam.position.lerp(p, damp(18));
      }
      cam.lookAt(target);
    }
    cam.updateMatrixWorld();
  }
}
