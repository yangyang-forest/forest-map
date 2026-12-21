// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 21. / ⓒ 2026 산림청 양양국유림관리소 류진
// 현장 사진 예찰: 그 자리에서 사진을 찍으면 GPS 좌표(도분초·EPSG:5179)와 임소반이 함께 저장되고
// 위성사진 위에 분류별 색 표시(핀)로 나타남. 재선충병 의심목·수종·산불 예찰 등 분류는 사용자가 더 만들 수 있음.
// 기록(글자)은 휴대폰 크롬 localStorage, 사진은 휴대폰 크롬 IndexedDB에만 저장 (인터넷으로 보내지 않음)
import { writeShapes, prjWkt } from './shp.js';
import { makeZip } from './zip.js';

const KEY = 'forestmap.survey.v1', PREF = 'forestmap.survey.pref.v1', CATK = 'forestmap.survey.cats.v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const SURVEY = load(KEY, []);

// 기본 분류 (지울 수 없음, 이름·색은 그대로)
const BASE_CATS = [
  { k: 'pwd', name: '재선충병 의심목', s: '재', color: '#e53935' },
  { k: 'sp', name: '수종 사진', s: '수', color: '#2e7d32' },
  { k: 'fire', name: '산불 예찰', s: '불', color: '#ff6f00' },
  { k: 'pest', name: '기타 병해충', s: '병', color: '#8e24aa' },
  { k: 'dmg', name: '산림 훼손·불법', s: '훼', color: '#6d4c41' },
  { k: 'etc', name: '기타 현장', s: '기', color: '#546e7a' },
];
const USER_CATS = load(CATK, []); // [{k, name, s, color}]
const cats = () => [...BASE_CATS, ...USER_CATS];
const catOf = k => cats().find(c => c.k === k) || BASE_CATS[BASE_CATS.length - 1];
const PALETTE = ['#e53935', '#d81b60', '#8e24aa', '#3949ab', '#1e88e5', '#00897b', '#43a047', '#c0ca33', '#fdd835', '#fb8c00', '#6d4c41', '#546e7a'];

// 분류별 입력 항목
const SP_PINE = ['소나무', '곰솔', '잣나무', '리기다소나무', '기타'];
const SP_ALL = ['소나무', '낙엽송', '잣나무', '리기다소나무', '편백', '참나무류', '자작나무', '기타활엽수'];
const SYM = ['잎 처짐', '일부 갈변', '전체 갈변', '고사(회갈색)', '기타'];
const FIRE = ['연기·불씨', '산불 흔적', '쓰레기 소각', '화기 취급', '입산 통제 위반', '기타'];
const STATUS = { pwd: ['미조치', '방제 담당 통보', '시료 채취', '방제 완료'], def: ['확인 필요', '담당 통보', '조치 완료'] };
const statusOf = k => STATUS[k] || STATUS.def;

const pref = Object.assign({ cat: 'pwd', filter: '', hide: {}, who: '' }, load(PREF, {}));
const saveAll = () => { try { localStorage.setItem(KEY, JSON.stringify(SURVEY)); } catch { A.toast('휴대폰에 저장하지 못했습니다. 저장 공간을 확인해 주세요.'); } };
const savePref = () => { try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch { /* 무시 */ } };
const saveCats = () => { try { localStorage.setItem(CATK, JSON.stringify(USER_CATS)); } catch { /* 무시 */ } };

let A = null;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const hm = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const dotDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : (s || ''); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function dmsP(v) {
  const a = Math.abs(v); let d = Math.floor(a), m = Math.floor((a - d) * 60), s = Math.round(((a - d) * 60 - m) * 6000) / 100;
  if (s >= 60) { s = 0; m++; } if (m >= 60) { m = 0; d++; }
  return [d, pad2(m), s.toFixed(2).padStart(5, '0')];
}
const dmsSlash = v => dmsP(v).join('/');
const dmsShow = v => { const [d, m, s] = dmsP(v); return `${d}° ${m}′ ${s}″`; };

// ---------- 사진 저장소 (IndexedDB) ----------
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((ok, no) => {
    const r = indexedDB.open('forestmap-survey', 1);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  return dbp;
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('photos', mode), st = tx.objectStore('photos'); let out;
    const rq = fn(st); if (rq) rq.onsuccess = () => { out = rq.result; };
    tx.oncomplete = () => ok(out); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error);
  });
}
const putPhoto = (id, v) => idb('readwrite', st => st.put(v, id));
const getPhoto = id => idb('readonly', st => st.get(id));
const delPhoto = id => idb('readwrite', st => st.delete(id));
const thumbUrls = new Map();
async function thumbUrl(pid) {
  if (thumbUrls.has(pid)) return thumbUrls.get(pid);
  const v = await getPhoto(pid).catch(() => null); if (!v) return '';
  const u = URL.createObjectURL(v.thumb || v.full); thumbUrls.set(pid, u); return u;
}

// 사진 줄이기 (긴 변 1600px, 썸네일 200px) — 문서·휴대폰 용량 절약
async function loadBitmap(file) {
  if (typeof createImageBitmap === 'function') { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 아래로 */ } }
  const u = URL.createObjectURL(file);
  try { return await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('사진을 열지 못했습니다')); i.src = u; }); }
  finally { setTimeout(() => URL.revokeObjectURL(u), 5000); }
}
function shrink(bmp, max, q) {
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(b => ok(b), 'image/jpeg', q));
}

// 사진 속 GPS(EXIF) 읽기 — 앨범에서 고른 사진에 위치가 들어 있으면 그 자리로 표시
export function readExif(buf) {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
  let o = 2;
  while (o + 4 < v.byteLength) {
    const mk = v.getUint16(o); if ((mk & 0xFF00) !== 0xFF00) break;
    const len = v.getUint16(o + 2);
    if (mk === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) return tiff(v, o + 10);
    if (mk === 0xFFDA) break;
    o += 2 + len;
  }
  return null;
}
function tiff(v, t) {
  const le = v.getUint16(t) === 0x4949, u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
  const rat = p => { const a = u32(p), b = u32(p + 4); return b ? a / b : 0; };
  const ifd = p => { const n = u16(p), m = {}; for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; m[u16(e)] = { type: u16(e + 2), cnt: u32(e + 4), off: e + 8 }; } return m; };
  const str = e => { const p = e.cnt > 4 ? t + u32(e.off) : e.off; let s = ''; for (let i = 0; i < e.cnt - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
  try {
    const i0 = ifd(t + u32(t + 4)), out = {};
    if (i0[0x8769]) { const ex = ifd(t + u32(i0[0x8769].off)); if (ex[0x9003]) out.time = str(ex[0x9003]); }
    if (!out.time && i0[0x0132]) out.time = str(i0[0x0132]);
    if (i0[0x8825]) {
      const g = ifd(t + u32(i0[0x8825].off)), dms = e => { const p = t + u32(e.off); return rat(p) + rat(p + 8) / 60 + rat(p + 16) / 3600; };
      if (g[2] && g[4]) {
        let lat = dms(g[2]), lon = dms(g[4]);
        if (g[1] && String.fromCharCode(v.getUint8(g[1].off)) === 'S') lat = -lat;
        if (g[3] && String.fromCharCode(v.getUint8(g[3].off)) === 'W') lon = -lon;
        if (lat && lon) { out.lat = lat; out.lon = lon; }
        if (g[6]) out.alt = rat(t + u32(g[6].off));
      }
    }
    return out;
  } catch { return null; }
}
const exifDate = s => { const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(s || ''); return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` } : null; };

// ---------- 새 기록 ----------
function blank(cat) {
  const d = new Date();
  return { id: uid(), cat, no: 0, date: ymd(d), time: hm(d), lat: null, lon: null, x: null, y: null, acc: null, alt: null, src: '',
    imso: '', wp: '', addr: '', memo: '', photos: [], status: statusOf(cat)[0], sp: '', sym: '', kind: '', cnt: 1, dbh: '', who: pref.who || '', t: Date.now() };
}
function nextNo(r) { return SURVEY.filter(q => q.id !== r.id && q.cat === r.cat).reduce((m, q) => Math.max(m, num(q.no)), 0) + 1; }

// ---------- 화면 ----------
const CSS = `
#svv{position:fixed;inset:0;z-index:12;background:#eef2ec;color:#18231c;display:flex;flex-direction:column;transform:translateX(100%);transition:transform .3s cubic-bezier(.2,.8,.2,1);visibility:hidden}
#svv.show{transform:none;visibility:visible}
#svv .scr{position:absolute;inset:0;display:flex;flex-direction:column;background:#eef2ec;transition:transform .3s cubic-bezier(.2,.8,.2,1)}
#svv .scr.off{transform:translateX(100%)}#svv .scr.under{transform:translateX(-22%)}
#svv .ph{display:flex;align-items:center;gap:4px;padding:calc(env(safe-area-inset-top) + 6px) 6px 6px;background:#173324;color:#f3f6f1;flex:none}
#svv .ph h1{flex:1;font-size:17px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#svv .ph h1 small{display:block;font-size:12px;font-weight:400;color:#a9bcae}
#svv .ph .ib{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;font-size:22px;color:#f3f6f1}
#svv .ph .ib:active{background:#21462f}
#svv .ph .save{min-height:38px;padding:0 16px;border-radius:19px;background:#d7f25c;color:#173324;font-weight:800}
#svv .pb{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 10px calc(env(safe-area-inset-bottom) + 100px)}
#svv .card{background:#fff;border-radius:16px;padding:12px;margin-bottom:10px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
#svv .card h3{margin:0 0 8px;font-size:14.5px;color:#21462f;display:flex;align-items:center;gap:6px}
#svv .card h3 small{font-weight:400;color:#6b7a70;font-size:12px;margin-left:auto}
#svv label.l{display:block;font-size:12.5px;color:#56665b;margin:8px 0 3px}
#svv input[type=text],#svv input[type=date],#svv input[type=time],#svv input[type=number],#svv textarea{width:100%;font:inherit;font-size:16px;padding:10px 11px;border:1px solid #d9e1d6;border-radius:10px;background:#fbfcf8;color:#18231c;outline:none}
#svv textarea{min-height:64px;resize:vertical}
#svv .g2{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
#svv .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
#svv .chips button{min-height:38px;padding:0 13px;border-radius:19px;background:#eef2ec;font-size:14px;color:#18231c}
#svv .chips button.on{background:#173324;color:#fff;font-weight:700}
#svv .cats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#svv .cats button{min-height:52px;border-radius:14px;background:#f4f7f2;text-align:left;padding:6px 10px;border:2px solid transparent;color:#18231c;display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700}
#svv .cats button i{width:26px;height:26px;border-radius:50%;color:#fff;display:grid;place-items:center;font-style:normal;font-size:13px;flex:none}
#svv .cats button.on{border-color:var(--tc);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.12)}
#svv .cats button.add{justify-content:center;color:#56665b;font-weight:400;border:2px dashed #c9d3c6;background:none}
#svv .photos{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
#svv .photos .pt{position:relative;flex:none;width:120px;height:120px;border-radius:12px;overflow:hidden;background:#dde5da}
#svv .photos .pt img{width:100%;height:100%;object-fit:cover;display:block}
#svv .photos .pt button{position:absolute;right:4px;top:4px;width:28px;height:28px;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;font-size:15px}
#svv .photos .padd{flex:none;width:120px;height:120px;border-radius:12px;border:2px dashed #c9d3c6;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-size:13px;color:#56665b;background:#fbfcf8}
#svv .gv{font-variant-numeric:tabular-nums;background:#f4f7f2;border-radius:12px;padding:10px 12px}
#svv .gv .dm{font-size:17px;font-weight:800;line-height:1.5}
#svv .gv .dm span{display:inline-block;width:22px;color:#6b7a70;font-weight:700}
#svv .gv .sub{font-size:12.5px;color:#56665b}
#svv .gv .imso{font-size:18px;font-weight:800;color:#173324;margin-bottom:2px}
#svv .ok{color:#2e7d32}#svv .mid{color:#b7791f}#svv .bad{color:#c62828}
#svv .row2{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}#svv .row2 button{flex:1;min-height:40px;border-radius:10px;background:#eef2ec;font-size:13.5px;color:#18231c;white-space:nowrap;padding:0 8px}
#svv .cnt{display:flex;align-items:center;gap:4px}
#svv .cnt button{width:44px;height:42px;border-radius:10px;background:#eef2ec;font-size:22px;font-weight:700;color:#21462f}
#svv .cnt input{width:64px!important;text-align:center;font-weight:800}
#svv .foot{display:flex;gap:8px;margin-top:6px}
#svv .foot button{flex:1;min-height:50px;border-radius:14px;font-weight:800;font-size:15px}
#svv .foot .del{background:#fde7e4;color:#b3261e}#svv .foot .pri{background:#173324;color:#fff}#svv .foot .sec{background:#fff;color:#173324;box-shadow:0 1px 3px rgba(0,0,0,.1)}
#svv .hint{font-size:12.5px;color:#6b7a70;margin-top:6px;line-height:1.5}
#svv .sumbar{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 8px;scrollbar-width:none}
#svv .sumbar::-webkit-scrollbar{display:none}
#svv .sumbar button{flex:none;min-height:36px;padding:0 12px;border-radius:18px;background:#fff;font-size:13px;color:#18231c;box-shadow:0 1px 2px rgba(0,0,0,.08);display:flex;align-items:center;gap:6px}
#svv .sumbar button i{width:10px;height:10px;border-radius:50%;display:inline-block}
#svv .sumbar button.on{background:#173324;color:#fff;font-weight:700}
#svv .rc{display:flex;gap:10px;align-items:center;background:#fff;border-radius:16px;padding:8px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,.08);width:100%;text-align:left;color:#18231c}
#svv .rc:active{background:#f4f7f2}
#svv .rc .th{width:64px;height:64px;border-radius:12px;background:#dde5da center/cover no-repeat;flex:none;position:relative}
#svv .rc .th i{position:absolute;left:-4px;top:-4px;min-width:26px;height:26px;padding:0 5px;border-radius:13px;color:#fff;font-style:normal;font-size:12px;font-weight:800;display:grid;place-items:center;border:2px solid #fff}
#svv .rc .tx{flex:1;min-width:0}
#svv .rc .tx div{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#svv .rc .tx small{display:block;color:#6b7a70;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
#svv .rc .st{font-size:12px;font-weight:700;padding:3px 8px;border-radius:9px;flex:none;background:#eef2ec;color:#21462f}
#svv .rc .st.done{background:#e3f2e1;color:#2e7d32}#svv .rc .st.todo{background:#fde7e4;color:#c62828}
#svv .grp{font-size:13px;color:#56665b;margin:12px 4px 6px;font-weight:700}
#svv .fabs2{position:absolute;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 14px);display:flex;gap:8px}
#svv .fabs2 button{min-height:58px;border-radius:29px;font-weight:800;font-size:16px;box-shadow:0 4px 14px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;gap:6px}
#svv .fabs2 .cam{flex:1;background:#d7f25c;color:#173324}
#svv .fabs2 .alb{background:#fff;color:#173324;padding:0 16px;font-size:14px}
#svv .empty2{text-align:center;color:#6b7a70;padding:36px 16px;font-size:14.5px;line-height:1.7}
#svv .stat{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px}
#svv .stat div{background:#fff;border-radius:12px;padding:8px;text-align:center;font-size:12px;color:#56665b;box-shadow:0 1px 2px rgba(0,0,0,.06)}
#svv .stat div b{display:block;font-size:20px;color:#173324}
#svv .wait{display:flex;align-items:center;gap:8px;font-size:13.5px;color:#b7791f;font-weight:700}
#svv .wait::before{content:"";width:14px;height:14px;border-radius:50%;border:2.5px solid #f3d38a;border-top-color:#b7791f;animation:svspin 1s linear infinite}
@keyframes svspin{to{transform:rotate(360deg)}}
#svs{position:fixed;inset:0;z-index:13;background:rgba(0,0,0,.4);display:flex;align-items:flex-end;justify-content:center;opacity:0;pointer-events:none;transition:opacity .2s}
#svs.show{opacity:1;pointer-events:auto}
#svs .sh{background:#fbfcf8;color:#18231c;width:min(560px,100%);max-height:88vh;overflow:auto;border-radius:20px 20px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom) + 16px)}
#svs h2{font-size:18px;margin:0 0 10px}
#svs p{font-size:14px;color:#56665b;line-height:1.55;margin:6px 0}
#svs input[type=text]{width:100%;font:inherit;font-size:16px;padding:10px 11px;border:1px solid #d9e1d6;border-radius:10px;background:#fff}
#svs .pal{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
#svs .pal button{width:38px;height:38px;border-radius:50%;border:3px solid transparent}
#svs .pal button.on{border-color:#18231c}
#svs .ck{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 4px}
#svs .ck button{min-height:36px;padding:0 12px;border-radius:18px;background:#eef2ec;font-size:13.5px;display:flex;align-items:center;gap:6px}
#svs .ck button i{width:10px;height:10px;border-radius:50%}
#svs .ck button.on{background:#173324;color:#fff;font-weight:700}
#svs .btns{display:flex;gap:8px;margin-top:14px}
#svs .btn{flex:1;min-height:50px;border-radius:14px;background:#e8efe4;font-weight:800;font-size:15px;color:#18231c}
#svs .btn.pri{background:#173324;color:#fff}#svs .btn.del{background:#fde7e4;color:#b3261e}
#svbig{position:fixed;inset:0;z-index:14;background:#000;display:none;align-items:center;justify-content:center}
#svbig.show{display:flex}#svbig img{max-width:100%;max-height:100%;object-fit:contain}
#svbig button{position:absolute;right:12px;top:calc(env(safe-area-inset-top) + 10px);width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,.2);color:#fff;font-size:22px}
`;

let root, scrList, scrEdit, fromMap = false, cur = null, curNew = false, waitGps = false, tick = null, camIn, albIn, addIn;
let ignorePop = 0, owed = 0;
const pushH = k => { try { history.pushState({ svv: k }, ''); } catch { /* 무시 */ } };
const backH = (n = 1) => { n += owed; owed = 0; if (!n) return; ignorePop++; try { history.go(-n); } catch { ignorePop--; } };

function ensureDom() {
  if (root) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  root = document.createElement('div'); root.id = 'svv';
  root.innerHTML = '<div class="scr" id="svList"></div><div class="scr off" id="svEdit"></div>';
  document.body.appendChild(root);
  const sh = document.createElement('div'); sh.id = 'svs'; sh.innerHTML = '<div class="sh"></div>'; document.body.appendChild(sh);
  sh.addEventListener('click', e => { if (e.target === sh) closeSh(); });
  const big = document.createElement('div'); big.id = 'svbig'; big.innerHTML = '<img alt="현장 사진"><button aria-label="닫기">✕</button>'; document.body.appendChild(big);
  big.addEventListener('click', () => { big.classList.remove('show'); const im = big.querySelector('img'); if (im.dataset.u) { URL.revokeObjectURL(im.dataset.u); im.dataset.u = ''; } });
  scrList = $('#svList'); scrEdit = $('#svEdit');
  scrList.addEventListener('click', onListClick);
  scrEdit.addEventListener('click', onEditClick);
  scrEdit.addEventListener('input', onInput);
  scrEdit.addEventListener('change', onInput);
  const mk = (cap) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; if (cap) i.setAttribute('capture', 'environment'); i.hidden = true; document.body.appendChild(i); return i; };
  camIn = mk(true); albIn = mk(false); addIn = mk(false); albIn.multiple = true;
  camIn.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) newFromPhoto(f, 'cam'); });
  albIn.addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) newFromAlbum(fs); });
  addIn.addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length && cur) addPhotos(fs); });
  window.addEventListener('popstate', () => {
    if (ignorePop > 0) { ignorePop--; return; }
    if ($('#svbig').classList.contains('show')) { $('#svbig').click(); return; }
    if ($('#svs').classList.contains('show')) { closeSh(true); return; }
    if (cur) { closeEdit(true); return; }
    if (root.classList.contains('show')) closeSurvey(true);
  });
}

export function openSurvey(id) {
  ensureDom(); renderList(); fromMap = false;
  const was = root.classList.contains('show');
  if (!was) { root.classList.add('show'); pushH('list'); }
  // 지도에서 핀을 눌러 연 기록은 닫으면 지도로 돌아감
  if (id) { const r = SURVEY.find(q => q.id === id); if (r) { fromMap = !was; openEdit(JSON.parse(JSON.stringify(r)), false); } }
}
function closeSurvey(fromPop) { root.classList.remove('show'); stopTick(); if (!fromPop) backH(); A.redraw(); }

// 지도 사진기 단추: 바로 카메라를 열고, 그동안 GPS를 잡기 시작함
export function openSurveyCam() {
  ensureDom();
  if (A.S.gpsWatch === null) A.startGps();
  camIn.click();
}

// ---------- 목록 ----------
const visCats = () => cats().filter(c => SURVEY.some(r => r.cat === c.k));
function renderList() {
  const f = pref.filter && SURVEY.some(r => r.cat === pref.filter) ? pref.filter : '';
  const list = SURVEY.filter(r => !f || r.cat === f).slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.t - a.t);
  const groups = new Map();
  for (const r of list) { const k = dotDate(r.date); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  const pwd = SURVEY.filter(r => r.cat === 'pwd'), pwdTodo = pwd.filter(r => r.status !== '방제 완료').length;
  const cards = [...groups].map(([g, rs]) => `<div class="grp">${esc(g)} · ${rs.length}건</div>` + rs.map(card).join('')).join('');
  scrList.innerHTML = `<div class="ph"><button class="ib" data-a="close" aria-label="닫기">←</button><h1>현장 사진 예찰<small>${SURVEY.length}건 · 휴대폰에만 저장</small></h1>
      <button class="ib" data-a="fit" aria-label="지도에서 모두 보기" ${SURVEY.length ? '' : 'disabled style="opacity:.35"'}>◎</button>
      <button class="ib" data-a="export" aria-label="내보내기" ${SURVEY.length ? '' : 'disabled style="opacity:.35"'}>⤓</button></div>
    <div class="pb">
      ${SURVEY.length ? `<div class="stat"><div><b>${SURVEY.length}</b>전체 기록</div><div><b style="color:#e53935">${pwd.length}</b>재선충 의심</div><div><b style="color:#c62828">${pwdTodo}</b>재선충 미완료</div></div>` : ''}
      ${visCats().length > 1 ? `<div class="sumbar"><button data-f="" class="${f ? '' : 'on'}">전체 ${SURVEY.length}</button>${visCats().map(c => `<button data-f="${c.k}" class="${f === c.k ? 'on' : ''}"><i style="background:${c.color}"></i>${esc(c.name)} ${SURVEY.filter(r => r.cat === c.k).length}</button>`).join('')}</div>` : ''}
      ${cards || `<div class="empty2">아직 기록이 없습니다.<br>아래 <b>「📷 사진 찍고 표시」</b>를 누르세요.<br><br>사진을 찍으면 그 자리의 <b>좌표(도분초·X·Y)</b>와<br><b>임소반</b>이 함께 저장되고,<br>위성사진 위에 분류별 색 점으로 표시됩니다.<br><br><small>재선충병 의심목 · 수종 · 산불 예찰 · 기타 병해충 ·<br>산림 훼손 · 기타 현장 — 분류는 더 만들 수 있습니다.</small></div>`}
      <div class="foot" style="margin-top:12px"><button class="sec" data-a="cats">분류 목록 관리</button><button class="sec" data-a="mapvis">지도 표시 고르기</button></div>
    </div>
    <div class="fabs2"><button class="alb" data-a="album">🖼 앨범</button><button class="cam" data-a="cam">📷 사진 찍고 표시</button></div>`;
  scrList.querySelectorAll('[data-th]').forEach(async el => { const u = await thumbUrl(el.dataset.th); if (u) el.style.backgroundImage = `url("${u}")`; });
}
function card(r) {
  const c = catOf(r.cat), sts = statusOf(r.cat), last = sts[sts.length - 1];
  const stc = r.status === last ? 'done' : r.status === sts[0] ? 'todo' : '';
  const sub1 = [r.imso && `${r.wp ? r.wp + ' ' : ''}${r.imso}`, r.sp, r.sym || r.kind, r.cat === 'pwd' && num(r.cnt) > 1 ? `${num(r.cnt)}본` : ''].filter(Boolean).join(' · ');
  return `<button class="rc" data-id="${r.id}"><span class="th" ${r.photos[0] ? `data-th="${r.photos[0]}"` : ''}><i style="background:${c.color}">${esc(c.s)}${r.no}</i></span>
    <span class="tx"><div>${esc(c.name)} ${r.no}번${r.memo ? ` <small style="display:inline">· ${esc(r.memo)}</small>` : ''}</div>
    <small>${esc(sub1 || '임소반 없음')}</small>
    <small>${r.lat != null ? `N ${dmsSlash(r.lat)} · E ${dmsSlash(r.lon)}${r.acc != null ? ` · ±${Math.round(r.acc)}m` : ''}` : '좌표 없음'} · ${esc(r.time || '')}</small></span>
    <span class="st ${stc}">${esc(r.status)}</span></button>`;
}
function onListClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.f !== undefined) { pref.filter = b.dataset.f; savePref(); renderList(); return; }
  if (b.dataset.id) { const r = SURVEY.find(q => q.id === b.dataset.id); if (r) openEdit(JSON.parse(JSON.stringify(r)), false); return; }
  const a = b.dataset.a;
  if (a === 'close') closeSurvey();
  else if (a === 'cam') { if (A.S.gpsWatch === null) A.startGps(); camIn.click(); }
  else if (a === 'album') albIn.click();
  else if (a === 'export') openExport();
  else if (a === 'cats') openCats();
  else if (a === 'mapvis') openMapVis();
  else if (a === 'fit') fitAll();
}
function fitAll(list) {
  const rs = (list || SURVEY.filter(r => !pref.hide[r.cat])).filter(r => r.lat != null);
  if (!rs.length) { A.toast('지도에 보일 기록이 없습니다.'); return; }
  closeSurvey();
  setTimeout(() => {
    if (rs.length === 1) { A.map.setView([rs[0].lon, rs[0].lat], Math.max(A.map.zoom, 17)); return; }
    const xs = rs.map(r => r.lon), ys = rs.map(r => r.lat);
    const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const m = 0.0008; A.map.fitBounds([b[0] - m, b[1] - m, b[2] + m, b[3] + m], 60);
    A.toast(`예찰 기록 ${rs.length}건을 지도에 모두 보여 줍니다.`);
  }, 350);
}

// ---------- 사진으로 새 기록 ----------
async function makePhoto(file) {
  const buf = await file.arrayBuffer().catch(() => null);
  const ex = buf ? readExif(buf) : null;
  const bmp = await loadBitmap(file);
  const full = await shrink(bmp, 1600, 0.8), thumb = await shrink(bmp, 220, 0.7);
  if (bmp.close) bmp.close();
  const id = 'p' + uid();
  await putPhoto(id, { full, thumb, name: file.name || '', t: Date.now() });
  return { id, ex };
}
async function newFromPhoto(file, how) {
  A.toast('사진을 저장하는 중…');
  const g0 = A.S.gps && Date.now() - (A.S.gps.t || 0) < 90000 ? { ...A.S.gps } : null;
  let ph;
  try { ph = await makePhoto(file); } catch (e) { A.toast('사진을 저장하지 못했습니다: ' + e.message); return; }
  const r = blank(pref.cat); r.photos.push(ph.id); r.no = nextNo(r);
  const ed = ph.ex && exifDate(ph.ex.time); if (ed) Object.assign(r, ed);
  const g = A.S.gps && Date.now() - (A.S.gps.t || 0) < 90000 ? A.S.gps : g0;
  if (how === 'cam' && g) fillFrom(r, g, 'GPS');
  else if (ph.ex && ph.ex.lat != null) fillFrom(r, { lat: ph.ex.lat, lon: ph.ex.lon, acc: null, alt: ph.ex.alt ?? null }, '사진');
  else if (g) fillFrom(r, g, 'GPS');
  ensureDom(); fromMap = !root.classList.contains('show');
  if (fromMap) { renderList(); root.classList.add('show'); pushH('list'); }
  openEdit(r, true);
  if (r.lat == null) { waitGps = how === 'cam'; if (waitGps && A.S.gpsWatch === null) A.startGps(); updGps(); }
}
async function newFromAlbum(files) {
  if (files.length === 1) { newFromPhoto(files[0], 'album'); return; }
  // 여러 장: 사진마다 기록 하나씩 (사진 속 위치가 있으면 그 자리)
  A.toast(`사진 ${files.length}장을 저장하는 중…`);
  let n = 0, noLoc = 0;
  for (const f of files) {
    try {
      const ph = await makePhoto(f), r = blank(pref.cat); r.photos.push(ph.id); r.no = nextNo(r);
      const ed = ph.ex && exifDate(ph.ex.time); if (ed) Object.assign(r, ed);
      if (ph.ex && ph.ex.lat != null) fillFrom(r, { lat: ph.ex.lat, lon: ph.ex.lon, acc: null, alt: ph.ex.alt ?? null }, '사진'); else noLoc++;
      SURVEY.push(r); n++;
    } catch { /* 한 장 실패는 건너뜀 */ }
  }
  saveAll(); renderList(); A.redraw();
  A.toast(`${catOf(pref.cat).name} ${n}건을 저장했습니다.` + (noLoc ? `\n${noLoc}건은 사진에 위치가 없어 좌표를 따로 넣어야 합니다.` : ''));
}
async function addPhotos(files) {
  for (const f of files) { try { const ph = await makePhoto(f); cur.photos.push(ph.id); } catch { A.toast('사진 한 장을 넣지 못했습니다.'); } }
  renderEdit();
}
function fillFrom(r, g, src) {
  const [x, y] = A.xyOf(g.lon, g.lat);
  Object.assign(r, { lat: g.lat, lon: g.lon, x, y, acc: g.acc ?? null, alt: g.alt ?? null, src });
  autoPlace(r);
}
// 경영계획구 경계에서 임소반·소재지 자동 채우기 (비어 있거나 자동으로 채운 값일 때만)
function autoPlace(r) {
  const f = A.baseAt([r.lon, r.lat]);
  if (!f) { if (r.autoImso === r.imso) { r.imso = ''; r.wp = ''; r.autoImso = ''; } return; }
  const pr = f.props, imso = A.noFull(pr.i, pr.s);
  const addr = pr.j ? A.shortAddr(pr.j).replace(/^강원특별자치도\s*/, '') : '';
  if (!r.imso || r.autoImso === r.imso) { r.imso = imso; r.autoImso = imso; r.wp = pr.wp || ''; }
  if (!r.addr || r.autoAddr === r.addr) { r.addr = addr; r.autoAddr = addr; }
}

// ---------- 입력 화면 ----------
function openEdit(r, isNew) {
  cur = r; curNew = isNew; renderEdit();
  scrEdit.classList.remove('off'); scrList.classList.add('under'); pushH('edit');
  stopTick(); tick = setInterval(() => { if (cur) updGps(); }, 1000);
}
function closeEdit(fromPop) {
  if (cur && curNew && !SURVEY.some(q => q.id === cur.id)) for (const p of cur.photos) delPhoto(p).catch(() => {});
  const last = cur; cur = null; waitGps = false; stopTick();
  scrEdit.classList.add('off'); scrList.classList.remove('under');
  // 지도 사진기 단추로 시작한 기록은 끝나면 바로 지도로 돌아가 그 자리를 보여 줌
  if (fromMap) {
    fromMap = false; root.classList.remove('show'); backH(fromPop ? 1 : 2); A.redraw();
    const r = last && SURVEY.find(q => q.id === last.id);
    if (r && r.lat != null) setTimeout(() => A.map.setView([r.lon, r.lat], Math.max(A.map.zoom, 17)), 350);
    return;
  }
  if (!fromPop) backH();
  renderList(); A.redraw();
}
function stopTick() { clearInterval(tick); tick = null; }
const chips = (field, val, opts) => `<div class="chips">${opts.map(o => `<button data-set="${field}" data-v="${esc(o)}" class="${val === o ? 'on' : ''}">${esc(o)}</button>`).join('')}</div>`;
function renderEdit() {
  const r = cur, c = catOf(r.cat), sc = scrEdit.querySelector('.pb')?.scrollTop || 0;
  let det = '';
  if (r.cat === 'pwd') det = `<div class="card"><h3>재선충병 의심목 내용</h3>
      <label class="l">수종</label>${chips('sp', r.sp, SP_PINE)}
      <label class="l">증상</label>${chips('sym', r.sym, SYM)}
      <div class="g2"><div><label class="l">본수</label><div class="cnt"><button data-inc="-1">−</button><input type="number" inputmode="numeric" min="1" data-f="cnt" value="${num(r.cnt) || 1}"><button data-inc="1">＋</button></div></div>
      <div><label class="l">흉고직경(㎝)</label><input type="number" inputmode="decimal" data-f="dbh" value="${esc(r.dbh)}" placeholder="예) 24"></div></div>
      <p class="hint">의심목을 발견하면 앱 기록과 별도로 방제 담당자에게 바로 알려 주세요.</p></div>`;
  else if (r.cat === 'sp') det = `<div class="card"><h3>수종</h3><input type="text" data-f="sp" value="${esc(r.sp)}" placeholder="예) 소나무">${chips('sp', r.sp, SP_ALL)}</div>`;
  else if (r.cat === 'fire') det = `<div class="card"><h3>산불 예찰 내용</h3>${chips('kind', r.kind, FIRE)}</div>`;
  else if (r.cat === 'pest') det = `<div class="card"><h3>병해충 내용</h3><label class="l">수종</label><input type="text" data-f="sp" value="${esc(r.sp)}" placeholder="예) 잣나무">${chips('sp', r.sp, SP_ALL)}
      <label class="l">병해충 이름(아는 경우)</label><input type="text" data-f="kind" value="${esc(r.kind)}" placeholder="예) 솔잎혹파리"></div>`;
  const accCls = r.acc == null ? '' : r.acc <= 10 ? 'ok' : r.acc <= 30 ? 'mid' : 'bad';
  scrEdit.innerHTML = `<div class="ph"><button class="ib" data-a="back" aria-label="뒤로">←</button><h1>${esc(c.name)} ${r.no}번<small>${curNew ? '새 기록' : '저장된 기록'} · ${esc(dotDate(r.date))} ${esc(r.time)}</small></h1><button class="save" data-a="save">저장</button></div>
    <div class="pb">
      <div class="card"><h3>현장 사진 <small>${r.photos.length}장 · 눌러서 크게 보기</small></h3>
        <div class="photos">${r.photos.map(p => `<div class="pt"><img data-ph="${p}" alt="현장 사진"><button data-delph="${p}" aria-label="사진 빼기">✕</button></div>`).join('')}
          <button class="padd" data-a="addcam">📷<span>사진 더 찍기</span></button><button class="padd" data-a="addalb">🖼<span>앨범에서</span></button></div></div>
      <div class="card"><h3>분류</h3><div class="cats">${cats().map(k => `<button data-cat="${k.k}" class="${r.cat === k.k ? 'on' : ''}" style="--tc:${k.color}"><i style="background:${k.color}">${esc(k.s)}</i>${esc(k.name)}</button>`).join('')}<button class="add" data-a="newcat">＋ 분류 추가</button></div></div>
      <div class="card"><h3>위치 <small>${r.src === 'GPS' ? 'GPS 위성' : r.src === '사진' ? '사진 속 위치' : r.src === '화면' ? '지도 가운데' : ''}</small></h3><div id="svgv"></div></div>
      ${det}
      <div class="card"><h3>조치 상태</h3>${chips('status', r.status, statusOf(r.cat))}</div>
      <div class="card"><h3>메모</h3><textarea data-f="memo" placeholder="예) 임도 옆 3본 갈변, 시료 채취 필요">${esc(r.memo)}</textarea>
        <div class="g2"><div><label class="l">날짜</label><input type="date" data-f="date" value="${esc(r.date)}"></div><div><label class="l">시각</label><input type="time" data-f="time" value="${esc(r.time)}"></div></div>
        <label class="l">조사자</label><input type="text" data-f="who" value="${esc(r.who)}" placeholder="예) 임업서기 류진">
        <label class="l">임소반 <small>(경계 파일에서 자동 · 고칠 수 있음)</small></label><input type="text" data-f="imso" value="${esc(r.imso)}" placeholder="예) 40-0-11-0">
        <label class="l">소재지</label><input type="text" data-f="addr" value="${esc(r.addr)}" placeholder="예) 양양군 현북면 ○○리 산○">
      </div>
      <div class="foot">${curNew ? '' : '<button class="del" data-a="del">지우기</button>'}<button class="pri" data-a="save">저장</button></div>
    </div>`;
  scrEdit.querySelectorAll('img[data-ph]').forEach(async im => { const u = await thumbUrl(im.dataset.ph); if (u) im.src = u; });
  updGps();
  const pb = scrEdit.querySelector('.pb'); if (pb) pb.scrollTop = sc;
}
function updGps() {
  const box = scrEdit && scrEdit.querySelector('#svgv'); if (!box || !cur) return;
  const g = A.S.gps;
  if (waitGps && g) { waitGps = false; fillFrom(cur, g, 'GPS'); A.toast(`좌표를 찍었습니다. (오차\u00a0±${Math.round(g.acc)}m)`); syncFields(); }
  let h = '';
  if (cur.lat != null) {
    const accCls = cur.acc == null ? '' : cur.acc <= 10 ? 'ok' : cur.acc <= 30 ? 'mid' : 'bad';
    h += `<div class="gv">${cur.imso ? `<div class="imso">${esc(cur.wp ? cur.wp + ' ' : '')}${esc(cur.imso)}</div>` : `<div class="sub">${A.S.base && A.S.base.length ? '경영계획구 경계 밖이거나 소반을 찾지 못했습니다.' : '경계 파일을 넣으면 임소반이 자동으로 나옵니다.'}</div>`}
      <div class="dm"><span>N</span>${dmsShow(cur.lat)}</div><div class="dm"><span>E</span>${dmsShow(cur.lon)}</div>
      <div class="sub">X ${cur.x.toFixed(1)} · Y ${cur.y.toFixed(1)} (EPSG:5179)${cur.acc != null ? ` · <b class="${accCls}">오차 ±${Math.round(cur.acc)}m</b>` : ''}</div></div>`;
  }
  if (waitGps) {
    const sec = Math.round((Date.now() - (A.S.gpsStart || Date.now())) / 1000);
    h += `<div class="gv" style="margin-top:6px"><div class="wait">위성 신호를 찾는 중… ${sec}초</div><div class="sub">${esc(A.S.gpsErr || '하늘이 트인 곳에서 잠시 기다려 주세요. 잡히면 자동으로 넣습니다.')}</div></div>`;
  } else if (g && cur.src === 'GPS' && cur.acc != null && g.acc + 2 < cur.acc) {
    h += `<p class="hint">지금 GPS 오차 ±${Math.round(g.acc)}m — 더 정확해졌습니다. 「현재 위치로」를 누르면 바꿉니다.</p>`;
  } else if (cur.lat == null) h += '<p class="hint">좌표가 없습니다. 그 자리에 서서 「현재 위치로」를 누르거나, 지도를 옮겨 「지도 가운데로」를 누르세요.</p>';
  h += `<div class="row2"><button data-a="gps">현재 위치로</button><button data-a="center">지도 가운데로</button>${cur.lat != null ? '<button data-a="show">지도에서 보기</button>' : ''}</div>`;
  box.innerHTML = h;
}
function syncFields() { const q = (n, v) => { const e = scrEdit.querySelector(`[data-f="${n}"]`); if (e) e.value = v; }; q('imso', cur.imso); q('addr', cur.addr); }
function onInput(e) {
  const el = e.target; if (!el.dataset || !el.dataset.f || !cur) return;
  cur[el.dataset.f] = el.value;
  if (el.dataset.f === 'imso' && cur.imso !== cur.autoImso) cur.wp = '';
}
function onEditClick(e) {
  const im = e.target.closest('img[data-ph]');
  if (im) { showBig(im.dataset.ph); return; }
  const b = e.target.closest('button'); if (!b || !cur) return;
  if (b.dataset.set) { const k = b.dataset.set, v = b.dataset.v; cur[k] = cur[k] === v && k !== 'status' ? '' : v; renderEdit(); return; }
  if (b.dataset.inc) { cur.cnt = Math.max(1, num(cur.cnt) + num(b.dataset.inc)); const i = b.parentElement.querySelector('input'); if (i) i.value = cur.cnt; return; }
  if (b.dataset.cat) {
    if (b.dataset.cat === cur.cat) return;
    const old = cur.cat; cur.cat = b.dataset.cat; pref.cat = cur.cat; savePref();
    if (!statusOf(cur.cat).includes(cur.status)) cur.status = statusOf(cur.cat)[0];
    if (old !== cur.cat) cur.no = nextNo(cur);
    renderEdit(); return;
  }
  if (b.dataset.delph) { const id = b.dataset.delph; ask('이 사진을 기록에서 뺄까요?', '빼기', () => { cur.photos = cur.photos.filter(p => p !== id); renderEdit(); }); return; }
  const a = b.dataset.a;
  if (a === 'back') { const o = SURVEY.find(q => q.id === cur.id); if (o && JSON.stringify(o) === JSON.stringify(cur)) closeEdit(); else ask(curNew ? '이 기록을 저장하지 않고 버릴까요?' : '고친 내용을 저장하지 않고 나갈까요?', '나가기', () => closeEdit()); }
  else if (a === 'save') saveRec();
  else if (a === 'del') ask(`${catOf(cur.cat).name} ${cur.no}번 기록과 사진을 지울까요? 되돌릴 수 없습니다.`, '지우기', () => {
    const i = SURVEY.findIndex(q => q.id === cur.id); if (i >= 0) { for (const p of SURVEY[i].photos) delPhoto(p).catch(() => {}); SURVEY.splice(i, 1); }
    saveAll(); curNew = false; closeEdit(); A.toast('기록을 지웠습니다.');
  });
  else if (a === 'gps') {
    if (A.S.gpsWatch === null) A.startGps();
    if (A.S.gps) { fillFrom(cur, A.S.gps, 'GPS'); syncFields(); A.toast(`현재 위치를 넣었습니다. (오차\u00a0±${Math.round(A.S.gps.acc)}m)`); }
    else waitGps = true;
    renderEdit();
  } else if (a === 'center') {
    const [lon, lat] = A.map.getCenter(); fillFrom(cur, { lon, lat, acc: null, alt: null }, '화면'); waitGps = false; renderEdit();
    A.toast('지도 가운데(십자) 자리 좌표를 넣었습니다.\n지도에서 위치를 맞춘 뒤 다시 누를 수 있습니다.');
  } else if (a === 'show') {
    const r = cur; saveQuiet(); fromMap = false; closeEdit(true); closeSurvey(true); backH(2);
    setTimeout(() => A.map.setView([r.lon, r.lat], Math.max(A.map.zoom, 17)), 350);
  } else if (a === 'addcam') { if (A.S.gpsWatch === null) A.startGps(); addIn.setAttribute('capture', 'environment'); addIn.multiple = false; addIn.click(); }
  else if (a === 'addalb') { addIn.removeAttribute('capture'); addIn.multiple = true; addIn.click(); }
  else if (a === 'newcat') openCatEdit(null);
}
function saveQuiet() {
  if (!cur || cur.lat == null) return;
  const i = SURVEY.findIndex(q => q.id === cur.id); if (i >= 0) SURVEY[i] = cur; else SURVEY.push(cur);
  curNew = false; saveAll();
}
function saveRec() {
  if (cur.lat == null) { ask('좌표가 없어 지도에 표시되지 않습니다. 그래도 저장할까요?', '그대로 저장', doSave); return; }
  doSave();
}
function doSave() {
  cur.imso = (cur.imso || '').trim(); cur.memo = (cur.memo || '').trim();
  const i = SURVEY.findIndex(q => q.id === cur.id); if (i >= 0) SURVEY[i] = cur; else SURVEY.push(cur);
  pref.cat = cur.cat; pref.who = cur.who || pref.who; savePref(); saveAll();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  A.toast(`${catOf(cur.cat).name} ${cur.no}번을 저장했습니다.${cur.imso ? `\n${cur.wp ? cur.wp + ' ' : ''}${cur.imso}` : ''}`);
  curNew = false; closeEdit();
}
async function showBig(pid) {
  const v = await getPhoto(pid).catch(() => null); if (!v) return;
  const big = $('#svbig'), im = big.querySelector('img');
  if (im.dataset.u) URL.revokeObjectURL(im.dataset.u);
  im.dataset.u = URL.createObjectURL(v.full); im.src = im.dataset.u; big.classList.add('show'); pushH('big');
}

// ---------- 작은 창 ----------
// 이미 열려 있으면 내용만 바꿈 (뒤로 가기 기록을 더 쌓지 않음)
function openSh(html) { const s = $('#svs'); s.firstElementChild.innerHTML = html; if (!s.classList.contains('show')) { s.classList.add('show'); pushH('sheet'); } }
function closeSh(fromPop) { $('#svs').classList.remove('show'); if (!fromPop) backH(); }
function ask(msg, okText, ok) {
  openSh(`<h2>${esc(msg)}</h2><div class="btns"><button class="btn" id="svNo">취소</button><button class="btn del" id="svYes">${esc(okText)}</button></div>`);
  $('#svNo').onclick = () => closeSh();
  $('#svYes').onclick = () => { $('#svs').classList.remove('show'); owed++; ok(); if (owed) backH(0); };
}
function openCats() {
  const used = k => SURVEY.filter(r => r.cat === k).length;
  openSh(`<h2>분류 목록</h2><p>기본 분류 6개에 필요한 분류를 더 만들 수 있습니다. (예: 솔잎혹파리, 낙석 위험, 임도 파손)</p>
    ${cats().map(c => `<div style="display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid #edf1ea"><i style="width:26px;height:26px;border-radius:50%;background:${c.color};color:#fff;display:grid;place-items:center;font-style:normal;font-size:13px;font-weight:800">${esc(c.s)}</i>
      <span style="flex:1">${esc(c.name)} <small style="color:#6b7a70">${used(c.k)}건</small></span>${BASE_CATS.some(b => b.k === c.k) ? '<small style="color:#9aa79d">기본</small>' : `<button class="btn" style="flex:none;min-height:36px;padding:0 12px;font-size:13px" data-ce="${c.k}">고치기</button>`}</div>`).join('')}
    <div class="btns"><button class="btn" id="svcX">닫기</button><button class="btn pri" id="svcN">＋ 분류 추가</button></div>`);
  $('#svcX').onclick = () => closeSh();
  $('#svcN').onclick = () => openCatEdit(null);
  $('#svs').querySelectorAll('[data-ce]').forEach(b => { b.onclick = () => openCatEdit(b.dataset.ce); });
}
function openCatEdit(k) {
  const c = k ? USER_CATS.find(x => x.k === k) : null;
  let color = c ? c.color : PALETTE.find(p => !cats().some(x => x.color === p)) || PALETTE[4];
  const render = () => {
    openSh(`<h2>${c ? '분류 고치기' : '새 분류 만들기'}</h2>
      <input type="text" id="svcName" value="${esc(c ? c.name : '')}" placeholder="분류 이름  예) 솔잎혹파리" maxlength="20">
      <div class="pal">${PALETTE.map(p => `<button data-col="${p}" class="${p === color ? 'on' : ''}" style="background:${p}" aria-label="색"></button>`).join('')}</div>
      <p>지도 점에는 이름 첫 글자가 들어갑니다.</p>
      <div class="btns">${c ? '<button class="btn del" id="svcDel">분류 지우기</button>' : '<button class="btn" id="svcCancel">취소</button>'}<button class="btn pri" id="svcOk">저장</button></div>`);
    $('#svs').querySelector('.pal').onclick = e => { const b = e.target.closest('[data-col]'); if (b) { const nm = $('#svcName').value; color = b.dataset.col; render(); $('#svcName').value = nm; } };
    const x = $('#svcCancel'); if (x) x.onclick = () => closeSh();
    $('#svcOk').onclick = () => {
      const name = $('#svcName').value.trim(); if (!name) { A.toast('분류 이름을 넣어 주세요.'); return; }
      if (cats().some(o => o.name === name && o !== c)) { A.toast('같은 이름의 분류가 있습니다.'); return; }
      if (c) Object.assign(c, { name, s: name[0], color });
      else { const nk = 'u' + uid(); USER_CATS.push({ k: nk, name, s: name[0], color }); if (cur) { cur.cat = nk; cur.no = nextNo(cur); cur.status = statusOf(nk)[0]; pref.cat = nk; savePref(); } }
      saveCats(); closeSh(); if (cur) renderEdit(); else renderList(); A.redraw();
      A.toast(`「${name}」 분류를 ${c ? '고쳤습니다' : '만들었습니다'}.`);
    };
    const d = $('#svcDel'); if (d) d.onclick = () => {
      const n = SURVEY.filter(r => r.cat === c.k).length;
      if (n) { A.toast(`이 분류로 저장한 기록이 ${n}건 있어 지울 수 없습니다.\n기록의 분류를 먼저 바꿔 주세요.`); return; }
      USER_CATS.splice(USER_CATS.indexOf(c), 1); saveCats(); closeSh(); renderList();
    };
  };
  render();
}
function openMapVis() {
  const render = () => { openSh(`<h2>지도에 보일 분류</h2><p>끈 분류는 지도에서 숨깁니다. (기록은 그대로 남습니다)</p>
    <div class="ck">${cats().map(c => `<button data-hv="${c.k}" class="${pref.hide[c.k] ? '' : 'on'}"><i style="background:${c.color}"></i>${esc(c.name)} ${SURVEY.filter(r => r.cat === c.k).length}</button>`).join('')}</div>
    <div class="btns"><button class="btn" id="svvAll">모두 보이기</button><button class="btn pri" id="svvOk">확인</button></div>`);
    $('#svs').querySelector('.ck').onclick = e => { const b = e.target.closest('[data-hv]'); if (!b) return; const k = b.dataset.hv; if (pref.hide[k]) delete pref.hide[k]; else pref.hide[k] = true; savePref(); render(); A.redraw(); };
    $('#svvAll').onclick = () => { pref.hide = {}; savePref(); A.redraw(); render(); };
    $('#svvOk').onclick = () => closeSh();
  };
  render();
}

// ---------- 내보내기 (사진 + 목록 CSV + SHP 점 레이어, 한 zip) ----------
function openExport() {
  const sel = new Set(visCats().map(c => c.k));
  const render = () => {
    const list = SURVEY.filter(r => sel.has(r.cat));
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File(['a'], 'a.zip', { type: 'application/zip' })] }));
    openSh(`<h2>예찰 기록 내보내기</h2>
      <p>고른 분류의 <b>사진</b>(분류_번호_임소반_날짜.jpg), <b>목록(CSV, 엑셀로 열림)</b>, <b>QGIS용 점 SHP(EPSG:5179)</b>를 zip 하나로 묶습니다.</p>
      <div class="ck">${visCats().map(c => `<button data-ex="${c.k}" class="${sel.has(c.k) ? 'on' : ''}"><i style="background:${c.color}"></i>${esc(c.name)} ${SURVEY.filter(r => r.cat === c.k).length}</button>`).join('')}</div>
      <p style="font-size:12.5px">선택 ${list.length}건 · 사진 ${list.reduce((s, r) => s + r.photos.length, 0)}장. QGIS에는 zip을 그대로 끌어다 놓으면 됩니다.</p>
      <div class="btns"><button class="btn" id="sxSave">휴대폰에 저장</button>${canShare ? '<button class="btn pri" id="sxShare">보내기(카톡 등)</button>' : ''}</div>
      <div class="btns" style="margin-top:8px"><button class="btn" id="sxClose">닫기</button></div>`);
    $('#svs').querySelector('.ck').onclick = e => { const b = e.target.closest('[data-ex]'); if (!b) return; const k = b.dataset.ex; if (sel.has(k)) sel.delete(k); else sel.add(k); render(); };
    $('#sxClose').onclick = () => closeSh();
    $('#sxSave').onclick = () => doExport(list, false);
    const s = $('#sxShare'); if (s) s.onclick = () => doExport(list, true);
  };
  render();
}
const safeName = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/[^\p{L}\p{N} ._()-]/gu, '').replace(/\s+/g, ' ').trim();
const SV_FIELDS = [
  { name: 'NO', type: 'N', len: 6, dec: 0 },
  { name: 'CAT', type: 'C', len: 30 },
  { name: 'WP', type: 'C', len: 10 },
  { name: 'IMSOBAN', type: 'C', len: 20 },
  { name: 'ADDR', type: 'C', len: 80 },
  { name: 'DATE', type: 'C', len: 10 },
  { name: 'TIME', type: 'C', len: 5 },
  { name: 'SP', type: 'C', len: 20 },
  { name: 'DETAIL', type: 'C', len: 40 },
  { name: 'CNT', type: 'N', len: 6, dec: 0 },
  { name: 'DBH_CM', type: 'N', len: 8, dec: 1 },
  { name: 'STATUS', type: 'C', len: 20 },
  { name: 'MEMO', type: 'C', len: 120 },
  { name: 'PHOTO', type: 'C', len: 120 },
  { name: 'LAT', type: 'N', len: 14, dec: 7 },
  { name: 'LON', type: 'N', len: 14, dec: 7 },
  { name: 'X_5179', type: 'N', len: 14, dec: 2 },
  { name: 'Y_5179', type: 'N', len: 14, dec: 2 },
  { name: 'ACC_M', type: 'N', len: 8, dec: 1 },
  { name: 'SRC', type: 'C', len: 6 },
  { name: 'WHO', type: 'C', len: 30 },
];
export function rowOf(r, photoNames) {
  const c = catOf(r.cat);
  return { NO: num(r.no), CAT: c.name, WP: r.wp || '', IMSOBAN: r.imso || '', ADDR: r.addr || '', DATE: r.date || '', TIME: r.time || '', SP: r.sp || '',
    DETAIL: r.sym || r.kind || '', CNT: r.cat === 'pwd' ? num(r.cnt) || 1 : 0, DBH_CM: num(r.dbh), STATUS: r.status || '', MEMO: r.memo || '', PHOTO: (photoNames || []).join(';'),
    LAT: r.lat ?? 0, LON: r.lon ?? 0, X_5179: r.x ?? 0, Y_5179: r.y ?? 0, ACC_M: r.acc ?? 0, SRC: r.src || '', WHO: r.who || '' };
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const H_KO = ['번호', '분류', '경영계획구', '임소반', '소재지', '날짜', '시각', '수종', '증상·내용', '본수', '흉고직경(㎝)', '조치 상태', '메모', '사진 파일', '위도', '경도', 'X_5179', 'Y_5179', '오차(m)', '좌표 출처', '조사자', '위도(도분초)', '경도(도분초)'];
async function doExport(list, share) {
  if (!list.length) { A.toast('내보낼 기록이 없습니다.'); return; }
  A.toast('파일을 만드는 중…');
  const d = new Date(), stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  const sorted = list.slice().sort((a, b) => catOf(a.cat).name.localeCompare(catOf(b.cat).name, 'ko') || num(a.no) - num(b.no));
  const files = [], rows = [], csv = [H_KO.map(csvCell).join(',')], enc = new TextEncoder(), used = new Set();
  for (const r of sorted) {
    const c = catOf(r.cat), names = [];
    for (let i = 0; i < r.photos.length; i++) {
      const v = await getPhoto(r.photos[i]).catch(() => null); if (!v) continue;
      let nm = safeName(`${c.name}_${pad2(r.no)}${r.photos.length > 1 ? '-' + (i + 1) : ''}_${r.imso || '임소반없음'}_${(r.date || '').replace(/-/g, '')}`) + '.jpg';
      while (used.has(nm)) nm = nm.replace(/\.jpg$/, '_.jpg'); used.add(nm);
      files.push({ name: '사진/' + nm, data: new Uint8Array(await v.full.arrayBuffer()) }); names.push(nm);
    }
    const row = rowOf(r, names); rows.push({ r, row });
    csv.push([row.NO, row.CAT, row.WP, row.IMSOBAN, row.ADDR, row.DATE, row.TIME, row.SP, row.DETAIL, row.CNT || '', row.DBH_CM || '', row.STATUS, row.MEMO, row.PHOTO,
      r.lat != null ? r.lat.toFixed(7) : '', r.lon != null ? r.lon.toFixed(7) : '', r.x != null ? r.x.toFixed(2) : '', r.y != null ? r.y.toFixed(2) : '', r.acc != null ? Math.round(r.acc) : '', row.SRC, row.WHO,
      r.lat != null ? dmsSlash(r.lat) : '', r.lon != null ? dmsSlash(r.lon) : ''].map(csvCell).join(','));
  }
  const base = `현장예찰_${stamp}`;
  files.push({ name: base + '_목록.csv', data: enc.encode('\uFEFF' + csv.join('\r\n')) });
  const pts = rows.filter(o => o.r.lat != null);
  if (pts.length) {
    const s = writeShapes(1, pts.map(o => [o.r.lon, o.r.lat]), pts.map(o => o.row), SV_FIELDS, 5179);
    for (const ext of ['shp', 'shx', 'dbf', 'prj', 'cpg']) files.push({ name: `${base}_지점.${ext}`, data: s[ext] });
  }
  files.push({ name: '읽어보기.txt', data: enc.encode('\uFEFF' + [
    '현장 사진 예찰 기록 (산림 도면 앱)',
    `만든 날짜 : ${dotDate(ymd(d))} · 기록 ${sorted.length}건`,
    '',
    `· ${base}_목록.csv : 엑셀로 열리는 목록 (좌표 도분초·X·Y 포함)`,
    `· ${base}_지점.shp : QGIS 점 레이어, 좌표계 EPSG:5179 (zip을 QGIS에 그대로 끌어다 놓으면 열림)`,
    '· 사진 폴더 : 분류_번호_임소반_날짜.jpg (긴 변 1600px로 줄인 사진)',
    '',
    '※ 이 파일에는 현장 위치·사진이 들어 있으니 업무 목적 외로 공유하지 마세요.',
    'ⓒ 2026 산림청 양양국유림관리소 류진',
  ].join('\r\n')) });
  const blob = new Blob([makeZip(files)], { type: 'application/zip' }), fname = base + '.zip';
  if (share) {
    try { await navigator.share({ files: [new File([blob], fname, { type: 'application/zip' })], title: fname }); closeSh(); return; }
    catch (e) { if (e.name === 'AbortError') return; A.toast('보내기가 안 되어 휴대폰에 저장합니다.'); }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
  document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000); setTimeout(() => URL.revokeObjectURL(a.href), 15000);
  closeSh(); A.toast(`${fname}\n다운로드 폴더에 저장했습니다.`);
}

// ---------- 지도 그리기 ----------
// 재선충병 의심목이 있는 소반은 빨간 테두리로 칠해 한눈에 보이게 함
let baseRef = null; const baseCache = new Map();
function baseOf(r) {
  if (!A.S.base || !A.S.base.length) return null;
  if (baseRef !== A.S.base) { baseRef = A.S.base; baseCache.clear(); }
  const k = `${r.lon},${r.lat}`; if (baseCache.has(k)) return baseCache.get(k);
  const f = A.baseAt([r.lon, r.lat]); baseCache.set(k, f); return f;
}
export function drawSurvey(ctx, P, m) {
  if (!SURVEY.length) { LAYOUT = []; return; }
  const vis = SURVEY.filter(r => r.lat != null && !pref.hide[r.cat]);
  // 의심목 소반 칠하기
  const hot = new Map();
  for (const r of vis) if (r.cat === 'pwd' && r.status !== '방제 완료') { const f = baseOf(r); if (f) hot.set(f, (hot.get(f) || 0) + 1); }
  for (const [f] of hot) {
    ctx.beginPath();
    for (const ring of f.rings) ring.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fillStyle = 'rgba(229,57,53,.16)'; ctx.fill('evenodd');
    ctx.setLineDash([8, 5]); ctx.strokeStyle = '#ff5252'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.setLineDash([]);
  }
  const showLbl = !m || m.zoom >= 14;
  // 같은 자리(겹치는 핀)는 옆으로 조금씩 벌려 그림 — 누를 때도 같은 자리로 찾음
  const taken = new Map(); LAYOUT = [];
  for (const r of vis) {
    const c = catOf(r.cat), [x0, y0] = P([r.lon, r.lat]);
    if (x0 < -40 || y0 < -40 || (m && (x0 > m.w + 40 || y0 > m.h + 40))) continue;
    const key = `${Math.round(x0 / 10)},${Math.round(y0 / 10)}`, k = taken.get(key) || 0; taken.set(key, k + 1);
    const x = x0 + (k ? (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 22 : 0), y = y0;
    LAYOUT.push({ r, x, y });
    if (k) { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.5; ctx.stroke(); }
    // 핀
    ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - 4, y - 8, x - 12, y - 14, x - 12, y - 22); ctx.arc(x, y - 22, 12, Math.PI, 0); ctx.bezierCurveTo(x + 12, y - 14, x + 4, y - 8, x, y); ctx.closePath();
    ctx.fillStyle = c.color; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    if (r.status === statusOf(r.cat).slice(-1)[0]) { ctx.beginPath(); ctx.arc(x, y - 22, 9, 0, 7); ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fill(); }
    ctx.fillStyle = '#fff'; ctx.font = '800 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(c.s, x, y - 22);
    if (showLbl) {
      const t = `${r.no}`;
      ctx.font = '700 12px sans-serif'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,.8)';
      ctx.strokeText(t, x + 13, y - 30); ctx.fillStyle = '#fff'; ctx.fillText(t, x + 13, y - 30);
    }
  }
  ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
}
// 화면 좌표 p 가까이의 예찰 핀 찾기
let LAYOUT = [];
export function hitSurvey(p) {
  if (!SURVEY.length || !A) return null;
  let best = null, bd = 24 * 24;
  for (const { r, x, y } of LAYOUT) {
    const dx = p[0] - x, dy = p[1] - (y - 20), d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}
export function initSurvey(api) { A = api; }
export const _test = { readExif, rowOf, catOf, blank, SV_FIELDS };
