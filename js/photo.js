// 도면 사진 → 소반 모양 뽑기 → 면적·임소반에 맞춰 놓기 (외부 라이브러리 없음)
// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 7.
// ⓒ 2026 산림청 양양국유림관리소 류진. All rights reserved.

import { simplify, pointInPoly, signedArea } from './geo.js';

export const WORK_MAX = 1000; // 사진을 이 크기(긴 변, px)로 줄여서 처리

// 파일 → 처리용 캔버스 (긴 변 WORK_MAX px)
export async function loadPhoto(file) {
  let src;
  if (typeof createImageBitmap === 'function') {
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { src = null; }
  }
  if (!src) {
    src = await new Promise((res, rej) => {
      const im = new Image(); const u = URL.createObjectURL(file);
      im.onload = () => { URL.revokeObjectURL(u); res(im); };
      im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('사진을 열지 못했습니다')); };
      im.src = u;
    });
  }
  const W0 = src.width || src.naturalWidth, H0 = src.height || src.naturalHeight;
  const k = Math.min(1, WORK_MAX / Math.max(W0, H0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W0 * k)); c.height = Math.max(1, Math.round(H0 * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return c;
}

// ---------- 1. 선(경계선) 찾기 ----------
// 주변보다 어둡거나, 주변보다 색이 진한(빨강·파랑 펜 등) 점을 "선"으로 봄
export function lineMask(rgba, w, h) {
  const n = w * h, L = new Float32Array(n), C = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    C[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const rad = Math.max(8, Math.round(Math.max(w, h) / 40));
  const mL = boxMean(L, w, h, rad), mC = boxMean(C, w, h, rad);
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (mL[i] - L[i] > 28 || C[i] - mC[i] > 55) m[i] = 1;
  return m;
}

function boxMean(a, w, h, r) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) { s += a[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

// 정사각 창 r 만큼 넓히기 (끊긴 선 잇기)
export function dilate(m, w, h, r) {
  if (r <= 0) return m.slice();
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; if (x - last <= r) t[y * w + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) t[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (t[y * w + x]) last = y; if (y - last <= r) o[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) last = y; if (last - y <= r) o[y * w + x] = 1; }
  }
  return o;
}

// 4방향 채우기. 테두리에 닿았는지 함께 알려 줌
function flood(block, w, h, sx, sy, out, val = 1) {
  const st = [sy * w + sx]; let cnt = 0, edge = false;
  out[sy * w + sx] = val;
  while (st.length) {
    const i = st.pop(), x = i % w, y = (i - x) / w; cnt++;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of nb) if (j >= 0 && !block[j] && !out[j]) { out[j] = val; st.push(j); }
  }
  return { cnt, edge };
}

// ---------- 2. 누른 곳의 구역 뽑기 ----------
// 반환: { rings: [[x,y]...] 픽셀 좌표 (외곽 + 구멍), gap } 또는 { error }
export function extractRegion(rgba, w, h, seed) {
  const base = lineMask(rgba, w, h);
  const [sx0, sy0] = seed.map(Math.round);
  for (const r of [1, 2, 3, 5, 7]) {
    const blk = dilate(base, w, h, r);
    const s = nearestFree(blk, w, h, sx0, sy0, 20 + r);
    if (!s) continue;
    const reg = new Uint8Array(w * h);
    const { cnt, edge } = flood(blk, w, h, s[0], s[1], reg);
    if (edge || cnt > w * h * 0.85) continue; // 선이 끊겨 바깥으로 새어 나감 → 더 굵게 이어 봄
    if (cnt < w * h * 0.0015) return { error: '누른 곳이 너무 작습니다. 도면 구역(색칠·선 안쪽)의 넓은 곳을 눌러 주세요.' };
    // 굵게 한 만큼 다시 넓혀 선 가운데까지 채움
    const grown = dilate(reg, w, h, r + 1);
    const rings = maskToRings(grown, w, h, cnt);
    if (!rings) return { error: '구역 모양을 찾지 못했습니다. 점 찍기로 그려 주세요.' };
    return { rings, gap: r };
  }
  return { error: '경계선이 이어져 있지 않거나 사진이 흐립니다.\n「점 찍기」로 사진 위 꼭짓점을 직접 찍어 주세요.' };
}

function nearestFree(blk, w, h, x, y, R) {
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  if (!blk[y * w + x]) return [x, y];
  for (let d = 1; d <= R; d++) for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
    const X = x + dx, Y = y + dy;
    if (X >= 0 && Y >= 0 && X < w && Y < h && !blk[Y * w + X]) return [X, Y];
  }
  return null;
}

// 구역 마스크 → 외곽 링 + 큰 구멍 링 (작은 구멍=글자·숫자는 메움)
export function maskToRings(m, w, h, refCnt) {
  // 바깥(테두리에서 이어진 빈 곳) 표시
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) if (!m[y * w + x] && !out[y * w + x]) flood(m, w, h, x, y, out);
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) if (!m[y * w + x] && !out[y * w + x]) flood(m, w, h, x, y, out);
  // 구멍 조각 나누기
  const lab = new Int32Array(w * h), holes = [];
  let total = 0; for (let i = 0; i < w * h; i++) if (m[i]) total++;
  const minHole = Math.max(30, (refCnt || total) * 0.015);
  for (let i = 0; i < w * h; i++) {
    if (m[i] || out[i] || lab[i]) continue;
    const id = holes.length + 1, px = [];
    const st = [i]; lab[i] = id;
    while (st.length) {
      const k = st.pop(), x = k % w, y = (k - x) / w; px.push(k);
      for (const j of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1])
        if (j >= 0 && !m[j] && !out[j] && !lab[j]) { lab[j] = id; st.push(j); }
    }
    holes.push(px);
  }
  const full = m.slice();
  const keep = [];
  for (const px of holes) {
    if (px.length < minHole) for (const k of px) full[k] = 1; // 글자 등 작은 구멍 메우기
    else keep.push(px);
  }
  const outer = traceRing(full, w, h);
  if (!outer || outer.length < 3) return null;
  const rings = [cleanRing(outer)];
  for (const px of keep) {
    const hm = new Uint8Array(w * h); for (const k of px) hm[k] = 1;
    const hr = traceRing(hm, w, h);
    if (hr && hr.length >= 3) rings.push(cleanRing(hr));
  }
  return rings.filter(r => r.length >= 3);
}

function cleanRing(r) {
  const s = simplify([...r, r[0]], 1.2);
  s.pop();
  return s;
}

// 마칭 스퀘어 경계 따라가기 (가장 큰 덩어리의 외곽)
export function traceRing(m, w, h) {
  // 가장 큰 덩어리만 남김
  const lab = new Int32Array(w * h); let best = 0, bestN = 0, id = 0;
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || lab[i]) continue;
    id++; let n = 0; const st = [i]; lab[i] = id;
    while (st.length) {
      const k = st.pop(), x = k % w, y = (k - x) / w; n++;
      for (const j of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1])
        if (j >= 0 && m[j] && !lab[j]) { lab[j] = id; st.push(j); }
    }
    if (n > bestN) { bestN = n; best = id; }
  }
  if (!best) return null;
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && lab[y * w + x] === best ? 1 : 0;
  let sx = -1, sy = -1;
  for (let i = 0; i < w * h; i++) if (lab[i] === best) { sx = i % w; sy = (i - sx) / w; break; }
  const pts = []; let x = sx, y = sy, prev = 0; // 0없음 1위 2오른쪽 3아래 4왼쪽
  const lim = 8 * (w + h) * 4;
  for (let step = 0; step < lim; step++) {
    const st = at(x - 1, y - 1) | (at(x, y - 1) << 1) | (at(x - 1, y) << 2) | (at(x, y) << 3);
    let d;
    switch (st) {
      case 1: case 5: case 13: d = 1; break;
      case 2: case 3: case 7: d = 2; break;
      case 4: case 12: case 14: d = 4; break;
      case 8: case 10: case 11: d = 3; break;
      case 6: d = prev === 1 ? 4 : 2; break;
      case 9: d = prev === 2 ? 1 : 3; break;
      default: return pts.length >= 3 ? pts : null;
    }
    if (d !== prev) pts.push([x, y]);
    prev = d;
    if (d === 1) y--; else if (d === 2) x++; else if (d === 3) y++; else x--;
    if (x === sx && y === sy) break;
  }
  return pts;
}

// ---------- 3. 지도에 맞춰 놓기 ----------
// 픽셀 링 → 가운데를 0으로 한 미터 좌표 (위쪽 = 북쪽), 순면적이 areaM2가 되게 키움
export function shapeToLocal(ringsPx, areaM2) {
  const flip = ringsPx.map(r => r.map(([x, y]) => [x, -y]));
  const ap = Math.abs(signedArea(flip[0])) - flip.slice(1).reduce((s, r) => s + Math.abs(signedArea(r)), 0);
  if (ap <= 0) throw new Error('모양 면적을 계산하지 못했습니다');
  const s = Math.sqrt(areaM2 / ap);
  // 면적 중심
  let cx = 0, cy = 0, a = 0;
  const o = flip[0];
  for (let i = 0; i < o.length; i++) {
    const [x1, y1] = o[i], [x2, y2] = o[(i + 1) % o.length], f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f; cy += (y1 + y2) * f; a += f;
  }
  cx /= 3 * a; cy /= 3 * a;
  return { rings: flip.map(r => r.map(([x, y]) => [(x - cx) * s, (y - cy) * s])), s, px0: [cx, cy] }; // px0: 뒤집은 좌표(y=-v)의 면적 중심
}

// 여러 모양(각각 [바깥, 구멍…])을 한 사진 비율 그대로 묶어서 총면적에 맞춤
export function shapesToLocal(polysPx, areaM2) {
  const flips = polysPx.map(poly => poly.map(r => r.map(([x, y]) => [x, -y])));
  let tot = 0, cx = 0, cy = 0;
  for (const fl of flips) {
    const ap = Math.abs(signedArea(fl[0])) - fl.slice(1).reduce((s, r) => s + Math.abs(signedArea(r)), 0);
    const o = fl[0]; let x0 = 0, y0 = 0, a = 0;
    for (let i = 0; i < o.length; i++) {
      const [x1, y1] = o[i], [x2, y2] = o[(i + 1) % o.length], f = x1 * y2 - x2 * y1;
      x0 += (x1 + x2) * f; y0 += (y1 + y2) * f; a += f;
    }
    if (!a) continue;
    cx += x0 / (3 * a) * ap; cy += y0 / (3 * a) * ap; tot += ap;
  }
  if (tot <= 0) throw new Error('모양 면적을 계산하지 못했습니다');
  cx /= tot; cy /= tot;
  const s = Math.sqrt(areaM2 / tot);
  return { polys: flips.map(fl => fl.map(r => r.map(([x, y]) => [(x - cx) * s, (y - cy) * s]))), s, px0: [cx, cy] };
}

export function place(local, { rot, X, Y }) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return local.map(r => r.map(([x, y]) => [X + c * x - s * y, Y + s * x + c * y]));
}

// 목표(소반 경계, 미터 좌표) 안에 모양이 가장 잘 들어가고, 경계선이 겹치는 자리·방향을 찾음
// prefer: { rot } 처음 방향(북쪽 위). 반환 { rot, X, Y, inside(0~1) }
export function autoFit(local, targetRings, prefer = { rot: 0 }) {
  // local: 모양 하나([바깥, 구멍…]) 또는 여러 개([[바깥, 구멍…], …])
  const polys = typeof local[0][0][0] === 'number' ? [local] : local;
  // 목표 격자
  const tb = bbox(targetRings.flat(2)), lb = bbox(polys.flatMap(p => p[0]));
  const rad = Math.hypot(lb[2] - lb[0], lb[3] - lb[1]) / 2;
  const pad = rad * 0.3;
  const gx0 = tb[0] - pad, gy0 = tb[1] - pad, GW = tb[2] - tb[0] + 2 * pad, GH = tb[3] - tb[1] + 2 * pad;
  const N = 180, cell = Math.max(GW, GH) / N, nx = Math.ceil(GW / cell), ny = Math.ceil(GH / cell);
  const G = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = [gx0 + (i + 0.5) * cell, gy0 + (j + 0.5) * cell];
    if (targetRings.some(poly => pointInPoly(p, poly))) G[j * nx + i] = 1;
  }
  // 목표 경계까지 거리(칸)
  const D = new Float32Array(nx * ny).fill(99), q = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, v = G[k];
    if ((i > 0 && G[k - 1] !== v) || (i < nx - 1 && G[k + 1] !== v) || (j > 0 && G[k - nx] !== v) || (j < ny - 1 && G[k + nx] !== v)) { D[k] = 0; q.push(k); }
  }
  for (let h = 0; h < q.length; h++) {
    const k = q[h], i = k % nx, j = (k - i) / nx;
    if (D[k] >= 4) continue;
    for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < ny - 1 ? k + nx : -1])
      if (n >= 0 && D[n] > D[k] + 1) { D[n] = D[k] + 1; q.push(n); }
  }
  // 모양 표본점: 안쪽 + 경계
  const inner = [], lw = lb[2] - lb[0], lh = lb[3] - lb[1], st = Math.sqrt(lw * lh / 600);
  for (let y = lb[1] + st / 2; y < lb[3]; y += st) for (let x = lb[0] + st / 2; x < lb[2]; x += st) if (polys.some(p => pointInPoly([x, y], p))) inner.push([x, y]);
  const edge = [];
  for (const r of polys.map(p => p[0])) {
    const per = r.reduce((s, p, i) => s + Math.hypot(p[0] - r[(i + 1) % r.length][0], p[1] - r[(i + 1) % r.length][1]), 0), es = per / Math.max(60, Math.round(240 / polys.length));
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let t = 0; t < L; t += es) edge.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]);
    }
  }
  if (!inner.length) inner.push([0, 0]);
  const look = (x, y) => { const i = Math.floor((x - gx0) / cell), j = Math.floor((y - gy0) / cell); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
  const tc = [(tb[0] + tb[2]) / 2, (tb[1] + tb[3]) / 2], diag = Math.hypot(tb[2] - tb[0], tb[3] - tb[1]);
  const score = (rot, X, Y) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    let ins = 0, em = 0;
    for (const [x, y] of inner) { const k = look(X + c * x - s * y, Y + s * x + c * y); if (k >= 0 && G[k]) ins++; }
    for (const [x, y] of edge) { const k = look(X + c * x - s * y, Y + s * x + c * y); if (k >= 0 && D[k] <= 1.5) em++; }
    const f = ins / inner.length, e = edge.length ? em / edge.length : 0;
    let dr = Math.abs(((rot - prefer.rot) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    return { v: f + 0.3 * e * f ** 8 - 0.04 * dr / Math.PI - 0.02 * Math.hypot(X - tc[0], Y - tc[1]) / diag, f };
  };
  let best = [];
  const keepTop = (c) => { best.push(c); best.sort((a, b) => b.v - a.v); if (best.length > 6) best.pop(); };
  const steps = 22, tstep = Math.max(tb[2] - tb[0], tb[3] - tb[1]) / steps;
  for (let a = 0; a < 360; a += 5) {
    const rot = prefer.rot + a * Math.PI / 180;
    for (let Y = tb[1]; Y <= tb[3] + 1e-9; Y += tstep) for (let X = tb[0]; X <= tb[2] + 1e-9; X += tstep) {
      const r = score(rot, X, Y); keepTop({ ...r, rot, X, Y });
    }
  }
  // 다듬기
  for (const c0 of best.slice()) {
    let c = c0, d = tstep / 2, da = 2.5 * Math.PI / 180;
    for (let it = 0; it < 6; it++) {
      let improved = true;
      while (improved) {
        improved = false;
        for (const [dr, dx, dy] of [[da, 0, 0], [-da, 0, 0], [0, d, 0], [0, -d, 0], [0, 0, d], [0, 0, -d]]) {
          const r = score(c.rot + dr, c.X + dx, c.Y + dy);
          if (r.v > c.v + 1e-6) { c = { ...r, rot: c.rot + dr, X: c.X + dx, Y: c.Y + dy }; improved = true; }
        }
      }
      d /= 2; da /= 2;
    }
    keepTop(c);
  }
  const b = best[0];
  return { rot: normRot(b.rot), X: b.X, Y: b.Y, inside: b.f };
}

export const normRot = r => { r %= 2 * Math.PI; if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI; return r; };

function bbox(pts) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  return b;
}
