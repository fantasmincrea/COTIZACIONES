// Encuentra la fecha de emisión de un documento. Reúne todas las fechas escritas,
// puntúa cada una según lo que dice a su alrededor y elige la mejor.
export const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const CORTOS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, set: 9, sep: 9, sept: 9, setiembre: 9, oct: 10, nov: 11, dic: 12 };
const plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function distancia(a, b) {
  let f = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const g = [i]; for (let j = 1; j <= b.length; j++) g[j] = Math.min(f[j] + 1, g[j - 1] + 1, f[j - 1] + (a[i - 1] !== b[j - 1])); f = g; }
  return f[b.length];
}
function numeroMes(s) {
  const i = MESES.indexOf(s); if (i >= 0) return { m: i + 1, exacto: true };
  if (CORTOS[s]) return { m: CORTOS[s], exacto: true };
  // Una letra mal leída en una hoja escaneada: "abrii", "junlo"
  const j = s.length >= 4 ? MESES.findIndex(m => distancia(s, m) === 1) : -1;
  return j >= 0 ? { m: j + 1, exacto: false } : null;
}
function iso(d, m, a) {
  d = +d; m = +m; a = +a; if (a < 100) a += 2000;
  if (m > 12 && d <= 12) [d, m] = [m, d];
  const f = new Date(Date.UTC(a, m - 1, d));
  if (a < 2010 || a > new Date().getFullYear() + 1 || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return '';
  return f.toISOString().slice(0, 10);
}

// Todas las fechas de un texto, con su posición
function enTexto(t) {
  const r = [], hay = (i, f) => r.some(x => i < x.fin && f > x.ini);
  const pon = (m, fecha, extra) => { const ini = m.index, fin = ini + m[0].length; if (fecha && !hay(ini, fin)) r.push({ fecha, ini, fin, ...extra }); };
  const anio = '(2[\\s.,]{0,2}0\\s?\\d\\s?\\d|\\d{2})(?![\\d])';
  for (const m of t.matchAll(new RegExp('(?<!\\d)0?(\\d{1,2})\\s*[°º]?\\s*(?:dias? del mes )?(?:de\\s+|[-/.]\\s*)?([a-z]{3,10})\\.?\\s*(?:del?\\s+|[-/.,]\\s*)?(?:ano\\s+)?' + anio, 'g'))) {
    const n = numeroMes(m[2]), a = m[3].replace(/\D/g, '');
    if (n && (n.exacto || a.length === 4)) pon(m, iso(m[1], n.m, a), { letras: true });
  }
  for (const m of t.matchAll(/([a-z]{3,10})\.?\s+(\d{1,2})\s*,?\s+(?:de[l]?\s+)?(20\d{2})(?!\d)/g)) { const n = numeroMes(m[1]); if (n) pon(m, iso(m[2], n.m, m[3]), { letras: true }); }
  for (const m of t.matchAll(/(?<![\d.,\/-])(20\d{2})\s?([\/.-])\s?(\d{1,2})\s?\2\s?(\d{1,2})(?![\d\/]|[.,-]\d)/g)) pon(m, iso(m[4], m[3], m[1]));
  for (const m of t.matchAll(/(?<![\d.,\/-])([0-3o]?[\dol])\s?([\/.-])\s?([0-3o]?[\dol])\s?\2\s?(2\s?[0o]\s?[\dol]\s?[\dol]|\d{2})(?![\d\/a-z]|[.,-]\d)/g)) {
    const c = [m[1], m[3], m[4]].map(s => s.replace(/\s/g, '').replace(/o/g, '0').replace(/l/g, '1'));
    // Con puntos y año de dos cifras puede ser una versión o un código: solo vale si dice "fecha"
    pon(m, iso(...c), { dudosa: c[2].length === 2 && m[2] === '.' });
  }
  return r.sort((a, b) => a.ini - b.ini);
}

const OTRA = /venc|vence|vigen|validez|caduc|entrega|plazo|hasta|inicio|termino|nacim|resoluc|decreto|\bley\b|\bd\.? ?s\.?\b|registro sanitario|contrato|requerim|recepc|referencia|\bref\b|version|convocatoria|inscrip/;
const BUENA = /cotizac|emision|emitid|orden|documento|elaborac|oferta|solicitud|presentac/;
function puntuar(c, t, previa) {
  const antes = t.slice(previa, c.ini), i = antes.lastIndexOf('fecha'), tramo = i >= 0 ? antes.slice(i) : antes.slice(-35), despues = t.slice(c.fin, c.fin + 16);
  if (/^\s*(hasta|al\b)/.test(despues) || OTRA.test(tramo)) return 5;
  if (/^\s*,?\s*\d{1,2}:\d{2}/.test(despues) || /firmado|motivo/.test(antes.slice(-80))) return 30; // sello de firma digital
  if (i >= 0 && tramo.length < 45) return BUENA.test(tramo) ? 100 : 90;
  if (c.letras && /[a-z]{3,}\s*,\s*(a\s+)?$/.test(antes)) return 100; // "Lima, 23 de junio de 2022"
  if (c.dudosa) return 0;
  return c.letras ? 60 : 25;
}

export function buscarFecha(lineas, archivo = '') {
  const filas = lineas.map(l => plano(l.join(' ')).replace(/\s+/g, ' ').trim()), cand = [];
  const suma = (fecha, p) => { if (fecha && p > 0) cand.push({ fecha, p }); };
  let casillas = 0;
  filas.forEach((t, i) => {
    // Casillas "Día Mes Año" con los números en la misma fila o en las siguientes
    if (/dia\W+mes\W+ano/.test(t)) for (const s of filas.slice(i, i + 5)) {
      const m = s.match(/(?:^|\s)(\d{1,2})\s+(\d{1,2})\s+(20\d{2})(?:\s|$)/), f = m && iso(m[1], m[2], m[3]);
      if (f) { suma(f, casillas++ ? 80 : 130); break; }
    }
    if (/unidad ejecutora/.test(t)) { const m = t.match(/\s(\d{1,2})\s+(\d{1,2})\s+(20\d{2})$/); if (m) suma(iso(m[1], m[2], m[3]), 110); }
    const hall = enTexto(t); let previa = 0;
    for (const c of hall) {
      let p = puntuar(c, t, previa); previa = c.fin;
      if (p === 25 && i < 8) p = 52; // Fecha en el encabezado del documento
      // El rótulo puede estar en la celda de arriba o de abajo
      if (p === 25 || p === 60 || p === 0 || p === 52) for (const v of [filas[i - 1], filas[i + 1]]) if (v && v.length < 160 && /fecha/.test(v) && !enTexto(v).length) p = Math.max(p, OTRA.test(v) && !BUENA.test(v) ? 10 : c.dudosa ? 55 : 75);
      suma(c.fecha, p);
    }
    // Fecha cortada en dos filas: "Lima, 23 de junio" / "de 2022"
    if (!hall.length && filas[i + 1] && !enTexto(filas[i + 1]).length) { const u = t + ' ' + filas[i + 1]; for (const c of enTexto(u)) if (c.letras && c.ini < t.length && c.fin > t.length) suma(c.fecha, puntuar(c, u, 0) - 10); }
  });
  // El nombre del archivo y el año del número solo ayudan a desempatar
  const nombre = enTexto(plano(archivo).replace(/_/g, ' ').replace(/(\d{4}|\d\.\d{2})(?=[a-z])/g, '$1 ')).map(c => c.fecha), anio = filas.join('\n').match(/nro\.? ?:?\s*\d{1,2}\s*[-,.]\s*\d{1,4}\s*-\s*(20\d{2})/)?.[1];
  const total = new Map();
  for (const { fecha, p } of cand) { const x = total.get(fecha) || { fecha, p: 0, veces: 0 }; x.p = Math.max(x.p, p); x.veces++; total.set(fecha, x); }
  const orden = [...total.values()].map(x => ({ ...x, p: x.p + Math.min(6, (x.veces - 1) * 2) + (nombre.includes(x.fecha) ? 25 : 0) + (anio && x.fecha.startsWith(anio) ? 4 : 0) })).sort((a, b) => b.p - a.p || b.fecha.localeCompare(a.fecha));
  const [a, b] = orden, ver = f => f.split('-').reverse().join('/');
  if (!a || a.p < 20) return nombre[0] ? { fecha: nombre[0], aviso: 'Fecha tomada del nombre del archivo: compruébala', segura: false } : { fecha: '', aviso: 'No se encontró la fecha', segura: false };
  if (a.p < 50) return { fecha: a.fecha, aviso: 'Comprueba la fecha: el documento no indica claramente cuál es la de emisión', segura: false };
  if (b && b.p >= 70 && a.p - b.p < 8) return { fecha: a.fecha, aviso: `Hay dos fechas posibles: ${ver(a.fecha)} y ${ver(b.fecha)}`, segura: true };
  return { fecha: a.fecha, aviso: '', segura: true };
}
