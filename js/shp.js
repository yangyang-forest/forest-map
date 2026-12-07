// SHP 쓰기(폴리곤)·읽기(점/선/면)
import { toTM, fromTM, signedArea, ensureOrientation, pointInRing, CRS } from './geo.js';

export const FIELDS = [
  { name: 'IMBAN', type: 'C', len: 10 },
  { name: 'SOBAN', type: 'C', len: 10 },
  { name: 'IMSOBAN', type: 'C', len: 20 }, // 임반-보조임반-소반-보조소반 (예: 40-0-11-0)
  { name: 'BIGO', type: 'C', len: 100 },
  { name: 'COLOR', type: 'C', len: 9 },
  { name: 'AREA_HA', type: 'N', len: 12, dec: 4 },
];

const FIELDS_DEFAULT = FIELDS;

// 소반 안 그림(선·원·글자)용 속성
export const MARK_FIELDS = [
  { name: 'IMBAN', type: 'C', len: 10 },
  { name: 'SOBAN', type: 'C', len: 10 },
  { name: 'IMSOBAN', type: 'C', len: 20 },
  { name: 'KIND', type: 'C', len: 12 },
  { name: 'TEXT', type: 'C', len: 100 },
  { name: 'COLOR', type: 'C', len: 9 },
  { name: 'LEN_M', type: 'N', len: 12, dec: 1 },
  { name: 'RAD_M', type: 'N', len: 12, dec: 1 },
];

export function prjWkt(code) {
  if (code === 4326) return 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  const p = CRS[code];
  const names = { 5185: 'West', 5186: 'Central', 5187: 'East', 5188: 'East_Sea' };
  const nm = code === 5179 ? 'Korea_2000_Korea_Unified_Coordinate_System' : `Korea_2000_Korea_${names[code]}_Belt_2010`;
  return `PROJCS["${nm}",GEOGCS["GCS_Korea_2000",DATUM["D_Korea_2000",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${p.fe.toFixed(1)}],PARAMETER["False_Northing",${p.fn.toFixed(1)}],PARAMETER["Central_Meridian",${p.lon0.toFixed(1)}],PARAMETER["Scale_Factor",${p.k0}],PARAMETER["Latitude_Of_Origin",${p.lat0.toFixed(1)}],UNIT["Meter",1.0]]`;
}

// features: [{rings:[[[lon,lat]...], 구멍...], props:{...}}]
export function writeShapefile(features, code = 5186) {
  const recs = features.map(f => {
    const rings = f.rings.map((r, i) => {
      let xy = r.map(([lon, lat]) => toTM(lon, lat, code));
      xy = ensureOrientation(xy, i === 0); // 외곽 시계, 구멍 반시계
      xy.push(xy[0].slice());
      return xy;
    });
    return rings;
  });
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const contents = recs.map(rings => {
    const pts = rings.flat(), b = bboxOf(pts);
    bbox[0] = Math.min(bbox[0], b[0]); bbox[1] = Math.min(bbox[1], b[1]);
    bbox[2] = Math.max(bbox[2], b[2]); bbox[3] = Math.max(bbox[3], b[3]);
    const len = 44 + 4 * rings.length + 16 * pts.length;
    const dv = new DataView(new ArrayBuffer(len));
    dv.setInt32(0, 5, true);
    b.forEach((v, i) => dv.setFloat64(4 + i * 8, v, true));
    dv.setInt32(36, rings.length, true); dv.setInt32(40, pts.length, true);
    let o = 44, idx = 0;
    for (const r of rings) { dv.setInt32(o, idx, true); o += 4; idx += r.length; }
    for (const [x, y] of pts) { dv.setFloat64(o, x, true); dv.setFloat64(o + 8, y, true); o += 16; }
    return new Uint8Array(dv.buffer);
  });
  if (!features.length) bbox.fill(0);
  const shpLen = 100 + contents.reduce((s, c) => s + 8 + c.length, 0);
  const shp = new Uint8Array(shpLen), shx = new Uint8Array(100 + 8 * contents.length);
  header(shp, shpLen, bbox); header(shx, shx.length, bbox);
  const sdv = new DataView(shp.buffer), xdv = new DataView(shx.buffer);
  let o = 100;
  contents.forEach((c, i) => {
    xdv.setInt32(100 + i * 8, o / 2); xdv.setInt32(104 + i * 8, c.length / 2);
    sdv.setInt32(o, i + 1); sdv.setInt32(o + 4, c.length / 2);
    shp.set(c, o + 8); o += 8 + c.length;
  });
  return {
    shp, shx,
    dbf: writeDbf(features.map(f => f.props || {})),
    prj: new TextEncoder().encode(prjWkt(code)),
    cpg: new TextEncoder().encode('UTF-8'),
  };
}

// 선(3)·점(1)·면(5) 공용 쓰기. geoms: 선=[[ [lon,lat]... ]], 점=[lon,lat], 면=[링...]
export function writeShapes(type, geoms, rows, fields, code = 5186) {
  const T = ([lon, lat]) => toTM(lon, lat, code);
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = b => { bbox[0] = Math.min(bbox[0], b[0]); bbox[1] = Math.min(bbox[1], b[1]); bbox[2] = Math.max(bbox[2], b[2]); bbox[3] = Math.max(bbox[3], b[3]); };
  const contents = geoms.map(g => {
    if (type === 1) {
      const [x, y] = T(g); grow([x, y, x, y]);
      const dv = new DataView(new ArrayBuffer(20));
      dv.setInt32(0, 1, true); dv.setFloat64(4, x, true); dv.setFloat64(12, y, true);
      return new Uint8Array(dv.buffer);
    }
    const parts = g.map((r, i) => {
      let xy = r.map(T);
      if (type === 5) { xy = ensureOrientation(xy, i === 0); xy.push(xy[0].slice()); }
      return xy;
    });
    const pts = parts.flat(), b = bboxOf(pts); grow(b);
    const dv = new DataView(new ArrayBuffer(44 + 4 * parts.length + 16 * pts.length));
    dv.setInt32(0, type, true);
    b.forEach((v, i) => dv.setFloat64(4 + i * 8, v, true));
    dv.setInt32(36, parts.length, true); dv.setInt32(40, pts.length, true);
    let o = 44, idx = 0;
    for (const r of parts) { dv.setInt32(o, idx, true); o += 4; idx += r.length; }
    for (const [x, y] of pts) { dv.setFloat64(o, x, true); dv.setFloat64(o + 8, y, true); o += 16; }
    return new Uint8Array(dv.buffer);
  });
  if (!geoms.length) bbox.fill(0);
  const shpLen = 100 + contents.reduce((s, c) => s + 8 + c.length, 0);
  const shp = new Uint8Array(shpLen), shx = new Uint8Array(100 + 8 * contents.length);
  header(shp, shpLen, bbox, type); header(shx, shx.length, bbox, type);
  const sdv = new DataView(shp.buffer), xdv = new DataView(shx.buffer);
  let o = 100;
  contents.forEach((c, i) => {
    xdv.setInt32(100 + i * 8, o / 2); xdv.setInt32(104 + i * 8, c.length / 2);
    sdv.setInt32(o, i + 1); sdv.setInt32(o + 4, c.length / 2);
    shp.set(c, o + 8); o += 8 + c.length;
  });
  return { shp, shx, dbf: writeDbf(rows, fields), prj: new TextEncoder().encode(prjWkt(code)), cpg: new TextEncoder().encode('UTF-8') };
}

function header(u8, len, bbox, type = 5) {
  const dv = new DataView(u8.buffer);
  dv.setInt32(0, 9994); dv.setInt32(24, len / 2);
  dv.setInt32(28, 1000, true); dv.setInt32(32, type, true);
  bbox.forEach((v, i) => dv.setFloat64(36 + i * 8, v, true));
}

function bboxOf(pts) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  return b;
}

// 바이트 길이에 맞춰 UTF-8 자르기(글자 중간에서 끊지 않음)
function fitBytes(str, n) {
  const enc = new TextEncoder();
  let b = enc.encode(str);
  if (b.length <= n) return b;
  let s = str;
  while (enc.encode(s).length > n) s = s.slice(0, -1);
  return enc.encode(s);
}

function writeDbf(rows, FIELDS = FIELDS_DEFAULT) {
  const recLen = 1 + FIELDS.reduce((s, f) => s + f.len, 0);
  const hdrLen = 32 + 32 * FIELDS.length + 1;
  const u8 = new Uint8Array(hdrLen + recLen * rows.length + 1);
  const dv = new DataView(u8.buffer), d = new Date();
  u8[0] = 0x03; u8[1] = d.getFullYear() - 1900; u8[2] = d.getMonth() + 1; u8[3] = d.getDate();
  dv.setUint32(4, rows.length, true); dv.setUint16(8, hdrLen, true); dv.setUint16(10, recLen, true);
  FIELDS.forEach((f, i) => {
    const o = 32 + i * 32;
    for (let k = 0; k < f.name.length; k++) u8[o + k] = f.name.charCodeAt(k);
    u8[o + 11] = f.type.charCodeAt(0); u8[o + 16] = f.len; u8[o + 17] = f.dec || 0;
  });
  u8[hdrLen - 1] = 0x0d;
  let o = hdrLen;
  for (const r of rows) {
    u8.fill(0x20, o, o + recLen); o++;
    for (const f of FIELDS) {
      const v = r[f.name];
      if (f.type === 'N') {
        const s = v === undefined || v === null || v === '' || isNaN(v) ? '' : Number(v).toFixed(f.dec || 0);
        const b = new TextEncoder().encode(s.slice(-f.len));
        u8.set(b, o + f.len - b.length);
      } else {
        u8.set(fitBytes(String(v ?? ''), f.len), o);
      }
      o += f.len;
    }
  }
  u8[o] = 0x1a;
  return u8;
}

// ---------------- 읽기 ----------------

export function detectCrs(prjText, sampleX) {
  if (prjText) {
    const t = prjText.replace(/\s/g, '');
    if (!/PROJCS/i.test(t)) return 4326;
    const num = k => { const m = t.match(new RegExp(`PARAMETER\\["${k}",(-?[\\d.]+)\\]`, 'i')); return m ? +m[1] : null; };
    const p = {
      lon0: num('central_meridian') ?? num('longitude_of_center'), lat0: num('latitude_of_origin') ?? 0,
      k0: num('scale_factor') ?? 1, fe: num('false_easting') ?? 0, fn: num('false_northing') ?? 0,
    };
    if (/bessel/i.test(t)) return { error: '구 좌표계(Bessel)는 지원하지 않습니다. QGIS에서 EPSG:5179로 다시 저장해 주세요.' };
    if (!/transverse_mercator/i.test(t)) return { error: '지원하지 않는 투영법입니다. QGIS에서 EPSG:5179로 다시 저장해 주세요.' };
    for (const [code, c] of Object.entries(CRS)) {
      if (c.lon0 === p.lon0 && c.lat0 === p.lat0 && Math.abs(c.k0 - p.k0) < 1e-9 && c.fe === p.fe && c.fn === p.fn) return +code;
    }
    return p; // 그 밖의 GRS80 TM
  }
  if (Math.abs(sampleX) <= 180) return 4326;
  if (sampleX > 700000) return 5179;
  return 5186;
}

function decodeText(u8, cpg) {
  const label = (cpg || '').trim().toLowerCase();
  if (/949|euc|ksc|korean/.test(label)) return new TextDecoder('euc-kr').decode(u8);
  if (label) { try { return new TextDecoder(label.includes('utf') ? 'utf-8' : label).decode(u8); } catch { /* 아래로 */ } }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
  catch { return new TextDecoder('euc-kr').decode(u8); }
}

export function readDbf(u8, cpg) {
  if (!u8) return [];
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(4, true), hdrLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  const fields = [];
  for (let o = 32; o < hdrLen - 1 && u8[o] !== 0x0d; o += 32) {
    let end = o; while (end < o + 11 && u8[end]) end++;
    fields.push({ name: decodeText(u8.subarray(o, end), cpg), type: String.fromCharCode(u8[o + 11]), len: u8[o + 16] });
  }
  const rows = [];
  for (let i = 0; i < n; i++) {
    let o = hdrLen + i * recLen + 1;
    const r = {};
    for (const f of fields) {
      const s = decodeText(u8.subarray(o, o + f.len), cpg).trim();
      r[f.name] = (f.type === 'N' || f.type === 'F') && s !== '' ? +s : s;
      o += f.len;
    }
    rows.push(r);
  }
  return rows;
}

// 반환: {crs, features:[{type:'polygon'|'line'|'point', rings|parts|point (경위도), props}], error?}
export function readShapefile({ shp, dbf, prj, cpg }) {
  const dv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const fileLen = dv.getInt32(24) * 2;
  const td = new TextDecoder();
  const sampleX = dv.getFloat64(36, true);
  const crs = detectCrs(prj ? td.decode(prj) : '', sampleX);
  if (crs && crs.error) return { error: crs.error, features: [] };
  const rows = readDbf(dbf, cpg ? td.decode(cpg) : '');
  const ll = ([x, y]) => fromTM(x, y, crs);
  const features = [];
  let o = 100, idx = 0;
  while (o + 8 <= Math.min(fileLen, shp.length)) {
    const clen = dv.getInt32(o + 4) * 2, c = o + 8;
    const type = dv.getInt32(c, true), props = rows[idx++] || {};
    const base = type % 10;
    if (base === 1) {
      features.push({ type: 'point', point: ll([dv.getFloat64(c + 4, true), dv.getFloat64(c + 12, true)]), props });
    } else if (base === 3 || base === 5) {
      const np = dv.getInt32(c + 36, true), nPts = dv.getInt32(c + 40, true);
      const starts = []; for (let i = 0; i < np; i++) starts.push(dv.getInt32(c + 44 + i * 4, true));
      const p0 = c + 44 + np * 4, parts = [];
      for (let i = 0; i < np; i++) {
        const e = i + 1 < np ? starts[i + 1] : nPts, pts = [];
        for (let k = starts[i]; k < e; k++) pts.push([dv.getFloat64(p0 + k * 16, true), dv.getFloat64(p0 + k * 16 + 8, true)]);
        parts.push(pts);
      }
      if (base === 3) features.push({ type: 'line', parts: parts.map(p => p.map(ll)), props });
      else for (const poly of groupRings(parts)) features.push({ type: 'polygon', rings: poly.map(r => r.map(ll)), props });
    }
    o = c + clen;
  }
  return { crs, features };
}

// 투영 좌표 링들을 [외곽, 구멍...] 묶음으로
function groupRings(parts) {
  const rings = parts.map(p => {
    const r = p.slice();
    if (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r.pop();
    return r;
  }).filter(r => r.length >= 3);
  const outers = rings.filter(r => signedArea(r) < 0).map(r => [r]);
  const holes = rings.filter(r => signedArea(r) >= 0);
  if (!outers.length) return holes.map(h => [h]); // 방향이 뒤집힌 파일 대비
  for (const h of holes) {
    const host = outers.find(o => pointInRing(h[0], o[0]));
    if (host) host.push(h); else outers.push([h]);
  }
  return outers;
}
