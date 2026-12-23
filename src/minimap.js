export class MiniMap {
  constructor(data, canvas, bigCanvas) {
    this.data = data; this.canvas = canvas; this.ctx = canvas.getContext('2d');
    const b = data.bounds;
    this.b = b;
    const W = b.maxX - b.minX, H = b.maxZ - b.minZ;
    const S = 1800;
    this.scale = S / Math.max(W, H);
    const src = document.createElement('canvas');
    src.width = Math.round(W * this.scale); src.height = Math.round(H * this.scale);
    const g = src.getContext('2d');
    g.setTransform(this.scale, 0, 0, this.scale, -b.minX * this.scale, -b.minZ * this.scale);
    g.fillStyle = '#7b7870';
    g.fillRect(b.minX, b.minZ, W, H);

    for (const a of data.areas || []) {
      const p = a.polygon;
      if (!p || p.length < 3) continue;
      g.fillStyle = a.kind === 'park' || a.kind === 'grass' ? '#5e8c45' : a.kind === 'water' ? '#255068' : '#b5aea0';
      g.beginPath(); g.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
      g.closePath(); g.fill();
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const r of data.roads || []) {
      if (!r.pts || r.pts.length < 2) continue;
      g.strokeStyle = r.kind === 'footway' || r.kind === 'sidewalk' ? '#c8c3b6' : '#424448';
      g.lineWidth = Math.max(1.5, r.width || 8);
      g.beginPath(); g.moveTo(r.pts[0][0], r.pts[0][1]);
      for (let i = 1; i < r.pts.length; i++) g.lineTo(r.pts[i][0], r.pts[i][1]);
      g.stroke();
    }
    g.fillStyle = '#55534e';
    for (const bld of data.buildings || []) {
      const p = bld.polygon;
      if (!p || p.length < 3) continue;
      g.beginPath(); g.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
      g.closePath(); g.fill();
    }
    this.src = src;
    this.landmarks = data.landmarks || [];
    this.big = bigCanvas;
  }

  draw(px, pz, heading, zoom = 0.55) {
    const c = this.ctx, w = this.canvas.width, h = this.canvas.height;
    c.save();
    c.clearRect(0, 0, w, h);
    c.beginPath(); c.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#505256'; c.fillRect(0, 0, w, h);
    c.translate(w / 2, h / 2);
    c.rotate(heading);
    c.scale(zoom, zoom);
    c.drawImage(this.src, this.b.minX - px, this.b.minZ - pz, this.src.width / this.scale, this.src.height / this.scale);
    for (const l of this.landmarks) {
      c.fillStyle = '#ffcc33'; c.strokeStyle = '#000'; c.lineWidth = 2 / zoom;
      c.beginPath(); c.arc(l.x - px, l.z - pz, 5 / zoom, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    c.restore();
    c.save();
    c.translate(w / 2, h / 2);
    c.fillStyle = '#ff4757'; c.strokeStyle = '#fff'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(0, 4); c.lineTo(-7, 8); c.closePath(); c.fill(); c.stroke();
    c.restore();
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(heading);
    c.fillStyle = '#fff'; c.font = 'bold 14px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.strokeStyle = '#000'; c.lineWidth = 3;
    c.strokeText('N', 0, -h / 2 + 14); c.fillText('N', 0, -h / 2 + 14);
    c.restore();
  }

  drawBig(px, pz) {
    const c = this.big, g = c.getContext('2d');
    c.width = this.src.width / 2; c.height = this.src.height / 2;
    const s = 0.5;
    g.drawImage(this.src, 0, 0, c.width, c.height);
    g.font = 'bold 13px system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (const l of this.landmarks) {
      const x = (l.x - this.b.minX) * this.scale * s, y = (l.z - this.b.minZ) * this.scale * s;
      g.fillStyle = '#ffcc33'; g.strokeStyle = '#000'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill(); g.stroke();
      g.lineWidth = 3; g.strokeText(l.name, x + 9, y); g.fillStyle = '#fff'; g.fillText(l.name, x + 9, y);
    }
    const x = (px - this.b.minX) * this.scale * s, y = (pz - this.b.minZ) * this.scale * s;
    g.fillStyle = '#ff4757'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fill(); g.stroke();
  }

  bigToWorld(e) {
    const r = this.big.getBoundingClientRect();
    const u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    return [this.b.minX + u * (this.b.maxX - this.b.minX), this.b.minZ + v * (this.b.maxZ - this.b.minZ)];
  }
}
