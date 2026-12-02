// 오프라인 지도: 위성사진 타일을 휴대폰(Cache Storage)에 저장해 두고, 인터넷이 없을 때 꺼내 씀
export const TILE_CACHE = 'forestmap-tiles-v1';
const hasCache = () => typeof caches !== 'undefined';

export const tileUrl = (tpl, z, x, y) => tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y);

const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};

// 경계상자 목록([minLon,minLat,maxLon,maxLat])이 걸치는 타일만 골라냄
export function tilesForBoxes(boxes, zmin, zmax) {
  const out = [];
  for (let z = zmin; z <= zmax; z++) {
    const seen = new Set();
    for (const b of boxes) {
      const x0 = lon2x(b[0], z), x1 = lon2x(b[2], z), y0 = lat2y(b[3], z), y1 = lat2y(b[1], z);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = x * 1048576 + y;
        if (!seen.has(k)) { seen.add(k); out.push([z, x, y]); }
      }
    }
  }
  return out;
}

// 확대 단계별 평균 타일 크기(KB, 위성사진 기준 대략값)
const avgKB = z => (z <= 12 ? 10 : z <= 14 ? 14 : z <= 16 ? 18 : 22);
export const estimateMB = tiles => tiles.reduce((s, t) => s + avgKB(t[0]), 0) / 1024;

let cachePromise = null;
const openCache = () => (cachePromise ||= caches.open(TILE_CACHE));

export async function getTile(url) {
  if (!hasCache()) return null;
  try { const r = await (await openCache()).match(url); return r ? await r.blob() : null; } catch { return null; }
}
export async function putTile(url, blob) {
  if (!hasCache()) return;
  try { await (await openCache()).put(url, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } })); } catch { /* 저장 공간 부족 등 */ }
}

export async function savedCount() {
  if (!hasCache()) return 0;
  try { return (await (await openCache()).keys()).length; } catch { return 0; }
}
export async function usageMB() {
  try { const e = await navigator.storage.estimate(); return { used: (e.usage || 0) / 1048576, quota: (e.quota || 0) / 1048576 }; }
  catch { return null; }
}
export async function clearTiles() {
  cachePromise = null;
  if (hasCache()) await caches.delete(TILE_CACHE);
}
export async function askPersist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* 무시 */ }
  return false;
}

// 타일 목록 내려받기. 이미 저장된 것은 건너뜀. 같은 시각에 여러 장씩 받음.
export async function downloadTiles(tpl, tiles, { onProgress, signal, concurrency = 6 } = {}) {
  if (!hasCache()) throw new Error('이 브라우저는 지도 저장을 지원하지 않습니다 (https 주소로 열어 주세요).');
  const cache = await openCache();
  const st = { total: tiles.length, done: 0, saved: 0, skipped: 0, failed: 0, bytes: 0 };
  let i = 0, fullErr = null;
  const one = async ([z, x, y]) => {
    const url = tileUrl(tpl, z, x, y);
    if (await cache.match(url)) { st.skipped++; return; }
    for (let tryN = 0; tryN < 3; tryN++) {
      if (signal && signal.aborted) return;
      try {
        const r = await fetch(url, { mode: 'cors', signal });
        if (r.status === 404) { st.failed++; return; } // 그 단계 사진이 없는 곳
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const b = await r.blob();
        await cache.put(url, new Response(b, { headers: { 'Content-Type': b.type || 'image/jpeg' } }));
        st.saved++; st.bytes += b.size; return;
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (e.name === 'QuotaExceededError') { fullErr = e; return; }
        await new Promise(res => setTimeout(res, 600 * (tryN + 1)));
      }
    }
    st.failed++;
  };
  const worker = async () => {
    while (i < tiles.length && !(signal && signal.aborted) && !fullErr) {
      await one(tiles[i++]); st.done++;
      if (onProgress && (st.done % 5 === 0 || st.done === st.total)) onProgress(st);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (fullErr) st.full = true;
  if (signal && signal.aborted) st.cancelled = true;
  onProgress && onProgress(st);
  return st;
}
