// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 12. / ⓒ 2026 산림청 양양국유림관리소 류진
// 완료 표준지 검사: 현재 위치(도분초)를 찍고 그 자리에서 표준지 조사야장을 휴대폰에 저장
// 서식 근거: 숲가꾸기 설계·감리 및 사업시행 지침(2026. 8. 21. 훈령 제1731호)
//   풀베기 별지 제41호 · 덩굴제거 별지 제46호 · 어린나무가꾸기 별지 제48호 · 솎아베기 별지 제50호
//   (지침 제3조: 솎아베기에는 천연림보육·천연림개량이 포함됨 → 간벌·천연림가꾸기는 솎아베기 서식 사용)
import { buildHwpx, buildXlsx } from './docs.js';

const KEY = 'forestmap.plots.v1', PREF = 'forestmap.plots.pref.v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const PLOTS = load(KEY, []);
const P0 = load(PREF, {});
const pref = Object.assign({ type: 'young', proj: '', who: '', sps: [], fmt: 'hwpx', filter: '' }, P0);

const DIA = [['u2', '2㎝미만'], ['c2', '2㎝'], ['c4', '4㎝'], ['c6', '6㎝'], ['c8', '8㎝'], ['c10', '10㎝이상']];
const TYPES = {
  young: { name: '어린나무가꾸기', form: 48, color: '#2e7d32',
    sizes: [{ k: '10x10', t: '10m×10m', a: 100 }, { k: 'r567', t: '5.67m원형', a: 101 }] },
  thin: { name: '솎아베기', chip: '솎아베기·간벌', sub: '천연림가꾸기 포함', form: 50, color: '#1565c0',
    sizes: [{ k: 'r567', t: '5.67m원형', a: 101 }, { k: '10x10', t: '10m×10m', a: 100 }, { k: 'r1128', t: '11.28m원형', a: 400 }, { k: '20x20', t: '20m×20m', a: 400 }] },
  weed: { name: '풀베기', form: 41, color: '#ef6c00', sizes: [] },
  vine: { name: '덩굴제거', form: 46, color: '#6a1b9a',
    sizes: [{ k: 'r4', t: '반지름 4m', a: 50 }, { k: '5x10', t: '5m×10m', a: 50 }, { k: 'r567', t: '반지름 5.67m', a: 101 }] },
};
const DEF_SP = { young: ['소나무', '강송', '낙엽송', '잣나무', '편백'], thin: ['소나무', '낙엽송', '잣나무', '리기다소나무', '참나무류', '기타활엽수'], weed: ['소나무', '낙엽송', '잣나무', '자작나무'], vine: [] };

let A = null; // 앱에서 받은 도구들
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dotDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : (s || ''); };
const saveAll = () => { try { localStorage.setItem(KEY, JSON.stringify(PLOTS)); } catch { A.toast('휴대폰에 저장하지 못했습니다. 저장 공간을 확인해 주세요.'); } };
const savePref = () => { try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch { /* 무시 */ } };

// 도분초: 38/13/41.67 (야장 표기), 화면용 38° 13′ 41.67″
function dmsP(v) {
  const a = Math.abs(v); let d = Math.floor(a), m = Math.floor((a - d) * 60), s = Math.round(((a - d) * 60 - m) * 6000) / 100;
  if (s >= 60) { s = 0; m++; } if (m >= 60) { m = 0; d++; }
  return [d, String(m).padStart(2, '0'), s.toFixed(2).padStart(5, '0')];
}
const dmsSlash = v => dmsP(v).join('/');
const dmsShow = v => { const [d, m, s] = dmsP(v); return `${d}° ${m}′ ${s}″`; };
const gpsLine = p => p.lat != null ? `N = ${dmsSlash(p.lat)}  E = ${dmsSlash(p.lon)} (좌표계 : WGS84 세계측지계)` : 'N =               E =               (좌표계 : WGS84 세계측지계)';

// ---------- 새 표준지 ----------
function blankData(type) {
  const z = () => Object.fromEntries(DIA.map(([k]) => [k, 0]));
  if (type === 'young') return { kind: 1, rem: z(), cutSp: '참나무류 등', cut: z(), q: { fell: '', chop: '', prod: '', vine: '' }, qr: { fell: '', chop: '', prod: '', vine: '' }, prune: { on: true, n: 0, h: '0~1', q: '' } };
  if (type === 'thin') return { trees: [], pruneH: '', stump: '', prod: '', under: '', mark: '○' };
  if (type === 'weed') return { pos: '', shape: '원형', year: '', spec: '', ok: 0, dmg: 0, dead: 0, checker: '' };
  return { kind: '', good: 0, bad: 0, miss: 0, reason: '' };
}
function newPlot(type) {
  const T = TYPES[type];
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, proj: pref.proj || '', imso: '', addr: '', sp: '', date: today(), who: pref.who || '',
    no: 1, size: T.sizes.length ? T.sizes[T.sizes.length > 1 && type === 'young' ? 1 : 0].k : '', area: type === 'weed' ? 200 : 0,
    lat: null, lon: null, x: null, y: null, acc: null, alt: null, src: '', t: Date.now(), memo: '', auto: true, d: blankData(type) };
}
const plotArea = p => { const T = TYPES[p.type]; if (p.type === 'weed') return num(p.area); const s = T.sizes.find(z => z.k === p.size); return s ? s.a : 0; };
function nextNo(p) { return PLOTS.filter(q => q.id !== p.id && q.proj === p.proj && q.imso === p.imso && q.type === p.type).reduce((m, q) => Math.max(m, num(q.no)), 0) + 1; }

// ---------- 계산 ----------
function calc(p) {
  const d = p.d, a = plotArea(p), ha = v => a ? Math.round(v * 10000 / a) : 0;
  if (p.type === 'young') {
    const rem = DIA.reduce((s, [k]) => s + num(d.rem[k]), 0), cut = DIA.reduce((s, [k]) => s + num(d.cut[k]), 0);
    return { rem, cut, haRem: ha(rem), short: `잔존 ${rem}·제거 ${cut}`, main: rem };
  }
  if (p.type === 'thin') {
    const keepP = d.trees.filter(t => t.m === '◎').length, keep = keepP + d.trees.filter(t => t.m === '○').length, cut = d.trees.filter(t => t.m === '×').length;
    const rate = keep + cut ? cut / (keep + cut) * 100 : 0;
    return { keep, keepP, cut, rate, haKeep: ha(keep), short: `존치 ${keep}·제거 ${cut}`, main: keep };
  }
  if (p.type === 'weed') {
    const ok = num(d.ok), dmg = num(d.dmg), dead = num(d.dead), tot = ok + dmg + dead, rate = ok + dmg ? dmg / (ok + dmg) * 100 : 0;
    const act = !(ok + dmg) ? '' : rate < 10 ? '10% 미만 : 주의조치' : rate <= 30 ? '10~30% : 피해목 손해배상 조치' : '30% 초과 : 손해배상 조치, 부정당업자 처리';
    return { ok, dmg, dead, tot, rate, act, short: `피해율 ${rate.toFixed(1)}%`, main: ok + dmg };
  }
  const tot = num(d.good) + num(d.bad) + num(d.miss);
  return { tot, short: `양호 ${num(d.good)}·불량 ${num(d.bad)}·누락 ${num(d.miss)}`, main: tot };
}

// ---------- 화면 ----------
const CSS = `
#plv{position:fixed;inset:0;z-index:12;background:#eef2ec;color:#18231c;display:flex;flex-direction:column;transform:translateX(100%);transition:transform .3s cubic-bezier(.2,.8,.2,1);visibility:hidden}
#plv.show{transform:none;visibility:visible}
#plv .ph{display:flex;align-items:center;gap:4px;padding:calc(env(safe-area-inset-top) + 6px) 6px 6px;background:#173324;color:#f3f6f1;flex:none}
#plv .ph h1{flex:1;font-size:17px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#plv .ph h1 small{display:block;font-size:12px;font-weight:400;color:#a9bcae}
#plv .ph .ib{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;font-size:22px;color:#f3f6f1}
#plv .ph .ib:active{background:#21462f}
#plv .ph .save{min-height:38px;padding:0 16px;border-radius:19px;background:#d7f25c;color:#173324;font-weight:800}
#plv .pb{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 10px calc(env(safe-area-inset-bottom) + 96px);scroll-behavior:smooth}
#plv .scr{position:absolute;inset:0;display:flex;flex-direction:column;background:#eef2ec;transition:transform .3s cubic-bezier(.2,.8,.2,1)}
#plv .scr.off{transform:translateX(100%)}#plv .scr.under{transform:translateX(-22%)}
#plv .card{background:#fff;border-radius:16px;padding:12px;margin-bottom:10px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
#plv .card h3{margin:0 0 8px;font-size:14.5px;color:#21462f;display:flex;align-items:center;gap:6px}
#plv .card h3 small{font-weight:400;color:#6b7a70;font-size:12px;margin-left:auto}
#plv label.l{display:block;font-size:12.5px;color:#56665b;margin:8px 0 3px}
#plv input[type=text],#plv input[type=date],#plv input[type=number],#plv textarea{width:100%;font:inherit;font-size:16px;padding:10px 11px;border:1px solid #d9e1d6;border-radius:10px;background:#fbfcf8;color:#18231c;outline:none}
#plv input:focus,#plv textarea:focus{border-color:#21462f;background:#fff}
#plv textarea{min-height:60px;resize:vertical}
#plv .g2{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
#plv .chips{display:flex;flex-wrap:wrap;gap:6px}
#plv .chips button{min-height:38px;padding:0 13px;border-radius:19px;background:#eef2ec;font-size:14px;color:#18231c;border:1.5px solid transparent;transition:background .15s}
#plv .chips button.on{background:#173324;color:#fff;font-weight:700}
#plv .chips.sm button{min-height:32px;padding:0 10px;font-size:13px}
#plv .types{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#plv .types button{min-height:62px;border-radius:14px;background:#f4f7f2;text-align:left;padding:8px 12px;border:2px solid transparent;color:#18231c}
#plv .types button b{display:block;font-size:15px}#plv .types button small{color:#6b7a70;font-size:11.5px}
#plv .types button.on{border-color:var(--tc);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.12)}
#plv .gpsbig{width:100%;min-height:58px;border-radius:14px;background:#173324;color:#fff;font-size:17px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:8px}
#plv .gpsbig:active{transform:scale(.98)}
#plv .gv{font-variant-numeric:tabular-nums;margin-top:8px;background:#f4f7f2;border-radius:12px;padding:10px 12px}
#plv .gv .dm{font-size:18px;font-weight:800;line-height:1.5}
#plv .gv .dm span{display:inline-block;width:22px;color:#6b7a70;font-weight:700}
#plv .gv .sub{font-size:12.5px;color:#56665b}
#plv .ok{color:#2e7d32}#plv .mid{color:#b7791f}#plv .bad{color:#c62828}
#plv .row2{display:flex;gap:6px;margin-top:8px}#plv .row2 button{flex:1;min-height:40px;border-radius:10px;background:#eef2ec;font-size:13.5px;color:#18231c}
#plv table.ct{width:100%;border-collapse:collapse;font-size:14px}
#plv table.ct td{padding:4px 2px;border-bottom:1px solid #eef2ec}
#plv table.ct td:first-child{color:#56665b;width:36%}
#plv .cnt{display:flex;align-items:center;justify-content:flex-end;gap:4px}
#plv .cnt button{width:42px;height:40px;border-radius:10px;background:#eef2ec;font-size:22px;font-weight:700;color:#21462f}
#plv .cnt button:active{background:#d7f25c}
#plv .cnt input{width:56px!important;text-align:center;padding:8px 2px!important;font-weight:800}
#plv .tot{display:flex;justify-content:space-between;align-items:center;margin-top:8px;padding:8px 10px;border-radius:10px;background:#173324;color:#fff;font-size:14px}
#plv .tot b{color:#d7f25c;font-size:17px}
#plv .q{padding:8px 0;border-bottom:1px solid #eef2ec}
#plv .q .qh{display:flex;align-items:center;gap:8px}
#plv .q .qh b{flex:1;font-size:14.5px}
#plv .seg3{display:flex;background:#eef2ec;border-radius:10px;padding:3px}
#plv .seg3 button{min-height:34px;padding:0 10px;border-radius:8px;font-size:13px;color:#56665b}
#plv .seg3 button.on.g{background:#2e7d32;color:#fff;font-weight:700}#plv .seg3 button.on.b{background:#c62828;color:#fff;font-weight:700}#plv .seg3 button.on.n{background:#6b7a70;color:#fff;font-weight:700}#plv .seg3 button.on.m{background:#b7791f;color:#fff;font-weight:700}
#plv .q input{margin-top:6px;font-size:14px!important;padding:8px 10px!important}
#plv .marks{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px}
#plv .marks button{min-height:64px;border-radius:14px;font-size:24px;font-weight:800;color:#fff;line-height:1.1}
#plv .marks button small{display:block;font-size:11.5px;font-weight:400}
#plv .marks .m1{background:#2e7d32}#plv .marks .m2{background:#1565c0}#plv .marks .m3{background:#c62828}
#plv .marks button:active{transform:scale(.96)}
#plv .tl{margin-top:8px;max-height:280px;overflow:auto}
#plv .tl div{display:flex;align-items:center;gap:8px;padding:7px 4px;border-bottom:1px solid #eef2ec;font-size:14px;font-variant-numeric:tabular-nums}
#plv .tl div b{width:26px;color:#6b7a70;text-align:right}
#plv .tl div i{font-style:normal;font-weight:800;width:22px;text-align:center}
#plv .tl div span{flex:1}
#plv .tl div button{min-height:30px;padding:0 10px;border-radius:8px;background:#fde7e4;color:#b3261e;font-size:12.5px}
#plv .pc{display:flex;gap:10px;align-items:center;background:#fff;border-radius:16px;padding:12px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,.08);width:100%;text-align:left;color:#18231c}
#plv .pc:active{background:#f4f7f2}
#plv .pc .no{width:46px;height:46px;border-radius:12px;color:#fff;display:grid;place-items:center;font-weight:800;font-size:16px;flex:none;line-height:1}
#plv .pc .no small{font-size:9.5px;font-weight:400;display:block;text-align:center}
#plv .pc .tx{flex:1;min-width:0}
#plv .pc .tx div{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#plv .pc .tx small{display:block;color:#6b7a70;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
#plv .pc .rs{font-size:12.5px;color:#21462f;font-weight:700;text-align:right;flex:none}
#plv .grp{font-size:13px;color:#56665b;margin:14px 4px 6px;font-weight:700}
#plv .fab2{position:absolute;right:16px;bottom:calc(env(safe-area-inset-bottom) + 18px);min-height:56px;padding:0 22px;border-radius:28px;background:#d7f25c;color:#173324;font-weight:800;font-size:16px;box-shadow:0 4px 14px rgba(0,0,0,.3);display:flex;align-items:center;gap:6px}
#plv .fab2:active{transform:scale(.96)}
#plv .empty2{text-align:center;color:#6b7a70;padding:40px 20px;font-size:14.5px;line-height:1.7}
#plv .foot{display:flex;gap:8px;margin-top:6px}
#plv .foot button{flex:1;min-height:50px;border-radius:14px;font-weight:800;font-size:15px}
#plv .foot .del{background:#fde7e4;color:#b3261e}#plv .foot .pri{background:#173324;color:#fff}
#plv .hint{font-size:12.5px;color:#6b7a70;margin-top:6px;line-height:1.5}
#plv .sumbar{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 8px;scrollbar-width:none}
#plv .sumbar::-webkit-scrollbar{display:none}
#plv .sumbar button{flex:none;min-height:34px;padding:0 12px;border-radius:17px;background:#fff;font-size:13px;color:#18231c;box-shadow:0 1px 2px rgba(0,0,0,.08)}
#plv .sumbar button.on{background:#173324;color:#fff;font-weight:700}
#pls{position:fixed;inset:0;z-index:13;background:rgba(0,0,0,.4);display:flex;align-items:flex-end;justify-content:center;opacity:0;pointer-events:none;transition:opacity .2s}
#pls.show{opacity:1;pointer-events:auto}
#pls .sh{background:#fbfcf8;color:#18231c;width:min(560px,100%);max-height:88vh;overflow:auto;border-radius:20px 20px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom) + 16px);transform:translateY(30px);transition:transform .25s}
#pls.show .sh{transform:none}
#pls h2{font-size:18px;margin:0 0 10px}
#pls .fmt{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#pls .fmt button{min-height:84px;border-radius:16px;background:#fff;border:2px solid #d9e1d6;font-size:15px;font-weight:800;color:#18231c}
#pls .fmt button small{display:block;font-weight:400;font-size:12px;color:#6b7a70;margin-top:2px}
#pls .fmt button.on{border-color:#173324;background:#eef7e1}
#pls .fi{font-size:13.5px;color:#56665b;margin:10px 0 4px}
#pls select{width:100%;font:inherit;font-size:16px;padding:10px;border-radius:10px;border:1px solid #d9e1d6;background:#fff}
#pls .btns{display:flex;gap:8px;margin-top:16px}
#pls .btn{flex:1;min-height:50px;border-radius:14px;background:#e8efe4;font-weight:800;font-size:15px;color:#18231c}
#pls .btn.pri{background:#173324;color:#fff}#pls .btn.del{background:#fde7e4;color:#b3261e}
`;

let root, scrList, scrEdit, cur = null, curNew = false, waitGps = false, tick = null;

function ensureDom() {
  if (root) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  root = document.createElement('div'); root.id = 'plv';
  root.innerHTML = `<div class="scr" id="plList"></div><div class="scr off" id="plEdit"></div>`;
  document.body.appendChild(root);
  const sh = document.createElement('div'); sh.id = 'pls'; sh.innerHTML = '<div class="sh"></div>'; document.body.appendChild(sh);
  sh.addEventListener('click', e => { if (e.target === sh) closeSh(); });
  scrList = $('#plList'); scrEdit = $('#plEdit');
  scrEdit.addEventListener('input', onInput);
  scrEdit.addEventListener('change', onInput);
  scrEdit.addEventListener('click', onEditClick);
  scrList.addEventListener('click', onListClick);
  window.addEventListener('popstate', () => {
    if (ignorePop > 0) { ignorePop--; return; }
    if ($('#pls').classList.contains('show')) { closeSh(true); return; }
    if (cur) { closeEdit(true); return; }
    if (root.classList.contains('show')) closePlots(true);
  });
}

// 휴대폰 뒤로 가기 버튼으로 한 단계씩 닫히게
let ignorePop = 0, owed = 0;
const pushH = k => { try { history.pushState({ plv: k }, ''); } catch { /* 무시 */ } };
// 앱 안 단추로 닫을 때 쌓아 둔 기록을 한 번에 되돌림 (n칸)
const backH = (n = 1) => { n += owed; owed = 0; if (!n) return; ignorePop++; try { history.go(-n); } catch { ignorePop--; } };

export function openPlots() {
  ensureDom(); renderList();
  root.classList.add('show'); pushH('list');
}
function closePlots(fromPop) {
  root.classList.remove('show'); stopTick();
  if (!fromPop) backH();
  A.redraw();
}

// ---------- 목록 ----------
function projects() { return [...new Set(PLOTS.map(p => p.proj || '(사업명 없음)'))]; }
function renderList() {
  const projs = projects(), f = projs.includes(pref.filter) ? pref.filter : '';
  const list = PLOTS.filter(p => !f || (p.proj || '(사업명 없음)') === f).slice().sort((a, b) => (a.imso || '').localeCompare(b.imso || '', 'ko', { numeric: true }) || num(a.no) - num(b.no));
  const groups = new Map();
  for (const p of list) { const k = `${p.imso || '임소반 미입력'} · ${TYPES[p.type].name}`; (groups.get(k) || groups.set(k, []).get(k)).push(p); }
  const cards = [...groups].map(([g, ps]) => `<div class="grp">${esc(g)} (${ps.length}개소)</div>` + ps.map(p => {
    const c = calc(p), T = TYPES[p.type];
    return `<button class="pc" data-id="${p.id}"><span class="no" style="background:${T.color}"><span>${esc(p.no)}<small>표준지</small></span></span>
      <span class="tx"><div>${esc(p.sp || T.name)} <small style="display:inline;color:${T.color}">· ${T.name}</small></div>
      <small>${p.lat != null ? `N ${dmsSlash(p.lat)} · E ${dmsSlash(p.lon)}${p.acc != null ? ` · ±${Math.round(p.acc)}m` : ''}` : '좌표 없음'}</small>
      <small><b style="color:#21462f">${esc(c.short)}</b> · ${esc(dotDate(p.date))}</small></span></button>`;
  }).join('')).join('');
  scrList.innerHTML = `<div class="ph"><button class="ib" data-a="close" aria-label="닫기">←</button><h1>완료 표준지 검사<small>${PLOTS.length}개소 저장됨 · 휴대폰에만 저장</small></h1>
      <button class="ib" data-a="export" aria-label="내보내기" ${PLOTS.length ? '' : 'disabled style="opacity:.35"'}>⤓</button></div>
    <div class="pb">
      ${projs.length > 1 ? `<div class="sumbar"><button data-f="" class="${f ? '' : 'on'}">전체 ${PLOTS.length}</button>${projs.map(x => `<button data-f="${esc(x)}" class="${f === x ? 'on' : ''}">${esc(x)} ${PLOTS.filter(p => (p.proj || '(사업명 없음)') === x).length}</button>`).join('')}</div>` : ''}
      ${cards || `<div class="empty2">저장한 표준지가 없습니다.<br>아래 <b>「＋ 표준지 추가」</b>를 누르고<br>표준지 가운데에서 <b>「현재 위치 찍기」</b>를 누르세요.<br><br>좌표(도분초)가 저장되고, 그 자리에서<br>사업별 조사야장을 바로 적을 수 있습니다.</div>`}
      ${PLOTS.length ? `<div class="foot" style="margin-top:14px"><button class="pri" data-a="export">⤓ 조사야장 내보내기 (한글·엑셀)</button></div>` : ''}
    </div>
    <button class="fab2" data-a="add">＋ 표준지 추가</button>`;
}
function onListClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.f !== undefined) { pref.filter = b.dataset.f; savePref(); renderList(); return; }
  if (b.dataset.id) { const p = PLOTS.find(q => q.id === b.dataset.id); if (p) openEdit(JSON.parse(JSON.stringify(p)), false); return; }
  const a = b.dataset.a;
  if (a === 'close') closePlots();
  else if (a === 'add') { const p = newPlot(pref.type); p.no = nextNo(p); openEdit(p, true); captureGps(true); }
  else if (a === 'export') openExport();
}

// ---------- 입력 화면 ----------
function openEdit(p, isNew) {
  cur = p; curNew = isNew; renderEdit();
  scrEdit.classList.remove('off'); scrList.classList.add('under'); pushH('edit');
  startTick();
}
function closeEdit(fromPop) {
  cur = null; waitGps = false; stopTick();
  scrEdit.classList.add('off'); scrList.classList.remove('under');
  if (!fromPop) backH();
  renderList(); A.redraw();
}
function startTick() { stopTick(); tick = setInterval(() => { if (cur) updGps(); }, 1000); }
function stopTick() { clearInterval(tick); tick = null; }

const seg = (path, val, opts) => `<div class="seg3">${opts.map(([v, t, c]) => `<button data-set="${path}" data-v="${v}" class="${c} ${val === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
const QOPT = [['g', '양호', 'g'], ['b', '불량', 'b'], ['na', '해당 없음', 'n']];
const cnt = (path, val) => `<div class="cnt"><button data-inc="${path}" data-d="-1" aria-label="빼기">−</button><input type="number" inputmode="numeric" min="0" data-f="${path}" value="${num(val)}"><button data-inc="${path}" data-d="1" aria-label="더하기">＋</button></div>`;
const inp = (path, val, ph = '', type = 'text', extra = '') => `<input type="${type}" data-f="${path}" value="${esc(val)}" placeholder="${esc(ph)}" ${extra}>`;
const spChips = (path, val, type) => {
  const list = [...new Set([...(pref.sps || []), ...DEF_SP[type]])].slice(0, 8);
  return list.length ? `<div class="chips sm" style="margin-top:6px">${list.map(s => `<button data-set="${path}" data-v="${esc(s)}" class="${val === s ? 'on' : ''}">${esc(s)}</button>`).join('')}</div>` : '';
};

function renderEdit() {
  const p = cur, T = TYPES[p.type], d = p.d;
  const sc = scrEdit.querySelector('.pb')?.scrollTop || 0;
  const projList = [...new Set(PLOTS.map(q => q.proj).filter(Boolean))];
  let body = '';
  if (p.type === 'young') {
    body = `<div class="card"><h3>대상지 유형</h3>${seg('d.kind', d.kind, [[1, '유형1', 'g'], [2, '유형2', 'g'], [3, '유형3', 'g']].map(([v, t, c]) => [v, t, c]))}</div>
    <div class="card"><h3>잔존목 <small>직경별 본수</small></h3>
      <label class="l">주 수종</label>${inp('sp', p.sp, '예) 낙엽송')}${spChips('sp', p.sp, 'young')}
      <table class="ct" style="margin-top:6px">${DIA.map(([k, t]) => `<tr><td>${t}</td><td>${cnt('d.rem.' + k, d.rem[k])}</td></tr>`).join('')}</table>
      <div class="tot"><span>잔존목 계</span><b data-calc="rem"></b></div></div>
    <div class="card"><h3>제거목 <small>근원경별 본수</small></h3>
      <label class="l">주 수종</label>${inp('d.cutSp', d.cutSp, '예) 참나무류 등')}
      <table class="ct" style="margin-top:6px">${DIA.map(([k, t]) => `<tr><td>${t}</td><td>${cnt('d.cut.' + k, d.cut[k])}</td></tr>`).join('')}</table>
      <div class="tot"><span>제거목 계</span><b data-calc="cut"></b></div></div>
    <div class="card"><h3>작업품질</h3>
      ${[['fell', '벌도'], ['chop', '토막내기']].map(([k, t]) => qRow(k, t)).join('')}
      <div class="q"><div class="qh"><b>가지치기</b>${seg('d.prune.on', d.prune.on, [[true, '실시', 'g'], [false, '해당 없음', 'n']])}</div>
        ${d.prune.on ? `<div class="g2" style="margin-top:6px"><div><label class="l">본수</label>${cnt('d.prune.n', d.prune.n)}</div><div><label class="l">높이(m)</label>${inp('d.prune.h', d.prune.h, '0~1')}</div></div>
        <div class="qh" style="margin-top:8px"><b style="font-weight:400;font-size:13.5px">품질</b>${seg('d.prune.q', d.prune.q, [['g', '양호', 'g'], ['b', '불량', 'b'], ['m', '누락', 'm']])}</div>` : ''}</div>
      ${[['prod', '산물정리'], ['vine', '덩굴제거']].map(([k, t]) => qRow(k, t)).join('')}
    </div>`;
  } else if (p.type === 'thin') {
    const N = d.trees.length;
    body = `<div class="card"><h3>매목 조사 <small>${N}본 입력</small></h3>
      <label class="l">수종</label>${inp('sp', p.sp, '예) 소나무')}${spChips('sp', p.sp, 'thin')}
      <div class="g2"><div><label class="l">직경(㎝)</label><input type="number" inputmode="decimal" id="tD" placeholder="예) 18"></div><div><label class="l">수고(m, 생략 가능)</label><input type="number" inputmode="decimal" id="tH" placeholder="예) 14"></div></div>
      <div class="marks"><button class="m1" data-tree="◎">◎<small>존치·가지치기 함</small></button><button class="m2" data-tree="○">○<small>존치·가지치기 안 함</small></button><button class="m3" data-tree="×">×<small>제거목</small></button></div>
      <p class="hint">직경을 넣고 표식 버튼을 누르면 바로 한 줄 추가됩니다. 존치목은 가슴높이 지름, 제거목은 벌근 지름에서 2㎝를 뺀 값을 적습니다.</p>
      <div class="tl">${d.trees.map((t, i) => `<div><b>${i + 1}</b><i style="color:${t.m === '×' ? '#c62828' : t.m === '◎' ? '#2e7d32' : '#1565c0'}">${t.m}</i><span>${esc(t.sp || '')} · ${esc(t.d)}㎝${t.h ? ` · ${esc(t.h)}m` : ''}</span><button data-deltree="${i}">삭제</button></div>`).reverse().join('')}</div>
      <div class="tot"><span data-calc="thinTxt"></span><b data-calc="rate"></b></div></div>
    <div class="card"><h3>작업 확인</h3>
      <label class="l">가지치기 높이(m)</label>${inp('d.pruneH', d.pruneH, '예) 6', 'text', 'inputmode="decimal"')}
      ${[['stump', '벌근 높이'], ['prod', '임내 존치 산물']].map(([k, t]) => `<div class="q"><div class="qh"><b>${t}</b>${seg('d.' + k, d[k], [['g', '양호', 'g'], ['m', '보통', 'm'], ['b', '불량', 'b']])}</div></div>`).join('')}
      <div class="q"><div class="qh"><b>하층식생 관리</b></div><div class="chips sm" style="margin-top:6px">${['70% 이상 존치', '30~70% 미만 존치', '29% 미만 존치'].map(v => `<button data-set="d.under" data-v="${v}" class="${d.under === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    </div>`;
  } else if (p.type === 'weed') {
    body = `<div class="card"><h3>조림 정보</h3>
      <label class="l">조림수종</label>${inp('sp', p.sp, '예) 소나무')}${spChips('sp', p.sp, 'weed')}
      <div class="g2"><div><label class="l">식재연도</label>${inp('d.year', d.year, '예) 2025', 'text', 'inputmode="numeric"')}</div><div><label class="l">묘목규격</label>${inp('d.spec', d.spec, '예) 용2-0')}</div></div>
      <label class="l">위치</label><div class="chips">${['산록', '산복', '산정'].map(v => `<button data-set="d.pos" data-v="${v}" class="${d.pos === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    <div class="card"><h3>조림목 본수</h3>
      <table class="ct">${[['ok', '정상목'], ['dmg', '피해목'], ['dead', '고사목']].map(([k, t]) => `<tr><td>${t}</td><td>${cnt('d.' + k, d[k])}</td></tr>`).join('')}</table>
      <div class="tot"><span>피해율 = 피해목 ÷ (정상목 + 피해목)</span><b data-calc="wrate"></b></div>
      <p class="hint" data-calc="wact"></p>
      <label class="l">확인자(현장대리인)</label>${inp('d.checker', d.checker, '성명')}</div>`;
  } else {
    body = `<div class="card"><h3>사업 종류</h3><div class="chips">${['면봉처리', '비닐랩밀봉', '뿌리굴취'].map(v => `<button data-set="d.kind" data-v="${v}" class="${d.kind === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    <div class="card"><h3>1㎝ 이상 뿌리 처리 수량</h3>
      <table class="ct">${[['good', '양호'], ['bad', '불량'], ['miss', '누락']].map(([k, t]) => `<tr><td>${t}</td><td>${cnt('d.' + k, d[k])}</td></tr>`).join('')}</table>
      <div class="tot"><span>계</span><b data-calc="vtot"></b></div>
      <label class="l">불량 사유</label>${inp('d.reason', d.reason, '불량·누락이 있으면 적기')}</div>`;
  }
  const sizeCard = p.type === 'weed'
    ? `<div class="g2"><div><label class="l">표준지 형태</label><div class="chips">${['원형', '방형'].map(v => `<button data-set="d.shape" data-v="${v}" class="${d.shape === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
       <div><label class="l">크기(㎡)</label>${inp('area', p.area, '200', 'number', 'inputmode="numeric"')}</div></div>`
    : `<label class="l">표준지 크기</label><div class="chips">${T.sizes.map(z => `<button data-set="size" data-v="${z.k}" class="${p.size === z.k ? 'on' : ''}">${z.t}</button>`).join('')}</div>`;
  scrEdit.innerHTML = `<div class="ph"><button class="ib" data-a="back" aria-label="뒤로">←</button><h1>${curNew ? '새 표준지' : '표준지 고치기'}<small>${T.name} · 별지 제${T.form}호서식</small></h1><button class="save" data-a="save">저장</button></div>
  <div class="pb">
    ${curNew ? `<div class="card"><h3>사업 종류</h3><div class="types">${Object.entries(TYPES).map(([k, t]) => `<button data-type="${k}" class="${p.type === k ? 'on' : ''}" style="--tc:${t.color}"><b style="color:${t.color}">${t.chip || t.name}</b><small>별지 제${t.form}호</small>${t.sub ? `<small>${t.sub}</small>` : ''}</button>`).join('')}</div></div>` : ''}
    <div class="card"><h3>📍 표준지 위치 <small>WGS84 도분초</small></h3>
      <button class="gpsbig" data-a="gps">📍 현재 위치 찍기</button>
      <div id="pgv"></div></div>
    <div class="card"><h3>기본정보</h3>
      <label class="l">사업명</label>${inp('proj', p.proj, '예) 2026년 숲가꾸기사업(9차)', 'text', 'list="plProj"')}<datalist id="plProj">${projList.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="g2"><div><label class="l">임소반</label>${inp('imso', p.imso, '예) 263-0-8-0')}</div><div><label class="l">표준지 No.</label>${cnt('no', p.no)}</div></div>
      <label class="l">소재지</label>${inp('addr', p.addr, '예) 고성군 간성읍 장신리 산1-2 (263임반 8소반)')}
      <div class="g2"><div><label class="l">조사일자</label>${inp('date', p.date, '', 'date')}</div><div><label class="l">조사자</label>${inp('who', p.who, '예) 임업서기 ○○○')}</div></div>
      ${sizeCard}</div>
    ${body}
    <div class="card"><h3>특기사항·보완 지시 <small>있을 때만</small></h3><textarea data-f="memo" placeholder="불량 사유, 보완 지시 등">${esc(p.memo)}</textarea></div>
    <div class="foot">${curNew ? '' : '<button class="del" data-a="del">삭제</button>'}<button class="pri" data-a="save">저장</button></div>
    <p class="hint" style="text-align:center">저장한 표준지는 휴대폰 안에만 보관되며, 지도에 초록 깃발로 표시됩니다.</p>
  </div>`;
  const pb = scrEdit.querySelector('.pb'); pb.style.scrollBehavior = 'auto'; pb.scrollTop = sc; pb.style.scrollBehavior = '';
  updGps(); updCalc();
}
function qRow(k, t) {
  const d = cur.d;
  return `<div class="q"><div class="qh"><b>${t}</b>${seg('d.q.' + k, d.q[k], QOPT)}</div>${d.q[k] === 'b' ? `<input type="text" data-f="d.qr.${k}" value="${esc(d.qr[k])}" placeholder="불량 사유">` : ''}</div>`;
}

function updCalc() {
  if (!cur) return;
  const c = calc(cur), set = (k, v) => { const e = scrEdit.querySelector(`[data-calc="${k}"]`); if (e) e.textContent = v; };
  if (cur.type === 'young') { set('rem', `${c.rem}본 · ha당 ${c.haRem.toLocaleString()}본`); set('cut', `${c.cut}본`); }
  if (cur.type === 'thin') { set('thinTxt', `존치 ${c.keep}본(가지치기 ${c.keepP}) · 제거 ${c.cut}본`); set('rate', `간벌률 ${c.rate.toFixed(1)}%`); }
  if (cur.type === 'weed') { set('wrate', `${c.rate.toFixed(1)}%`); set('wact', c.act ? `별지 제42호 기준 → ${c.act}` : '정상목·피해목 본수를 넣으면 피해율이 계산됩니다.'); }
  if (cur.type === 'vine') set('vtot', `${c.tot}`);
}

// 위치 표시
function updGps() {
  const box = scrEdit.querySelector('#pgv'); if (!box || !cur) return;
  const S = A.S, g = S.gps;
  if (waitGps && g) { waitGps = false; fillGps(g); A.toast(`좌표를 찍었습니다. (오차\u00a0±${Math.round(g.acc)}m)`); return; }
  let h = '';
  if (cur.lat != null) {
    const accCls = cur.acc == null ? '' : cur.acc <= 10 ? 'ok' : cur.acc <= 30 ? 'mid' : 'bad';
    h += `<div class="gv"><div class="dm"><span>N</span>${dmsShow(cur.lat)}</div><div class="dm"><span>E</span>${dmsShow(cur.lon)}</div>
      <div class="sub">야장 표기 N = ${dmsSlash(cur.lat)} · E = ${dmsSlash(cur.lon)}</div>
      <div class="sub">X ${cur.x.toFixed(1)} · Y ${cur.y.toFixed(1)} (EPSG:5179) · ${cur.src === 'GPS' ? `<b class="${accCls}">오차 ±${Math.round(cur.acc)}m</b>` : '지도 가운데 좌표'}</div></div>`;
  }
  if (waitGps) {
    const sec = Math.round((Date.now() - (S.gpsStart || Date.now())) / 1000);
    h += `<div class="gv"><div class="sub"><b>위성 신호를 찾는 중… ${sec}초</b><br>${S.gpsErr || '하늘이 트인 곳에서 잠시 기다려 주세요. 잡히면 자동으로 저장됩니다.'}</div></div>`;
  } else if (g && cur.lat != null && cur.src === 'GPS') {
    const better = g.acc + 2 < (cur.acc ?? 1e9);
    h += `<div class="sub hint">지금 GPS 오차 ±${Math.round(g.acc)}m${better ? ' — 더 정확해졌습니다. 「현재 위치 찍기」를 다시 누르세요.' : ''}</div>`;
  } else if (cur.lat == null) h += `<p class="hint">표준지 가운데에 서서 위 단추를 누르면 좌표가 저장되고, 경계 파일이 있으면 임소반·소재지가 자동으로 채워집니다.</p>`;
  h += `<div class="row2"><button data-a="center">지도 가운데 좌표로</button>${cur.lat != null ? '<button data-a="show">지도에서 보기</button>' : ''}</div>`;
  box.innerHTML = h;
}
function captureGps(silent) {
  const S = A.S;
  if (S.gpsWatch === null) A.startGps();
  if (S.gps) { fillGps(S.gps); if (!silent) A.toast(`좌표를 찍었습니다. (오차\u00a0±${Math.round(S.gps.acc)}m)`); }
  else waitGps = true;
  updGps();
}
function fillGps(g) {
  const [x, y] = A.xyOf(g.lon, g.lat);
  Object.assign(cur, { lat: g.lat, lon: g.lon, x, y, acc: g.acc, alt: g.alt, src: 'GPS', t: Date.now() });
  autoPlace();
  updGps();
}
function autoPlace() {
  // 경영계획구 경계에서 임소반·소재지 자동 채우기 (비어 있거나 자동으로 채운 값일 때만)
  const f = A.baseAt([cur.lon, cur.lat]); if (!f) return;
  const pr = f.props, imso = A.noFull(pr.i, pr.s);
  const addr = (pr.j ? A.shortAddr(pr.j).replace(/^강원특별자치도\s*/, '') : '') + ` (${pr.i}임반 ${pr.s}소반)`;
  let ch = false;
  if (!cur.imso || cur.autoImso === cur.imso) { if (cur.imso !== imso) ch = true; cur.imso = imso; cur.autoImso = imso; }
  if (!cur.addr || cur.autoAddr === cur.addr) { if (cur.addr !== addr.trim()) ch = true; cur.addr = addr.trim(); cur.autoAddr = cur.addr; }
  if (ch) {
    if (curNew) cur.no = nextNo(cur);
    const q = (n, v) => { const e = scrEdit.querySelector(`[data-f="${n}"]`); if (e) e.value = v; };
    q('imso', cur.imso); q('addr', cur.addr); q('no', cur.no);
  }
}

function setPath(o, path, v) { const ks = path.split('.'); let t = o; while (ks.length > 1) t = t[ks.shift()]; t[ks[0]] = v; }
function getPath(o, path) { return path.split('.').reduce((t, k) => t?.[k], o); }
function onInput(e) {
  const el = e.target, path = el.dataset.f; if (!path || !cur) return;
  let v = el.value;
  if (el.type === 'number' && path !== 'area') v = v === '' ? 0 : Math.max(0, num(v));
  if (path === 'area') v = num(v);
  setPath(cur, path, v);
  if (path === 'proj' || path === 'imso') { if (curNew && e.type === 'change') { cur.no = nextNo(cur); const n = scrEdit.querySelector('[data-f="no"]'); if (n) n.value = cur.no; } }
  updCalc();
}
function onEditClick(e) {
  const b = e.target.closest('button'); if (!b || !cur) return;
  if (b.dataset.inc) {
    const path = b.dataset.inc, v = Math.max(0, num(getPath(cur, path)) + num(b.dataset.d));
    setPath(cur, path, v); const i = b.parentElement.querySelector('input'); if (i) i.value = v;
    if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* 무시 */ }
    updCalc(); return;
  }
  if (b.dataset.set) {
    let v = b.dataset.v; const old = getPath(cur, b.dataset.set);
    if (v === 'true') v = true; else if (v === 'false') v = false; else if (/^\d+$/.test(v) && b.dataset.set === 'd.kind' && cur.type === 'young') v = +v;
    setPath(cur, b.dataset.set, old === v && typeof v === 'string' && b.dataset.set !== 'size' ? '' : v);
    renderEdit(); return;
  }
  if (b.dataset.type) {
    if (b.dataset.type === cur.type) return;
    const keep = { proj: cur.proj, imso: cur.imso, addr: cur.addr, date: cur.date, who: cur.who, lat: cur.lat, lon: cur.lon, x: cur.x, y: cur.y, acc: cur.acc, alt: cur.alt, src: cur.src, autoImso: cur.autoImso, autoAddr: cur.autoAddr, memo: cur.memo };
    const np = Object.assign(newPlot(b.dataset.type), keep); np.id = cur.id; cur = np; cur.no = nextNo(cur);
    pref.type = cur.type; savePref(); renderEdit(); return;
  }
  if (b.dataset.tree) {
    const di = scrEdit.querySelector('#tD'), hi = scrEdit.querySelector('#tH'), dv = num(di.value);
    if (!dv) { A.toast('직경(㎝)을 먼저 넣어 주세요.'); di.focus(); return; }
    cur.d.trees.push({ sp: cur.sp, d: String(dv), h: hi.value ? String(num(hi.value)) : '', m: b.dataset.tree });
    if (navigator.vibrate) try { navigator.vibrate(10); } catch { /* 무시 */ }
    renderEdit();
    const d2 = scrEdit.querySelector('#tD'); d2.focus({ preventScroll: true });
    return;
  }
  if (b.dataset.deltree) { cur.d.trees.splice(+b.dataset.deltree, 1); renderEdit(); return; }
  const a = b.dataset.a;
  if (a === 'back') { if (curNew && cur.lat == null && !dirty()) closeEdit(); else ask('저장하지 않고 나갈까요?', '나가기', () => closeEdit()); }
  else if (a === 'save') savePlot();
  else if (a === 'del') ask(`${cur.imso || ''} ${cur.no}번 표준지를 지울까요? 되돌릴 수 없습니다.`, '지우기', () => {
    const i = PLOTS.findIndex(q => q.id === cur.id); if (i >= 0) PLOTS.splice(i, 1); saveAll(); closeEdit(); A.toast('표준지를 지웠습니다.');
  });
  else if (a === 'gps') captureGps(false);
  else if (a === 'center') {
    const [lon, lat] = A.map.getCenter(), [x, y] = A.xyOf(lon, lat);
    Object.assign(cur, { lat, lon, x, y, acc: null, alt: null, src: '화면', t: Date.now() }); waitGps = false; autoPlace(); updGps();
    A.toast('지도 가운데(십자) 자리 좌표를 넣었습니다.');
  } else if (a === 'show') { const p = cur; savePlotQuiet(); closeEdit(true); closePlots(true); backH(2); setTimeout(() => A.map.setView([p.lon, p.lat], Math.max(A.map.zoom, 17)), 350); }
}
function dirty() { const o = PLOTS.find(q => q.id === cur.id); return !o || JSON.stringify(o) !== JSON.stringify(cur); }
function savePlotQuiet() {
  if (!cur || (curNew && cur.lat == null && !cur.imso)) return;
  const i = PLOTS.findIndex(q => q.id === cur.id);
  if (i >= 0) PLOTS[i] = cur; else PLOTS.push(cur);
  saveAll();
}
function savePlot() {
  if (cur.lat == null) { ask('좌표가 없습니다. 좌표 없이 저장할까요?', '그대로 저장', doSave); return; }
  doSave();
}
function doSave() {
  cur.proj = (cur.proj || '').trim(); cur.imso = (cur.imso || '').trim();
  const i = PLOTS.findIndex(q => q.id === cur.id);
  if (i >= 0) PLOTS[i] = cur; else PLOTS.push(cur);
  if (cur.sp) pref.sps = [cur.sp, ...(pref.sps || []).filter(s => s !== cur.sp)].slice(0, 6);
  pref.proj = cur.proj; pref.who = cur.who; pref.type = cur.type; if (cur.proj) pref.filter = pref.filter && pref.filter !== cur.proj ? '' : pref.filter;
  saveAll(); savePref();
  A.toast(`${cur.imso || ''} ${cur.no}번 표준지를 저장했습니다.`);
  closeEdit();
}

// ---------- 작은 창 ----------
function openSh(html) { const s = $('#pls'); s.firstElementChild.innerHTML = html; s.classList.add('show'); pushH('sheet'); }
function closeSh(fromPop) { $('#pls').classList.remove('show'); if (!fromPop) backH(); }
function ask(msg, okText, ok) {
  openSh(`<h2>${esc(msg)}</h2><div class="btns"><button class="btn" id="pNo">취소</button><button class="btn del" id="pYes">${esc(okText)}</button></div>`);
  $('#pNo').onclick = () => closeSh();
  $('#pYes').onclick = () => { $('#pls').classList.remove('show'); owed++; ok(); if (owed) backH(0); };
}

// ---------- 내보내기 ----------
function openExport() {
  const projs = projects();
  let fmt = pref.fmt === 'xlsx' ? 'xlsx' : 'hwpx', proj = projs.includes(pref.filter) ? pref.filter : (projs.length === 1 ? projs[0] : '');
  const render = () => {
    const sel = PLOTS.filter(p => !proj || (p.proj || '(사업명 없음)') === proj);
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File(['a'], 'a.' + fmt, { type: 'application/octet-stream' })] }));
    openSh(`<h2>조사야장 내보내기</h2>
      <div class="fmt"><button data-fmt="hwpx" class="${fmt === 'hwpx' ? 'on' : ''}">📄 한글<small>.hwpx · 표준지마다 1쪽</small></button><button data-fmt="xlsx" class="${fmt === 'xlsx' ? 'on' : ''}">📊 엑셀<small>.xlsx · 표준지마다 1시트</small></button></div>
      <div class="fi">내보낼 사업</div>
      <select id="pxProj"><option value="">전체 (${PLOTS.length}개소)</option>${projs.map(x => `<option value="${esc(x)}" ${x === proj ? 'selected' : ''}>${esc(x)} (${PLOTS.filter(p => (p.proj || '(사업명 없음)') === x).length}개소)</option>`).join('')}</select>
      <p class="fi" style="font-size:12.5px">맨 앞에 「완료표준지 현황」(계 포함)을 넣고, 이어서 표준지마다 지침 별지 서식대로 조사야장을 만듭니다. 선택한 ${sel.length}개소를 내보냅니다.</p>
      <div class="btns"><button class="btn" id="pxSave">휴대폰에 저장</button>${canShare ? '<button class="btn pri" id="pxShare">보내기(카톡 등)</button>' : ''}</div>
      <div class="btns" style="margin-top:8px"><button class="btn" id="pxClose">닫기</button></div>`);
    $('#pls').querySelector('.fmt').onclick = e => { const b = e.target.closest('button[data-fmt]'); if (b) { fmt = b.dataset.fmt; pref.fmt = fmt; savePref(); render(); } };
    $('#pxProj').onchange = e => { proj = e.target.value; render(); };
    $('#pxClose').onclick = () => closeSh();
    $('#pxSave').onclick = () => doExport(sel, proj, fmt, false);
    const sb = $('#pxShare'); if (sb) sb.onclick = () => doExport(sel, proj, fmt, true);
  };
  render();
}
async function doExport(list, proj, fmt, share) {
  if (!list.length) { A.toast('내보낼 표준지가 없습니다.'); return; }
  const sorted = list.slice().sort((a, b) => (a.proj || '').localeCompare(b.proj || '', 'ko') || (a.imso || '').localeCompare(b.imso || '', 'ko', { numeric: true }) || TYPES[a.type].form - TYPES[b.type].form || num(a.no) - num(b.no));
  const name = proj || (new Set(list.map(p => p.proj)).size === 1 ? list[0].proj : '') || '표준지';
  const pages = [summaryPage(sorted, name, fmt), ...sorted.map(p => formPage(p))];
  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const file = `${name} 완료표준지 조사야장_${ymd}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/[^\p{L}\p{N} ._()-]/gu, '').replace(/\s+/g, ' ').trim() + '.' + fmt;
  let data;
  try { data = fmt === 'hwpx' ? buildHwpx(pages, { title: `${name} 완료표준지 조사야장`, who: list[0].who || '' }) : buildXlsx(pages, { who: list[0].who || '' }); }
  catch (e) { A.toast('파일을 만들지 못했습니다: ' + e.message); return; }
  const type = fmt === 'hwpx' ? 'application/hwp+zip' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const blob = new Blob([data], { type });
  if (share) {
    try { await navigator.share({ files: [new File([blob], file, { type })], title: file }); closeSh(); return; }
    catch (e) { if (e.name === 'AbortError') return; A.toast('보내기가 안 되어 휴대폰에 저장합니다.'); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = file;
  document.body.appendChild(a); a.click();
  setTimeout(() => a.remove(), 1000); setTimeout(() => URL.revokeObjectURL(a.href), 15000);
  closeSh(); A.toast(`${file}\n다운로드 폴더에 저장했습니다.`);
}

// ---------- 서식(쪽) 만들기 ----------
const H = (t, o = {}) => ({ t, head: true, ...o });
const V = (t, o = {}) => ({ t, ...o });
const Nn = (n, o = {}) => ({ n, ...o });
const mk = on => on ? '○' : '   ';
const q3 = v => `양호(${mk(v === 'g')}), 불량(${mk(v === 'b')}), 해당 없음(${mk(v === 'na')})`;
const headLine = f => `■ 숲가꾸기 설계·감리 및 사업시행 지침[별지 제${f}호서식]` + (f === 48 ? '<개정 2026. 8. 21.>' : '');
const sheetNm = p => `${p.imso || '임소반'} ${TYPES[p.type].name.slice(0, 4)} ${p.no}`;

function summaryPage(list, name, fmt) {
  const tot = list.length;
  if (fmt === 'xlsx') {
    // 엑셀: QGIS에 넣을 수 있게 좌표 칸을 더 둠
    const cols = [3000, 9000, 7000, 7500, 6000, 3500, 6500, 6500, 6000, 6000, 3500, 4000, 4500, 4500, 4500, 10000];
    const rows = [{ h: 2100, cells: ['번호', '사업명', '사업 종류', '임소반', '수종', '표준지 No.', '위도(N)', '경도(E)', 'X_5179', 'Y_5179', '오차(m)', '넓이(㎡)', '잔존·존치 본수', '제거·피해 본수', 'ha당 본수', '결과'].map(t => H(t)) }];
    // 본수 합계는 사업 종류가 하나일 때만 (종류가 섞이면 더할 수 없음)
    const one = new Set(list.map(p => p.type)).size === 1 && list[0].type !== 'vine';
    const sum = list.reduce((s, p) => { const c = calc(p); s.a += c.rem ?? c.keep ?? c.ok ?? 0; s.b += c.cut ?? c.dmg ?? 0; return s; }, { a: 0, b: 0 });
    rows.push({ h: 2100, cells: [H('계', { cs: 6 }), H(`${tot}개소`, { cs: 6 }), one ? Nn(sum.a, { head: true }) : H(''), one ? Nn(sum.b, { head: true }) : H(''), H(''), H('')] });
    list.forEach((p, i) => {
      const c = calc(p), a = plotArea(p);
      const mainN = c.rem ?? c.keep ?? c.ok ?? '', subN = c.cut ?? c.dmg ?? '', haN = c.haRem ?? c.haKeep ?? '';
      rows.push({ h: 2100, cells: [Nn(i + 1), V(p.proj), V(TYPES[p.type].name), V(p.imso), V(p.sp), Nn(num(p.no)), V(p.lat != null ? dmsSlash(p.lat) : ''), V(p.lon != null ? dmsSlash(p.lon) : ''),
        p.x != null ? Nn(+p.x.toFixed(1), { fmt: 1 }) : V(''), p.y != null ? Nn(+p.y.toFixed(1), { fmt: 1 }) : V(''), p.acc != null ? Nn(Math.round(p.acc)) : V(p.src === '화면' ? '지도' : ''),
        a ? Nn(a) : V(''), mainN !== '' ? Nn(mainN) : V(''), subN !== '' ? Nn(subN) : V(''), haN !== '' ? Nn(haN) : V(''), V(c.short)] });
    });
    return { sheet: '완료표준지 현황', wide: true, xw: [6, 26, 15, 12, 10, 10, 13, 14, 12, 12, 9, 9, 14, 14, 10, 22], head: '', title: `${name} 완료표준지 현황`, cols, rows, notes: ['※ 좌표계 : WGS84 세계측지계(위도·경도 도/분/초), X·Y는 EPSG:5179(m)', '※ ha당 본수 = 표준지 본수 × 10,000 ÷ 표준지 넓이(㎡)'] };
  }
  const cols = [2900, 7400, 5800, 4500, 2200, 6800, 7200, 11200];
  const rows = [{ h: 2100, cells: ['번호', '사업 종류', '임소반', '수종', 'No.', '위도(N)', '경도(E)', '결과'].map(t => H(t)) },
    { h: 2100, cells: [H('계', { cs: 2 }), H(`${tot}개소`, { cs: 6 })] }];
  list.forEach((p, i) => {
    const c = calc(p);
    rows.push({ h: 2000, cells: [V(String(i + 1)), V(TYPES[p.type].name), V(p.imso), V(p.sp), V(String(p.no)), V(p.lat != null ? dmsSlash(p.lat) : ''), V(p.lon != null ? dmsSlash(p.lon) : ''), V(c.short)] });
  });
  return { sheet: '완료표준지 현황', small: true, head: '', title: `${name} 완료표준지 현황`, cols, rows, notes: ['※ 좌표계 : WGS84 세계측지계(도/분/초)'] };
}

function formPage(p) {
  const T = TYPES[p.type], d = p.d, base = { sheet: sheetNm(p), head: headLine(T.form), title: `${T.name} 완료표준지 조사야장`, notes: [] };
  const memoRow = cs => p.memo ? [{ h: 2100, cells: [H('특기사항'), V(p.memo, { cs, align: 'l' })] }] : [];
  if (p.type === 'young') {
    const c = calc(p), sizes = T.sizes.map(z => `${z.t}(${mk(p.size === z.k)})`).join(', ');
    const rows = [
      { h: 1900, cells: [H('기본정보', { cs: 6 })] },
      { h: 2100, cells: [H('소 재 지'), V(p.addr, { cs: 5, align: 'l' })] },
      { h: 2100, cells: [H('조사일자'), V(dotDate(p.date), { cs: 2 }), H('조사자'), V(p.who, { cs: 2 })] },
      { h: 2100, cells: [H('표준지 No.'), V(String(p.no)), H('표준지 크기'), V(sizes, { cs: 3 })] },
      { h: 2100, cells: [H('GPS좌표'), V(gpsLine(p), { cs: 5, align: 'l' })] },
      { h: 2100, cells: [H('대상지유형'), V(`유형1(${mk(d.kind === 1)}), 유형2(${mk(d.kind === 2)}), 유형3(${mk(d.kind === 3)})`, { cs: 5, align: 'l' })] },
      { h: 1900, cells: [H('작업수량', { cs: 6 })] },
      { h: 1900, cells: [H('잔존목', { cs: 3 }), H('제거목', { cs: 3 })] },
      { h: 1900, cells: ['주 수종', '직경', '본수', '주 수종', '근원경', '본수'].map(t => H(t)) },
      { h: 2100, cells: [H('계', { cs: 2 }), Nn(c.rem, { head: true }), H('계', { cs: 2 }), Nn(c.cut, { head: true })] },
      ...DIA.map(([k, t], i) => ({ h: 2100, cells: [...(i === 0 ? [V(p.sp, { rs: 6 })] : []), V(t), Nn(num(d.rem[k])), ...(i === 0 ? [V(d.cutSp, { rs: 6 })] : []), V(t), Nn(num(d.cut[k]))] })),
      { h: 1900, cells: [H('작업품질', { cs: 6 })] },
    ];
    const qr = (k, t, first) => [
      { h: 2050, cells: [...(first ? [H('조사결과', { cs: 2, rs: 10 })] : []), H(t, { rs: 2 }), V(q3(d.q[k]), { cs: 3, align: 'l' })] },
      { h: 2050, cells: [V(`불량사유 : ${d.q[k] === 'b' ? d.qr[k] || '' : ''}`, { cs: 3, align: 'l' })] }];
    rows.push(...qr('fell', '벌    도', true), ...qr('chop', '토막내기'));
    rows.push(d.prune.on
      ? { h: 2050, cells: [H('가지치기', { rs: 2 }), V(`수량 : 본수( ${num(d.prune.n)} 본), 높이( ${d.prune.h || '   '} m)`, { cs: 3, align: 'l' })] }
      : { h: 2050, cells: [H('가지치기', { rs: 2 }), V('해당 없음(○)', { cs: 3, align: 'l' })] });
    rows.push({ h: 2050, cells: [V(d.prune.on ? `품질 : 양호(${mk(d.prune.q === 'g')}), 불량(${mk(d.prune.q === 'b')}), 누락(${mk(d.prune.q === 'm')})` : '', { cs: 3, align: 'l' })] });
    rows.push(...qr('prod', '산물정리'), ...qr('vine', '덩굴제거'));
    rows.push(...memoRow(5));
    return { ...base, cols: [8000, 8000, 8000, 8000, 8000, 8000], rows };
  }
  if (p.type === 'thin') {
    const c = calc(p), tr = d.trees, NR = Math.max(25, Math.ceil(tr.length / 2)), size = T.sizes.find(z => z.k === p.size);
    const cell = i => { const t = tr[i]; return t ? [V(String(i + 1)), V(t.sp), V(t.d), V(t.h), V(t.m)] : [V(String(i + 1)), V(''), V(''), V(''), V('')]; };
    const g3 = v => `양호(${mk(v === 'g')}), 보통(${mk(v === 'm')}), 불량(${mk(v === 'b')})`;
    const rows = [
      { h: 1900, cells: [H('기본정보', { cs: 10 })] },
      { h: 2100, cells: [H('소 재 지', { cs: 2 }), V(p.addr, { cs: 8, align: 'l' })] },
      { h: 2100, cells: [H('조사일자', { cs: 2 }), V(dotDate(p.date), { cs: 3 }), H('조사자', { cs: 2 }), V(p.who, { cs: 3 })] },
      { h: 2100, cells: [H('표준지 No.', { cs: 2 }), V(String(p.no), { cs: 3 }), H('표준지 크기', { cs: 2 }), V(size ? `${size.t}(${size.a}㎡)` : '', { cs: 3 })] },
      { h: 2100, cells: [H('GPS좌표', { cs: 2 }), V(gpsLine(p), { cs: 8, align: 'l' })] },
      { h: 1900, cells: ['번호', '수종', '직경(㎝)', '수고(m)', '표식', '번호', '수종', '직경(㎝)', '수고(m)', '표식'].map(t => H(t)) },
    ];
    for (let i = 0; i < NR; i++) rows.push({ h: 1400, cells: [...cell(i), ...cell(i + NR)] });
    rows.push({ h: 2100, cells: [H('집    계', { cs: 2 }), V(`존치목 ${c.keep}본(가지치기 실시 ${c.keepP}본), 제거목 ${c.cut}본, 본수 간벌률 ${c.rate.toFixed(1)}%`, { cs: 8, align: 'l' })] });
    rows.push({ h: 2100, cells: [H('가지치기 높이', { cs: 2 }), V(`${d.pruneH || '    '} m`, { cs: 8, align: 'l' })] });
    rows.push({ h: 2100, cells: [H('벌근 높이', { cs: 2 }), V(g3(d.stump), { cs: 8, align: 'l' })] });
    rows.push({ h: 2100, cells: [H('임내 존치 산물', { cs: 2 }), V(g3(d.prod), { cs: 8, align: 'l' })] });
    rows.push({ h: 2100, cells: [H('하층식생 관리', { cs: 2 }), V(['70% 이상 존치', '30~70% 미만 존치', '29% 미만 존치'].map(v => `${v}(${mk(d.under === v)})`).join(', '), { cs: 8, align: 'l' })] });
    if (p.memo) rows.push({ h: 2100, cells: [H('특기사항', { cs: 2 }), V(p.memo, { cs: 8, align: 'l' })] });
    base.notes = ['※ 표식 : ◎ 존치목(가지치기 실시), ○ 존치목(가지치기 미실시), × 제거목', '※ 직경 : 존치목은 가슴높이 지름, 제거목은 벌근 지름에서 2㎝를 뺀 값'];
    return { ...base, cols: [3000, 6000, 5000, 5000, 5000, 3000, 6000, 5000, 5000, 5000], rows };
  }
  if (p.type === 'weed') {
    const c = calc(p);
    const rows = [
      { h: 1900, cells: [H('기본정보', { cs: 6 })] },
      { h: 2100, cells: [H('소 재 지'), V(p.addr, { cs: 5, align: 'l' })] },
      { h: 2100, cells: [H('위    치'), V(['산록', '산복', '산정'].map(v => `${v}(${mk(d.pos === v)})`).join(', '), { cs: 5, align: 'l' })] },
      { h: 2100, cells: [H('조사일자'), V(dotDate(p.date), { cs: 2 }), H('조사자'), V(p.who, { cs: 2 })] },
      { h: 2100, cells: [H('표준지 No.'), V(String(p.no)), H('표준지 형태'), V(d.shape), H('크기(㎡)'), V(p.area ? String(p.area) : '')] },
      { h: 2100, cells: [H('GPS좌표'), V(gpsLine(p), { cs: 5, align: 'l' })] },
      { h: 1900, cells: [H('조사내용', { cs: 6 })] },
      { h: 1900, cells: [H('조림수종'), H('식재연도'), H('묘목규격'), H('구    분', { cs: 2 }), H('조사 본수')] },
      { h: 2100, cells: [V(p.sp, { rs: 4 }), V(d.year, { rs: 4 }), V(d.spec, { rs: 4 }), V('정상목', { cs: 2 }), Nn(c.ok)] },
      { h: 2100, cells: [V('피해목', { cs: 2 }), Nn(c.dmg)] },
      { h: 2100, cells: [V('고사목', { cs: 2 }), Nn(c.dead)] },
      { h: 2100, cells: [H('계', { cs: 2 }), Nn(c.tot, { head: true })] },
      { h: 2100, cells: [H('피 해 율'), V(c.ok + c.dmg ? `피해목 ÷ (정상목 + 피해목) = ${c.rate.toFixed(1)}%` : '', { cs: 5, align: 'l' })] },
      { h: 2100, cells: [H('조 사 자'), V(p.who, { cs: 2 }), H('확 인 자'), V(d.checker, { cs: 2 })] },
      ...memoRow(5),
    ];
    base.notes = ['※ 조사자는 감리원(감독공무원), 확인자는 현장대리인', '※ 피해율 기준(별지 제42호) : 10% 미만 주의조치, 10~30% 피해목 손해배상 조치, 30% 초과 손해배상 조치·부정당업자 처리'];
    return { ...base, cols: [8000, 8000, 8000, 8000, 8000, 8000], rows };
  }
  // 덩굴제거
  const c = calc(p);
  const rows = [
    { h: 1900, cells: [H('기본정보', { cs: 7 })] },
    { h: 2100, cells: [H('조사일자'), V(dotDate(p.date)), H('조사자', { cs: 2 }), V(p.who, { cs: 3 })] },
    { h: 2100, cells: [H('위    치'), V(p.addr, { cs: 6, align: 'l' })] },
    { h: 2100, cells: [H('사업종류'), V(['면봉처리', '비닐랩밀봉', '뿌리굴취'].map(v => `${v}(${mk(d.kind === v)})`).join(', '), { cs: 6, align: 'l' })] },
    { h: 2100, cells: [H('표준지 No.'), V(String(p.no), { cs: 6, align: 'l' })] },
    { h: 2100, cells: [H('표준지 크기'), V(T.sizes.map(z => `${z.t}(${mk(p.size === z.k)})`).join(', '), { cs: 6, align: 'l' })] },
    { h: 2100, cells: [H('GPS좌표'), V(gpsLine(p), { cs: 6, align: 'l' })] },
    { h: 1900, cells: [H('조사내용', { cs: 7 })] },
    { h: 1900, cells: [H('구    분', { cs: 2, rs: 2 }), H('뿌리 처리 수량', { cs: 4 }), H('불량 사유', { rs: 2 })] },
    { h: 1900, cells: [H('양호'), H('불량'), H('누락'), H('계')] },
    { h: 2600, cells: [V('1㎝ 이상 뿌리 처리', { cs: 2 }), Nn(num(d.good)), Nn(num(d.bad)), Nn(num(d.miss)), Nn(c.tot), V(d.reason, { align: 'l' })] },
    ...memoRow(6),
  ];
  return { ...base, cols: [8000, 8000, 5000, 5000, 5000, 5000, 12000], rows };
}

// ---------- 지도에 표시 ----------
export function drawPlots(ctx, P) {
  for (const p of PLOTS) {
    if (p.lat == null) continue;
    const [x, y] = P([p.lon, p.lat]), col = TYPES[p.type].color;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 22); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = '#173324'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - 22); ctx.lineTo(x + 16, y - 17); ctx.lineTo(x, y - 12); ctx.closePath();
    ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
    const t = `표${p.no}`;
    ctx.font = '700 12px sans-serif'; ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,.8)';
    ctx.strokeText(t, x + 18, y - 13); ctx.fillStyle = '#fff'; ctx.fillText(t, x + 18, y - 13);
  }
}

export function initPlots(api) { A = api; }
// 시험용
export const _test = { formPage, summaryPage, calc, newPlot, TYPES };
