// 앱 파일을 저장해 두어 인터넷이 없는 현장에서도 앱이 열리게 함
// (위성사진은 앱의 '오프라인 지도 받기'로 따로 저장: forestmap-tiles-v1, 경계 자료는 forestmap-data-v1)
const V = 'forestmap-v15'; // 2026-12-30 해발고도 고정 표시·궤적표기 / v14 2026-12-21 현장 사진 예찰 / v13 2026-12-12 진행 방향 따라가기(지도 돌리기·나침반) / v12 완료 표준지 검사
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'js/app.js', 'js/map.js', 'js/geo.js', 'js/shp.js', 'js/zip.js', 'js/offline.js', 'js/photo.js', 'js/plot.js', 'js/docs.js', 'js/hwpx_base.js', 'js/survey.js', 'js/track.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && !k.startsWith('forestmap-tiles') && !k.startsWith('forestmap-data')).map(k => caches.delete(k))))); self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  // 새 버전을 먼저 시도하고, 안 되면 저장본 사용
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(ca => ca.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
