// Lee archivos .xlsx en el navegador usando la API nativa DecompressionStream (sin librerías externas).
const dec = new TextDecoder('utf-8');

async function inflar(comp) {
  const ds = new DecompressionStream('deflate-raw');
  const buf = await new Response(new Blob([comp]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

async function abrirZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Archivo XLSX inválido');
  const total = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const archivos = new Map();
  for (let i = 0; i < total && p + 46 <= bytes.length; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commLen = dv.getUint16(p + 32, true);
    const loc = dv.getUint32(p + 42, true);
    const nombre = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if ((method === 0 || method === 8) && dv.getUint32(loc, true) === 0x04034b50) {
      const lName = dv.getUint16(loc + 26, true), lExtra = dv.getUint16(loc + 28, true);
      const ini = loc + 30 + lName + lExtra;
      const slice = bytes.subarray(ini, ini + compSize);
      archivos.set(nombre, () => method === 0 ? Promise.resolve(slice) : inflar(slice));
    }
    p += 46 + nameLen + extraLen + commLen;
  }
  return archivos;
}

const xmlDe = async (mapa, nombre) => {
  const fn = mapa.get(nombre);
  if (!fn) return null;
  return new DOMParser().parseFromString(dec.decode(await fn()), 'application/xml');
};

function estilosFecha(stylesDoc) {
  const esFecha = new Set();
  if (!stylesDoc) return esFecha;
  const personalizados = new Map();
  for (const nf of stylesDoc.getElementsByTagName('numFmt')) {
    const id = +(nf.getAttribute('numFmtId') || 0);
    const code = (nf.getAttribute('formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]/g, '').toLowerCase();
    if (!/[#0]/.test(code) && /(?:dd?|mm?|yy(?:yy)?)[\/\-](?:dd?|mm?|yy(?:yy)?)/.test(code)) personalizados.set(id, true);
  }
  const cellXfs = stylesDoc.getElementsByTagName('cellXfs')[0];
  if (!cellXfs) return esFecha;
  const xfs = [...cellXfs.getElementsByTagName('xf')];
  xfs.forEach((xf, idx) => {
    const id = +(xf.getAttribute('numFmtId') || 0);
    if ((id >= 14 && id <= 22) || personalizados.has(id)) esFecha.add(idx);
  });
  return esFecha;
}

function serialAFecha(n) {
  if (!Number.isFinite(n) || n < 43831 || n > 55000 || Math.abs(n - Math.round(n)) > 1e-6) return limpiarNum(n);
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function limpiarNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return String(Math.round(n * 1e6) / 1e6);
}

function colIndex(ref) {
  const m = (ref || '').match(/^([A-Z]+)/i);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function leerHojaXlsx(bytes) {
  const mapa = await abrirZip(bytes);
  const ssDoc = await xmlDe(mapa, 'xl/sharedStrings.xml');
  const ss = ssDoc ? [...ssDoc.getElementsByTagName('si')].map(si =>
    [...si.getElementsByTagName('t')].map(t => t.textContent || '').join('')
  ) : [];
  const fechasIdx = estilosFecha(await xmlDe(mapa, 'xl/styles.xml'));
  const hojas = [...mapa.keys()]
    .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  const filas = [];
  let maxCols = 0;
  for (const h of hojas) {
    const doc = await xmlDe(mapa, h);
    if (!doc) continue;
    for (const row of doc.getElementsByTagName('row')) {
      const celdas = [];
      for (const c of row.getElementsByTagName('c')) {
        const t = c.getAttribute('t') || '', s = c.getAttribute('s');
        let val = '';
        if (t === 'inlineStr') {
          val = [...c.getElementsByTagName('t')].map(x => x.textContent || '').join('');
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          if (!vEl || vEl.textContent == null) continue;
          const raw = vEl.textContent;
          if (t === 's') val = ss[+raw] ?? '';
          else if (t === 'str') val = /^-?\d+(\.\d+)?$/.test(raw.trim()) ? limpiarNum(raw.trim()) : raw;
          else if (t === 'b' || t === 'e') val = raw;
          else if (s !== null && fechasIdx.has(+s) && /^\d+(\.\d+)?$/.test(raw)) val = serialAFecha(+raw);
          else val = limpiarNum(raw);
        }
        val = val.trim();
        if (!val) continue;
        const idx = colIndex(c.getAttribute('r'));
        const pos = idx >= 0 ? idx : celdas.length;
        celdas[pos] = val;
        if (pos + 1 > maxCols) maxCols = pos + 1;
      }
      if (celdas.some(Boolean)) filas.push(celdas);
    }
  }
  return { filas, maxCols };
}

export async function leerLineasXlsx(bytes) {
  const mapa = await abrirZip(bytes);
  const ssDoc = await xmlDe(mapa, 'xl/sharedStrings.xml');
  const ss = ssDoc ? [...ssDoc.getElementsByTagName('si')].map(si =>
    [...si.getElementsByTagName('t')].map(t => t.textContent || '').join('')
  ) : [];
  const fechasIdx = estilosFecha(await xmlDe(mapa, 'xl/styles.xml'));
  const hojas = [...mapa.keys()]
    .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  const salida = [];
  for (const h of hojas) {
    const doc = await xmlDe(mapa, h);
    if (!doc) continue;
    for (const row of doc.getElementsByTagName('row')) {
      const celdas = [];
      for (const c of row.getElementsByTagName('c')) {
        const t = c.getAttribute('t') || '', s = c.getAttribute('s');
        let val = '';
        if (t === 'inlineStr') {
          val = [...c.getElementsByTagName('t')].map(x => x.textContent || '').join('');
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          if (!vEl || vEl.textContent == null) continue;
          const raw = vEl.textContent;
          if (t === 's') val = ss[+raw] ?? '';
          else if (t === 'str') val = /^-?\d+(\.\d+)?$/.test(raw.trim()) ? limpiarNum(raw.trim()) : raw;
          else if (t === 'b' || t === 'e') val = raw;
          else if (s !== null && fechasIdx.has(+s) && /^\d+(\.\d+)?$/.test(raw)) val = serialAFecha(+raw);
          else val = limpiarNum(raw);
        }
        val = val.trim();
        if (val) celdas.push(val);
      }
      if (!celdas.length) continue;
      // Si una celda trae saltos de línea (ej. título + U.M. Nro.), se parte en filas para que lector.js lo entienda
      if (celdas.some(x => x.includes('\n'))) {
        const extras = [];
        const base = [];
        for (const x of celdas) {
          const partes = x.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
          if (partes.length) { base.push(partes[0]); for (let i = 1; i < partes.length; i++) extras.push([partes[i]]); }
        }
        if (base.length) salida.push(base);
        for (const e of extras) salida.push(e);
      } else {
        salida.push(celdas);
      }
    }
  }
  return salida;
}
