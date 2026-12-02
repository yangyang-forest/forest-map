// 좌표 변환·면적·기하 함수 (외부 라이브러리 없음)

const A = 6378137, F = 1 / 298.257222101;
const E2 = 2 * F - F * F, EP2 = E2 / (1 - E2);
const D2R = Math.PI / 180;

// 국내 주요 좌표계 (GRS80 TM)
export const CRS = {
  5185: { name: 'GRS80 서부원점', lat0: 38, lon0: 125, k0: 1, fe: 200000, fn: 600000 },
  5186: { name: 'GRS80 중부원점', lat0: 38, lon0: 127, k0: 1, fe: 200000, fn: 600000 },
  5187: { name: 'GRS80 동부원점', lat0: 38, lon0: 129, k0: 1, fe: 200000, fn: 600000 },
  5188: { name: 'GRS80 동해(울릉)원점', lat0: 38, lon0: 131, k0: 1, fe: 200000, fn: 600000 },
  5179: { name: 'UTM-K (GRS80)', lat0: 38, lon0: 127.5, k0: 0.9996, fe: 1000000, fn: 2000000 },
  4326: { name: 'WGS84 경위도' },
};

function meridian(phi) {
  const e4 = E2 * E2, e6 = e4 * E2;
  return A * ((1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
    - (3 * E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
    - (35 * e6 / 3072) * Math.sin(6 * phi));
}

function fwd(lon, lat, p) {
  const phi = lat * D2R, s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * s * s), T = t * t, C = EP2 * c * c;
  const Aa = (lon - p.lon0) * D2R * c;
  const M = meridian(phi), M0 = meridian(p.lat0 * D2R);
  const x = p.k0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120);
  const y = p.k0 * (M - M0 + N * t * (Aa * Aa / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24
    + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return [x + p.fe, y + p.fn];
}

function inv(X, Y, p) {
  const x = X - p.fe, y = Y - p.fn;
  const e4 = E2 * E2, e6 = e4 * E2;
  const M = meridian(p.lat0 * D2R) + y / p.k0;
  const mu = M / (A * (1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
  const C1 = EP2 * c * c, T1 = t * t, N1 = A / Math.sqrt(1 - E2 * s * s);
  const R1 = A * (1 - E2) / Math.pow(1 - E2 * s * s, 1.5), D = x / (N1 * p.k0);
  const phi = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6 / 720);
  const lam = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5 / 120) / c;
  let lon = p.lon0 + lam / D2R, lat = phi / D2R;
  // 뉴턴 보정: 정방향 식과 정확히 일치하도록
  for (let i = 0; i < 3; i++) {
    const [fx, fy] = fwd(lon, lat, p), h = 1e-7;
    const [ax, ay] = fwd(lon + h, lat, p), [bx, by] = fwd(lon, lat + h, p);
    const j11 = (ax - fx) / h, j12 = (bx - fx) / h, j21 = (ay - fy) / h, j22 = (by - fy) / h;
    const det = j11 * j22 - j12 * j21, dx = X - fx, dy = Y - fy;
    lon += (j22 * dx - j12 * dy) / det;
    lat += (-j21 * dx + j11 * dy) / det;
  }
  return [lon, lat];
}

export function toTM(lon, lat, code = 5186) {
  if (code === 4326) return [lon, lat];
  const p = typeof code === 'object' ? code : CRS[code];
  if (!p) throw new Error('지원하지 않는 좌표계: ' + code);
  return fwd(lon, lat, p);
}

export function fromTM(x, y, code = 5186) {
  if (code === 4326) return [x, y];
  const p = typeof code === 'object' ? code : CRS[code];
  if (!p) throw new Error('지원하지 않는 좌표계: ' + code);
  return inv(x, y, p);
}

// 부호 있는 면적(평면 좌표). 양수 = 반시계
export function signedArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % n];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

export function ringAreaM2(ringLL) {
  return Math.abs(signedArea(ringLL.map(([lon, lat]) => toTM(lon, lat, 5186))));
}

// poly = [외곽링, 구멍링...] (경위도)
export function polyAreaHa(poly) {
  if (!poly.length) return 0;
  let a = ringAreaM2(poly[0]);
  for (let i = 1; i < poly.length; i++) a -= ringAreaM2(poly[i]);
  return Math.max(0, a) / 10000;
}

export function ensureOrientation(ring, clockwise) {
  const isCW = signedArea(ring) < 0;
  return isCW === clockwise ? ring.slice() : ring.slice().reverse();
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPoly(pt, poly) {
  if (!pointInRing(pt, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) if (pointInRing(pt, poly[i])) return false;
  return true;
}

// 더글러스-포이커 단순화
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]], t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    let idx = -1, max = t2;
    for (let i = a + 1; i < b; i++) {
      const d = segDist2(pts[i], pts[a], pts[b]);
      if (d > max) { max = d; idx = i; }
    }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

export function segDist2([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return x * x + y * y;
}

function segCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

export function ringSelfIntersects(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segCross(a, b, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

// 웹 메르카토르 "월드 픽셀"(줌 0에서 256px)
export function lonLatToWorld(lon, lat) {
  const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * D2R);
  return [(lon + 180) / 360 * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}

export function worldToLonLat(x, y) {
  const n = Math.PI - 2 * Math.PI * y / 256;
  return [x / 256 * 360 - 180, Math.atan(Math.sinh(n)) / D2R];
}

export function centroid(ringLL) {
  // 면적 가중 중심(평면 근사), 내부에 없으면 내부 점으로 보정
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, n = ringLL.length; i < n; i++) {
    const [x1, y1] = ringLL[i], [x2, y2] = ringLL[(i + 1) % n], f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f; cy += (y1 + y2) * f; a += f;
  }
  if (!a) return ringLL[0];
  const c = [cx / (3 * a), cy / (3 * a)];
  return c;
}
