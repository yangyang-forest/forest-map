// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 1. / 고친 날짜: 2026. 12. 21. / ⓒ 2026 산림청 양양국유림관리소 류진
// 산림 도면 앱: 화면·도구·저장
import { MapView, BASEMAPS } from './map.js';
import { simplify, polyAreaHa, pointInRing, pointInPoly, ringSelfIntersects, centroid, toTM, fromTM, segDist2 } from './geo.js';
import { writeShapefile, writeShapes, MARK_FIELDS, readShapefile } from './shp.js';
import { makeZip, readZip } from './zip.js';
import { loadPhoto, extractRegion, shapesToLocal, autoFit, place, normRot } from './photo.js';
import { initPlots, openPlots, drawPlots, PLOTS } from './plot.js';
import { initSurvey, openSurvey, openSurveyCam, drawSurvey, hitSurvey, SURVEY } from './survey.js';
import { initTracks, openTracks, toggleTrack, stopTrack, trackGps, drawTracks, isTracking, seaLevel, smoothAlt, resetAlt, TRACKS } from './track.js';
import { tilesForBoxes, estimateMB, downloadTiles, savedCount, usageMB, clearTiles, askPersist } from './offline.js';

const $ = s => document.querySelector(s);
const PALETTE = ['#4caf50', '#ffb300', '#29b6f6', '#ef5350', '#ab47bc', '#ff7043', '#26a69a', '#d4e157'];
const REF_COLORS = ['#ffeb3b', '#00e5ff', '#ff4081', '#b388ff'];
// 참고 레이어 색 고르기 (레이어 관리에서 색 점을 누르면 차례로 바뀜)
const REF_CHOICES = ['#ff1744', '#ffeb3b', '#00e5ff', '#ff4081', '#76ff03', '#b388ff', '#ff9100', '#ffffff'];
// 임도는 파란 선으로 (흰색은 경영계획구 경계와 헷갈림)
const ROAD_COLOR = '#2979ff'; // 임도: 파란 선 (2026. 12. 7. 빨강 → 파랑)
const isRoad = name => /임도|林道|road/i.test(name || '');
const MARK_COLORS = ['#ffeb3b', '#ffffff', '#00e5ff', '#ff5252', '#76ff03'];
const MARK_NAMES = { line: '선', circle: '원', text: '글자' };
const KEY = 'forestmap.v1', REF_KEY = 'forestmap.refs.v1';

const S = {
  name: '새 도면', features: [], refs: [], nextId: 1,
  settings: { penOnly: false, showArea: true, basemap: 'sat', autoSave: true, baseVis: {} },
  base: [], // 경영계획구 경계 (휴대폰에서 불러온 경영계획구경계.json)
  tool: 'select', style: 'free', sel: null, editing: false, vsel: null,
  stroke: null, pts: [], measure: [], hover: null, drag: null,
  undo: [], redo: [], gps: null, gpsWatch: null, follow: false,
  // 소반 안 그림(선·원·글자)
  mtype: 'line', mcolor: MARK_COLORS[0], msel: null, mstroke: null, mcircle: null,
};

// 기록한 좌표점 (휴대폰에 따로 저장)
const COORD_KEY = 'forestmap.coords.v1';
const COORDS = (() => { try { return JSON.parse(localStorage.getItem(COORD_KEY) || '[]'); } catch { return []; } })();

// ---------- 저장 ----------
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const [lon, lat] = map.getCenter();
      localStorage.setItem(KEY, JSON.stringify({ name: S.name, features: S.features, nextId: S.nextId, settings: S.settings, view: { lon, lat, zoom: map.zoom } }));
    } catch { /* 저장소를 쓸 수 없어도 계속 동작 */ }
  }, 300);
}
let refWarned = false;
function saveRefs() {
  try { localStorage.setItem(REF_KEY, JSON.stringify(S.refs)); }
  catch {
    if (!refWarned) { toast('불러온 참고 레이어가 커서 휴대폰에 저장하지 못했습니다. 앱을 다시 열면 다시 불러와 주세요.'); refWarned = true; }
  }
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (d) {
      S.name = d.name || S.name; S.features = d.features || []; S.nextId = d.nextId || S.features.length + 1;
      Object.assign(S.settings, d.settings || {});
      if (d.view) return d.view;
    }
  } catch { /* 무시 */ }
  return null;
}
function loadRefs() {
  try { S.refs = JSON.parse(localStorage.getItem(REF_KEY) || '[]'); } catch { S.refs = []; }
  // 예전에 흰색·빨간색으로 불러온 임도 레이어는 파란색으로 바꿈 (직접 고른 색은 그대로)
  let fixed = false;
  for (const L of S.refs) if (isRoad(L.name) && !L.userColor && L.color !== ROAD_COLOR) { L.color = ROAD_COLOR; fixed = true; }
  if (fixed) saveRefs();
}

// ---------- 이력 ----------
function pushHist() {
  S.undo.push(JSON.stringify(S.features));
  if (S.undo.length > 60) S.undo.shift();
  S.redo = [];
  updTools();
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(JSON.stringify(S.features));
  S.features = JSON.parse(S.undo.pop());
  afterHist();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(JSON.stringify(S.features));
  S.features = JSON.parse(S.redo.pop());
  afterHist();
}
function afterHist() {
  if (S.sel && !feat(S.sel)) { S.sel = null; S.editing = false; if (S.tool === 'mark') S.tool = 'select'; }
  if (S.msel && !markOf(S.msel)) S.msel = null;
  S.vsel = null; changed(); renderCtx();
}
function changed() { save(); map.redraw(); updTools(); updTitle(); }

const feat = id => S.features.find(f => f.id === id);
const marksOf = f => f.marks || (f.marks = []);
const markOf = ms => { const f = ms && feat(ms.f); return f && (f.marks || []).find(m => m.id === ms.m); };
// 두 점(경위도) 사이 거리(m)
const distM = (a, b) => { const p = toTM(...a), q = toTM(...b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
const lineLen = pts => pts.reduce((s, p, i) => i ? s + distM(pts[i - 1], p) : 0, 0);
const fmtM = m => m >= 1000 ? (m / 1000).toFixed(2) + 'km' : m.toFixed(1) + 'm';
// 지도 화면에서 1픽셀이 몇 m인지 (해당 위도 기준)
const mPerPxAt = lat => 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * map.scale);
// 원을 QGIS용 다각형(64각형)으로 바꿈
function circleRing(c, r, n = 64) {
  const [x, y] = toTM(...c);
  return Array.from({ length: n }, (_, i) => fromTM(x + r * Math.cos(i / n * 2 * Math.PI), y + r * Math.sin(i / n * 2 * Math.PI)));
}
const areaOf = f => polyAreaHa(f.rings);
const fmtHa = ha => ha.toFixed(4) + 'ha';
// 임소반 표기: 산림청 규정대로 임반-보조임반-소반-보조소반 (예: 40임반 11소반 → 40-0-11-0)
// 저장은 그대로 IMBAN '194-1', SOBAN '6-1' 형식 (보조번호가 0이면 생략)
const splitNo = x => { const p = String(x ?? '').trim().split('-').map(t => t.trim()).filter(Boolean); return [p[0] || '', p[1] || '0']; };
const noIm = i => { const [a, b] = splitNo(i); return `${a || '?'}-${b}`; };
const noFull = (i, s) => { if (!String(i ?? '').trim() && !String(s ?? '').trim()) return '번호 없음'; const [c, d] = splitNo(s); return `${noIm(i)}-${c || '?'}-${d}`; };
const joinNo = (a, b) => { a = String(a ?? '').trim(); b = String(b ?? '').trim().replace(/^0+(?=\d)/, ''); return a && b && b !== '0' ? `${a}-${b}` : a; };
const labelOf = f => noFull(f.props.IMBAN, f.props.SOBAN);

// ---------- 지도 ----------
const map = new MapView($('#map'), {
  onDraw: draw, onTap: tap, onPointer: pointer,
  onViewChange: () => { updNeedle(); updScale(); save(); if (S.settings.coord && S.settings.coordMode === 'center') updCoord(); },
});

function draw(ctx, m) {
  const P = ([lon, lat]) => m.project(lon, lat);
  const path = rings => {
    ctx.beginPath();
    for (const r of rings) { r.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); }
  };
  // 내장 경영계획구 경계
  drawBase(ctx, m, path);
  // 참고 레이어
  for (const L of S.refs) {
    if (!L.visible) continue;
    const road = isRoad(L.name), lw = road ? (m.zoom >= 15 ? 3.2 : 2.2) : 1.6;
    // 임도: 어두운 테두리를 먼저 그려 위성사진 위에서도 잘 보이게
    const passes = road ? [['rgba(0,0,0,.55)', lw + 2.4], [L.color, lw]] : [[L.color, lw]];
    for (const [col, w] of passes) {
      ctx.strokeStyle = col; ctx.fillStyle = L.color; ctx.lineWidth = w;
      for (const f of L.features) {
        if (f.type === 'polygon') { path(f.rings); ctx.stroke(); }
        else if (f.type === 'line') {
          for (const part of f.parts) { ctx.beginPath(); part.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
        } else if (col === L.color) { const [x, y] = P(f.point); ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); }
      }
    }
  }
  // 소반
  for (const f of S.features) {
    path(f.rings);
    ctx.fillStyle = hexA(f.props.COLOR, 0.38); ctx.fill('evenodd');
    ctx.strokeStyle = f.props.COLOR; ctx.lineWidth = 2; ctx.stroke();
  }
  drawMarks(ctx, m, P);
  const sf = S.sel && feat(S.sel);
  if (sf) {
    path(sf.rings);
    ctx.setLineDash([8, 5]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
  }
  // 검색으로 찾은 소반 강조
  if (S.found) {
    path(S.found.rings);
    ctx.fillStyle = 'rgba(0,229,255,.18)'; ctx.fill('evenodd');
    ctx.strokeStyle = '#000'; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 3.5; ctx.stroke();
  }
  if (S.place) drawPlace(ctx, m, path);
  // 라벨
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of S.features) {
    const sr = f.rings[0].map(P), xs = sr.map(p => p[0]), ys = sr.map(p => p[1]);
    if (Math.max(...xs) - Math.min(...xs) < 34) continue;
    const srs = f.rings.map(r => r.map(P));
    let [cx, cy] = centroid(sr);
    if (!pointInPoly([cx, cy], srs)) [cx, cy] = interiorPoint(srs, cy);
    const t1 = noFull(f.props.IMBAN, f.props.SOBAN);
    halo(ctx, t1, cx, cy - (S.settings.showArea ? 8 : 0), '700 15px sans-serif');
    if (S.settings.showArea) halo(ctx, fmtHa(areaOf(f)), cx, cy + 10, '500 12px sans-serif');
  }
  // 그리는 중
  if (S.stroke && S.stroke.length > 1) {
    ctx.beginPath(); S.stroke.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = S.tool === 'hole' ? '#ff5252' : '#d7f25c'; ctx.lineWidth = 3; ctx.stroke();
  }
  const ptsLine = (pts, color, closeHint) => {
    if (!pts.length) return;
    const sp = pts.map(P);
    ctx.beginPath(); sp.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (S.hover) ctx.lineTo(...S.hover);
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
    if (closeHint && sp.length >= 3) { ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(...sp.at(-1)); ctx.lineTo(...sp[0]); ctx.stroke(); ctx.setLineDash([]); }
    sp.forEach(([x, y], i) => { ctx.beginPath(); ctx.arc(x, y, i ? 5 : 8, 0, 7); ctx.fillStyle = i ? '#fff' : color; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke(); });
  };
  if (S.tool === 'draw' || S.tool === 'hole') ptsLine(S.pts, S.tool === 'hole' ? '#ff5252' : '#d7f25c', true);
  if (S.tool === 'measure') ptsLine(S.measure, '#00e5ff', S.measure.length >= 3);
  // 꼭짓점 편집 손잡이
  if (sf && S.editing) {
    sf.rings.forEach((r, ri) => r.forEach((p, i) => {
      const [x, y] = P(p), [x2, y2] = P(r[(i + 1) % r.length]);
      ctx.beginPath(); ctx.arc((x + x2) / 2, (y + y2) / 2, 5, 0, 7); ctx.fillStyle = 'rgba(255,255,255,.65)'; ctx.fill();
      const on = S.vsel && S.vsel.r === ri && S.vsel.i === i;
      ctx.beginPath(); ctx.arc(x, y, on ? 11 : 8, 0, 7);
      ctx.fillStyle = on ? '#ff5252' : (ri ? '#ffcdd2' : '#d7f25c'); ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
    }));
  }
  // 궤적 (내가 움직인 자리)
  drawTracks(ctx, P);
  // GPS
  if (S.gps) {
    const [x, y] = P([S.gps.lon, S.gps.lat]);
    const rpx = S.gps.acc / metersPerPx();
    ctx.beginPath(); ctx.arc(x, y, Math.max(rpx, 8), 0, 7); ctx.fillStyle = 'rgba(41,121,255,.18)'; ctx.fill();
    // 가는 방향 화살표 (방향을 알 때만)
    const hd = NAV.on ? NAV.heading : (NAV.gpsHd != null && Date.now() - NAV.gpsHdT < 4000 ? NAV.gpsHd : null);
    if (hd != null) {
      ctx.save(); ctx.translate(x, y); ctx.rotate((hd - m.bearing) / R2D);
      ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(10, -6); ctx.lineTo(-10, -6); ctx.closePath();
      ctx.fillStyle = '#2979ff'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fillStyle = '#2979ff'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
  }
  // 기록한 좌표점 (주황 마름모 + 번호)
  for (const r of COORDS) {
    const [x, y] = P([r.lon, r.lat]);
    ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 7, y); ctx.closePath();
    ctx.fillStyle = '#ff9100'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
    halo(ctx, String(r.n), x + 14, y - 10, '700 13px sans-serif');
  }
  // 완료 표준지 (깃발)
  drawPlots(ctx, P);
  // 현장 사진 예찰 (분류별 색 핀, 재선충 의심 소반 빨간 칠)
  drawSurvey(ctx, P, m);
}

// 소반 안 그림 그리기
function drawMarks(ctx, m, P) {
  const one = (k, sel) => {
    const lw = sel ? 5 : 3;
    if (k.type === 'line') {
      ctx.beginPath(); k.pts.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      if (sel) { ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 9; ctx.stroke(); }
      ctx.strokeStyle = k.color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    } else if (k.type === 'circle') {
      const [x, y] = P(k.c), rp = k.r / mPerPxAt(k.c[1]);
      ctx.beginPath(); ctx.arc(x, y, rp, 0, 7);
      ctx.fillStyle = hexA(k.color, 0.18); ctx.fill();
      if (sel) { ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 9; ctx.stroke(); }
      ctx.strokeStyle = k.color; ctx.lineWidth = lw; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 7); ctx.fillStyle = k.color; ctx.fill();
    } else if (k.type === 'text') {
      const [x, y] = P(k.p);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (sel) { ctx.font = '700 15px sans-serif'; const w = ctx.measureText(k.text).width; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.strokeRect(x - w / 2 - 5, y - 12, w + 10, 24); ctx.setLineDash([]); }
      ctx.font = '700 15px sans-serif'; ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(k.text, x, y);
      ctx.fillStyle = k.color; ctx.fillText(k.text, x, y);
    }
  };
  for (const f of S.features) for (const k of f.marks || []) one(k, S.msel && S.msel.f === f.id && S.msel.m === k.id);
  // 그리는 중
  if (S.mstroke && S.mstroke.length > 1) {
    ctx.beginPath(); S.mstroke.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = S.mcolor; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
  }
  if (S.mcircle) {
    one({ type: 'circle', c: S.mcircle.c, r: S.mcircle.r, color: S.mcolor }, false);
    const [x, y] = P(S.mcircle.c);
    halo(ctx, '반지름 ' + fmtM(S.mcircle.r), x, y - S.mcircle.r / mPerPxAt(S.mcircle.c[1]) - 14, '700 14px sans-serif');
  }
}
// 화면 좌표 p 가까이에 있는 그림 찾기 (선택한 소반의 그림을 먼저)
function hitMark(p, onlyF) {
  const order = onlyF ? [onlyF] : [...S.features].sort((a, b) => (b.id === S.sel) - (a.id === S.sel));
  for (const f of order) {
    const ms = f.marks || [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const k = ms[i];
      if (k.type === 'line') {
        const sp = k.pts.map(q => map.project(...q));
        for (let j = 1; j < sp.length; j++) if (segDist2(p, sp[j - 1], sp[j]) < 16 * 16) return { f: f.id, m: k.id };
      } else if (k.type === 'circle') {
        const [x, y] = map.project(...k.c), rp = k.r / mPerPxAt(k.c[1]), d = Math.hypot(p[0] - x, p[1] - y);
        if (Math.abs(d - rp) < 16 || d < Math.min(rp, 22)) return { f: f.id, m: k.id };
      } else if (k.type === 'text') {
        const [x, y] = map.project(...k.p);
        const ctx = map.ctx; ctx.font = '700 15px sans-serif'; const w = ctx.measureText(k.text).width;
        if (Math.abs(p[0] - x) < w / 2 + 10 && Math.abs(p[1] - y) < 16) return { f: f.id, m: k.id };
      }
    }
  }
  return null;
}
function markInfo(k) {
  if (k.type === 'line') return `선 · 길이 ${fmtM(lineLen(k.pts))}`;
  if (k.type === 'circle') return `원 · 반지름 ${fmtM(k.r)} · 면적 ${Math.round(Math.PI * k.r * k.r).toLocaleString()}㎡`;
  return `글자 · "${esc(k.text)}"`;
}
function addMark(f, k) {
  pushHist();
  k.id = S.nextId++; k.color = k.color || S.mcolor;
  marksOf(f).push(k); S.msel = { f: f.id, m: k.id };
  changed(); renderCtx();
}
function delMark(ms) {
  const f = feat(ms.f); if (!f) return;
  pushHist(); f.marks = (f.marks || []).filter(k => k.id !== ms.m); S.msel = null;
  changed(); renderCtx();
}
// 소반 경계 안쪽인지 (제외지 안도 소반 안으로 봄)
const insideHost = (f, ll) => pointInRing(ll, f.rings[0]);
function textBox(f, ll, k) {
  openSheet(`<h2>${k ? '글자 고치기' : '글자 넣기'}</h2><input type="text" id="tIn" maxlength="40" value="${esc(k ? k.text : '')}" placeholder="예: 작업로, 계곡, 집재장">
    <div class="btns"><button class="btn" id="tNo">취소</button><button class="btn pri" id="tOk">저장</button></div>`);
  const inp = $('#tIn'); setTimeout(() => inp.focus(), 50);
  $('#tNo').addEventListener('click', closeSheet);
  const ok = () => {
    const t = inp.value.trim(); closeSheet();
    if (!t) return;
    if (k) { if (t !== k.text) { pushHist(); k.text = t; changed(); renderCtx(); } }
    else addMark(f, { type: 'text', p: ll, text: t });
  };
  $('#tOk').addEventListener('click', ok);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
}

// 가로선 위에서 가장 넓은 내부 구간의 가운데 (구멍·오목한 모양 대비)
function interiorPoint(rings, y) {
  const xs = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length];
    if ((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  let best = [rings[0][0][0], y], w = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  return best;
}
function halo(ctx, t, x, y, font) {
  ctx.font = font; ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(t, x, y);
  ctx.fillStyle = '#fff'; ctx.fillText(t, x, y);
}
function hexA(hex, a) {
  const h = /^#([0-9a-f]{6})$/i.test(hex || '') ? hex.slice(1) : '4caf50';
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}
function metersPerPx() {
  const [, lat] = map.getCenter();
  return 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * map.scale);
}
function updScale() {
  const m = metersPerPx() * 80;
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find(v => v >= m) || m;
  $('#scale').textContent = `— ${nice >= 1000 ? nice / 1000 + 'km' : nice + 'm'} —  (확대 ${map.zoom.toFixed(1)})`;
}

// ---------- 입력 ----------
const isDrawTool = () => S.tool === 'draw' || S.tool === 'hole';

function pointer(phase, p, e) {
  if (phase === 'hover') {
    if ((isDrawTool() && S.style === 'point' && S.pts.length) || (S.tool === 'measure' && S.measure.length)) { S.hover = p; map.redraw(); }
    return false;
  }
  // 사진 도면 옮기기
  if (S.place) {
    const P = S.place;
    if (phase === 'down') {
      const ll = map.unproject(...p); if (!placeLL().some(pp => pointInPoly(ll, pp))) return false; // 바깥은 지도 이동
      P.drag = toTM(...map.unproject(...p), 5186); return true;
    }
    if (!P.drag) return false;
    if (phase === 'move') {
      const t = toTM(...map.unproject(...p), 5186);
      P.X += t[0] - P.drag[0]; P.Y += t[1] - P.drag[1]; P.drag = t; P.inside = null; map.redraw();
    } else { P.drag = null; renderCtx(); }
    return true;
  }
  // 꼭짓점 끌기
  if (S.tool === 'select' && S.editing) {
    if (phase === 'down') {
      const h = hitHandle(p);
      if (!h) return false;
      pushHist(); S.drag = h; S.drag.moved = false;
      if (h.mid) { const f = feat(S.sel); f.rings[h.r].splice(h.i + 1, 0, map.unproject(...p)); S.drag = { r: h.r, i: h.i + 1, moved: true }; }
      return true;
    }
    if (!S.drag) return false;
    const f = feat(S.sel);
    if (phase === 'move') { f.rings[S.drag.r][S.drag.i] = map.unproject(...p); S.drag.moved = true; map.redraw(); }
    if (phase === 'up' || phase === 'cancel') {
      if (!S.drag.moved) { S.undo.pop(); S.vsel = { r: S.drag.r, i: S.drag.i }; }
      else S.vsel = null;
      S.drag = null; changed(); renderCtx();
    }
    return true;
  }
  // 소반 안 선·원 그리기
  if (S.tool === 'mark' && S.mtype !== 'text') {
    const host = feat(S.sel);
    if (phase === 'down') {
      if (S.settings.penOnly && e.pointerType === 'touch') return false;
      const ll = map.unproject(...p);
      if (!host || !insideHost(host, ll)) return false; // 소반 밖에서는 지도 이동
      if (hitMark(p, host)) return false; // 기존 그림 위는 누르면 선택
      if (S.mtype === 'line') S.mstroke = [p]; else S.mcircle = { c: ll, r: 0 };
      map.redraw(); return true;
    }
    if (!S.mstroke && !S.mcircle) return false;
    if (phase === 'move') {
      if (S.mstroke) { const l = S.mstroke.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) >= 1.5) S.mstroke.push(p); }
      else S.mcircle.r = distM(S.mcircle.c, map.unproject(...p));
      map.redraw();
    } else if (phase === 'up') {
      if (S.mstroke) {
        const raw = S.mstroke, sp = simplify(raw, e.pointerType === 'pen' ? 1 : 2); S.mstroke = null;
        const pts = sp.map(q => map.unproject(...q));
        if (raw.length < 3) map.redraw(); // 그냥 누른 것은 무시
        else if (pts.length < 2 || lineLen(pts) < 0.5) { toast('선이 너무 짧습니다. 손가락을 떼지 말고 그어 주세요.'); map.redraw(); }
        else addMark(host, { type: 'line', pts });
      } else {
        const c = S.mcircle; S.mcircle = null;
        if (c.r === 0) map.redraw();
        else if (c.r < 0.5) { toast('원 가운데를 누른 채 바깥쪽으로 끌어 크기를 정해 주세요.'); map.redraw(); }
        else addMark(host, { type: 'circle', c: c.c, r: +c.r.toFixed(2) });
      }
    } else { S.mstroke = null; S.mcircle = null; map.redraw(); }
    return true;
  }
  // 자유곡선 그리기
  if (isDrawTool() && S.style === 'free') {
    if (phase === 'down') {
      if (S.settings.penOnly && e.pointerType === 'touch') return false;
      S.stroke = [p]; map.redraw(); return true;
    }
    if (!S.stroke) return false;
    if (phase === 'move') {
      const l = S.stroke.at(-1);
      if (Math.hypot(p[0] - l[0], p[1] - l[1]) >= 1.5) { S.stroke.push(p); map.redraw(); }
    } else if (phase === 'up') {
      const pts = S.stroke; S.stroke = null;
      finishRing(simplify(pts, e.pointerType === 'pen' ? 1.2 : 2.5));
    } else { S.stroke = null; map.redraw(); }
    return true;
  }
  return false;
}

function hitHandle(p) {
  const f = feat(S.sel); if (!f) return null;
  let best = null, bd = 24 * 24;
  f.rings.forEach((r, ri) => r.forEach((q, i) => {
    const a = map.project(...q), b = map.project(...r[(i + 1) % r.length]);
    const d = (a[0] - p[0]) ** 2 + (a[1] - p[1]) ** 2;
    if (d < bd) { bd = d; best = { r: ri, i }; }
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dm = (mx - p[0]) ** 2 + (my - p[1]) ** 2;
    if (dm < bd * 0.6 && dm < 16 * 16) { bd = dm; best = { r: ri, i, mid: true }; }
  }));
  return best;
}

function snap(p) {
  let best = null, bd = 16 * 16;
  const test = q => { const s = map.project(...q), d = (s[0] - p[0]) ** 2 + (s[1] - p[1]) ** 2; if (d < bd) { bd = d; best = q; } };
  for (const f of S.features) for (const r of f.rings) r.forEach(test);
  for (const L of S.refs) if (L.visible) for (const f of L.features) if (f.type === 'polygon' && f.rings[0].length < 3000) for (const r of f.rings) r.forEach(test);
  const [a, b] = [map.unproject(p[0] - 16, p[1] + 16), map.unproject(p[0] + 16, p[1] - 16)];
  for (const L of S.base) if (L.visible) for (const f of L.features) if (f.bb[0] <= b[0] && f.bb[2] >= a[0] && f.bb[1] <= b[1] && f.bb[3] >= a[1]) for (const r of f.rings) r.forEach(test);
  return best ? best.slice() : map.unproject(...p);
}

function tap(p) {
  if (S.place) return;
  if (isDrawTool() && S.style === 'point') {
    if (S.pts.length >= 3) {
      const f0 = map.project(...S.pts[0]);
      if (Math.hypot(f0[0] - p[0], f0[1] - p[1]) < 18) { completePoints(); return; }
    }
    S.pts.push(snap(p)); S.hover = null; map.redraw(); renderCtx(); return;
  }
  if (S.tool === 'measure') { S.measure.push(snap(p)); S.hover = null; map.redraw(); renderCtx(); return; }
  if (S.tool === 'mark') {
    const host = feat(S.sel); if (!host) return;
    const h = hitMark(p, host);
    if (h) { S.msel = (S.msel && S.msel.m === h.m) ? null : h; map.redraw(); renderCtx(); return; }
    const ll = map.unproject(...p);
    if (!insideHost(host, ll)) { toast(`${labelOf(host)} 경계 안쪽에 그려 주세요.`); return; }
    if (S.mtype === 'text') { textBox(host, ll); return; }
    if (S.msel) { S.msel = null; map.redraw(); renderCtx(); }
    return;
  }
  if (S.tool === 'select') {
    if (!S.editing) {
      const sv = hitSurvey(p);
      if (sv) { openSurvey(sv.id); return; }
      const h = hitMark(p);
      if (h) { S.sel = h.f; S.msel = h; map.redraw(); renderCtx(); return; }
    }
    S.msel = null;
    const ll = map.unproject(...p);
    let hit = null;
    for (let i = S.features.length - 1; i >= 0; i--) if (pointInPoly(ll, S.features[i].rings)) { hit = S.features[i]; break; }
    if (S.editing && hit && hit.id === S.sel) { S.vsel = null; map.redraw(); renderCtx(); return; }
    S.sel = hit ? hit.id : null; S.editing = false; S.vsel = null;
    if (!hit) { const bf = baseAt(ll); if (bf) toast(baseInfo(bf)); }
    map.redraw(); renderCtx();
  }
}

// 자유곡선 끝부분이 시작점을 넘어가 꼬인 경우 고리만 남김
function trimLoop(pts) {
  const n = pts.length;
  for (let i = 0; i < Math.min(n - 3, 40); i++) {
    for (let j = n - 2; j > i + 1 && j > n - 42; j--) {
      const x = segInter(pts[i], pts[i + 1], pts[j], pts[j + 1]);
      if (x) return [x, ...pts.slice(i + 1, j + 1)];
    }
  }
  return pts;
}
function segInter(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (!den) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > 0 && t < 1 && u > 0 && u < 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
}

function finishRing(screenPts) {
  let pts = screenPts;
  if (pts.length >= 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 12) pts = pts.slice(0, -1);
  if (pts.length >= 4) pts = trimLoop(pts);
  map.redraw();
  if (pts.length < 3) { toast('선이 너무 짧습니다. 경계를 한 바퀴 둘러 그려 주세요.'); return; }
  if (ringSelfIntersects(pts)) { toast('선이 서로 꼬였습니다. 꼬이지 않게 다시 그려 주세요.'); return; }
  commitRing(pts.map(q => map.unproject(...q)));
}

function completePoints() {
  if (S.pts.length < 3) { toast('점을 3개 이상 찍어 주세요.'); return; }
  const sp = S.pts.map(q => map.project(...q));
  if (ringSelfIntersects(sp)) { toast('선이 서로 꼬였습니다. 마지막 점을 취소하고 다시 찍어 주세요.'); return; }
  const ring = S.pts; S.pts = []; S.hover = null;
  commitRing(ring);
}

function commitRing(ring) {
  if (polyAreaHa([ring]) * 10000 < 1) { toast('면적이 너무 작습니다.'); return; }
  if (S.tool === 'hole') return addHole(ring);
  pushHist();
  const last = S.features.at(-1);
  // 그린 자리 아래 경영계획구 소반 번호를 자동으로 넣음 (없으면 앞 소반 번호 + 1)
  const bf = baseUnder(ring);
  const f = {
    id: S.nextId++, rings: [ring],
    props: bf ? { IMBAN: bf.props.i, SOBAN: bf.props.s, BIGO: '', COLOR: PALETTE[S.features.length % PALETTE.length] }
              : { IMBAN: last ? last.props.IMBAN : '1', SOBAN: last ? incr(last.props.SOBAN) : '1', BIGO: '', COLOR: PALETTE[S.features.length % PALETTE.length] },
  };
  S.features.push(f); S.sel = f.id;
  changed(); renderCtx(); openProps(f, true);
}
function incr(v) {
  const m = String(v || '').match(/^(.*?)(\d+)$/);
  return m ? m[1] + (+m[2] + 1) : (v || '1');
}

function addHole(ring) {
  const inside = f => ring.every(p => pointInRing(p, f.rings[0]));
  let host = S.sel && feat(S.sel);
  if (!host || !inside(host)) host = [...S.features].reverse().find(inside);
  if (!host) { toast('제외지는 소반 경계 안쪽에 그려 주세요.'); map.redraw(); return; }
  if (host.rings.slice(1).some(h => ring.some(p => pointInRing(p, h)) || h.some(p => pointInRing(p, ring)))) {
    toast('기존 제외지와 겹칩니다. 겹치지 않게 그려 주세요.'); map.redraw(); return;
  }
  pushHist();
  host.rings.push(ring); S.sel = host.id;
  changed(); renderCtx();
  toast(`제외지를 뚫었습니다. ${labelOf(host)} 면적 ${fmtHa(areaOf(host))}`);
}

// ---------- 하단 상황 막대 ----------
function setTool(t) {
  if (S.place) { toast('먼저 사진 도면을 확정하거나 취소해 주세요.'); return; }
  if (t === 'hole' && !S.features.length) { toast('먼저 소반을 그려 주세요.'); return; }
  if (t === 'mark' && !(S.sel && feat(S.sel))) { toast('먼저 소반을 눌러 선택해 주세요.'); return; }
  S.tool = t; S.pts = []; S.stroke = null; S.hover = null; S.measure = []; S.drag = null;
  S.mstroke = null; S.mcircle = null; if (t !== 'mark' && t !== 'select') S.msel = null;
  if (t !== 'select') { S.editing = false; S.vsel = null; }
  if (t === 'hole' && !S.sel && S.features.length === 1) S.sel = S.features[0].id;
  document.querySelectorAll('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  map.redraw(); renderCtx();
}

function renderCtx() {
  const c = $('#ctx'); let h = '';
  if (S.place) { c.innerHTML = placeCtx(); c.classList.add('show'); return; }
  const styleSeg = `<div class="seg"><button data-style="free" class="${S.style === 'free' ? 'on' : ''}">자유곡선</button><button data-style="point" class="${S.style === 'point' ? 'on' : ''}">점 찍기</button></div>`;
  if (isDrawTool()) {
    const what = S.tool === 'hole' ? '제외지' : '소반';
    if (S.style === 'free') {
      const how = S.settings.penOnly ? '펜으로 그리고, 손가락으로 지도를 움직이세요' : '한 손가락으로 그리고, 두 손가락으로 지도를 움직이세요';
      h = `${styleSeg}<div class="msg"><b>${what}</b> 경계를 한 번에 둘러 그리세요. ${how}.</div>`;
    } else {
      h = `${styleSeg}<div class="msg"><b>${what}</b> 꼭짓점을 차례로 찍으세요 (${S.pts.length}개). 첫 점을 다시 누르면 완성됩니다.</div>
        <button class="chip" data-a="pop" ${S.pts.length ? '' : 'disabled'}>점 취소</button>
        <button class="chip" data-a="gpspt">현위치 점</button>
        <button class="chip pri" data-a="done" ${S.pts.length >= 3 ? '' : 'disabled'}>완성</button>`;
    }
  } else if (S.tool === 'mark' && feat(S.sel)) {
    const f = feat(S.sel), k = markOf(S.msel), n = (f.marks || []).length;
    const how = { line: '손가락이나 펜으로 그으세요', circle: '가운데를 누른 채 바깥으로 끌어 크기를 정하세요', text: '글자를 넣을 자리를 누르세요' }[S.mtype];
    h = `<div class="seg" id="mType">${['line', 'circle', 'text'].map(t => `<button data-mt="${t}" class="${S.mtype === t ? 'on' : ''}">${MARK_NAMES[t]}</button>`).join('')}</div>
      <button class="chip" data-a="mcol" aria-label="색 바꾸기"><span style="display:inline-block;width:14px;height:14px;border-radius:50%;vertical-align:-2px;background:${S.mcolor};border:1px solid #000"></span> 색</button>
      <div class="msg">${k ? `<b>${markInfo(k)}</b>` : `<b>${esc(labelOf(f))}</b> 안에 ${how}.${n ? ' 그린 것을 누르면 선택됩니다.' : ''}`}</div>
      ${k && k.type === 'text' ? '<button class="chip" data-a="medit">글자 고치기</button>' : ''}
      ${k ? '<button class="chip warn" data-a="mdel">선택한 것 삭제</button>' : ''}
      ${!k && n ? `<button class="chip warn" data-a="mall">모두 지우기 (${n})</button>` : ''}
      <button class="chip pri" data-a="mdone">끝</button>`;
  } else if (S.tool === 'select' && markOf(S.msel)) {
    const k = markOf(S.msel), f = feat(S.msel.f);
    h = `<div class="msg"><b>${esc(labelOf(f))}</b> · ${markInfo(k)}</div>
      ${k.type === 'text' ? '<button class="chip" data-a="medit">글자 고치기</button>' : ''}
      <button class="chip warn" data-a="mdel">삭제</button>
      <button class="chip" data-a="mclose">닫기</button>`;
  } else if (S.tool === 'measure') {
    h = `<div class="msg">${measureText()}</div>
      <button class="chip" data-a="mpop" ${S.measure.length ? '' : 'disabled'}>점 취소</button>
      <button class="chip" data-a="mclear" ${S.measure.length ? '' : 'disabled'}>지우기</button>`;
  } else if (S.sel && feat(S.sel)) {
    const f = feat(S.sel);
    if (S.editing) {
      const v = S.vsel;
      h = `<div class="msg">점을 끌어 옮기세요. 변 가운데 작은 점을 끌면 새 점이 생깁니다.</div>
        <button class="chip warn" data-a="vdel" ${v ? '' : 'disabled'}>점 삭제</button>
        ${v && v.r > 0 ? '<button class="chip warn" data-a="hdel">이 제외지 삭제</button>' : ''}
        <button class="chip pri" data-a="edone">편집 끝</button>`;
    } else {
      const holes = f.rings.length - 1;
      h = `<div class="msg"><b>${esc(labelOf(f))}</b> · ${fmtHa(areaOf(f))}${holes ? ` · 제외지 ${holes}곳` : ''}</div>
        <button class="chip" data-a="props">속성</button>
        <button class="chip" data-a="edit">꼭짓점 편집</button>
        <button class="chip" data-a="mark">선·원·글자</button>
        <button class="chip" data-a="hole">제외지 추가</button>
        <button class="chip warn" data-a="del">삭제</button>`;
    }
  }
  c.innerHTML = h; c.classList.toggle('show', !!h);
}

function measureText() {
  const m = S.measure;
  if (!m.length) return '지도를 눌러 거리를 잴 점을 찍으세요.';
  let d = 0;
  for (let i = 1; i < m.length; i++) {
    const a = toTM(...m[i - 1]), b = toTM(...m[i]); d += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  const ds = d >= 1000 ? (d / 1000).toFixed(3) + 'km' : d.toFixed(1) + 'm';
  return `거리 <b>${ds}</b>` + (m.length >= 3 ? ` · 면적 <b>${fmtHa(polyAreaHa([m]))}</b> (${Math.round(polyAreaHa([m]) * 10000).toLocaleString()}㎡)` : '');
}

$('#ctx').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.style) { S.style = b.dataset.style; S.pts = []; S.hover = null; map.redraw(); renderCtx(); return; }
  if (b.dataset.mt) { S.mtype = b.dataset.mt; S.msel = null; map.redraw(); renderCtx(); return; }
  if (b.dataset.a && b.dataset.a.startsWith('pl')) { placeAction(b.dataset.a); return; }
  const f = S.sel && feat(S.sel);
  switch (b.dataset.a) {
    case 'pop': S.pts.pop(); break;
    case 'done': completePoints(); break;
    case 'gpspt':
      if (!S.gps) { startGps(); toast('위치를 찾는 중입니다. 잠시 후 다시 눌러 주세요.'); return; }
      S.pts.push([S.gps.lon, S.gps.lat]); toast(`현위치 점 추가 (오차 약 ${Math.round(S.gps.acc)}m)`); break;
    case 'mpop': S.measure.pop(); break;
    case 'mclear': S.measure = []; break;
    case 'props': openProps(f); return;
    case 'edit': S.editing = true; S.vsel = null; toast('꼭짓점 편집 중입니다.'); break;
    case 'edone': S.editing = false; S.vsel = null; break;
    case 'hole': setTool('hole'); return;
    case 'mark': S.msel = null; setTool('mark'); return;
    case 'mdone': S.msel = null; setTool('select'); return;
    case 'mclose': S.msel = null; break;
    case 'mcol': {
      S.mcolor = MARK_COLORS[(MARK_COLORS.indexOf(S.mcolor) + 1) % MARK_COLORS.length];
      const k = markOf(S.msel); if (k && k.color !== S.mcolor) { pushHist(); k.color = S.mcolor; changed(); }
      break;
    }
    case 'mdel': if (S.msel) delMark(S.msel); return;
    case 'medit': { const k = markOf(S.msel); if (k) textBox(feat(S.msel.f), null, k); return; }
    case 'mall':
      confirmBox(`${labelOf(f)} 안의 선·원·글자 ${(f.marks || []).length}개를 모두 지울까요?`, '모두 지우기', () => {
        pushHist(); f.marks = []; S.msel = null; changed(); renderCtx();
      }); return;
    case 'del':
      confirmBox(`${labelOf(f)}을(를) 삭제할까요?`, '삭제', () => {
        pushHist(); S.features = S.features.filter(x => x !== f); S.sel = null; changed(); renderCtx();
      }); return;
    case 'vdel': {
      const r = f.rings[S.vsel.r];
      if (r.length <= 3) { toast(S.vsel.r ? '점이 3개뿐이라 지울 수 없습니다. 제외지 전체를 삭제하세요.' : '점이 3개뿐이라 더 지울 수 없습니다.'); return; }
      pushHist(); r.splice(S.vsel.i, 1); S.vsel = null; changed(); break;
    }
    case 'hdel': pushHist(); f.rings.splice(S.vsel.r, 1); S.vsel = null; changed(); break;
  }
  map.redraw(); renderCtx();
});

$('#ctx').addEventListener('input', e => {
  if (e.target.id !== 'plRot' || !S.place) return;
  S.place.rot = -(+e.target.value) * Math.PI / 180; S.place.inside = null;
  $('#plDeg').textContent = `${e.target.value}°`; map.redraw();
});
document.querySelectorAll('#tools [data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#undoBtn').addEventListener('click', undo);
$('#redoBtn').addEventListener('click', redo);
function updTools() { $('#undoBtn').disabled = !S.undo.length; $('#redoBtn').disabled = !S.redo.length; }

// ---------- 시트(속성·메뉴·대화상자) ----------
const back = $('#sheetBack'), sheet = $('#sheet');
let onClose = null;
function openSheet(html, close) { sheet.innerHTML = html; back.classList.add('show'); onClose = close || null; }
function closeSheet() { back.classList.remove('show'); const c = onClose; onClose = null; c && c(); }
back.addEventListener('click', e => { if (e.target === back) closeSheet(); });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function openProps(f, isNew) {
  let color = f.props.COLOR;
  openSheet(`<h2>${isNew ? '새 소반 속성' : '소반 속성'}</h2>
    <div class="row"><div><label for="pIm">임반</label><input type="text" id="pIm" inputmode="numeric" value="${esc(splitNo(f.props.IMBAN)[0])}"></div>
    <div><label for="pIm2">보조임반</label><input type="text" id="pIm2" inputmode="numeric" value="${esc(splitNo(f.props.IMBAN)[1])}"></div>
    <div><label for="pSo">소반</label><input type="text" id="pSo" inputmode="numeric" value="${esc(splitNo(f.props.SOBAN)[0])}"></div>
    <div><label for="pSo2">보조소반</label><input type="text" id="pSo2" inputmode="numeric" value="${esc(splitNo(f.props.SOBAN)[1])}"></div></div>
    <p class="empty" id="pNo">표기: ${esc(labelOf(f))}</p>
    <label for="pBi">비고</label><textarea id="pBi" placeholder="예: 2027년 어린나무가꾸기 대상지">${esc(f.props.BIGO)}</textarea>
    <label>색상</label><div class="sw" id="pSw">${PALETTE.map(c => `<button style="background:${c}" data-c="${c}" class="${c === color ? 'on' : ''}" aria-label="색상 ${c}"></button>`).join('')}
    <input type="color" id="pCc" value="${esc(color)}" aria-label="직접 고르기"></div>
    <div class="area">면적 <b>${fmtHa(areaOf(f))}</b> (${Math.round(areaOf(f) * 10000).toLocaleString()}㎡)${f.rings.length > 1 ? ` · 제외지 ${f.rings.length - 1}곳 제외` : ''}</div>
    <div class="btns">${isNew ? '<button class="btn del" id="pDel">그린 것 취소</button>' : ''}<button class="btn pri" id="pOk">저장</button></div>`);
  $('#pSw').addEventListener('click', e => {
    const b = e.target.closest('button[data-c]'); if (!b) return;
    color = b.dataset.c; document.querySelectorAll('#pSw button').forEach(x => x.classList.toggle('on', x === b));
  });
  ['#pIm', '#pIm2', '#pSo', '#pSo2'].forEach(id => $(id).addEventListener('input', () => {
    $('#pNo').textContent = '표기: ' + noFull(joinNo($('#pIm').value, $('#pIm2').value), joinNo($('#pSo').value, $('#pSo2').value));
  }));
  $('#pCc').addEventListener('input', e => { color = e.target.value; document.querySelectorAll('#pSw button').forEach(x => x.classList.remove('on')); });
  $('#pOk').addEventListener('click', () => {
    const np = { IMBAN: joinNo($('#pIm').value, $('#pIm2').value), SOBAN: joinNo($('#pSo').value, $('#pSo2').value), BIGO: $('#pBi').value.trim(), COLOR: color };
    if (JSON.stringify(np) !== JSON.stringify(f.props)) { if (!isNew) pushHist(); Object.assign(f.props, np); }
    closeSheet(); changed(); renderCtx();
  });
  if (isNew) $('#pDel').addEventListener('click', () => {
    S.features = S.features.filter(x => x !== f); S.undo.pop(); S.sel = null; closeSheet(); changed(); renderCtx();
  });
}

function confirmBox(msg, okText, ok) {
  openSheet(`<h2>${esc(msg)}</h2><div class="btns"><button class="btn" id="cNo">취소</button><button class="btn del" id="cYes">${esc(okText)}</button></div>`);
  $('#cNo').addEventListener('click', closeSheet);
  $('#cYes').addEventListener('click', () => { closeSheet(); ok(); });
}

function renameBox() {
  openSheet(`<h2>도면 이름</h2><input type="text" id="nIn" value="${esc(S.name)}" placeholder="예: 2027 양양 숲가꾸기">
    <div class="btns"><button class="btn pri" id="nOk">저장</button></div>`);
  $('#nOk').addEventListener('click', () => { S.name = $('#nIn').value.trim() || '새 도면'; closeSheet(); updTitle(); save(); });
}
function updTitle() {
  const tot = S.features.reduce((s, f) => s + areaOf(f), 0);
  $('#title').innerHTML = `${esc(S.name)}<small>${S.features.length}개 소반 · ${tot.toFixed(2)}ha</small>`;
}

const mi = (icon, a, t, sub, tog) => `<button data-m="${a}"><svg class="i"><use href="#i-${icon}"/></svg><span>${t}${sub ? `<small>${sub}</small>` : ''}</span>${tog !== undefined ? `<span class="tog ${tog ? 'on' : ''}"></span>` : ''}</button>`;
function openMenu() {
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.zip', { type: 'application/zip' })] }));
  openSheet(`<h2>메뉴</h2><div class="menu">
    ${mi('photo', 'survey', '현장 사진 예찰', `${SURVEY.length}건 · 재선충·수종·산불 등 사진 찍으면 좌표·임소반 표시`)}
    ${mi('flag', 'plots', '완료 표준지 검사', `${PLOTS.length}개소 · 위치 찍고 조사야장 저장 · 한글·엑셀 내보내기`)}
    ${mi('photo', 'photo', '사진으로 도면 만들기', '도면 사진 + 임소반 + 면적 → 같은 모양 소반 자동 생성')}
    ${mi('down', 'export', 'SHP 내보내기', 'EPSG:5179 · zip 파일로 휴대폰에 저장')}
    ${canShare ? mi('share', 'share', 'SHP 보내기', '카카오톡·메일 등으로 PC에 전달') : ''}
    ${mi('track', 'tracks', '궤적 목록', `${TRACKS.length}개 · 움직인 자리 기록 · SHP로 저장·보내기`)}
    ${mi('gps', 'coords', '좌표(도분초) 기록 목록', `${COORDS.length}개 · CSV로 저장·보내기`)}
    ${mi('down', 'offline', '오프라인 지도 받기', '인터넷 없는 산에서도 위성사진·GPS 사용')}
    ${mi('up', 'import', 'SHP 불러오기', 'QGIS에서 만든 zip 또는 shp·dbf·prj 파일')}
    ${mi('layers', 'layers', '불러온 레이어 관리', `${S.refs.length}개`)}
    ${mi('text', 'rename', '도면 이름 바꾸기', esc(S.name))}
    ${mi('pen', 'pen', '펜 전용 그리기', '켜면 손가락은 지도 이동, 펜만 그리기', S.settings.penOnly)}
    ${mi('edit', 'area', '지도에 면적 표시', '', S.settings.showArea)}
    ${mi('new', 'new', '새 도면 시작', '현재 도면을 지움')}
    ${mi('help', 'help', '사용 방법')}
    ${mi('info', 'info', '앱 정보·저작권', '만든이 산림청 양양국유림관리소 류진')}
  </div>
  <p class="empty" style="text-align:center;font-size:12px;line-height:1.6">만든이 산림청 양양국유림관리소 류진<br>만든 날짜 2026. 12. 1. · 고친 날짜 2026. 12. 30.<br>ⓒ 2026 산림청 양양국유림관리소 류진. All rights reserved.</p>`);
  sheet.querySelector('.menu').addEventListener('click', e => {
    const b = e.target.closest('button[data-m]'); if (!b) return;
    const a = b.dataset.m;
    if (a === 'pen' || a === 'area') {
      const k = a === 'pen' ? 'penOnly' : 'showArea';
      S.settings[k] = !S.settings[k]; b.querySelector('.tog').classList.toggle('on', S.settings[k]);
      save(); map.redraw(); renderCtx(); return;
    }
    closeSheet();
    ({ survey: () => openSurvey(), plots: openPlots, tracks: openTracks, photo: openPhotoMake, export: () => exportShp(false), share: () => exportShp(true), import: () => $('#fileIn').click(), layers: openLayers, coords: openCoordList, offline: openOffline, rename: renameBox, new: newDrawing, help: openHelp, info: openInfo })[a]();
  });
}
$('#menuBtn').addEventListener('click', openMenu);
$('#title').addEventListener('click', renameBox);

function newDrawing() {
  confirmBox('현재 도면을 지우고 새로 시작할까요? 내보내지 않은 내용은 사라집니다.', '새로 시작', () => {
    S.features = []; S.undo = []; S.redo = []; S.sel = null; S.editing = false; S.name = '새 도면'; S.nextId = 1;
    changed(); updTitle(); renderCtx();
  });
}

function openInfo() {
  openSheet(`<h2>앱 정보·저작권</h2><div class="info">
    <p><b>앱 이름</b> 산림 도면</p>
    <p><b>만든이</b> 산림청 양양국유림관리소 류진</p>
    <p><b>만든 날짜</b> 2026. 12. 1.</p>
    <p><b>고친 날짜</b> 2026. 12. 30. (해발고도 고정 표시, 궤적표기: 움직인 자리를 선으로 그려 저장)</p>
    <p>ⓒ 2026 산림청 양양국유림관리소 류진. All rights reserved.</p>
    <p style="color:#56665b;font-size:13px">이 앱의 저작권은 만든이에게 있습니다. 만든이의 허락 없이 복사·배포·고쳐 쓰기를 할 수 없습니다.</p>
  </div><div class="btns"><button class="btn pri" id="iOk">확인</button></div>`);
  $('#iOk').addEventListener('click', closeSheet);
}

function openHelp() {
  openSheet(`<h2>사용 방법</h2><div class="help">
    <p><b>해발고도</b> — 화면 왼쪽 위에 지금 있는 곳의 해발고도(m)가 늘 보입니다. 위치(GPS)를 허용해 두면 앱을 열 때 저절로 켜지고, 꺼져 있으면 눌러서 켭니다. 안드로이드 휴대폰의 위성 고도는 해발보다 25m쯤 높게 나오므로 우리나라 지오이드 값으로 고쳐서 보여 줍니다. 위성 고도라 산속에서는 10~30m쯤 틀릴 수 있습니다. 표고를 아는 곳(정상석·삼각점)에서 해발 칸을 누르고 그 높이를 넣으면 맞춰집니다. 측량용으로는 쓰지 마세요.</p>
    <p><b>궤적표기</b> — 지도 오른쪽 구불구불한 선 단추를 누르면 기록이 시작되고, 내가 움직인 자리가 빨간 선으로 그려집니다. 다시 누르면 멈추고 휴대폰에 저장됩니다. 저장한 궤적은 주황 선으로 보이며, 메뉴 → 궤적 목록에서 보기·숨기기·이름 바꾸기·삭제와 SHP(EPSG:5179) 저장·보내기를 할 수 있습니다. 기록하는 동안에는 화면이 저절로 꺼지지 않습니다. 전원 단추로 화면을 끄거나 다른 앱을 열면 그동안은 기록되지 않으며, 그 사이는 선을 잇지 않고 띄워 둡니다.</p>
    <p><b>현장 사진 예찰</b> — 지도 오른쪽 사진기 단추를 누르면 바로 카메라가 열립니다. 사진을 찍으면 GPS 위성으로 잡은 그 자리의 좌표(도분초·X·Y)와 임소반·소재지가 자동으로 들어가고, 분류(재선충병 의심목·수종 사진·산불 예찰·기타 병해충·산림 훼손·기타 현장)를 고른 뒤 저장하면 위성사진 위에 분류별 색 핀으로 표시됩니다. 재선충병 의심목은 수종·증상·본수·흉고직경·조치 상태를 적을 수 있고, 방제를 마치지 않은 의심목이 있는 소반은 빨간 점선으로 칠해져 한눈에 보입니다. 필요한 분류는 「분류 목록 관리」에서 더 만들 수 있습니다. 앨범 사진도 넣을 수 있으며, 사진에 위치가 들어 있으면 그 자리에 표시됩니다. 지도에서 핀을 누르면 기록이 열리고, 목록의 ◎ 단추는 모든 기록을 지도에 한 번에 보여 줍니다. 「내보내기」를 누르면 사진·목록(CSV)·QGIS 점 SHP(EPSG:5179)를 zip 하나로 저장하거나 보낼 수 있습니다.</p>
    <p><b>완료 표준지 검사</b> — 지도 오른쪽 깃발 단추(또는 메뉴 → 완료 표준지 검사)를 누르고 「＋ 표준지 추가」를 누르면 GPS 위성으로 현재 위치를 바로 찍어 위도·경도를 도분초로 저장합니다. 사업 종류(어린나무가꾸기·솎아베기·간벌·풀베기·덩굴제거)를 고르면 숲가꾸기 설계·감리 및 사업시행 지침의 별지 서식 항목이 나옵니다. 본수는 ＋·− 단추로 세고, 솎아베기는 직경을 넣고 표식(◎·○·×)을 누르면 한 줄씩 들어갑니다. 저장한 표준지는 지도에 깃발로 보이고, 목록의 「조사야장 내보내기」에서 한글(hwpx) 또는 엑셀(xlsx)을 골라 저장하거나 보낼 수 있습니다.</p>
    <p><b>사진으로 도면 만들기</b> — 메뉴 → 사진으로 도면 만들기. 도면 사진을 찍고, 임소반과 면적(ha)을 넣은 뒤 사진에서 구역 안쪽을 한 번 누르면 노란 모양이 잡힙니다. 확인을 누르면 그 모양을 면적에 맞게 키워 소반 위에 자동으로 맞춰 놓습니다. 끌어서 옮기고 막대로 돌린 뒤 확정하면 소반이 만들어지고 바로 SHP로 내보낼 수 있습니다. 선이 끊겨 잘 안 잡히면 「점 찍기」로 꼭짓점을 직접 찍으세요. 점 찍기에서는 첫 점을 다시 눌러 모양을 닫은 뒤, 같은 화면 옆에 다른 모양을 계속 찍을 수 있습니다. 다 그리고 「다음」을 누르면 그린 모양들이 사진 속 위치 그대로 함께 놓이고, 확정하면 모양마다 따로 소반이 만들어집니다. 확정한 뒤 「같은 사진으로 하나 더」를 누르면 같은 사진에서 다른 소반을 이어서 만들 수 있습니다. 이미 만든 모양은 사진 위에 하늘색으로 보입니다. 사진은 종이 바로 위에서 반듯하게 찍어야 모양이 정확합니다.</p>
    <p><b>임소반 표기·검색</b> — 산림청 규정대로 임반-보조임반-소반-보조소반으로 씁니다. 40임반 11소반은 「40-0-11-0」입니다. 검색칸에 「40-0-11-0」을 넣고 찾기를 누르세요. 「40-11」처럼 줄여 써도 찾고, 「40」만 넣으면 40임반 전체를 찾습니다. 「현북 194-1-2-0」처럼 경영계획구 이름을 앞에 붙이면 그 구역에서만 찾습니다.</p>
    <p><b>임도</b> — 이름에 「임도」가 들어간 SHP를 불러오면 파란 선으로 보입니다. 레이어 관리에서 색 점을 누르면 다른 색으로 바꿀 수 있습니다.</p>
    <p><b>소반 그리기</b> — 자유곡선은 손가락이나 펜으로 경계를 한 번에 둘러 그립니다. 점 찍기는 꼭짓점을 차례로 누르고, 첫 점을 다시 누르면 완성됩니다. 다른 소반의 꼭짓점 가까이 누르면 그 점에 붙습니다.</p>
    <p><b>제외지</b> — 소반을 선택한 뒤 제외지 경계를 소반 안쪽에 그리면 구멍이 뚫리고 면적에서 빠집니다.</p>
    <p><b>선·원·글자</b> — 소반을 누르고 "선·원·글자"를 누르세요. 선은 그으면 되고, 원은 가운데를 누른 채 바깥으로 끌어 크기를 정하고, 글자는 넣을 자리를 누릅니다. 그린 것을 누르면 선택되어 삭제하거나 색을 바꿀 수 있습니다. SHP로 내보내면 선·원·글자가 레이어로 따로 저장됩니다.</p>
    <p><b>수정</b> — 선택·이동에서 소반을 누르고 꼭짓점 편집을 누르세요. 점을 끌어 옮기고, 점을 눌러 삭제합니다.</p>
    <p><b>지도 이동</b> — 그리는 중에는 두 손가락으로 움직이고 확대합니다. 메뉴의 펜 전용 그리기를 켜면 손가락 한 개로도 움직입니다.</p>
    <p><b>QGIS로 보내기</b> — 메뉴의 SHP 내보내기로 zip을 저장하거나 SHP 보내기로 PC에 전달합니다. QGIS에서 zip을 그대로 끌어다 놓으면 EPSG:5179로 열립니다.</p>
    <p><b>좌표(도분초)</b> — 오른쪽 「XY」 버튼을 누르면 화면 아래에 위도·경도(도분초)와 X·Y(EPSG:5179, m)가 나옵니다. 「내 위치」는 GPS 위성으로 잡은 현재 위치, 「화면 가운데」는 지도 가운데 십자(+) 자리의 좌표입니다. 「복사」로 글자를 복사하고, 「기록」을 누르면 번호가 붙어 저장되며 지도에 주황 점으로 표시됩니다. 메뉴의 좌표 기록 목록에서 메모를 달고 CSV로 저장·보내기를 할 수 있습니다.</p>
    <p><b>진행 방향 따라가기</b> — 지도 오른쪽 맨 위 나침반 단추를 누르면 내비게이션처럼 내가 가는 방향이 화면 위쪽이 되도록 지도가 함께 돌고, 내 위치를 따라 움직입니다. 걸을 때는 GPS 진행 방향을, 멈춰 서 있을 때는 휴대폰 나침반을 씁니다. 나침반 단추의 빨간 바늘은 늘 실제 북쪽을 가리킵니다. 손가락으로 지도를 옮기면 따라가기가 잠시 멈추고(단추에 점선 테두리), 단추를 다시 누르면 다시 따라갑니다. 따라가는 중에 한 번 더 누르면 북쪽이 위인 원래 지도로 돌아갑니다. 따라가는 동안에는 화면이 꺼지지 않습니다. 나침반이 틀어지면 휴대폰을 8자로 몇 번 돌려 맞춰 주세요.</p>
    <p><b>인터넷 없는 곳의 GPS</b> — 위치는 인터넷이 아닌 위성으로 잡으므로 와이파이·데이터가 안 터지는 산에서도 됩니다. 휴대폰 위치(GPS)를 켜 두고, 처음 잡을 때는 하늘이 트인 곳에서 1~3분 기다려 주세요. 오차(±m)가 10m 안쪽으로 줄어든 뒤 기록하는 것이 좋습니다.</p>
    <p><b>오프라인 지도</b> — 메뉴의 오프라인 지도 받기로 인터넷이 될 때 위성사진을 저장해 두세요. 산속에서 인터넷이 끊기면 저장된 사진이 나오고, GPS 버튼으로 현재 위치를 볼 수 있습니다. 화면 왼쪽 위에 "오프라인" 표시가 뜹니다.</p>
    <p><b>경영계획구 경계</b> — 레이어 버튼 → 경계 파일 넣기로 「경영계획구경계.json」을 한 번 넣어 두면 양양·현북·만월산 소반 경계가 표시됩니다. 선택·이동 상태에서 경계 안을 누르면 임반·소반·면적이 나오고, 소반을 그릴 때 경계 꼭짓점에 붙습니다. 레이어 버튼에서 끄고 켤 수 있습니다.</p>
    <p><b>QGIS에서 가져오기</b> — SHP 불러오기로 zip이나 shp·dbf·prj 파일을 함께 고릅니다. IMBAN·SOBAN 필드가 있으면 편집용 도면으로 넣을 수 있습니다.</p>
  </div><div class="btns"><button class="btn pri" id="hOk">확인</button></div>`);
  $('#hOk').addEventListener('click', closeSheet);
}

// ---------- 내보내기 ----------
function fileBase() {
  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return (S.name.replace(/[\\/:*?"<>|\s]+/g, '_') || '도면') + '_' + ymd;
}
async function exportShp(share) {
  if (!S.features.length) { toast('내보낼 소반이 없습니다.'); return; }
  const base = fileBase();
  const out = writeShapefile(S.features.map(f => ({ rings: f.rings, props: { ...f.props, IMSOBAN: labelOf(f), AREA_HA: +areaOf(f).toFixed(4) } })), 5179);
  const KS = ['shp', 'shx', 'dbf', 'prj', 'cpg'];
  const entries = KS.map(k => ({ name: `${base}.${k}`, data: out[k] }));
  // 소반 안 그림은 종류별로 따로 저장 (QGIS에서 레이어 3개로 열림)
  const all = S.features.flatMap(f => (f.marks || []).map(k => ({ f, k })));
  const row = ({ f, k }) => ({ IMBAN: f.props.IMBAN, SOBAN: f.props.SOBAN, IMSOBAN: labelOf(f), KIND: MARK_NAMES[k.type], TEXT: k.text || '', COLOR: k.color,
    LEN_M: k.type === 'line' ? +lineLen(k.pts).toFixed(1) : '', RAD_M: k.type === 'circle' ? k.r : '' });
  const layers = [
    ['선', 3, all.filter(x => x.k.type === 'line'), x => [x.k.pts]],
    ['원', 5, all.filter(x => x.k.type === 'circle'), x => [circleRing(x.k.c, x.k.r)]],
    ['글자', 1, all.filter(x => x.k.type === 'text'), x => x.k.p],
  ];
  for (const [nm, type, list, geom] of layers) {
    if (!list.length) continue;
    const o = writeShapes(type, list.map(geom), list.map(row), MARK_FIELDS, 5179);
    KS.forEach(k => entries.push({ name: `${base}_${nm}.${k}`, data: o[k] }));
  }
  const zip = makeZip(entries);
  const d = new Date(), hm = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  // 일부 브라우저가 한글 다운로드 이름을 무시하므로 zip 이름은 영문, 안의 SHP는 도면 이름 사용
  const file = new File([zip], `forestmap_${base.slice(-8)}_${hm}.zip`, { type: 'application/zip' });
  if (share) {
    try { await navigator.share({ files: [new File([zip], base + '.zip', { type: 'application/zip' })], title: S.name }); return; }
    catch (e) { if (e.name === 'AbortError') return; toast('공유하지 못해 파일로 저장합니다.'); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click();
  setTimeout(() => a.remove(), 1000);
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`${file.name} 저장 (다운로드 폴더) · QGIS 레이어 이름: ${base}`);
}

// ---------- 불러오기 ----------
$('#fileIn').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  try {
    const groups = new Map();
    const put = (name, data) => {
      const m = name.match(/^(.*)\.(shp|dbf|prj|cpg|shx)$/i); if (!m) return;
      const base = m[1].split('/').pop();
      if (!groups.has(base)) groups.set(base, {});
      groups.get(base)[m[2].toLowerCase()] = data;
    };
    for (const f of files) {
      const u8 = new Uint8Array(await f.arrayBuffer());
      if (/\.zip$/i.test(f.name)) for (const [n, d] of await readZip(u8)) put(n, d);
      else put(f.name, u8);
    }
    const loaded = [];
    for (const [name, g] of groups) {
      if (!g.shp) continue;
      const r = readShapefile(g);
      if (r.error) { toast(`${name}: ${r.error}`); continue; }
      if (!g.prj) toast(`${name}: prj 파일이 없어 좌표계를 추정했습니다.`);
      loaded.push({ name, ...r });
    }
    if (!loaded.length) { toast('shp 파일을 찾지 못했습니다. zip 또는 shp·dbf·prj를 함께 골라 주세요.'); return; }
    for (const L of loaded) await placeLayer(L);
  } catch (err) { toast('불러오지 못했습니다: ' + err.message); }
});

const pick = (p, keys) => { for (const k of keys) if (p[k] !== undefined && p[k] !== '') return String(p[k]); return ''; };
function placeLayer(L) {
  return new Promise(resolve => {
    const polys = L.features.filter(f => f.type === 'polygon');
    const isMark = /_(선|원|글자)$/.test(L.name); // 이 앱에서 내보낸 선·원·글자는 참고 레이어로
    const hasKeys = !isMark && polys.length && polys.some(f => pick(f.props, ['IMBAN', '임반', 'SOBAN', '소반']));
    const asRef = () => {
      S.refs.push({ name: L.name, color: isRoad(L.name) ? ROAD_COLOR : REF_COLORS[S.refs.length % REF_COLORS.length], visible: true, features: L.features });
      saveRefs(); fitTo(L.features); map.redraw(); toast(`${L.name} 레이어를 불러왔습니다 (${L.features.length}개).`); resolve();
    };
    const asEdit = () => {
      pushHist();
      for (const f of polys) {
        const c = pick(f.props, ['COLOR', '색상']);
        S.features.push({ id: S.nextId++, rings: f.rings, props: {
          IMBAN: pick(f.props, ['IMBAN', '임반']), SOBAN: pick(f.props, ['SOBAN', '소반']), BIGO: pick(f.props, ['BIGO', '비고']),
          COLOR: /^#[0-9a-f]{6}$/i.test(c) ? c : PALETTE[S.features.length % PALETTE.length] } });
      }
      changed(); updTitle(); fitTo(polys); toast(`${polys.length}개 소반을 편집용 도면에 넣었습니다.`); resolve();
    };
    if (!hasKeys) return asRef();
    openSheet(`<h2>${esc(L.name)}</h2><p>임반·소반 정보가 있는 도면입니다 (${polys.length}개). 어떻게 불러올까요?</p>
      <div class="btns"><button class="btn" id="iRef">참고 레이어로 보기</button><button class="btn pri" id="iEd">편집용 도면에 넣기</button></div>`, resolve);
    $('#iRef').addEventListener('click', () => { onClose = null; closeSheet(); asRef(); });
    $('#iEd').addEventListener('click', () => { onClose = null; closeSheet(); asEdit(); });
  });
}

function boundsOf(feats) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = ([x, y]) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  for (const f of feats) {
    if (f.rings) f.rings.forEach(r => r.forEach(add));
    else if (f.parts) f.parts.forEach(r => r.forEach(add));
    else if (f.point) add(f.point);
  }
  return b[0] === Infinity ? null : b;
}
function fitTo(feats) { const b = boundsOf(feats); if (b) map.fitBounds(b); }

function openLayers() {
  const list = S.refs.length ? S.refs.map((L, i) => `<div class="lyr">
      <input type="checkbox" data-v="${i}" ${L.visible ? 'checked' : ''} aria-label="보이기">
      <button class="dot" data-c="${i}" style="background:${esc(L.color)}" aria-label="색 바꾸기"></button>
      <span class="nm">${esc(L.name)} <small>(${L.features.length})</small></span>
      <button class="sm" data-g="${i}">이동</button><button class="sm" data-d="${i}">삭제</button></div>`).join('')
    : '<p class="empty">불러온 레이어가 없습니다. 메뉴의 SHP 불러오기로 추가하세요.</p>';
  const bm = Object.entries(BASEMAPS).map(([k, v]) => `<button class="sm" data-b="${k}" style="${S.settings.basemap === k ? 'background:#173324;color:#fff' : ''}">${v.name}</button>`).join(' ');
  const blist = S.base.length ? S.base.map((L, i) => `<div class="lyr">
      <input type="checkbox" data-bv="${i}" ${L.visible ? 'checked' : ''} aria-label="보이기">
      <span class="dot" style="background:${esc(L.color)}"></span>
      <span class="nm">${esc(L.name)} <small>(${L.features.length})</small></span>
      <button class="sm" data-bg="${i}">이동</button></div>`).join('') : '<p class="empty">아직 넣지 않았습니다. 「경영계획구경계.json」 파일을 휴대폰에 받은 뒤 아래 버튼으로 넣어 주세요.</p>';
  const bbtn = `<div style="margin-top:8px"><button class="sm" id="bAdd">${S.base.length ? '경계 파일 바꾸기' : '경계 파일 넣기'}</button>${S.base.length ? ' <button class="sm" id="bDel">경계 지우기</button>' : ''}</div>`;
  openSheet(`<h2>레이어</h2><label>배경지도</label><div>${bm}</div><label>관할 경영계획구 경계</label>${blist}${bbtn}<label>불러온 레이어${S.refs.length ? ' · 색 점을 누르면 색이 바뀝니다' : ''}</label>${list}
    <div class="btns"><button class="btn pri" id="lOk">닫기</button></div>`);
  sheet.addEventListener('click', layerClick);
  onClose = () => sheet.removeEventListener('click', layerClick);
  $('#lOk').addEventListener('click', closeSheet);
}
function layerClick(e) {
  const t = e.target;
  if (t.dataset.bv !== undefined) { const L = S.base[+t.dataset.bv]; L.visible = t.checked; S.settings.baseVis[L.key] = t.checked; save(); map.redraw(); }
  else if (t.dataset.bg !== undefined) { fitTo(S.base[+t.dataset.bg].features); closeSheet(); }
  else if (t.id === 'bAdd') { closeSheet(); $('#baseIn').click(); }
  else if (t.id === 'bDel') { closeSheet(); confirmBox('경영계획구 경계를 앱에서 지울까요? 다시 넣을 수 있습니다.', '지우기', removeBase); }
  else if (t.dataset.v !== undefined) { S.refs[+t.dataset.v].visible = t.checked; saveRefs(); map.redraw(); }
  else if (t.dataset.c !== undefined) {
    const L = S.refs[+t.dataset.c], k = REF_CHOICES.indexOf(L.color);
    L.color = REF_CHOICES[(k + 1) % REF_CHOICES.length]; L.userColor = true;
    t.style.background = L.color; saveRefs(); map.redraw();
  }
  else if (t.dataset.g !== undefined) { fitTo(S.refs[+t.dataset.g].features); closeSheet(); }
  else if (t.dataset.d !== undefined) { S.refs.splice(+t.dataset.d, 1); saveRefs(); map.redraw(); closeSheet(); openLayers(); }
  else if (t.dataset.b) { setBasemap(t.dataset.b); closeSheet(); openLayers(); }
}
function setBasemap(k) {
  S.settings.basemap = k; map.basemap = BASEMAPS[k]; map.redraw(); save();
}
$('#baseBtn').addEventListener('click', () => {
  const keys = Object.keys(BASEMAPS), k = keys[(keys.indexOf(S.settings.basemap) + 1) % keys.length];
  setBasemap(k); toast('배경지도: ' + BASEMAPS[k].name);
});
$('#fitBtn').addEventListener('click', () => {
  const all = [...S.features, ...S.refs.filter(L => L.visible).flatMap(L => L.features)];
  if (!all.length) {
    const bf = S.base.filter(L => L.visible).flatMap(L => L.features);
    if (bf.length) { fitTo(bf); return; }
    toast('표시할 도면이 없습니다.'); return;
  }
  fitTo(all);
});

// ---------- GPS ----------
// 인터넷이 없어도 휴대폰 GPS(위성)만으로 위치를 잡음. 인터넷 없이 처음 잡을 때는 1~3분 걸릴 수 있어 시간 제한을 두지 않음
function startGps(quiet) {
  if (!navigator.geolocation) { toast('이 기기에서는 위치를 쓸 수 없습니다.'); return; }
  if (S.gpsWatch !== null) return;
  S.follow = !quiet; S.quiet = !!quiet; S.gpsStart = Date.now(); S.gpsErr = ''; $('#gpsBtn').classList.add('on');
  S.gpsWatch = navigator.geolocation.watchPosition(pos => {
    const first = !S.gps, c = pos.coords;
    const t = pos.timestamp || Date.now();
    // alt는 해발고도(m): 위성 고도에서 지오이드고를 빼고 출렁임을 줄인 값
    const h0 = smoothAlt(seaLevel(c.altitude, c.longitude, c.latitude), t);
    S.gps = { lon: c.longitude, lat: c.latitude, acc: c.accuracy, alt: h0 == null ? null : h0 + (S.settings.altAdj || 0), h0, altAcc: c.altitudeAccuracy, t };
    S.gpsErr = '';
    if ((first && !S.quiet) || S.follow) { map.setView([S.gps.lon, S.gps.lat], first ? Math.max(map.zoom, 16) : undefined); S.follow = false; }
    navGps(c); trackGps(S.gps);
    map.redraw(); updCoord(); updAlt();
  }, err => {
    if (err.code === 1) { toast('위치 권한을 허용해 주세요 (크롬 설정 → 사이트 설정 → 위치).'); if (isTracking()) stopTrack(true); stopGps(); return; }
    // 잠깐 신호를 놓친 것은 계속 기다림
    S.gpsErr = '위성 신호가 약합니다. 하늘이 트인 곳으로 옮겨 주세요.'; updCoord();
  }, { enableHighAccuracy: true, maximumAge: 1000 });
  updCoord(); updAlt();
}
function stopGps() {
  if (NAV.on) navOff();
  if (S.gpsWatch !== null) navigator.geolocation.clearWatch(S.gpsWatch);
  S.gpsWatch = null; S.gps = null; $('#gpsBtn').classList.remove('on'); resetAlt(); map.redraw(); updCoord(); updAlt();
}
$('#gpsBtn').addEventListener('click', () => {
  if (NAV.on) { navResume(); return; } // 따라가는 중에는 내 위치로 다시 맞춤
  if (S.gpsWatch === null) startGps();
  else if (S.quiet) { S.quiet = false; if (S.gps) map.setView([S.gps.lon, S.gps.lat], Math.max(map.zoom, 16)); else { S.follow = true; toast('위치를 찾는 중입니다.'); } }
  else if (S.gps && map.project(S.gps.lon, S.gps.lat).some((v, i) => Math.abs(v - (i ? map.h : map.w) / 2) > 30)) map.setView([S.gps.lon, S.gps.lat]);
  else if (isTracking()) toast('궤적을 기록하는 중에는 GPS를 끌 수 없습니다.');
  else stopGps();
});

// ---------- 해발고도 (화면 왼쪽 위에 늘 표시) ----------
function updAlt() {
  const b = $('#altBox'), g = S.gps, old = g && Date.now() - g.t > 30000;
  b.classList.toggle('old', !g || old || g.alt == null);
  b.innerHTML = '해발 ' + (S.gpsWatch === null ? '<small>눌러서 켜기</small>' : !g ? '<small>위치 찾는 중</small>' : g.alt == null ? '<small>고도 신호 대기</small>' : `<b>${Math.round(g.alt).toLocaleString()}</b>m`);
}
setInterval(updAlt, 5000);
$('#altBox').addEventListener('click', () => {
  if (S.gpsWatch === null) { startGps(); return; }
  const g = S.gps, adj = S.settings.altAdj || 0;
  openSheet(`<h2>해발고도</h2>
    <div class="area">지금 <b>${g && g.alt != null ? Math.round(g.alt).toLocaleString() + 'm' : '신호 대기'}</b>${g && g.altAcc ? ` · 높이 오차 약 ±${Math.round(g.altAcc)}m` : ''}</div>
    <p class="empty">위성으로 잡은 높이를 해발로 고친 값입니다. 산속에서는 10~30m쯤 틀릴 수 있어 참고용으로만 쓰세요.</p>
    <label for="aIn">표고를 아는 곳(정상석·삼각점)에 서 있으면 그 높이(m)를 넣어 맞추기</label>
    <input type="text" id="aIn" inputmode="decimal" placeholder="예: 412">
    <p class="empty">맞춘 값: ${adj ? (adj > 0 ? '+' : '') + adj.toFixed(1) + 'm' : '없음'}</p>
    <div class="btns">${adj ? '<button class="btn" id="aZero">맞춘 값 지우기</button>' : ''}<button class="btn" id="aNo">닫기</button><button class="btn pri" id="aOk">맞추기</button></div>`);
  const set = v => { S.settings.altAdj = v; if (S.gps && S.gps.h0 != null) S.gps.alt = S.gps.h0 + v; save(); closeSheet(); updAlt(); updCoord(); };
  $('#aNo').addEventListener('click', closeSheet);
  $('#aZero')?.addEventListener('click', () => { set(0); toast('맞춘 값을 지웠습니다.'); });
  $('#aOk').addEventListener('click', () => {
    const v = parseFloat($('#aIn').value.replace(/,/g, ''));
    if (isNaN(v) || v < -50 || v > 3000) { toast('높이를 숫자로 넣어 주세요.'); return; }
    if (!S.gps || S.gps.h0 == null) { toast('고도 신호가 잡힌 뒤에 맞춰 주세요.'); return; }
    const d = v - S.gps.h0;
    if (Math.abs(d) > 100) { toast(`지금 값과 ${Math.round(Math.abs(d))}m나 차이 납니다. 높이를 다시 확인해 주세요.`); return; }
    set(d); toast('해발고도를 맞췄습니다.');
  });
});

// ---------- 진행 방향 따라 돌기 (내비게이션처럼) ----------
// 켜면 내가 가는 방향이 화면 위쪽이 되도록 지도가 같이 돌고, 내 위치를 따라 지도가 움직임
// 방향은 ① 걸을 때(초속 1m 이상) GPS 진행 방향 ② 멈춰 있을 때 휴대폰 나침반 ③ 둘 다 없으면 지나온 길의 방향 순서로 씀
const NAV = { on: false, hold: false, comp: null, compT: 0, cx: null, cy: null, gpsHd: null, gpsHdT: 0, trk: null, trkHd: null, heading: null, oriOn: false, lock: null, warned: false };
const R2D = 180 / Math.PI;
const bearingOf = (a, b) => {
  const f1 = a[1] / R2D, f2 = b[1] / R2D, dl = (b[0] - a[0]) / R2D;
  return (Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) * R2D + 360) % 360;
};
function navGps(c) {
  const now = Date.now(), here = [c.longitude, c.latitude];
  if (c.heading != null && !isNaN(c.heading) && c.speed != null && c.speed >= 1) { NAV.gpsHd = c.heading; NAV.gpsHdT = now; }
  // 지나온 길로 방향 잡기 (오차보다 멀리 움직였을 때만)
  if (!NAV.trk) NAV.trk = here;
  else if (distM(NAV.trk, here) > Math.max(6, Math.min(c.accuracy || 10, 25))) { NAV.trkHd = bearingOf(NAV.trk, here); NAV.trk = here; }
  if (!NAV.on) return;
  navTurn();
  if (!NAV.hold) map.setView(here);
}
function navHeading() {
  const now = Date.now();
  if (NAV.gpsHd != null && now - NAV.gpsHdT < 4000) return NAV.gpsHd;
  if (NAV.comp != null && now - NAV.compT < 3000) return NAV.comp;
  return NAV.trkHd;
}
function navTurn() {
  const h = navHeading(); NAV.heading = h;
  if (h == null) return;
  const d = Math.abs(((h - map.bearingTo + 540) % 360) - 180);
  if (d > 3) map.setBearing(h); // 3도 안쪽 흔들림은 무시
}
// 휴대폰 나침반 (안드로이드 크롬: deviceorientationabsolute, 아이폰: webkitCompassHeading)
function onOri(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;
  if (h == null || isNaN(h)) return;
  h += (screen.orientation && screen.orientation.angle) || window.orientation || 0; // 가로 화면 보정
  const r = h / R2D, a = 0.2; // 흔들림 줄이기
  NAV.cx = NAV.cx == null ? Math.cos(r) : NAV.cx * (1 - a) + Math.cos(r) * a;
  NAV.cy = NAV.cy == null ? Math.sin(r) : NAV.cy * (1 - a) + Math.sin(r) * a;
  NAV.comp = (Math.atan2(NAV.cy, NAV.cx) * R2D + 360) % 360; NAV.compT = Date.now();
  if (NAV.on) navTurn();
}
async function startCompass() {
  if (NAV.oriOn || typeof window.DeviceOrientationEvent === 'undefined') return;
  // 아이폰은 허락을 받아야 나침반이 켜짐. 허락 창이 안 떠도(안드로이드 등) 나침반 신호는 그대로 받아 봄
  NAV.oriOn = true;
  try { if (typeof DeviceOrientationEvent.requestPermission === 'function') await DeviceOrientationEvent.requestPermission(); } catch { /* 계속 진행 */ }
  window.addEventListener('deviceorientationabsolute', onOri);
  window.addEventListener('deviceorientation', onOri);
}
function stopCompass() {
  window.removeEventListener('deviceorientationabsolute', onOri);
  window.removeEventListener('deviceorientation', onOri);
  NAV.oriOn = false; NAV.comp = null; NAV.cx = NAV.cy = null;
}
// 따라가는 동안 화면이 꺼지지 않게
async function keepAwake() {
  const on = NAV.on || isTracking(); // 따라가기나 궤적 기록 중 하나라도 켜져 있으면 유지
  try {
    if (on && !NAV.lock && navigator.wakeLock) NAV.lock = await navigator.wakeLock.request('screen');
    if (!on && NAV.lock) { await NAV.lock.release(); NAV.lock = null; }
  } catch { NAV.lock = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (NAV.on || isTracking())) { NAV.lock = null; keepAwake(); } });
function navOn() {
  NAV.on = true; NAV.hold = false; NAV.warned = false;
  if (S.gpsWatch === null) startGps();
  startCompass(); keepAwake();
  map.setOffY(Math.round(map.h * 0.2)); // 내 위치를 화면 아래쪽에 두어 앞쪽을 넓게 봄
  if (S.gps) map.setView([S.gps.lon, S.gps.lat]);
  navTurn(); updNavBtn();
  toast('진행 방향 따라가기 켬\n가는 방향이 위쪽이 됩니다.');
  setTimeout(() => { if (NAV.on && navHeading() == null) toast('방향을 찾는 중입니다.\n몇 걸음 걸으면 방향을 잡습니다.'); }, 4000);
}
function navOff() {
  const ctr = map.getCenter();
  NAV.on = false; NAV.hold = false;
  stopCompass(); keepAwake();
  map.setOffY(0); map.setView(ctr); map.setBearing(0);
  updNavBtn();
}
function navResume() {
  NAV.hold = false;
  if (S.gps) map.setView([S.gps.lon, S.gps.lat]);
  updNavBtn();
}
map.onUserPan = () => {
  if (!NAV.on || NAV.hold) return;
  NAV.hold = true; updNavBtn();
  if (!NAV.warned) { NAV.warned = true; toast('따라가기를 잠시 멈췄습니다.\n나침반 단추를 누르면 다시 따라갑니다.'); }
};
function updNavBtn() {
  const b = $('#navBtn');
  b.classList.toggle('on', NAV.on && !NAV.hold); b.classList.toggle('hold', NAV.on && NAV.hold);
  b.setAttribute('aria-label', NAV.on ? (NAV.hold ? '다시 따라가기' : '북쪽 위로 되돌리기') : '진행 방향 따라가기');
}
// 나침반 단추의 바늘은 늘 실제 북쪽을 가리킴
function updNeedle() { $('#navNeedle').style.transform = `rotate(${-map.bearing}deg)`; }
$('#navBtn').addEventListener('click', () => {
  if (!NAV.on) navOn();
  else if (NAV.hold) navResume();
  else navOff();
});

// ---------- 좌표 (도분초 · X·Y) ----------
// GPS는 WGS84 위경도를 주며, 우리나라 측지계(GRS80, Korea 2000)와 차이는 수 cm 이내라 그대로 씀
if (!S.settings.coordMode) S.settings.coordMode = 'gps';
function dmsParts(v) {
  const a = Math.abs(v);
  let d = Math.floor(a), m = Math.floor((a - d) * 60), sec = Math.round(((a - d) * 60 - m) * 600) / 10;
  if (sec >= 60) { sec = 0; m++; }
  if (m >= 60) { m = 0; d++; }
  return [d, m, sec];
}
// 화면용: N 38° 04′ 12.3″ / 복사·CSV용: 38°04'12.3"
function dms(v, pos, neg, plain) {
  const [d, m, sec] = dmsParts(v), h = v < 0 ? neg : pos, mm = String(m).padStart(2, '0'), ss = sec.toFixed(1).padStart(4, '0');
  return plain ? `${h} ${d}°${mm}'${ss}"` : `${h} ${d}° ${mm}′ ${ss}″`;
}
function coordNow() {
  if (S.settings.coordMode === 'gps') {
    if (!S.gps) return null;
    return { lon: S.gps.lon, lat: S.gps.lat, acc: S.gps.acc, alt: S.gps.alt, src: 'GPS' };
  }
  const [lon, lat] = map.getCenter();
  return { lon, lat, acc: null, alt: null, src: '화면' };
}
const xyOf = (lon, lat) => toTM(lon, lat, 5179);
const hms = t => { const d = new Date(t); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(v => String(v).padStart(2, '0')).join(':'); };
const ymdhm = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hms(t)}`; };
function coordText(c) {
  const [x, y] = xyOf(c.lon, c.lat);
  return `위도 ${dms(c.lat, 'N', 'S', true)}  경도 ${dms(c.lon, 'E', 'W', true)}\nX ${x.toFixed(1)}  Y ${y.toFixed(1)} (EPSG:5179)` + (c.acc != null ? `  오차 ±${Math.round(c.acc)}m` : '');
}
let coordTimer = null;
function updCoord() {
  const box = $('#coord'), on = !!S.settings.coord;
  box.classList.toggle('show', on); $('#xyBtn').classList.toggle('on', on);
  $('#cross').classList.toggle('show', on && S.settings.coordMode === 'center');
  clearInterval(coordTimer); coordTimer = null;
  if (!on) return;
  const gpsMode = S.settings.coordMode === 'gps', c = coordNow();
  let body;
  if (gpsMode && S.gpsWatch === null) {
    body = `<div class="cw">GPS가 꺼져 있습니다.</div><div class="cb"><button class="chip pri" data-c="gpson">위치 켜기</button></div>`;
  } else if (!c) {
    const sec = Math.round((Date.now() - (S.gpsStart || Date.now())) / 1000);
    body = `<div class="cw">위성 신호를 찾는 중… ${sec}초</div><div class="cs">${S.gpsErr || '인터넷 없이 처음 잡을 때는 하늘이 트인 곳에서 1~3분 걸릴 수 있습니다.'}</div>`;
    coordTimer = setInterval(updCoord, 1000);
  } else {
    const [x, y] = xyOf(c.lon, c.lat);
    const accCls = c.acc == null ? '' : c.acc <= 10 ? 'ok' : c.acc <= 30 ? 'mid' : 'bad';
    const sub = gpsMode
      ? `<span class="${accCls}">오차 ±${Math.round(c.acc)}m</span>${c.alt != null ? ` · 해발 ${Math.round(c.alt)}m` : ''} · ${hms(S.gps.t)}`
      : '십자(+) 자리 좌표 · 지도를 움직여 맞추세요';
    body = `<div class="cl"><span>위도</span>${dms(c.lat, 'N', 'S')}</div>
      <div class="cl"><span>경도</span>${dms(c.lon, 'E', 'W')}</div>
      <div class="cl xy"><span>X</span>${x.toFixed(1)} <span>Y</span>${y.toFixed(1)} <small>5179</small></div>
      <div class="cs">${sub}</div>
      <div class="cb"><button class="chip" data-c="copy">복사</button><button class="chip pri" data-c="rec">기록</button><button class="chip" data-c="list">목록 ${COORDS.length}</button></div>`;
  }
  box.innerHTML = `<div class="seg"><button data-c="gps" class="${gpsMode ? 'on' : ''}">내 위치</button><button data-c="center" class="${gpsMode ? '' : 'on'}">화면 가운데</button></div>${body}`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* 무시 */ } ta.remove();
  }
  toast('좌표를 복사했습니다.');
}
function saveCoords() { try { localStorage.setItem(COORD_KEY, JSON.stringify(COORDS)); } catch { toast('좌표를 휴대폰에 저장하지 못했습니다.'); } }
function recordCoord() {
  const c = coordNow(); if (!c) return;
  const [x, y] = xyOf(c.lon, c.lat);
  const n = COORDS.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  COORDS.push({ n, lon: c.lon, lat: c.lat, x, y, acc: c.acc, alt: c.alt, src: c.src, t: Date.now(), memo: '' });
  saveCoords(); map.redraw(); updCoord();
  toast(`${n}번 좌표를 기록했습니다.` + (c.acc != null && c.acc > 10 ? `\n오차가 ±${Math.round(c.acc)}m로 큽니다. 잠시 뒤 다시 기록해 보세요.` : ''));
}
$('#coord').addEventListener('click', e => {
  const b = e.target.closest('button[data-c]'); if (!b) return;
  const a = b.dataset.c;
  if (a === 'gps' || a === 'center') {
    S.settings.coordMode = a; save();
    if (a === 'gps' && S.gpsWatch === null) startGps();
    if (a === 'gps' && S.gps) map.setView([S.gps.lon, S.gps.lat]);
    updCoord();
  } else if (a === 'gpson') startGps();
  else if (a === 'copy') { const c = coordNow(); if (c) copyText(coordText(c)); }
  else if (a === 'rec') recordCoord();
  else if (a === 'list') openCoordList();
});
$('#xyBtn').addEventListener('click', () => {
  S.settings.coord = !S.settings.coord; save();
  if (S.settings.coord && S.settings.coordMode === 'gps' && S.gpsWatch === null) startGps();
  updCoord();
});

const csvCell = v => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
function coordsCsv() {
  const head = ['번호', '위도(도분초)', '경도(도분초)', '위도(도)', '경도(도)', 'X_5179', 'Y_5179', '오차_m', '해발_m', '구분', '기록시각', '메모'];
  const rows = COORDS.map(r => [r.n, dms(r.lat, 'N', 'S', true), dms(r.lon, 'E', 'W', true), r.lat.toFixed(7), r.lon.toFixed(7), r.x.toFixed(2), r.y.toFixed(2),
    r.acc != null ? Math.round(r.acc) : '', r.alt != null ? Math.round(r.alt) : '', r.src, ymdhm(r.t), r.memo || '']);
  // 엑셀에서 한글이 깨지지 않게 BOM을 붙임
  return '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
}
async function exportCoords(share) {
  if (!COORDS.length) { toast('기록한 좌표가 없습니다.'); return; }
  const base = fileBase() + '_좌표';
  const blob = new Blob([coordsCsv()], { type: 'text/csv' });
  if (share) {
    try { await navigator.share({ files: [new File([blob], base + '.csv', { type: 'text/csv' })], title: base }); return; }
    catch (e) { if (e.name === 'AbortError') return; toast('공유하지 못해 파일로 저장합니다.'); }
  }
  const d = new Date(), hm = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `forestmap_coords_${base.slice(-11, -3)}_${hm}.csv`;
  document.body.appendChild(a); a.click();
  setTimeout(() => a.remove(), 1000); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`${a.download} 저장 (다운로드 폴더)`);
}
function openCoordList() {
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.csv', { type: 'text/csv' })] }));
  const rows = COORDS.slice().reverse().map(r => `<div class="crow" data-n="${r.n}">
      <b>${r.n}</b><div class="cinfo">
        <div>위도 ${dms(r.lat, 'N', 'S')}</div>
        <div>경도 ${dms(r.lon, 'E', 'W')}</div>
        <small>X ${r.x.toFixed(1)} · Y ${r.y.toFixed(1)}</small>
        <small>${r.acc != null ? `GPS ±${Math.round(r.acc)}m` : '화면 가운데'} · ${ymdhm(r.t).slice(5, 16)}</small>
        ${r.memo ? `<small class="memo">${esc(r.memo)}</small>` : ''}
      </div>
      <div class="cbtn"><button class="sm" data-k="go">보기</button><button class="sm" data-k="memo">메모</button><button class="sm" data-k="del">삭제</button></div>
    </div>`).join('');
  openSheet(`<h2>좌표 기록 목록 (${COORDS.length}개)</h2>
    <div class="clist">${rows || '<p class="empty">기록한 좌표가 없습니다. 오른쪽 「XY」 버튼 → 「기록」을 누르세요.</p>'}</div>
    <p class="area" style="font-size:12.5px">CSV는 엑셀로 열리고, QGIS에서는 「구분자로 분리된 텍스트」로 X_5179·Y_5179 칸과 EPSG:5179를 고르면 점으로 표시됩니다.</p>
    <div class="btns"><button class="btn" id="cCsv">CSV 저장</button>${canShare ? '<button class="btn" id="cShare">CSV 보내기</button>' : ''}</div>
    <div class="btns"><button class="btn del" id="cAll" ${COORDS.length ? '' : 'disabled'}>모두 지우기</button><button class="btn pri" id="cOk">닫기</button></div>`);
  $('#cOk').addEventListener('click', closeSheet);
  $('#cCsv').addEventListener('click', () => exportCoords(false));
  $('#cShare')?.addEventListener('click', () => exportCoords(true));
  $('#cAll').addEventListener('click', () => confirmBox(`기록한 좌표 ${COORDS.length}개를 모두 지울까요? 되돌릴 수 없습니다.`, '모두 지우기', () => {
    COORDS.length = 0; saveCoords(); map.redraw(); updCoord();
  }));
  sheet.querySelector('.clist').addEventListener('click', e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const n = +b.closest('.crow').dataset.n, i = COORDS.findIndex(r => r.n === n), r = COORDS[i];
    if (!r) return;
    if (b.dataset.k === 'go') { closeSheet(); map.setView([r.lon, r.lat], Math.max(map.zoom, 17)); }
    else if (b.dataset.k === 'del') { COORDS.splice(i, 1); saveCoords(); map.redraw(); updCoord(); openCoordList(); }
    else if (b.dataset.k === 'memo') {
      openSheet(`<h2>${r.n}번 좌표 메모</h2><label>메모 (예: 시점, 말뚝, 경계목)</label><input type="text" id="cMemo" maxlength="40" value="${esc(r.memo || '')}">
        <div class="btns"><button class="btn" id="mCancel">취소</button><button class="btn pri" id="mOk">저장</button></div>`);
      const inp = $('#cMemo'); inp.focus();
      $('#mCancel').addEventListener('click', openCoordList);
      $('#mOk').addEventListener('click', () => { r.memo = inp.value.trim(); saveCoords(); openCoordList(); });
    }
  });
}

// ---------- 알림 ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- 경영계획구 경계 ----------
const BASE_COLORS = { 양양: '#ffffff', 현북: '#ffd54f', 만월산: '#80deea' };
// 경계 자료는 인터넷(공개 저장소)에 올리지 않고, 휴대폰에서 한 번 불러와 앱 저장소에 보관
const DATA_CACHE = 'forestmap-data-v1', BASE_KEY = '/__base/kyeongyoung.json';
async function loadBase() {
  try {
    let d = null;
    if (typeof caches !== 'undefined') { const r = await (await caches.open(DATA_CACHE)).match(BASE_KEY); if (r) d = await r.json(); }
    if (d) setBase(d);
  } catch { /* 경계 자료가 없어도 앱은 동작 */ }
}
function setBase(d) {
  S.base = d.layers.map(L => ({
    name: L.name, key: L.key, color: BASE_COLORS[L.key] || '#ffffff',
    visible: S.settings.baseVis[L.key] !== false,
    features: L.features.map(f => {
      const bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of f.r[0]) { if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y; }
      return { type: 'polygon', rings: f.r, bb, props: { wp: L.key, i: f.i, s: f.s, a: f.a, v: f.v, j: f.j } };
    }),
  }));
  map.redraw();
}
async function importBase(file) {
  try {
    const text = await file.text(), d = JSON.parse(text);
    if (!d || !Array.isArray(d.layers) || !d.layers.length) throw new Error('경계 자료 형식이 아닙니다');
    if (typeof caches !== 'undefined') await (await caches.open(DATA_CACHE)).put(BASE_KEY, new Response(text, { headers: { 'Content-Type': 'application/json' } }));
    setBase(d); fitTo(S.base.flatMap(L => L.features));
    toast(`경영계획구 경계를 넣었습니다: ${S.base.map(L => `${L.key} ${L.features.length}`).join(', ')}개 소반`);
  } catch (e) { toast('경계 파일을 넣지 못했습니다: ' + e.message); }
}
async function removeBase() {
  if (typeof caches !== 'undefined') await (await caches.open(DATA_CACHE)).delete(BASE_KEY);
  S.base = []; map.redraw(); toast('경영계획구 경계를 앱에서 지웠습니다.');
}
$('#baseIn').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importBase(f); });
function viewBox(m, pad = 0) {
  // 지도를 돌려 두어도 맞도록 네 귀퉁이를 모두 봄
  const cs = [m.unproject(-pad, -pad), m.unproject(m.w + pad, -pad), m.unproject(-pad, m.h + pad), m.unproject(m.w + pad, m.h + pad)];
  const xs = cs.map(c => c[0]), ys = cs.map(c => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function drawBase(ctx, m, path) {
  if (!S.base.length) return;
  const vb = viewBox(m, 20), labels = [];
  for (const L of S.base) {
    if (!L.visible) continue;
    ctx.strokeStyle = L.color; ctx.lineWidth = m.zoom >= 15 ? 1.6 : 1;
    ctx.beginPath();
    for (const f of L.features) {
      const bb = f.bb;
      if (bb[2] < vb[0] || bb[0] > vb[2] || bb[3] < vb[1] || bb[1] > vb[3]) continue;
      for (const r of f.rings) r.forEach((p, i) => { const [x, y] = m.project(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      const [x1, y1] = m.project(bb[0], bb[3]), [x2, y2] = m.project(bb[2], bb[1]);
      if (x2 - x1 > 56 && y2 - y1 > 30 && labels.length < 250) labels.push(f);
    }
    ctx.stroke();
  }
  if (m.zoom < 13) return;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of labels) {
    const sr = f.rings[0].map(p => m.project(p[0], p[1]));
    let [cx, cy] = centroid(sr);
    const srs = [sr];
    if (!pointInPoly([cx, cy], srs)) [cx, cy] = interiorPoint(srs, cy);
    halo(ctx, noFull(f.props.i, f.props.s), cx, cy, '600 12px sans-serif');
  }
}
function baseAt(ll) {
  for (const L of S.base) if (L.visible) for (const f of L.features) {
    const b = f.bb;
    if (ll[0] >= b[0] && ll[0] <= b[2] && ll[1] >= b[1] && ll[1] <= b[3] && pointInPoly(ll, f.rings)) return f;
  }
  return null;
}
// 그린 면과 가장 많이 겹치는 경영계획구 소반 찾기 (중심점 + 꼭짓점 표본으로 투표)
function baseUnder(ring) {
  if (!S.base.length) return null;
  const pts = [centroid(ring)], step = Math.max(1, Math.floor(ring.length / 24));
  for (let i = 0; i < ring.length; i += step) pts.push(ring[i]);
  const votes = new Map();
  pts.forEach((p, k) => { const f = baseAt(p); if (f) votes.set(f, (votes.get(f) || 0) + (k === 0 ? 3 : 1)); });
  let best = null, n = 0;
  for (const [f, v] of votes) if (v > n) { best = f; n = v; }
  return best;
}
function baseInfo(f) {
  const p = f.props;
  return `${p.wp} ${noFull(p.i, p.s)}` + (p.a ? ` · ${p.a}ha` : '') + (p.v ? ` · ha당 ${p.v}㎥` : '') + (p.j ? `\n${shortAddr(p.j)}` : '');
}
function shortAddr(j) {
  const a = j.split(',').map(x => x.trim()).filter(Boolean);
  return a.length > 1 ? `${a[0]} 외 ${a.length - 1}필지` : (a[0] || '');
}

// ---------- 임소반 검색 ----------
const normNo = x => String(x ?? '').trim().replace(/\s+/g, '').replace(/^0+(?=\d)/, '').replace(/-0+(?=\d)/g, '-');
// 보조번호 0은 없는 것과 같음: 「40-0」 = 「40」
const canon = x => normNo(x).replace(/-0$/, '');
// 검색어를 (임반, 소반) 후보로 바꿈. 산림청 표기 「40-0-11-0」(임반-보조임반-소반-보조소반)이 기본
// 「40-11」, 「40 11」, 「현북 194-1-2-0」, 「현북 194-1 2」도 찾음
function searchKeys(q) {
  let t = q.replace(/임\s*반/g, ' ').replace(/소\s*반/g, ' ').replace(/[\/,·]/g, ' ').replace(/[^\d\-\s]/g, ' ').trim();
  const tok = t.split(/\s+/).filter(Boolean).map(normNo).filter(x => /\d/.test(x));
  if (!tok.length) return [];
  let k;
  if (tok.length >= 4) k = [[tok[0] + '-' + tok[1], tok[2] + '-' + tok[3]]];
  else if (tok.length === 3) k = [[tok[0] + '-' + tok[1], tok[2]], [tok[0], tok[1] + '-' + tok[2]]];
  else if (tok.length === 2) k = [[tok[0], tok[1]]];
  else {
    const p = tok[0].split('-').filter(Boolean);
    if (p.length === 1) k = [[p[0], null]];
    else if (p.length === 2) k = [[p[0], p[1]], [p.join('-'), null]];
    else if (p.length === 3) k = [[p[0] + '-' + p[1], p[2]], [p[0], p[1] + '-' + p[2]]];
    else k = [[p[0] + '-' + p[1], p[2] + '-' + p.slice(3).join('-')]];
  }
  return k.map(([a, b]) => [canon(a), b == null ? null : canon(b)]);
}
function findGroups(q) {
  const keys = searchKeys(q);
  if (!keys.length) return null;
  const wpOnly = (S.base.find(L => q.includes(L.key)) || {}).key || null;
  const groups = new Map(); // 같은 임소반(여러 조각)은 하나로 묶음
  const add = (gk, label, sub, f, rings) => {
    let g = groups.get(gk);
    if (!g) groups.set(gk, g = { label, sub, feats: [], rings: [] });
    g.feats.push(f); g.rings.push(...rings);
  };
  for (const [ki, ks] of keys) {
    for (const L of S.base) {
      if (wpOnly && L.key !== wpOnly) continue;
      for (const f of L.features) {
        if (canon(f.props.i) !== ki || (ks && canon(f.props.s) !== ks)) continue;
        const gk = ks ? `b|${L.key}|${f.props.i}|${f.props.s}` : `b|${L.key}|${f.props.i}`;
        add(gk, ks ? `${L.key} ${noFull(f.props.i, f.props.s)}` : `${L.key} ${noIm(f.props.i)} (임반 전체)`, ks ? baseInfo(f).split('\n').slice(1).join(' ') : '', f, f.rings);
      }
    }
    if (!wpOnly) for (const f of S.features) {
      if (canon(f.props.IMBAN) !== ki || (ks && canon(f.props.SOBAN) !== ks)) continue;
      const gk = ks ? `d|${f.props.IMBAN}|${f.props.SOBAN}` : `d|${f.props.IMBAN}`;
      add(gk, ks ? `내 도면 ${labelOf(f)}` : `내 도면 ${noIm(f.props.IMBAN)} (임반 전체)`, '', f, f.rings);
    }
    if (groups.size) break; // 앞 후보에서 찾으면 그것만 보여 줌
  }
  return [...groups.values()];
}
function doSearch(q) {
  q = (q || '').trim();
  if (!q) { toast('찾을 임소반 번호를 넣어 주세요.\n예) 40-0-11-0, 현북 194-1-2-0'); return; }
  const list = findGroups(q);
  if (!list) { toast('번호를 알아보지 못했습니다.\n예) 40-0-11-0, 현북 194-1-2-0'); return; }
  if (!list.length) {
    S.found = null; map.redraw();
    toast(S.base.length ? `「${q}」에 맞는 임소반이 없습니다.` : `「${q}」를 찾지 못했습니다.\n레이어 → 경계 파일 넣기로 경영계획구 경계를 먼저 넣어 주세요.`);
    return;
  }
  if (list.length === 1) { showFound(list[0]); return; }
  openSheet(`<h2>찾은 곳 ${list.length}군데</h2><div class="hits">${list.slice(0, 60).map((g, i) => `<button data-h="${i}">${esc(g.label)}${g.sub ? `<small>${esc(g.sub)}</small>` : ''}</button>`).join('')}</div>
    <div class="btns"><button class="btn" id="hNo">닫기</button></div>`);
  sheet.querySelector('.hits').addEventListener('click', e => { const b = e.target.closest('button[data-h]'); if (b) { closeSheet(); showFound(list[+b.dataset.h]); } });
  $('#hNo').addEventListener('click', closeSheet);
}
let foundTimer = null;
function showFound(g) {
  S.found = { rings: g.rings };
  const b = boundsOf([{ rings: g.rings }]);
  if (b) { map.fitBounds(b, 60); if (map.zoom > 17.5) { map.zoom = 17.5; map.changed(); } }
  const f = g.feats[0];
  toast(f.props.wp && g.feats.every(x => x.props.s === f.props.s) ? baseInfo(f) : g.label);
  clearTimeout(foundTimer); foundTimer = setTimeout(() => { S.found = null; map.redraw(); }, 15000);
  map.redraw();
}
$('#srch').addEventListener('submit', e => { e.preventDefault(); $('#sIn').blur(); doSearch($('#sIn').value); });

// ---------- 사진으로 도면 만들기 ----------
// 도면 사진 → 구역 모양 뽑기 → 임소반 위에 면적만큼 키워 자동으로 맞춰 놓기 → 확정하면 소반 + SHP
const PH = { canvas: null, rgba: null, no: '', ha: '', rings: null, mode: 'auto', lastMode: 'auto', pts: [], shapes: [], done: [], view: null, ptrs: new Map(), gest: null };
function openPhotoMake() {
  if (S.place) { toast('놓는 중인 사진 도면을 먼저 확정하거나 취소해 주세요.'); return; }
  openSheet(`<h2>사진으로 도면 만들기</h2>
    <p class="empty">도면 사진과 임소반·면적을 넣으면, 사진 속 모양 그대로 소반을 만들어 SHP로 내보냅니다.</p>
    <label>1. 도면 사진</label>
    <div class="row"><button class="btn" id="phCam">사진 찍기</button><button class="btn" id="phPick">앨범에서 고르기</button></div>
    <div class="empty" id="phState">${PH.canvas ? '사진 준비됨 ✔' + (PH.done.length ? ` · 이 사진으로 만든 소반 ${PH.done.length}개` : '') : '종이 바로 위에서 반듯하게 찍어 주세요.'}</div>
    <label for="phNo">2. 임소반</label>
    <input type="text" id="phNo" value="${esc(PH.no)}" placeholder="예) 40-0-11-0, 현북 194-1-2-0">
    <label for="phHa">3. 면적 (ha)</label>
    <input type="text" id="phHa" inputmode="decimal" value="${esc(PH.ha)}" placeholder="비우면 소반 면적 그대로">
    <div class="btns"><button class="btn" id="phX">닫기</button><button class="btn pri" id="phGo">다음</button></div>`);
  const keep = () => { PH.no = $('#phNo').value.trim(); PH.ha = $('#phHa').value.trim(); };
  $('#phCam').addEventListener('click', () => { keep(); $('#photoCam').click(); });
  $('#phPick').addEventListener('click', () => { keep(); $('#photoPick').click(); });
  $('#phX').addEventListener('click', () => { keep(); closeSheet(); });
  $('#phGo').addEventListener('click', () => { keep(); photoNext(); });
}
async function photoFile(file) {
  if (!file) return;
  try {
    toast('사진을 여는 중입니다…');
    PH.canvas = await loadPhoto(file);
    PH.rgba = PH.canvas.getContext('2d').getImageData(0, 0, PH.canvas.width, PH.canvas.height).data;
    PH.rings = null; PH.pts = []; PH.done = [];
    const st = $('#phState'); if (st) st.textContent = '사진 준비됨 ✔';
    toast('사진을 넣었습니다.');
  } catch (e) { toast('사진을 열지 못했습니다: ' + e.message); }
}
for (const id of ['#photoCam', '#photoPick']) $(id).addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; photoFile(f); });

function photoNext() {
  if (!PH.canvas) { toast('먼저 도면 사진을 찍거나 골라 주세요.'); return; }
  const ha = PH.ha ? parseFloat(PH.ha.replace(/,/g, '')) : null;
  if (PH.ha && !(ha > 0)) { toast('면적은 숫자로 넣어 주세요. 예) 2.35'); return; }
  if (!PH.no) {
    if (!ha) { toast('임소반을 넣거나, 면적을 넣어 주세요.'); return; }
    closeSheet(); photoView({ label: '새 소반', ha, target: null, props: { IMBAN: '', SOBAN: '' } }); return;
  }
  const list = findGroups(PH.no);
  if (!list) { toast('임소반 번호를 알아보지 못했습니다.\n예) 40-0-11-0, 현북 194-1-2-0'); return; }
  if (!list.length) {
    if (!ha) { toast(S.base.length ? `「${PH.no}」 임소반이 없습니다. 번호를 확인하거나 면적을 넣어 주세요.` : '경영계획구 경계가 없어 위치를 모릅니다.\n면적을 넣으면 지금 지도 가운데에 놓아 드립니다.'); return; }
    const m = searchKeys(PH.no)[0] || ['', ''];
    closeSheet(); photoView({ label: PH.no, ha, target: null, props: { IMBAN: m[0] || '', SOBAN: m[1] || '' } }); return;
  }
  const go = g => {
    const f0 = g.feats[0], isBase = !!f0.props.wp;
    const props = isBase ? { IMBAN: String(f0.props.i), SOBAN: g.feats.every(x => x.props.s === f0.props.s) ? String(f0.props.s) : '' }
                         : { IMBAN: f0.props.IMBAN, SOBAN: f0.props.SOBAN };
    let area = ha;
    if (!area) {
      // 한 소반이 여러 조각이면 조각마다 같은 소반 면적이 들어 있으므로 소반별로 한 번만 더함
      const seen = new Map(); if (isBase) for (const x of g.feats) seen.set(`${x.props.i}|${x.props.s}`, parseFloat(x.props.a) || 0);
      const a = [...seen.values()].reduce((s, v) => s + v, 0);
      area = a > 0 ? a : g.feats.reduce((s, x) => s + polyAreaHa(x.rings), 0);
    }
    closeSheet();
    photoView({ label: g.label, ha: +area.toFixed(4), target: g, props });
  };
  if (list.length === 1) { go(list[0]); return; }
  openSheet(`<h2>어느 소반인가요? (${list.length}군데)</h2><div class="hits">${list.slice(0, 60).map((g, i) => `<button data-h="${i}">${esc(g.label)}${g.sub ? `<small>${esc(g.sub)}</small>` : ''}</button>`).join('')}</div>
    <div class="btns"><button class="btn" id="hNo">뒤로</button></div>`);
  sheet.querySelector('.hits').addEventListener('click', e => { const b = e.target.closest('button[data-h]'); if (b) go(list[+b.dataset.h]); });
  $('#hNo').addEventListener('click', openPhotoMake);
}

// 사진 화면: 구역 안쪽을 누르면 자동으로 모양을 잡음 / 점 찍기로 직접 그림
const phv = $('#phv'), phc = $('#phvC');
function photoView(job) {
  PH.job = job; PH.rings = null; PH.pts = []; PH.shapes = []; PH.mode = PH.lastMode || 'auto';
  phv.classList.add('show'); phvSize(); phvFit(); phvBar(); phvDraw();
}
function phvSize() {
  const r = phc.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  phc.width = Math.round(r.width * d); phc.height = Math.round(r.height * d); PH.dpr = d; PH.cw = r.width; PH.ch = r.height;
}
function phvFit() {
  const W = PH.canvas.width, H = PH.canvas.height, k = Math.min(PH.cw / W, PH.ch / H) * 0.96;
  PH.view = { k, ox: (PH.cw - W * k) / 2, oy: (PH.ch - H * k) / 2 }; PH.fitK = k * 1.01;
}
const phvToImg = ([x, y]) => [(x - PH.view.ox) / PH.view.k, (y - PH.view.oy) / PH.view.k];
const phvToScr = ([u, v]) => [PH.view.ox + u * PH.view.k, PH.view.oy + v * PH.view.k];
function phvDraw() {
  const c = phc.getContext('2d'), v = PH.view;
  c.setTransform(PH.dpr, 0, 0, PH.dpr, 0, 0);
  c.fillStyle = '#111'; c.fillRect(0, 0, PH.cw, PH.ch);
  c.drawImage(PH.canvas, v.ox, v.oy, PH.canvas.width * v.k, PH.canvas.height * v.k);
  const ringsPath = rings => {
    c.beginPath();
    for (const r of rings) { r.forEach((p, i) => { const [x, y] = phvToScr(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); }
  };
  // 같은 사진으로 이미 만든 모양 (하늘색)
  for (const d of PH.done) {
    ringsPath(d.polys.flat(1)); c.fillStyle = 'rgba(0,229,255,.18)'; c.fill('evenodd');
    c.setLineDash([7, 5]); c.strokeStyle = '#00e5ff'; c.lineWidth = 2; c.stroke(); c.setLineDash([]);
    const sp = d.polys[0][0].map(phvToScr), cx = sp.reduce((a, p) => a + p[0], 0) / sp.length, cy = sp.reduce((a, p) => a + p[1], 0) / sp.length;
    c.font = '700 13px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 3; c.strokeStyle = '#000'; c.strokeText(d.label, cx, cy); c.fillStyle = '#00e5ff'; c.fillText(d.label, cx, cy);
  }
  if (PH.mode === 'auto' && PH.rings) {
    ringsPath(PH.rings); c.fillStyle = 'rgba(215,242,92,.35)'; c.fill('evenodd');
    c.strokeStyle = '#000'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#d7f25c'; c.lineWidth = 2.5; c.stroke();
  }
  // 점 찍기로 이미 닫은 모양들 (번호 표시)
  if (PH.mode === 'point') PH.shapes.forEach((sh, n) => {
    ringsPath([sh]); c.fillStyle = 'rgba(215,242,92,.35)'; c.fill();
    c.strokeStyle = '#000'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#d7f25c'; c.lineWidth = 2.5; c.stroke();
    const sp = sh.map(phvToScr), cx = sp.reduce((a, p) => a + p[0], 0) / sp.length, cy = sp.reduce((a, p) => a + p[1], 0) / sp.length;
    c.beginPath(); c.arc(cx, cy, 13, 0, 7); c.fillStyle = '#d7f25c'; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke();
    c.fillStyle = '#000'; c.font = '700 14px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n + 1), cx, cy);
  });
  if (PH.mode === 'point' && PH.pts.length) {
    const sp = PH.pts.map(phvToScr);
    c.beginPath(); sp.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); if (sp.length >= 3) c.closePath();
    if (sp.length >= 3) { c.fillStyle = 'rgba(215,242,92,.3)'; c.fill(); }
    c.strokeStyle = '#d7f25c'; c.lineWidth = 3; c.stroke();
    sp.forEach(([x, y], i) => { c.beginPath(); c.arc(x, y, i ? 5 : 8, 0, 7); c.fillStyle = i ? '#fff' : '#d7f25c'; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1; c.stroke(); });
  }
}
function phvBar() {
  const j = PH.job, auto = PH.mode === 'auto';
  const ok = auto ? !!PH.rings : (PH.shapes.length > 0 || PH.pts.length >= 3);
  $('#phvMsg').innerHTML = `<b>${esc(j.label)}</b> · ${j.ha}ha<br>` + (auto
    ? (PH.rings ? '노란 구역이 맞으면 「다음」을 누르세요. 다른 곳을 누르면 다시 찾습니다.' : '사진에서 <b>도면 구역 안쪽</b>을 한 번 누르세요. 경계선을 따라 모양을 자동으로 잡습니다.')
    : (PH.shapes.length
      ? `모양 ${PH.shapes.length}개 완성 · 지금 찍은 점 ${PH.pts.length}개<br>옆에 다른 모양을 이어서 찍거나, 다 그렸으면 「다음」을 누르세요.`
      : `꼭짓점을 차례로 찍고 <b>첫 점을 다시 누르면</b> 모양이 닫힙니다 (${PH.pts.length}개).<br>닫은 뒤 옆에 다른 모양을 계속 찍을 수 있습니다.`));
  $('#phvBar').innerHTML = `<div class="seg"><button data-pm="auto" class="${auto ? 'on' : ''}">자동 찾기</button><button data-pm="point" class="${auto ? '' : 'on'}">점 찍기</button></div>
    ${auto ? '' : `<button class="chip" data-pv="pop" ${PH.pts.length || PH.shapes.length ? '' : 'disabled'}>점 취소</button>`}
    <button class="chip warn" data-pv="no">취소</button>
    <button class="chip pri" data-pv="ok" ${ok ? '' : 'disabled'}>다음</button>`;
}
$('#phvBar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.pm) { PH.mode = b.dataset.pm; phvBar(); phvDraw(); return; }
  if (b.dataset.pv === 'pop') {
    // 찍던 점이 없으면 마지막으로 닫은 모양을 다시 열어 점을 하나씩 지울 수 있게 함
    if (PH.pts.length) PH.pts.pop(); else if (PH.shapes.length) PH.pts = PH.shapes.pop();
    phvBar(); phvDraw(); return;
  }
  if (b.dataset.pv === 'no') { phv.classList.remove('show'); return; }
  if (b.dataset.pv === 'ok') {
    let polys;
    if (PH.mode === 'auto') { if (!PH.rings) return; polys = [PH.rings]; }
    else {
      const sh = PH.shapes.slice(); if (PH.pts.length >= 3) sh.push(PH.pts.slice());
      if (!sh.length) return;
      polys = sh.map(r => [r]); PH.shapes = []; PH.pts = [];
    }
    PH.lastPolys = polys; PH.lastMode = PH.mode;
    phv.classList.remove('show'); startPlace(polys);
  }
});
function phvTap(p) {
  const [u, v] = phvToImg(p), W = PH.canvas.width, H = PH.canvas.height;
  if (u < 0 || v < 0 || u >= W || v >= H) return;
  if (PH.mode === 'point') {
    if (PH.pts.length >= 3) {
      const f = phvToScr(PH.pts[0]);
      if (Math.hypot(f[0] - p[0], f[1] - p[1]) < 22) {
        PH.shapes.push(PH.pts); PH.pts = []; phvBar(); phvDraw();
        toast(`${PH.shapes.length}번 모양을 닫았습니다.\n옆에 다음 모양을 찍거나 「다음」을 누르세요.`); return;
      }
    }
    PH.pts.push([u, v]); phvBar(); phvDraw(); return;
  }
  $('#phvMsg').textContent = '모양을 찾는 중입니다…';
  setTimeout(() => {
    const r = extractRegion(PH.rgba, W, H, [u, v]);
    if (r.error) { PH.rings = null; toast(r.error); } else PH.rings = r.rings;
    phvBar(); phvDraw();
  }, 20);
}
// 사진 화면 손가락 처리: 한 손가락 누르기 = 선택, 두 손가락 = 확대·이동
phc.addEventListener('pointerdown', e => {
  phc.setPointerCapture(e.pointerId);
  const r = phc.getBoundingClientRect(), p = [e.clientX - r.left, e.clientY - r.top];
  PH.ptrs.set(e.pointerId, { p, s: p, t: performance.now() });
  if (PH.ptrs.size === 2) {
    const [a, b] = [...PH.ptrs.values()];
    PH.gest = { d: Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]), m: [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2], v: { ...PH.view } };
  }
});
phc.addEventListener('pointermove', e => {
  const pt = PH.ptrs.get(e.pointerId); if (!pt) return;
  const r = phc.getBoundingClientRect(); pt.p = [e.clientX - r.left, e.clientY - r.top];
  if (PH.gest && PH.ptrs.size >= 2) {
    const [a, b] = [...PH.ptrs.values()], g = PH.gest;
    const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]), m = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2];
    const k = Math.max(0.1, Math.min(20, g.v.k * d / g.d));
    PH.view = { k, ox: m[0] - (g.m[0] - g.v.ox) * k / g.v.k, oy: m[1] - (g.m[1] - g.v.oy) * k / g.v.k };
    phvDraw();
  } else if (!PH.gest && PH.ptrs.size === 1 && Math.hypot(pt.p[0] - pt.s[0], pt.p[1] - pt.s[1]) > 8 && PH.view.k > PH.fitK) {
    PH.view.ox += pt.p[0] - (pt.last || pt.s)[0]; PH.view.oy += pt.p[1] - (pt.last || pt.s)[1]; pt.last = pt.p; pt.pan = true; phvDraw();
  }
});
const phvUp = e => {
  const pt = PH.ptrs.get(e.pointerId); PH.ptrs.delete(e.pointerId);
  if (!pt) return;
  if (PH.gest) { if (!PH.ptrs.size) PH.gest = null; return; }
  if (e.type === 'pointerup' && !pt.pan && Math.hypot(pt.p[0] - pt.s[0], pt.p[1] - pt.s[1]) < 10 && performance.now() - pt.t < 600) phvTap(pt.p);
};
phc.addEventListener('pointerup', phvUp);
phc.addEventListener('pointercancel', phvUp);
window.addEventListener('resize', () => { if (phv.classList.contains('show')) { phvSize(); phvFit(); phvDraw(); } });

// 지도 위에 놓기
function startPlace(polysPx) {
  const j = PH.job, aM2 = j.ha * 10000;
  let loc;
  try { loc = shapesToLocal(polysPx, aM2); } catch (e) { toast(e.message); return; }
  const tgt = j.target ? j.target.feats.map(f => f.rings.map(r => r.map(p => toTM(p[0], p[1], 5186)))) : null;
  let X, Y;
  if (tgt) {
    const cs = tgt.map(poly => centroid(poly[0])); X = cs.reduce((s, c) => s + c[0], 0) / cs.length; Y = cs.reduce((s, c) => s + c[1], 0) / cs.length;
  } else [X, Y] = toTM(...map.getCenter(), 5186);
  S.place = { local: loc.polys, s: loc.s, pc: loc.px0, rot: 0, X, Y, tgt, img: PH.canvas, showImg: true, inside: null, label: j.label, ha: j.ha, props: j.props, drag: null };
  if (S.sel) S.sel = null;
  S.editing = false; S.tool = 'select'; document.querySelectorAll('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === 'select'));
  clearTimeout(foundTimer);
  if (j.target) { S.found = { rings: j.target.rings }; const b = boundsOf([{ rings: j.target.rings }, ...placeLL().map(r => ({ rings: r }))]); if (b) map.fitBounds(b, 50); }
  else { const b = boundsOf(placeLL().map(r => ({ rings: r }))); if (b) map.fitBounds(b, 60); }
  renderCtx(); map.redraw();
  if (tgt) runFit();
  else toast('경계 자료가 없어 지도 가운데에 놓았습니다. 끌어서 옮기세요.');
}
function runFit() {
  const P = S.place; if (!P || !P.tgt) return;
  toast('사진 모양을 소반에 맞추는 중입니다…');
  setTimeout(() => {
    if (S.place !== P) return;
    const r = autoFit(P.local, P.tgt, { rot: 0 });
    Object.assign(P, { rot: r.rot, X: r.X, Y: r.Y, inside: r.inside });
    renderCtx(); map.redraw();
    toast(r.inside > 0.97 ? '소반 안에 맞춰 놓았습니다. 위치·방향을 확인하고 확정하세요.' : `소반 안에 ${Math.round(r.inside * 100)}%만 들어갑니다.\n면적·모양을 확인하고 끌어서 옮기거나 돌려 주세요.`);
  }, 40);
}
// 놓는 중인 모양들 (모양마다 [바깥, 구멍…], 경위도)
function placeLL() {
  const P = S.place;
  return P.local.map(poly => place(poly, P).map(r => r.map(([x, y]) => fromTM(x, y, 5186))));
}
function drawPlace(ctx, m, path) {
  const P = S.place;
  if (P.showImg && P.img) {
    // 사진 픽셀 → 제자리 미터 좌표 → 지도 화면 (닮음 변환이라 세 점으로 충분)
    const c = Math.cos(P.rot), s = Math.sin(P.rot);
    const toScr = (u, v) => {
      const x = (u - P.pc[0]) * P.s, y = (-v - P.pc[1]) * P.s;
      return m.project(...fromTM(P.X + c * x - s * y, P.Y + s * x + c * y, 5186));
    };
    const W = P.img.width, H = P.img.height, o = toScr(0, 0), a = toScr(W, 0), b = toScr(0, H);
    ctx.save(); ctx.globalAlpha = 0.5;
    ctx.transform((a[0] - o[0]) / W, (a[1] - o[1]) / W, (b[0] - o[0]) / H, (b[1] - o[1]) / H, o[0], o[1]);
    ctx.drawImage(P.img, 0, 0); ctx.restore();
  }
  const polys = placeLL(), rings = polys[0];
  path(polys.flat(1));
  ctx.fillStyle = 'rgba(215,242,92,.32)'; ctx.fill('evenodd');
  ctx.strokeStyle = '#000'; ctx.lineWidth = 5; ctx.stroke();
  ctx.setLineDash([9, 6]); ctx.strokeStyle = '#d7f25c'; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
  const sr = rings[0].map(p => m.project(...p));
  let [cx, cy] = centroid(sr);
  if (!pointInPoly([cx, cy], rings.map(r => r.map(p => m.project(...p))))) [cx, cy] = interiorPoint(rings.map(r => r.map(p => m.project(...p))), cy);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  halo(ctx, polys.length > 1 ? `${P.ha}ha (${polys.length}개)` : `${P.ha}ha`, cx, cy, '700 14px sans-serif');
}
function placeCtx() {
  const P = S.place, deg = Math.round(-normRot(P.rot) * 180 / Math.PI);
  return `<div class="msg"><b>${esc(P.label)}</b> · ${P.ha}ha${P.inside != null ? ` · 소반 안 ${Math.round(P.inside * 100)}%` : ''}<br>노란 모양 안쪽을 끌어 옮기고, 막대로 돌리세요.</div>
    <input type="range" id="plRot" min="-180" max="180" step="1" value="${deg}" aria-label="돌리기" style="flex:1 1 150px;accent-color:#d7f25c">
    <span id="plDeg" style="min-width:42px">${deg}°</span>
    <button class="chip" data-a="plL" aria-label="왼쪽으로 2도">↺</button><button class="chip" data-a="plR" aria-label="오른쪽으로 2도">↻</button>
    ${P.tgt ? '<button class="chip" data-a="plFit">자동 맞추기</button>' : ''}
    <button class="chip" data-a="plImg">사진 ${P.showImg ? '끄기' : '켜기'}</button>
    <button class="chip warn" data-a="plNo">취소</button>
    <button class="chip pri" data-a="plOk">확정</button>`;
}
function placeAction(a) {
  const P = S.place; if (!P) return;
  const d2 = 2 * Math.PI / 180;
  if (a === 'plL') { P.rot += d2; P.inside = null; }
  else if (a === 'plR') { P.rot -= d2; P.inside = null; }
  else if (a === 'plFit') { runFit(); return; }
  else if (a === 'plImg') P.showImg = !P.showImg;
  else if (a === 'plNo') { S.place = null; S.found = null; toast('사진 도면 놓기를 취소했습니다.'); }
  else if (a === 'plOk') { commitPlace(); return; }
  renderCtx(); map.redraw();
}
function commitPlace() {
  const P = S.place, polys = placeLL();
  pushHist();
  const fs = polys.map(rings => ({ id: S.nextId++, rings, props: { IMBAN: P.props.IMBAN || '', SOBAN: P.props.SOBAN || '', BIGO: '사진 도면으로 만듦', COLOR: PALETTE[S.features.length % PALETTE.length] } }));
  fs.forEach(x => { x.props.COLOR = PALETTE[S.features.length % PALETTE.length]; S.features.push(x); });
  const f = fs[0];
  S.sel = f.id; S.place = null; S.found = null;
  if (P.img === PH.canvas && PH.lastPolys) { PH.done.push({ polys: PH.lastPolys, label: labelOf(f) }); PH.lastPolys = null; }
  changed(); renderCtx();
  const tot = fs.reduce((a, x) => a + areaOf(x), 0);
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.zip', { type: 'application/zip' })] }));
  openSheet(`<h2>소반을 만들었습니다${fs.length > 1 ? ` (${fs.length}개)` : ''}</h2>
    <div class="area"><b>${esc(labelOf(f))}</b> · 면적 <b>${fmtHa(tot)}</b> (${Math.round(tot * 10000).toLocaleString()}㎡)</div>
    ${fs.length > 1 ? `<p class="empty">모양마다 따로 소반을 만들었습니다: ${fs.map((x, n) => `${n + 1}번 ${fmtHa(areaOf(x))}`).join(', ')}<br>번호가 다르면 소반을 눌러 「속성」에서 고치세요.</p>` : ''}
    <p class="empty">꼭짓점이 어긋난 곳은 「꼭짓점 편집」으로 고칠 수 있습니다.</p>
    <div class="btns"><button class="btn pri" id="dMore">같은 사진으로 하나 더</button></div>
    <div class="btns" style="margin-top:8px"><button class="btn" id="dProp">속성 고치기</button><button class="btn pri" id="dExp">SHP 내보내기</button></div>
    ${canShare ? '<div class="btns" style="margin-top:8px"><button class="btn" id="dShare">SHP 보내기 (카카오톡 등)</button><button class="btn" id="dClose">닫기</button></div>' : '<div class="btns" style="margin-top:8px"><button class="btn" id="dClose">닫기</button></div>'}`);
  $('#dMore').addEventListener('click', () => { closeSheet(); PH.no = ''; PH.ha = ''; openPhotoMake(); });
  $('#dProp').addEventListener('click', () => openProps(f));
  $('#dExp').addEventListener('click', () => { closeSheet(); exportShp(false); });
  if (canShare) $('#dShare').addEventListener('click', () => { closeSheet(); exportShp(true); });
  $('#dClose').addEventListener('click', closeSheet);
}

// ---------- 인터넷 연결 표시 ----------
function updNet() {
  const off = navigator.onLine === false;
  $('#net').classList.toggle('show', off);
}
addEventListener('online', updNet); addEventListener('offline', updNet);

// ---------- 오프라인 지도 받기 ----------
let dl = null; // 진행 중인 내려받기 {ctrl, st}
const ZOOM_OPTS = [
  { z: 15, t: '대략', d: '임반 구분 정도' },
  { z: 16, t: '보통', d: '소반·임도 구분' },
  { z: 17, t: '자세히', d: '수관·작업로 구분' },
  { z: 18, t: '아주 자세히', d: '개별 나무 수준' },
];
const MAX_TILES = 80000;
function offlineTiles(area, zmax) {
  let boxes;
  if (area === 'base') boxes = S.base.filter(L => L.visible).flatMap(L => L.features.map(f => f.bb));
  else boxes = [viewBox(map)];
  if (!boxes.length) return [];
  return tilesForBoxes(boxes, area === 'base' ? 8 : Math.max(8, Math.min(zmax, Math.floor(map.zoom) - 3)), zmax);
}
async function openOffline() {
  if (dl) { showProgress(); return; }
  const hasBase = S.base.some(L => L.visible);
  let area = hasBase ? 'base' : 'view', zmax = hasBase ? 16 : 18;
  const [cnt, use] = await Promise.all([savedCount(), usageMB()]);
  const render = () => {
    const tiles = offlineTiles(area, zmax), mb = estimateMB(tiles), tooMany = tiles.length > MAX_TILES;
    openSheet(`<h2>오프라인 지도 받기</h2>
      <p class="area">인터넷이 될 때(와이파이 권장) 위성사진을 휴대폰에 저장해 두면, 산속에서 인터넷이 끊겨도 저장된 사진 위에 GPS 현재 위치가 표시됩니다.</p>
      <p class="area">지금 저장된 지도: <b>${cnt.toLocaleString()}</b>장${use ? ` · 앱 사용 용량 약 ${Math.round(use.used)}MB` : ''}${navigator.onLine === false ? ' · <span style="color:#b3261e">지금 인터넷 연결 없음</span>' : ''}</p>
      <label>받을 범위</label>
      <div class="seg" style="background:#e8efe4" id="oArea">
        <button data-a="base" class="${area === 'base' ? 'on' : ''}" ${hasBase ? '' : 'disabled'} style="color:#18231c">관할 경영계획구 전체</button>
        <button data-a="view" class="${area === 'view' ? 'on' : ''}" style="color:#18231c">지금 화면 범위</button>
      </div>
      <label>얼마나 자세히</label>
      <div class="seg" style="background:#e8efe4;flex-wrap:wrap" id="oZoom">
        ${ZOOM_OPTS.map(o => `<button data-z="${o.z}" class="${zmax === o.z ? 'on' : ''}" style="color:#18231c">${o.t}</button>`).join('')}
      </div>
      <p class="area">${ZOOM_OPTS.find(o => o.z === zmax).d} (확대 ${zmax}단계까지)<br>
        예상: <b>${tiles.length.toLocaleString()}</b>장 · 약 <b>${mb < 10 ? mb.toFixed(1) : Math.round(mb)}MB</b>${tooMany ? '<br><span style="color:#b3261e">범위가 너무 넓습니다. "지금 화면 범위"로 사업지만 받거나 자세히 단계를 낮춰 주세요.</span>' : mb > 500 ? '<br><span style="color:#b3261e">용량이 큽니다. 와이파이에서 받으세요.</span>' : ''}</p>
      <p class="area" style="font-size:12.5px">추천: 경영계획구 전체는 "보통"으로 받고, 사업지는 그 자리로 이동해 "지금 화면 범위"를 "아주 자세히"로 한 번 더 받으세요. 이미 받은 사진은 다시 받지 않습니다.</p>
      <div class="menu"><button data-o="auto"><span>본 지도 자동 저장<small>인터넷으로 본 위성사진도 자동으로 휴대폰에 저장</small></span><span class="tog ${map.autoSave ? 'on' : ''}"></span></button></div>
      <div class="btns"><button class="btn del" id="oClr">저장된 지도 지우기</button><button class="btn pri" id="oGo" ${tooMany || !tiles.length ? 'disabled' : ''}>받기 시작</button></div>`);
    $('#oArea').addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (b && !b.disabled) { area = b.dataset.a; render(); } });
    $('#oZoom').addEventListener('click', e => { const b = e.target.closest('button[data-z]'); if (b) { zmax = +b.dataset.z; render(); } });
    sheet.querySelector('[data-o=auto]').addEventListener('click', e => {
      map.autoSave = !map.autoSave; S.settings.autoSave = map.autoSave; save();
      e.currentTarget.querySelector('.tog').classList.toggle('on', map.autoSave);
    });
    $('#oClr').addEventListener('click', () => confirmBox(`저장된 지도 ${cnt.toLocaleString()}장을 모두 지울까요? 그린 도면은 지워지지 않습니다.`, '지우기', async () => {
      await clearTiles(); map.tiles.clear(); map.redraw(); toast('저장된 지도를 지웠습니다.');
    }));
    $('#oGo').addEventListener('click', () => startDownload(tiles));
  };
  render();
}
async function startDownload(tiles) {
  closeSheet();
  if (navigator.onLine === false) { toast('인터넷에 연결된 뒤 받아 주세요.'); return; }
  askPersist();
  const ctrl = new AbortController();
  dl = { ctrl, st: { total: tiles.length, done: 0, saved: 0, skipped: 0, failed: 0, bytes: 0 } };
  let lock = null;
  try { lock = await navigator.wakeLock.request('screen'); } catch { /* 화면 켜짐 유지 미지원 */ }
  showProgress();
  const st = await downloadTiles(map.basemap.url, tiles, { signal: ctrl.signal, onProgress: s => { dl.st = s; updProgress(); } });
  try { lock && lock.release(); } catch { /* 무시 */ }
  dl = null; $('#dlBadge').classList.remove('show'); closeSheet(); map.redraw();
  if (st.full) toast(`휴대폰 저장 공간이 부족해 멈췄습니다. ${st.saved.toLocaleString()}장 저장.`);
  else if (st.cancelled) toast(`중지했습니다. ${(st.saved + st.skipped).toLocaleString()}장까지 저장되어 있습니다.`);
  else toast(`오프라인 지도 저장 완료: 새로 ${st.saved.toLocaleString()}장 (${(st.bytes / 1048576).toFixed(0)}MB)` + (st.failed ? `, 받지 못한 ${st.failed}장` : ''));
}
function showProgress() {
  openSheet(`<h2>오프라인 지도 받는 중</h2>
    <p class="area" id="pTxt"></p>
    <div style="height:12px;background:#e8efe4;border-radius:6px;overflow:hidden"><div id="pBar" style="height:100%;width:0;background:#21462f"></div></div>
    <p class="area" style="font-size:12.5px">받는 동안 앱을 닫거나 화면을 끄지 마세요. 중간에 멈춰도 받은 만큼은 저장되고, 다시 받으면 이어서 받습니다.</p>
    <div class="btns"><button class="btn" id="pHide">지도 보기</button><button class="btn del" id="pStop">중지</button></div>`);
  $('#pHide').addEventListener('click', closeSheet);
  $('#pStop').addEventListener('click', () => dl && dl.ctrl.abort());
  updProgress();
}
function updProgress() {
  if (!dl) return;
  const s = dl.st, pct = s.total ? Math.floor(s.done / s.total * 100) : 0;
  const t = $('#pTxt'), b = $('#pBar');
  if (t) t.innerHTML = `<b>${pct}%</b> · ${s.done.toLocaleString()} / ${s.total.toLocaleString()}장 (새로 받음 ${s.saved.toLocaleString()}, 이미 있음 ${s.skipped.toLocaleString()}${s.failed ? `, 실패 ${s.failed}` : ''}) · ${(s.bytes / 1048576).toFixed(1)}MB`;
  if (b) b.style.width = pct + '%';
  $('#dlBadge').classList.toggle('show', !!dl);
  $('#dlBadge').textContent = `지도 받는 중 ${pct}%`;
}
$('#dlBadge').addEventListener('click', showProgress);

// ---------- 시작 ----------
const v = load(); loadRefs();
map.basemap = BASEMAPS[S.settings.basemap] || BASEMAPS.sat;
if (v) map.setView([v.lon, v.lat], v.zoom); else map.setView([128.55, 38.05], 11);
map.autoSave = S.settings.autoSave !== false;
updTitle(); updTools(); updScale(); renderCtx(); updNet(); updCoord(); updAlt();
if (S.settings.coord && S.settings.coordMode === 'gps') startGps();
loadBase().then(() => { if (!v && S.base.length) fitTo(S.base.flatMap(L => L.features)); });
initPlots({ S, map, toast, startGps, xyOf, baseAt, shortAddr, noFull, redraw: () => map.redraw() });
initSurvey({ S, map, toast, startGps, xyOf, baseAt, shortAddr, noFull, redraw: () => map.redraw() });
initTracks({ map, toast, startGps, keepAwake, distM, fmtM, halo, esc, openSheet, closeSheet, confirmBox, gps: () => S.gps, redraw: () => map.redraw() });
$('#trkBtn').addEventListener('click', toggleTrack);
$('#trkBar').addEventListener('click', openTracks);
// 위치를 이미 허용한 휴대폰은 앱을 열면 GPS를 켜서 해발고도를 바로 보여 줌 (지도는 옮기지 않음)
navigator.permissions?.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted' && S.gpsWatch === null) startGps(true); }).catch(() => {});
$('#svBtn').addEventListener('click', openSurveyCam);
$('#plotBtn').addEventListener('click', openPlots);
window.__app = { S, map, setTool, openOffline, loadBase, openPlots, openSurvey };
