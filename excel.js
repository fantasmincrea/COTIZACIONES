// Crea un archivo .xlsx real, sin librerías: XML dentro de un ZIP sin comprimir.
const ESTILOS = ['normal', 'titulo', 'nota', 'cabeza', 'cabezaN', 'texto', 'entero', 'monto', 'pct', 'fecha', 'total', 'totalN', 'totalM', 'totalP', 'clave', 'claveM', 'claveP', 'numero', 'montoN'];
const x = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const columna = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// Celda: valor, estilo y fórmula opcional (el valor queda como resultado ya calculado)
export const celda = (v, s = 'texto', f) => ({ v, s, f });
export const dia = iso => iso ? celda(Date.parse(iso + 'T00:00:00Z') / 864e5 + 25569, 'fecha') : celda('Sin fecha');

function estilos() {
  const M = '&quot;S/&quot;\\ #,##0.00', borde = '<border><left/><right/><top/><bottom style="thin"><color rgb="FFDDE3E3"/></bottom><diagonal/></border>', sobre = '<border><left/><right/><top style="medium"><color rgb="FF0B5A63"/></top><bottom/><diagonal/></border>';
  const f = (sz, color, b) => `<font>${b ? '<b/>' : ''}<sz val="${sz}"/><color rgb="FF${color}"/><name val="Calibri"/><family val="2"/></font>`;
  const xf = (num, font, fill, bor, al = '') => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${bor}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" ${al}/></xf>`;
  const d = 'horizontal="right"', c = 'horizontal="right" wrapText="1"';
  return `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="${M}"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="6">${f(11, '111B1D')}${f(18, '0B5A63', 1)}${f(10, '526063')}${f(11, 'FFFFFF', 1)}${f(11, '111B1D', 1)}${f(14, '0B5A63', 1)}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B5A63"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2EEEF"/></patternFill></fill></fills>
<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>${borde}${sobre}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${ESTILOS.length}">${[xf(0, 0, 0, 0), xf(0, 1, 0, 0), xf(0, 2, 0, 0), xf(0, 3, 2, 0, 'wrapText="1"'), xf(0, 3, 2, 0, c), xf(0, 0, 0, 1), xf(3, 0, 0, 1, d), xf(164, 0, 0, 1, d), xf(10, 0, 0, 1, d), xf(165, 0, 0, 1, 'horizontal="center"'), xf(0, 4, 3, 2), xf(3, 4, 3, 2, d), xf(164, 4, 3, 2, d), xf(10, 4, 3, 2, d), xf(3, 5, 0, 1, 'horizontal="left"'), xf(164, 5, 0, 1, 'horizontal="left"'), xf(10, 5, 0, 1, 'horizontal="left"'), xf(0, 0, 0, 1, 'horizontal="left"'), xf(164, 4, 0, 1, d)].join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}
function hojaXML({ filas, anchos, congelar, filtro, primera }, i) {
  const cel = (c, f, k) => {
    if (c === null || c === undefined) return '';
    if (typeof c !== 'object') c = celda(c);
    const r = `r="${columna(k)}${f + 1}" s="${ESTILOS.indexOf(c.s)}"`, fx = c.f ? `<f>${x(c.f)}</f>` : '';
    if (c.v === '' || c.v === null) return `<c ${r}/>`;
    return typeof c.v === 'number' ? `<c ${r}>${fx}<v>${c.v}</v></c>` : `<c ${r} t="inlineStr"><is><t xml:space="preserve">${x(c.v)}</t></is></c>`;
  };
  const panel = congelar ? `<pane ${primera ? 'xSplit="1" ' : ''}ySplit="${congelar}" topLeftCell="${primera ? 'B' : 'A'}${congelar + 1}" activePane="${primera ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>` : '';
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"${i ? '' : ' tabSelected="1"'}>${panel}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" customHeight="1"/><cols>${anchos.map((a, k) => `<col min="${k + 1}" max="${k + 1}" width="${a}" customWidth="1"/>`).join('')}</cols><sheetData>${filas.map((f, n) => `<row r="${n + 1}"${f[0]?.s === 'titulo' ? ' ht="28" customHeight="1"' : ''}>${f.map((c, k) => cel(c, n, k)).join('')}</row>`).join('')}</sheetData>${filtro ? `<autoFilter ref="${filtro}"/>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

const TABLA = [...Array(256)].map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (const v of b) c = TABLA[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(archivos) {
  const partes = [], indice = []; let pos = 0, tam = 0;
  const num = l => { const b = new Uint8Array(l.reduce((s, [n]) => s + n, 0)), v = new DataView(b.buffer); let p = 0; for (const [n, d] of l) { n === 2 ? v.setUint16(p, d, true) : v.setUint32(p, d, true); p += n; } return b; };
  for (const [nombre, texto] of archivos) {
    const n = new TextEncoder().encode(nombre), d = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + texto);
    const comun = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]], cab = num([[4, 0x04034b50], ...comun]);
    partes.push(cab, n, d);
    const e = num([[4, 0x02014b50], [2, 20], ...comun, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]);
    indice.push(e, n); tam += e.length + n.length; pos += cab.length + n.length + d.length;
  }
  return [...partes, ...indice, num([[4, 0x06054b50], [2, 0], [2, 0], [2, archivos.length], [2, archivos.length], [4, tam], [4, pos], [2, 0]])];
}
export function crearExcel(hojas) {
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006', T = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const filtros = hojas.map((h, i) => h.filtro ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(h.nombre)}'!${h.filtro.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '').join('');
  return zip([
    ['[Content_Types].xml', `<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}styles+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${T}worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${hojas.map((h, i) => `<sheet name="${x(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filtros ? `<definedNames>${filtros}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${P}/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', estilos()],
    ...hojas.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, hojaXML(h, i)])
  ]);
}
