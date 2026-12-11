// 앱 파일을 저장해 두어 인터넷이 없는 현장에서도 앱이 열리게 함
// (위성사진은 앱의 '오프라인 지도 받기'로 따로 저장: forestmap-tiles-v1, 경계 자료는 forestmap-data-v1)
const V = 'forestmap-v11'; // 2026-12-11 좌표 도분초·X·Y 표시와 기록, 위성 GPS 시간 제한 없앰
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'js/app.js', 'js/map.js', 'js/geo.js', 'js/shp.js', 'js/zip.js', 'js/offline.js', 'js/photo.js', 'icons/icon-192.png', 'icons/icon-512.png'];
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
