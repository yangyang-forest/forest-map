// 궤적표기: 내가 움직인 자리를 선으로 그려 휴대폰에 저장 + 해발고도 보정
// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 30. / ⓒ 2026 산림청 양양국유림관리소 류진
// 궤적은 휴대폰 크롬 IndexedDB에만 저장 (인터넷으로 보내지 않음)
import { writeShapes } from './shp.js';
import { makeZip } from './zip.js';

let A = null; // app.js에서 넘겨받는 기능
const $ = s => document.querySelector(s);

// ---------- 해발고도 ----------
// 안드로이드 GPS 고도는 WGS84 타원체 높이라 우리나라에서는 해발보다 약 20~30m 높게 나옴.
// 지오이드고(EGM96, 0.5도 간격, 위도 33~39도·경도 124.5~132도)를 빼서 해발고도로 바꿈. 아이폰은 이미 해발이라 그대로 씀
const GEOID = [
  [19.2, 21, 22.7, 24, 25.1, 26.1, 26.9, 28.2, 29.7, 30.7, 31.5, 32.2, 32.5, 32.7, 31.8, 30.7],
  [19.2, 21.1, 23.1, 24.5, 25.5, 26.3, 26.9, 27.9, 28.9, 30.1, 31.1, 31.9, 32.6, 32.7, 31.9, 31.2],
  [19.5, 21, 22.4, 23.6, 24.7, 25.9, 27.1, 28.1, 28.7, 29.7, 30.5, 31.1, 31.8, 32.3, 32.3, 31.9],
  [19.2, 20.3, 21.3, 22.6, 24.1, 25.5, 26.8, 27.9, 28.7, 29.4, 30.1, 30.5, 31, 31.6, 32.4, 32.9],
  [18.7, 19.8, 20.9, 22.2, 23.7, 25.3, 27, 28.1, 28.8, 29.2, 29.5, 29.9, 30.5, 31, 31.7, 32.7],
  [17.9, 19.3, 20.6, 21.9, 23.2, 24.8, 26.8, 28, 28.9, 29.6, 29.3, 28.8, 29.1, 30.2, 31, 31.6],
  [17.4, 18.8, 20, 21.6, 23, 24.3, 25.9, 27.1, 28.3, 29.6, 29.2, 27.7, 27.4, 28.5, 29.4, 30],
  [17.1, 18.7, 19.8, 21.2, 22.6, 23.8, 25.3, 26.5, 27.6, 28.9, 28.6, 27.3, 26.9, 27.4, 28.2, 28.9],
  [17.1, 18.5, 19.6, 20.5, 21.9, 23.3, 24.6, 25.9, 27.5, 28.7, 28.1, 26.9, 26.8, 27.5, 28.2, 29.1],
  [16.8, 18, 19.2, 20.1, 21.6, 23, 23.9, 25.6, 27.3, 27.7, 26.8, 26.3, 26.7, 27.6, 28.2, 28.6],
  [16.6, 17.9, 19.3, 20.5, 21.8, 22.9, 23.9, 25.6, 26.4, 25.6, 25.2, 25.8, 26.4, 27.2, 28, 28],
  [16.6, 18, 19.1, 20.6, 22.1, 22.9, 23.8, 24.9, 24.8, 24.2, 24.7, 25.3, 25.3, 25.9, 26.9, 27.1],
  [16.3, 17.5, 18.5, 20.2, 21.9, 23, 24, 24.3, 23.4, 23, 24, 24.8, 24.6, 24.8, 25.5, 25.8],
];
export function geoidN(lon, lat) {
  const y = (lat - 33) * 2, x = (lon - 124.5) * 2;
  if (!(y >= 0 && y <= 12 && x >= 0 && x <= 15)) return null;
  const i = Math.min(11, Math.floor(y)), j = Math.min(14, Math.floor(x)), u = y - i, v = x - j;
  return GEOID[i][j] * (1 - u) * (1 - v) + GEOID[i][j + 1] * (1 - u) * v + GEOID[i + 1][j] * u * (1 - v) + GEOID[i + 1][j + 1] * u * v;
}
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// 위성 고도 → 해발고도(m). adj: 표고를 아는 곳에서 맞춘 값
export function seaLevel(alt, lon, lat, adj = 0) {
  if (alt == null || isNaN(alt)) return null;
  const n = isApple() ? 0 : geoidN(lon, lat) || 0;
  return alt - n + (adj || 0);
}
// 출렁임 줄이기: 새 값 30%씩 반영, 30초 넘게 끊겼으면 새로 시작
const SM = { v: null, t: 0 };
export function smoothAlt(h, t) {
  if (h == null) return t - SM.t < 30000 ? SM.v : null;
  SM.v = SM.v == null || t - SM.t > 30000 ? h : SM.v * 0.7 + h * 0.3;
  SM.t = t; return SM.v;
}
export function resetAlt() { SM.v = null; SM.t = 0; }

// ---------- 저장소 ----------
export const TRACKS = []; // { id, name, t0, t1, on, end, segs: [[[경도, 위도, 해발, 시각], ...], ...] }
let cur = null;           // 기록 중인 궤적
let lastFix = 0, lastSave = 0, saidWeak = false, tick = null;
export const isTracking = () => !!cur;

let dbP = null;
function db() {
  return dbP || (dbP = new Promise((ok, no) => {
    const r = indexedDB.open('forestmap-track', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('tracks', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => { dbP = null; no(r.error); };
  }));
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => { const tx = d.transaction('tracks', mode), q = fn(tx.objectStore('tracks')); tx.oncomplete = () => ok(q && q.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
async function put(t) {
  try { await store('readwrite', s => s.put(t)); return true; }
  catch { A.toast('궤적을 휴대폰에 저장하지 못했습니다.\n저장 공간을 확인해 주세요.'); return false; }
}
const drop = id => store('readwrite', s => s.delete(id)).catch(() => A.toast('궤적을 지우지 못했습니다.'));

// ---------- 계산 ----------
const p2 = n => String(n).padStart(2, '0');
const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const hm = t => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const span = ms => { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}시간 ${m}분` : m ? `${m}분 ${s % 60}초` : `${s}초`; };
const D = (a, b) => A.distM([a[0], a[1]], [b[0], b[1]]);
const nPts = t => t.segs.reduce((n, g) => n + g.length, 0);
export function stat(t) {
  let len = 0, lo = Infinity, hi = -Infinity;
  for (const g of t.segs) g.forEach((p, i) => { if (i) len += D(g[i - 1], p); if (p[2] != null) { lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); } });
  return { len, lo: lo === Infinity ? null : lo, hi: hi === -Infinity ? null : hi, n: nPts(t) };
}

// ---------- 기록 ----------
export function startTrack(old) {
  const now = Date.now();
  cur = old || { id: now, name: `궤적 ${ymd(now).slice(2)} ${hm(now)}`, t0: now, t1: now, on: true, end: false, segs: [[]] };
  if (old) { cur.end = false; cur.on = true; cur.segs.push([]); } else TRACKS.push(cur);
  cur.len = stat(cur).len;
  lastFix = 0; saidWeak = false; lastSave = now; put(cur);
  A.startGps(); A.keepAwake();
  clearInterval(tick); tick = setInterval(bar, 1000);
  bar(); A.redraw();
  A.toast('궤적 기록을 시작했습니다.\n기록하는 동안 앱 화면을 켜 두세요.');
}
export async function stopTrack(quiet) {
  if (!cur) return;
  const t = cur; cur = null; clearInterval(tick);
  t.segs = t.segs.filter(g => g.length > 1); t.end = true; t.t1 = Math.max(t.t1, t.t0);
  A.keepAwake(); bar(); A.redraw();
  if (!t.segs.length) {
    TRACKS.splice(TRACKS.indexOf(t), 1); await drop(t.id);
    if (!quiet) A.toast('움직인 자리가 없어 저장하지 않았습니다.');
    return;
  }
  const ok = await put(t);
  if (ok) localStorage.removeItem(BAK);
  if (ok && !quiet) A.toast(`궤적을 저장했습니다. (${A.fmtM(stat(t).len)})\n메뉴 → 궤적 목록에서 볼 수 있습니다.`);
}
// GPS 위치가 들어올 때마다: 오차가 크거나 제자리 흔들림이면 넣지 않음
export function trackGps(g) {
  if (!cur) return;
  const now = g.t;
  let seg = cur.segs.at(-1);
  if (g.acc > 50) { if (!saidWeak) { saidWeak = true; A.toast('위성 오차가 커서 잠시 기록을 기다립니다.\n하늘이 트인 곳에서 더 정확합니다.'); } bar(); return; }
  const gap = lastFix && now - lastFix > 60000;
  lastFix = now; saidWeak = false;
  const p = [+g.lon.toFixed(7), +g.lat.toFixed(7), g.alt == null ? null : Math.round(g.alt * 10) / 10, now];
  // 화면이 꺼지는 등 1분 넘게 신호가 끊긴 사이 50m 넘게 움직였으면 직선으로 잇지 않고 선을 나눔
  if (gap && seg.length && D(seg.at(-1), p) > 50) { seg = []; cur.segs.push(seg); }
  const q = seg.at(-1);
  if (q) {
    const d = D(q, p), dt = (now - q[3]) / 1000;
    if (d < Math.max(4, Math.min(g.acc * 0.5, 12))) return;   // 제자리 흔들림
    if (dt > 0 && d / dt > 45) return;                        // 갑자기 튄 위치
    cur.len += d;
  }
  seg.push(p); cur.t1 = now;
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); put(cur); }
  bar();
}
// 앱이 뒤로 가거나 닫힐 때 바로 저장
// (앱이 닫히는 순간에는 IndexedDB 저장이 끝나지 않을 수 있어 바로 써지는 곳에 한 벌 더 둠)
const BAK = 'forestmap.track.cur';
const flush = () => { if (!cur) return; try { localStorage.setItem(BAK, JSON.stringify(cur)); } catch { /* 자리가 없으면 아래 저장만 */ } lastSave = Date.now(); put(cur); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
addEventListener('pagehide', flush);

export function toggleTrack() { cur ? stopTrack() : startTrack(); }

function bar() {
  const b = $('#trkBar'), f = $('#trkBtn');
  b.classList.toggle('show', !!cur); f.classList.toggle('rec', !!cur);
  f.setAttribute('aria-label', cur ? '궤적 기록 멈추고 저장' : '궤적표기 시작');
  if (!cur) return;
  const wait = !nPts(cur) ? '위치 찾는 중' : A.gps() && A.gps().acc > 50 ? '오차 커서 대기' : A.fmtM(cur.len);
  b.innerHTML = `<i></i>궤적 ${span(Date.now() - cur.t0)} · ${wait}`;
}

// ---------- 그리기 ----------
export function drawTracks(ctx, P) {
  for (const t of TRACKS) {
    if (!t.on && t !== cur) continue;
    const line = () => { ctx.beginPath(); for (const g of t.segs) g.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); };
    ctx.save(); ctx.lineJoin = ctx.lineCap = 'round';
    line();
    // 기록 중에는 마지막 점에서 지금 자리까지 이어 보임
    const g = A.gps(), last = t === cur && t.segs.at(-1).at(-1);
    if (last && g && g.acc <= 50) ctx.lineTo(...P([g.lon, g.lat]));
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 7; ctx.stroke();
    ctx.strokeStyle = t === cur ? '#ff1744' : '#ff6d00'; ctx.lineWidth = 4; ctx.stroke();
    const f = t.segs.find(s => s.length), e = t.segs.filter(s => s.length).at(-1);
    const dot = (p, c, s) => { const [x, y] = P(p); ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); A.halo(ctx, s, x, y - 16, '700 12px sans-serif'); };
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (f) dot(f[0], '#00c853', '시작');
    if (e && t !== cur) dot(e.at(-1), '#d50000', '끝');
    ctx.restore();
  }
}

// ---------- 목록·내보내기 ----------
const FIELDS = [
  { name: 'NAME', type: 'C', len: 60 }, { name: 'DATE', type: 'C', len: 10 }, { name: 'START', type: 'C', len: 5 }, { name: 'END', type: 'C', len: 5 },
  { name: 'LEN_M', type: 'N', len: 12, dec: 1 }, { name: 'TIME_MIN', type: 'N', len: 8, dec: 0 }, { name: 'ALT_MIN', type: 'N', len: 8, dec: 0 }, { name: 'ALT_MAX', type: 'N', len: 8, dec: 0 },
];
export function trackZip(list) {
  const rows = list.map(t => { const s = stat(t); return { NAME: t.name, DATE: ymd(t.t0), START: hm(t.t0), END: hm(t.t1), LEN_M: s.len, TIME_MIN: (t.t1 - t.t0) / 60000, ALT_MIN: s.lo, ALT_MAX: s.hi }; });
  const o = writeShapes(3, list.map(t => t.segs), rows, FIELDS, 5179), base = '궤적_' + ymd(Date.now()).replace(/-/g, '');
  return { base, zip: makeZip(['shp', 'shx', 'dbf', 'prj', 'cpg'].map(k => ({ name: `${base}.${k}`, data: o[k] }))) };
}
async function exportTracks(share) {
  const list = TRACKS.filter(t => t !== cur && t.segs.length);
  if (!list.length) { A.toast('내보낼 궤적이 없습니다.'); return; }
  const { base, zip } = trackZip(list);
  if (share) {
    try { await navigator.share({ files: [new File([zip], base + '.zip', { type: 'application/zip' })], title: base }); return; }
    catch (e) { if (e.name === 'AbortError') return; A.toast('공유하지 못해 파일로 저장합니다.'); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  a.download = `forestmap_track_${base.slice(-8)}_${hm(Date.now()).replace(':', '')}.zip`;
  document.body.appendChild(a); a.click();
  setTimeout(() => a.remove(), 1000); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  A.toast(`${a.download} 저장 (다운로드 폴더)`);
}
function fit(t) {
  const ps = t.segs.flat(), xs = ps.map(p => p[0]), ys = ps.map(p => p[1]), mn = a => a.reduce((m, v) => Math.min(m, v)), mx = a => a.reduce((m, v) => Math.max(m, v));
  if (ps.length) A.map.fitBounds([mn(xs), mn(ys), mx(xs), mx(ys)], 60);
}
export function openTracks() {
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.zip', { type: 'application/zip' })] }));
  const list = TRACKS.filter(t => t !== cur), rows = list.slice().reverse().map(t => {
    const s = stat(t);
    return `<div class="crow" data-id="${t.id}"><div class="cinfo"><div><b>${A.esc(t.name)}</b></div>
      <small>거리 ${A.fmtM(s.len)} · 시간 ${span(t.t1 - t.t0)}</small>
      ${s.lo != null ? `<small>해발 ${Math.round(s.lo)}~${Math.round(s.hi)}m</small>` : ''}</div>
      <div class="cbtn" style="display:grid;grid-template-columns:1fr 1fr"><button class="sm" data-k="go">보기</button><button class="sm" data-k="on">${t.on ? '숨기기' : '표시'}</button><button class="sm" data-k="name">이름</button><button class="sm" data-k="del">삭제</button></div></div>`;
  }).join('');
  A.openSheet(`<h2>궤적 목록 (${list.length}개)</h2>
    <div class="btns" style="margin:0 0 6px"><button class="btn ${cur ? 'del' : 'pri'}" id="tRec">${cur ? '기록 멈추고 저장' : '궤적 기록 시작'}</button></div>
    <div class="clist">${rows || '<p class="empty">저장한 궤적이 없습니다. 지도 오른쪽 궤적 단추를 누르면 기록을 시작합니다.</p>'}</div>
    <div class="btns"><button class="btn" id="tShp" ${list.length ? '' : 'disabled'}>SHP 저장</button>${canShare ? `<button class="btn" id="tShare" ${list.length ? '' : 'disabled'}>SHP 보내기</button>` : ''}<button class="btn pri" id="tOk">닫기</button></div>`);
  $('#tOk').addEventListener('click', A.closeSheet);
  $('#tRec').addEventListener('click', () => { A.closeSheet(); toggleTrack(); });
  $('#tShp').addEventListener('click', () => exportTracks(false));
  $('#tShare')?.addEventListener('click', () => exportTracks(true));
  $('#sheet .clist').addEventListener('click', e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const t = TRACKS.find(x => x.id === +b.closest('.crow').dataset.id); if (!t) return;
    const k = b.dataset.k;
    if (k === 'go') { t.on = true; put(t); A.closeSheet(); fit(t); A.redraw(); }
    else if (k === 'on') { t.on = !t.on; put(t); A.redraw(); openTracks(); }
    else if (k === 'del') A.confirmBox(`「${t.name}」을 지울까요? 되돌릴 수 없습니다.`, '지우기', () => { TRACKS.splice(TRACKS.indexOf(t), 1); drop(t.id); A.redraw(); openTracks(); });
    else {
      A.openSheet(`<h2>궤적 이름</h2><input type="text" id="tNm" maxlength="20" value="${A.esc(t.name)}"><div class="btns"><button class="btn" id="tNo">취소</button><button class="btn pri" id="tSv">저장</button></div>`);
      $('#tNo').addEventListener('click', openTracks);
      $('#tSv').addEventListener('click', () => { t.name = $('#tNm').value.trim() || t.name; put(t); openTracks(); });
    }
  });
}

export async function initTracks(api) {
  A = api;
  try { TRACKS.push(...(await store('readonly', s => s.getAll())).filter(x => !TRACKS.some(t => t.id === x.id))); } catch { return; }
  // 닫히는 순간 따로 둔 한 벌이 더 길면 그것으로 바꿈
  try {
    const b = JSON.parse(localStorage.getItem(BAK) || 'null'), i = b ? TRACKS.findIndex(t => t.id === b.id) : -1;
    if (i >= 0 && !TRACKS[i].end && TRACKS[i] !== cur && nPts(b) > nPts(TRACKS[i])) TRACKS[i] = b;
  } catch { /* 무시 */ }
  localStorage.removeItem(BAK);
  TRACKS.sort((a, b) => a.id - b.id);
  // 기록 중에 앱이 꺼졌던 궤적
  const un = TRACKS.filter(t => !t.end && t !== cur);
  for (const t of un) { t.segs = t.segs.filter(g => g.length > 1); t.end = true; if (t.segs.length) put(t); else { TRACKS.splice(TRACKS.indexOf(t), 1); drop(t.id); } }
  A.redraw();
  const t = un.filter(x => x.segs.length).at(-1);
  if (t && !cur && Date.now() - t.t1 < 12 * 3600000) {
    A.openSheet(`<h2>기록하다 멈춘 궤적이 있습니다</h2><p class="area">「${A.esc(t.name)}」 ${A.fmtM(stat(t).len)}까지 저장되어 있습니다.<br>이어서 기록할까요?</p><div class="btns"><button class="btn" id="tEnd">여기까지만 저장</button><button class="btn pri" id="tCont">이어서 기록</button></div>`);
    $('#tEnd').addEventListener('click', A.closeSheet);
    $('#tCont').addEventListener('click', () => { A.closeSheet(); if (!cur) startTrack(t); });
  }
}
