// 만든이: 산림청 양양국유림관리소 류진 / 만든 날짜: 2026. 12. 12. / ⓒ 2026 산림청 양양국유림관리소 류진
// 표준지 야장을 한글(hwpx)·엑셀(xlsx) 파일로 만들기 (외부 라이브러리 없음)
//
// 쪽(page) 모양
// { sheet: '시트 이름', head: '■ ...서식', title: '제목', cols: [폭(hwp 단위), ...] (합계 48000),
//   rows: [{ h: 높이, cells: [{ t: '글자' 또는 ['줄1','줄2'], cs, rs, head, align: 'l'|'c', n: 숫자 }] }],
//   notes: ['※ ...'] }
// 칸 자리는 HTML 표처럼 왼쪽부터 빈 자리에 차례로 놓음
import { makeZip } from './zip.js';
import { HWPX_BASE } from './hwpx_base.js';

const enc = new TextEncoder();
const xesc = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 칸 자리 계산: 각 칸에 c(열), r(행) 붙이기
function layout(page) {
  const nc = page.cols.length, occ = [];
  const used = (r, c) => occ[r] && occ[r][c];
  page.rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row.cells) {
      while (c < nc && used(r, c)) c++;
      cell.cs = cell.cs || 1; cell.rs = cell.rs || 1; cell.c = c; cell.r = r;
      for (let i = 0; i < cell.rs; i++) for (let j = 0; j < cell.cs; j++) (occ[r + i] = occ[r + i] || [])[c + j] = true;
      c += cell.cs;
    }
  });
  return page;
}
const lines = t => (Array.isArray(t) ? t : [t ?? '']).map(x => String(x ?? ''));
const cellText = cell => cell.n != null && cell.n !== '' ? Number(cell.n).toLocaleString('ko-KR') : lines(cell.t).join(' ');

// ---------- 한글(hwpx) ----------
function hpPara(text, { para = 15, char = 1, pageBreak = 0, pre = '' } = {}) {
  const t = xesc(text);
  return `<hp:p id="0" paraPrIDRef="${para}" styleIDRef="0" pageBreak="${pageBreak}" columnBreak="0" merged="0">${pre}<hp:run charPrIDRef="${char}">${t ? `<hp:t>${t}</hp:t>` : '<hp:t/>'}</hp:run></hp:p>`;
}
function hpTable(page, id) {
  const { cols, rows } = page;
  const W = cols.reduce((s, w) => s + w, 0), H = rows.reduce((s, r) => s + (r.h || 2100), 0);
  const trs = rows.map((row, r) => `<hp:tr>${row.cells.map(cell => {
    const w = cols.slice(cell.c, cell.c + cell.cs).reduce((s, x) => s + x, 0);
    const h = rows.slice(r, r + cell.rs).reduce((s, x) => s + (x.h || 2100), 0);
    const center = cell.align ? cell.align === 'c' : true;
    const txt = cell.n != null && cell.n !== '' ? [cellText(cell)] : lines(cell.t);
    const ps = txt.map(t => `<hp:p id="0" paraPrIDRef="${center ? 14 : 15}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${page.small ? 2 : cell.head ? 7 : 1}">${t ? `<hp:t>${xesc(t)}</hp:t>` : '<hp:t/>'}</hp:run></hp:p>`).join('');
    return `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${cell.head ? 5 : 4}"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${ps}</hp:subList><hp:cellAddr colAddr="${cell.c}" rowAddr="${r}"/><hp:cellSpan colSpan="${cell.cs}" rowSpan="${cell.rs}"/><hp:cellSz width="${w}" height="${h}"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/></hp:tc>`;
  }).join('')}</hp:tr>`).join('');
  return `<hp:tbl id="${id}" zOrder="${id % 1000}" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="0" rowCnt="${rows.length}" colCnt="${cols.length}" cellSpacing="0" borderFillIDRef="4" noAdjust="0"><hp:sz width="${W}" widthRelTo="ABSOLUTE" height="${H}" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="510" right="510" top="141" bottom="141"/>${trs}</hp:tbl>`;
}

export function buildHwpx(pages, { title = '표준지 조사야장', who = '' } = {}) {
  const B = HWPX_BASE;
  let body = '';
  pages.forEach((pg, k) => {
    layout(pg);
    const first = k === 0;
    body += hpPara(pg.head || '', { para: 15, char: 8, pageBreak: first ? 0 : 1, pre: first ? B.secRun : '' });
    body += hpPara(pg.title || '', { para: 14, char: 9 });
    body += `<hp:p id="0" paraPrIDRef="14" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="1">${hpTable(pg, 1900000100 + k)}<hp:t/></hp:run></hp:p>`;
    for (const n of pg.notes || []) body += hpPara(n, { para: 15, char: 8 });
  });
  const sec = B.secHead + body + '</hs:sec>';
  const d = new Date(), iso = d.toISOString().replace(/\.\d+Z$/, 'Z');
  const hpf = B.hpf.replace('{{TITLE}}', xesc(title)).replace(/\{\{WHO\}\}/g, xesc(who || 'user'))
    .replace(/\{\{ISO\}\}/g, iso).replace('{{DATE}}', `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`);
  const prv = pages.map(pg => [pg.head, pg.title, ...pg.rows.map(r => r.cells.map(c => `<${cellText(c)}>`).join(''))].join('\r\n')).join('\r\n').slice(0, 1000);
  const png = Uint8Array.from(atob(B.prvImage), ch => ch.charCodeAt(0));
  // mimetype은 맨 앞, 압축 없이 (한글이 문서로 알아보는 규칙)
  return makeZip([
    { name: 'mimetype', data: enc.encode('application/hwp+zip') },
    { name: 'version.xml', data: enc.encode(B.version) },
    { name: 'Contents/header.xml', data: enc.encode(B.header) },
    { name: 'Contents/section0.xml', data: enc.encode(sec) },
    { name: 'Preview/PrvText.txt', data: enc.encode(prv) },
    { name: 'settings.xml', data: enc.encode(B.settings) },
    { name: 'Preview/PrvImage.png', data: png },
    { name: 'META-INF/container.rdf', data: enc.encode(B.rdf) },
    { name: 'Contents/content.hpf', data: enc.encode(hpf) },
    { name: 'META-INF/container.xml', data: enc.encode(B.container) },
    { name: 'META-INF/manifest.xml', data: enc.encode(B.manifest) },
  ]);
}

// ---------- 엑셀(xlsx) ----------
// 스타일 번호: 0 기본, 1 테두리·가운데, 2 테두리·왼쪽, 3 제목칸(회색·굵게), 4 큰 제목, 5 작은 글씨, 6 숫자(쉼표), 7 숫자(소수 1자리), 8 숫자(소수 2자리)
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="0.0"/><numFmt numFmtId="165" formatCode="0.00"/></numFmts>
<fonts count="4"><font><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><b/><sz val="15"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><sz val="9"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEF"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;

const colName = c => { let s = ''; c++; while (c) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
const ref = (c, r) => colName(c) + (r + 1);

function sheetXml(pg) {
  layout(pg);
  const nc = pg.cols.length, grid = [], merges = [], heights = [];
  // 머리 줄(서식 번호)·제목은 표 위 2줄, 그 아래 표, 표 아래 ※ 줄
  const put = (r, c, v) => { (grid[r] = grid[r] || [])[c] = v; };
  let r0 = 0;
  if (pg.head) { put(0, 0, { s: 5, t: pg.head }); merges.push(`A1:${ref(nc - 1, 0)}`); heights[0] = 16; r0 = 1; }
  put(r0, 0, { s: 4, t: pg.title }); merges.push(`A${r0 + 1}:${ref(nc - 1, r0)}`); heights[r0] = 30;
  const top = r0 + 1;
  pg.rows.forEach((row, i) => {
    heights[top + i] = Math.max(20, Math.round((row.h || 2100) / 100 * 1.05));
    for (const cell of row.cells) {
      const r = top + cell.r, c = cell.c;
      const isNum = cell.n != null && cell.n !== '' && isFinite(cell.n);
      const s = cell.head ? 3 : isNum ? (cell.fmt === 1 ? 7 : cell.fmt === 2 ? 8 : 6) : cell.align === 'l' ? 2 : 1;
      for (let a = 0; a < cell.rs; a++) for (let b = 0; b < cell.cs; b++) put(r + a, c + b, { s });
      put(r, c, isNum ? { s, n: +cell.n } : { s, t: lines(cell.t).join(' ') });
      if (cell.cs > 1 || cell.rs > 1) merges.push(`${ref(c, r)}:${ref(c + cell.cs - 1, r + cell.rs - 1)}`);
    }
  });
  let rr = top + pg.rows.length;
  for (const n of pg.notes || []) { put(rr, 0, { s: 5, t: n }); heights[rr] = 16; rr++; }
  // 열 폭: hwp 단위 8000 ≒ 글자 14자
  const cols = pg.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${pg.xw ? pg.xw[i] : Math.max(4, Math.round(w / 8000 * 14 * 10) / 10)}" customWidth="1"/>`).join('');
  const rowsXml = grid.map((row, r) => {
    if (!row) return '';
    const cells = row.map((v, c) => {
      if (!v) return '';
      const a = ref(c, r);
      if (v.n != null) return `<c r="${a}" s="${v.s}"><v>${v.n}</v></c>`;
      if (v.t != null && v.t !== '') return `<c r="${a}" s="${v.s}" t="inlineStr"><is><t xml:space="preserve">${xesc(v.t)}</t></is></c>`;
      return `<c r="${a}" s="${v.s}"/>`;
    }).join('');
    return `<row r="${r + 1}"${heights[r] ? ` ht="${heights[r]}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');
  const last = ref(nc - 1, Math.max(grid.length - 1, 0));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="16.5"/><cols>${cols}</cols><sheetData>${rowsXml}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.6" right="0.6" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${pg.wide ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="${pg.wide ? 0 : 1}"/></worksheet>`;
}

function sheetName(s, used) {
  let n = String(s || '시트').replace(/[\\/?*:[\]]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || '시트';
  let k = 2, base = n;
  while (used.has(n.toLowerCase())) { const suf = `(${k++})`; n = base.slice(0, 31 - suf.length) + suf; }
  used.add(n.toLowerCase());
  return n;
}

export function buildXlsx(pages, { who = '' } = {}) {
  const used = new Set(), names = pages.map(p => sheetName(p.sheet || p.title, used));
  const d = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${pages.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xesc(pages[0]?.title || '')}</dc:title><dc:creator>${xesc(who)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${d}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${d}</dcterms:modified></cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xesc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pages.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${pages.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...pages.map((p, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(p) })),
  ];
  return makeZip(files.map(f => ({ name: f.name, data: enc.encode(f.data) })));
}
