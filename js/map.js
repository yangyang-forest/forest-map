// 가벼운 지도 엔진: 타일 + 캔버스 오버레이, 한 손가락 이동 / 두 손가락 확대
import { lonLatToWorld, worldToLonLat } from './geo.js';
import { getTile, putTile } from './offline.js';

export const BASEMAPS = {
  sat: { name: '위성사진', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', max: 19 },
  hybrid: { name: '위성+지명', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', max: 19,
    overlay: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}' },
  osm: { name: '일반지도', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19 },
};

export class MapView {
  constructor(canvas, { onDraw, onTap, onPointer, onViewChange } = {}) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.onDraw = onDraw; this.onTap = onTap; this.onPointer = onPointer; this.onViewChange = onViewChange;
    this.cx = 0; this.cy = 0; this.zoom = 12; this.maxZoom = 21; this.minZoom = 3;
    this.basemap = BASEMAPS.sat; this.tiles = new Map(); this.dirty = true; this.autoSave = true;
    this.pointers = new Map(); this.gesture = null; this.w = 0; this.h = 0;
    // 지도 돌리기(진행 방향 위쪽): bearing = 화면 위쪽이 가리키는 방위(도, 북=0·동=90), offY = 기준점을 아래로 내리는 정도(px)
    this.bearing = 0; this.bearingTo = 0; this.offY = 0; this.onUserPan = null;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    canvas.addEventListener('pointerup', e => this.up(e));
    canvas.addEventListener('pointercancel', e => this.up(e, true));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoomAround(this.zoom - Math.sign(e.deltaY) * 0.5, e.offsetX, e.offsetY);
    }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    const loop = () => {
      if (this.stepBearing()) { this.dirty = true; this.onViewChange && this.onViewChange(true); }
      if (this.dirty) { this.dirty = false; this.render(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const r = this.c.parentElement.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    this.w = r.width; this.h = r.height; this.dpr = d;
    this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d);
    this.c.style.width = r.width + 'px'; this.c.style.height = r.height + 'px';
    this.redraw();
  }

  redraw() { this.dirty = true; }
  get scale() { return 2 ** this.zoom; }
  // 화면에서 지도 기준점(돌리는 중심) 위치
  get ox() { return this.w / 2; }
  get oy() { return this.h / 2 + this.offY; }
  // 화면 방향(px) → 세계 좌표 방향 (지도 돌린 만큼 되돌림)
  s2w(dx, dy) {
    const b = this.bearing * Math.PI / 180, c = Math.cos(b), s = Math.sin(b), k = this.scale;
    return [(dx * c - dy * s) / k, (dx * s + dy * c) / k];
  }
  // 지도 방향을 천천히 돌림 (가까운 쪽으로)
  setBearing(deg, now) {
    deg = ((deg % 360) + 360) % 360;
    this.bearingTo = deg;
    if (now) this.bearing = deg;
    this.redraw();
  }
  setOffY(px) { if (px !== this.offY) { this.offY = px; this.redraw(); } }
  stepBearing() {
    let d = ((this.bearingTo - this.bearing + 540) % 360) - 180;
    if (Math.abs(d) < 0.3) { if (d) { this.bearing = this.bearingTo; return true; } return false; }
    this.bearing = (this.bearing + d * 0.22 + 360) % 360;
    return true;
  }

  setView([lon, lat], zoom) {
    [this.cx, this.cy] = lonLatToWorld(lon, lat);
    if (zoom !== undefined) this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    this.changed();
  }
  // 화면 한가운데(십자 자리)의 경위도
  getCenter() { return this.unproject(this.w / 2, this.h / 2); }

  project(lon, lat) {
    const [x, y] = lonLatToWorld(lon, lat), k = this.scale;
    const dx = (x - this.cx) * k, dy = (y - this.cy) * k;
    if (!this.bearing) return [dx + this.ox, dy + this.oy];
    const b = this.bearing * Math.PI / 180, c = Math.cos(b), s = Math.sin(b);
    return [dx * c + dy * s + this.ox, -dx * s + dy * c + this.oy];
  }
  unproject(sx, sy) {
    const [dx, dy] = this.s2w(sx - this.ox, sy - this.oy);
    return worldToLonLat(this.cx + dx, this.cy + dy);
  }

  fitBounds([minLon, minLat, maxLon, maxLat], pad = 40) {
    const [x1, y1] = lonLatToWorld(minLon, maxLat), [x2, y2] = lonLatToWorld(maxLon, minLat);
    // 지도를 돌려 둔 경우에는 돌린 뒤의 가로·세로 크기로 맞춤
    const b = this.bearing * Math.PI / 180, c = Math.abs(Math.cos(b)), sn = Math.abs(Math.sin(b));
    const bw = Math.max(1e-9, x2 - x1), bh = Math.max(1e-9, y2 - y1);
    const zx = Math.log2((this.w - pad * 2) / (bw * c + bh * sn)), zy = Math.log2((this.h - pad * 2) / (bw * sn + bh * c));
    this.zoom = Math.max(this.minZoom, Math.min(18, zx, zy));
    // 화면 한가운데에 오도록 (기준점이 아래로 내려가 있어도)
    const [dx, dy] = this.s2w(0, -this.offY);
    this.cx = (x1 + x2) / 2 - dx; this.cy = (y1 + y2) / 2 - dy;
    this.changed();
  }

  zoomAround(z, sx, sy) {
    z = Math.max(this.minZoom, Math.min(this.maxZoom, z));
    const [lon, lat] = this.unproject(sx, sy);
    this.zoom = z;
    const [wx, wy] = lonLatToWorld(lon, lat), [dx, dy] = this.s2w(sx - this.ox, sy - this.oy);
    this.cx = wx - dx; this.cy = wy - dy;
    this.changed();
  }

  changed() { this.redraw(); this.onViewChange && this.onViewChange(); }

  // ---- 입력 ----
  pos(e) { const r = this.c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  down(e) {
    this.c.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    this.pointers.set(e.pointerId, { p, start: p, t: performance.now(), type: e.pointerType });
    if (this.pointers.size === 2) {
      // 두 번째 손가락: 그리기 중이면 취소하고 확대/이동으로 전환
      if (this.gesture && this.gesture.kind === 'tool') this.onPointer && this.onPointer('cancel', null, e);
      const [a, b] = [...this.pointers.values()];
      this.gesture = { kind: 'pinch', d: dist(a.p, b.p), m: mid(a.p, b.p), z: this.zoom };
      return;
    }
    if (this.pointers.size > 2) return;
    if (this.onPointer && this.onPointer('down', p, e)) { this.gesture = { kind: 'tool', id: e.pointerId }; return; }
    this.gesture = { kind: 'pan', id: e.pointerId, last: p, moved: false };
  }

  move(e) {
    const pt = this.pointers.get(e.pointerId);
    if (!pt) { this.onPointer && this.onPointer('hover', this.pos(e), e); return; }
    const p = this.pos(e); pt.p = p;
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()], m = mid(a.p, b.p), d = dist(a.p, b.p);
      const [dx, dy] = this.s2w(m[0] - g.m[0], m[1] - g.m[1]);
      this.cx -= dx; this.cy -= dy; g.m = m;
      this.zoomAround(g.z + Math.log2(d / g.d), m[0], m[1]);
    } else if (g.kind === 'pan' && g.id === e.pointerId) {
      if (dist(p, pt.start) > 6) g.moved = true;
      if (g.moved) {
        const [dx, dy] = this.s2w(p[0] - g.last[0], p[1] - g.last[1]);
        this.cx -= dx; this.cy -= dy; g.last = p;
        this.onUserPan && this.onUserPan();
        this.changed();
      }
    } else if (g.kind === 'tool' && g.id === e.pointerId) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ce of evs.length ? evs : [e]) this.onPointer('move', this.pos(ce), e);
    }
  }

  up(e, cancelled) {
    const pt = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (!pt) return;
    const g = this.gesture, p = this.pos(e);
    if (g && g.kind === 'tool' && g.id === e.pointerId) {
      this.onPointer(cancelled ? 'cancel' : 'up', p, e); this.gesture = null; return;
    }
    if (g && g.kind === 'pinch') {
      if (this.pointers.size === 1) {
        const [id, rest] = [...this.pointers.entries()][0];
        this.gesture = { kind: 'pan', id, last: rest.p, moved: true };
      } else if (!this.pointers.size) this.gesture = null;
      return;
    }
    if (g && g.kind === 'pan' && g.id === e.pointerId) {
      this.gesture = null;
      if (!g.moved && !cancelled && performance.now() - pt.t < 600) this.onTap && this.onTap(p, e);
    }
  }

  // ---- 그리기 ----
  tile(url, z, x, y) {
    const n = 2 ** z; x = ((x % n) + n) % n;
    const key = url + z + '/' + x + '/' + y;
    let t = this.tiles.get(key);
    // 실패한 타일은 20초 뒤 다시 시도 (인터넷이 다시 잡혔을 수 있음)
    if (t && t.bad && performance.now() - t.badAt > 20000) { this.tiles.delete(key); t = null; }
    if (!t) {
      t = { img: null, ok: false, bad: false };
      const src = url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      this.loadTile(src).then(img => { t.img = img; t.ok = true; this.redraw(); })
        .catch(() => { t.bad = true; t.badAt = performance.now(); });
      this.tiles.set(key, t);
      if (this.tiles.size > 600) {
        const k0 = this.tiles.keys().next().value, old = this.tiles.get(k0);
        if (old && old.img && old.img.close) old.img.close();
        this.tiles.delete(k0);
      }
    } else { this.tiles.delete(key); this.tiles.set(key, t); }
    return t;
  }

  // 저장된 지도 → 인터넷 순서로 불러옴. 인터넷에서 받은 것은 '본 지도 자동 저장'이 켜져 있으면 저장
  async loadTile(src) {
    const saved = await getTile(src);
    if (saved) return decode(saved);
    let r;
    try { r = await fetch(src, { mode: 'cors' }); }
    catch { return imgLoad(src); } // 인터넷 없음 또는 CORS 미지원 서버
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    if (this.autoSave) putTile(src, blob);
    return decode(blob);
  }

  drawTiles(url, max, isOverlay) {
    const ctx = this.ctx, zi = Math.max(0, Math.min(max, Math.round(this.zoom)));
    const ts = 256 * 2 ** (this.zoom - zi), n = 2 ** zi;
    // 지도를 돌려도 화면이 비지 않게, 기준점 둘레의 원(화면 대각선 반경)만큼 타일을 깔아 둠
    const ox = this.ox - this.cx * this.scale, oy = this.oy - this.cy * this.scale;
    let L = 0, T = 0, R = this.w, B = this.h;
    if (this.bearing) {
      const r = Math.hypot(Math.max(this.ox, this.w - this.ox), Math.max(this.oy, this.h - this.oy));
      L = this.ox - r; R = this.ox + r; T = this.oy - r; B = this.oy + r;
    }
    const x0 = Math.floor((L - ox) / ts), x1 = Math.floor((R - ox) / ts);
    const y0 = Math.max(0, Math.floor((T - oy) / ts)), y1 = Math.min(n - 1, Math.floor((B - oy) / ts));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = ox + x * ts, dy = oy + y * ts, t = this.tile(url, zi, x, y);
      if (t.ok) { ctx.drawImage(t.img, dx, dy, ts + 0.5, ts + 0.5); continue; }
      if (isOverlay) continue;
      // 상위 타일 일부로 임시 채우기
      for (let k = 1; k <= 6 && zi - k >= 0; k++) {
        const f = 2 ** k, pt = this.tile(url, zi - k, Math.floor(x / f), Math.floor(y / f));
        if (pt.ok) {
          const sz = 256 / f, sx = (((x % f) + f) % f) * sz, sy = (y % f) * sz;
          ctx.drawImage(pt.img, sx, sy, sz, sz, dx, dy, ts + 0.5, ts + 0.5);
          break;
        }
      }
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#1d2a22'; ctx.fillRect(0, 0, this.w, this.h);
    ctx.save();
    if (this.bearing) {
      ctx.translate(this.ox, this.oy); ctx.rotate(-this.bearing * Math.PI / 180); ctx.translate(-this.ox, -this.oy);
    }
    this.drawTiles(this.basemap.url, this.basemap.max, false);
    if (this.basemap.overlay) this.drawTiles(this.basemap.overlay, this.basemap.max, true);
    ctx.restore();
    this.onDraw && this.onDraw(ctx, this);
  }
}

const decode = blob => (typeof createImageBitmap === 'function' ? createImageBitmap(blob) : imgLoad(URL.createObjectURL(blob), true));
function imgLoad(src, revoke) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { if (revoke) URL.revokeObjectURL(src); res(img); };
    img.onerror = () => { if (revoke) URL.revokeObjectURL(src); rej(new Error('tile')); };
    img.src = src;
  });
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
