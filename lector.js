// Convierte el texto de un PDF en los datos de una cotización u orden de compra.
import { buscarFecha } from './fechas.js?v=15';
import { leerHospital, conocido, limpiarNombre } from './hospitales.js?v=1';
export const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const claveHospital = s => sinTildes(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\b(?:ESSALUD\s+)?RED\s+(?:ASISTENCIAL|PRESTACIONAL)\b/g, 'ESSALUD')
  .replace(/\bHOSP\b/g, 'HOSPITAL').replace(/\bINST\b/g, 'INSTITUTO')
  .replace(/\b(DE|DEL|LA|EL|NACIONAL|MINSA)\b/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(REBAGLIATI|ALMENARA|SABOGAL)$/, 'ESSALUD $1');
export const EMPRESAS = ['Utilitarios Médicos S.A.C.', 'Sanex Peruana S.A.C.', 'Sáenz'];
const claves = new Map();
export const claveEmpresa = s => { if (!claves.has(s)) claves.set(s, sacarClave(s)); return claves.get(s); };
const sacarClave = s => {
  const t = sinTildes(s || '').toLowerCase().trim();
  if (!t) return '';
  if (/utilitarios|utilmedic|20419385442/.test(t)) return 'utilitarios';
  if (/sanex\s+peruana|20601014654|^sanex$/.test(t)) return 'sanex';
  if (/\bsaenz\b/.test(t)) return 'saenz';
  return t.replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (?:s a c|sac|s a a|saa|s a|sa|e i r l|eirl|s r l|srl|s c r l|scrl)$/, '');
};
// Empresa que vende, para quien usa la página con otras empresas: se lee del propio documento
const FORMA = String.raw`(?:S\.?\s?A\.?\s?C\.?|S\.?\s?A\.?\s?A\.?|E\.?\s?I\.?\s?R\.?\s?L\.?|S\.?\s?C\.?\s?R\.?\s?L\.?|S\.?\s?R\.?\s?L\.?(?:tda\.?)?|S\.?\s?A\.?)(?![\p{L}\d])`;
const RAZON = new RegExp(String.raw`([\p{L}\d&][\p{L}\d&.,'’\- ]{2,70}?)[\s,.\-]+(${FORMA})`, 'iu');
const ROTULO = /^.*?(?:se[ñn]or(?:\(?es\)?)?|raz[oó]n\s+social|proveedor|contratista|empresa)\s*(?:\(es\))?\s*[:.]\s*/iu;
const OTRA_RAZON = /\b(?:banco|bank|scotiabank|interbank|bbva|essalud|hospital|instituto|ministerio|seguros)\b/i;
const bonito = (n, f) => n.trim().replace(/^(?:\d{11}|R\.?U\.?C\.?)[\s:\-]*/i, '').split(/\s+/).map((p, i) => i && /^(?:de|del|la|las|los|el|y|e)$/i.test(p) ? p.toLowerCase() : p.length <= 3 && !/[aeiouáéíóú]/i.test(p) || /[&.]/.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1).toLowerCase()).join(' ')
  + ' ' + (l => ({ SAC: 'S.A.C.', SAA: 'S.A.A.', EIRL: 'E.I.R.L.', SCRL: 'S.C.R.L.', SRL: 'S.R.L.', SRLTDA: 'S.R.L.', SA: 'S.A.' })[l] || l)(f.toUpperCase().replace(/[^A-Z]/g, ''));
export function empresaDelDocumento(lineas, orden) {
  const filas = lineas.map(l => l.join(' ')), con = t => { const m = t.match(RAZON); return m && !OTRA_RAZON.test(sinTildes(m[1])) ? bonito(m[1], m[2]) : ''; };
  // En una orden, "Señores" es quien vende; en una cotización es el cliente
  if (orden) for (const f of filas) if (ROTULO.test(f)) { const e = con(f.replace(ROTULO, '')); if (e) return e; }
  const cliente = orden ? -1 : filas.findIndex(f => /^\W*se[ñn]or(?:es)?\b/iu.test(f));
  for (const [i, f] of filas.entries()) if (cliente < 0 || i < cliente || i > cliente + 3) { const e = con(f.replace(/^\s*(?:raz[oó]n\s+social|empresa|proveedor)\s*[:.]\s*/iu, '')); if (e) return e; }
  return '';
}
export const empresaDe = (texto, archivo = '') => {
  const t = sinTildes(`${texto || ''}\n${archivo || ''}`).toLowerCase();
  // Priorizar siempre el RUC del proveedor (evita confundir una marca como UTILMEDIC/SANEX con la razón social)
  if (/20601014654/.test(t)) return 'Sanex Peruana S.A.C.';
  if (/20419385442/.test(t)) return 'Utilitarios Médicos S.A.C.';
  if (/sanex\s+peruana/.test(t)) return 'Sanex Peruana S.A.C.';
  if (/utilitarios\s+medicos/.test(t)) return 'Utilitarios Médicos S.A.C.';
  if (/\bsaenz\b/.test(sinTildes(archivo || '').toLowerCase()) || /(?:razon social|proveedor|senor\(es\)|senores|empresa)[^\n]{0,60}\bsaenz\b/.test(t)) return 'Sáenz';
  return '';
};
const redondo = n => Math.round(n * 100) / 100;

export async function leerLineas(pdfjs, data) {
  const tarea = pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await tarea.promise, salida = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const texto = await (await doc.getPage(n)).getTextContent(), filas = [];
      for (const it of texto.items) {
        if (!it.str || !it.str.trim()) continue;
        const x = it.transform[4], y = it.transform[5];
        let f = filas.find(f => Math.abs(f.y - y) < 3);
        if (!f) filas.push(f = { y, t: [] });
        f.t.push({ x, s: it.str.trim() });
      }
      filas.sort((a, b) => b.y - a.y);
      for (const f of filas) salida.push(f.t.sort((a, b) => a.x - b.x).map(a => a.s));
    }
    return salida;
  } finally { tarea.destroy(); }
}

function numero(s) {
  const t = s.replace(/^S\/\.?\s*/i, '').trim();
  return /^(\d{1,3}(,\d{3})+|\d+)(\.\d*)?$/.test(t) ? Number(t.replace(/,/g, '')) : null;
}
const esMonto = (s, excel = false) => excel ? numero(s) !== null : /\d\.\d{2,3}$/.test(s.trim());
const expandirLinea = l => l.flatMap(s => /^\s*(?:S\/\.?\s*)?\d[\d,.]*(?:\s+(?:S\/\.?\s*)?\d[\d,.]*)+\s*$/i.test(s) ? s.trim().split(/\s+/) : [s]);
const normCod = s => {
  const t = String(s || '').trim();
  return /^\d{8,12}$/.test(t) ? t.replace(/^0+(?=\d)/, '') : '';
};
const esSeparador = s => /^[_=\-.*#\/\\|~+•·…,:;]+$/.test(s.trim());
const esUM = s => /^(?:UNID(?:AD(?:ES)?)?|UND\.?|UN\.?|PAR(?:ES)?|CAJ(?:A)?|CJ\.?|PZA\.?|KIT|FCO\.?|BLT\.?|SOB\.?|GAL\.?)$/i.test(s.trim());
const esCabeceraTabla = l => {
  const txt = sinTildes(l.join(' ')).trim();
  if (/^(?:material|denominacion|cant\.?|um|codigo|item|descripcion|precio\s+unitario|montototal|total|sub\s*total|marca|modelo|presentacion)\b/i.test(txt)) {
    const hits = (txt.match(/\b(?:material|denominacion|cant|um|marca|modelo|presentacion|precio|unitario|montototal|codigo|descripcion|total)\b/gi) || []).length;
    if (hits >= 2 || /^(?:material|denominacion|cant\.?|um|precio|montototal|sub\s*total|total)\b/i.test(txt)) return true;
  }
  return false;
};
const limpiarDescTokens = (tokens, quitarUMIni = false) => {
  const out = [];
  for (const raw of tokens) {
    const t = raw.trim();
    if (!t || esSeparador(t)) continue;
    if (quitarUMIni && !out.length && esUM(t)) continue;
    out.push(t);
  }
  while (out.length && esUM(out[out.length - 1])) out.pop();
  const s = out.join(' ').replace(/\s+/g, ' ').trim();
  return /[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}/.test(s) ? s : '';
};
const extraerDeFilaPrevia = (lineas, desdeIdx) => {
  for (let k = desdeIdx; k >= Math.max(0, desdeIdx - 2); k--) {
    const fila = lineas[k];
    if (!fila || fila.every(s => !s.trim() || esSeparador(s))) continue;
    if (esCabeceraTabla(fila)) break;
    const exp = expandirLinea(fila);
    const nums = exp.map(numero).filter(v => v !== null);
    if (nums.length >= 2 && exp.some(s => esMonto(s))) break;
    let cod = '';
    const textoTokens = [];
    for (const tok of fila) {
      const c = normCod(tok);
      if (c && !cod) { cod = c; continue; }
      if (!esSeparador(tok)) textoTokens.push(tok);
    }
    const desc = limpiarDescTokens(textoTokens, false);
    if (desc || cod) return { cod, desc };
  }
  return { cod: '', desc: '' };
};

function buscarProductos(lineas, excel = false) {
  const items = [];
  for (let idx = 0; idx < lineas.length; idx++) {
    const l = expandirLinea(lineas[idx]);
    const nums = l.map((s, i) => ({ i, s, v: numero(s) })).filter(n => n.v !== null);
    let total = null, precio = null, cant = null, desc = '', cod = '';
    if (nums.length >= 3) {
      for (let j = nums.length - 1; j >= 2; j--) {
        const tj = nums[j], pj = nums[j - 1];
        if (!tj.v || !pj.v) continue;
        if (!excel && !esMonto(tj.s)) continue;
        const cq = nums.slice(0, j - 1).reverse().find(q => q.v > 0 && Math.abs(q.v * pj.v - tj.v) <= Math.max(excel ? 0.05 : 0.02, q.v * (excel ? 0.001 : 0.00051)));
        if (cq) { total = tj; precio = pj; cant = cq; break; }
      }
      if (cant) {
        const antes = l.slice(0, cant.i);
        for (const s of antes) { const c = normCod(s); if (c) { cod = c; break; } }
        if (excel) {
          desc = antes.filter(s => numero(s) === null && !esSeparador(s) && !esUM(s) && /[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}/.test(s))
            .sort((a, b) => b.length - a.length)[0] || '';
          if (!desc) desc = limpiarDescTokens(l.slice(cant.i + 1, precio.i), true);
        } else {
          // 1) Cotizaciones PDF: descripción antes de cant.i
          const antesTxt = antes.filter((s, i) => !(i === 0 && numero(s) !== null) && !normCod(s));
          desc = limpiarDescTokens(antesTxt, false);
          // 2) SIGA MINSA OCs: descripción entre cant.i y precio.i
          if (!desc) desc = limpiarDescTokens(l.slice(cant.i + 1, precio.i), true);
          // 3) EsSalud SAP OCR: fila actual es [cant, UN, precio, total], material/código están en la fila anterior
          if (!desc && !cod) {
            const prevInfo = extraerDeFilaPrevia(lineas, idx - 1);
            cod = prevInfo.cod;
            desc = prevInfo.desc;
          }
        }
      }
    } else if (!excel && nums.length >= 2 && !/\b(sub\s*total|total|igv|mora)\b/i.test(l.join(' '))) {
      // EsSalud SAP separa Material/Denominación, Cantidad/UM y Precio/MontoTotal en 2 o 3 filas seguidas
      const tj = nums[nums.length - 1], pj = nums[nums.length - 2];
      if (tj.v && pj.v && esMonto(tj.s)) {
        const tol = Math.max(0.02, (tj.v / pj.v) * 0.00051);
        let cantIdx = -1;
        for (let k = idx - 1; k >= Math.max(0, idx - 3) && !cant; k--) {
          const cq = expandirLinea(lineas[k]).map((s, i) => ({ i, s, v: numero(s) })).find(q => q.v !== null && q.v > 0 && Math.abs(q.v * pj.v - tj.v) <= tol);
          if (cq) { total = tj; precio = pj; cant = cq; cantIdx = k; }
        }
        if (cant) {
          const prevInfo = extraerDeFilaPrevia(lineas, cantIdx - 1);
          cod = prevInfo.cod;
          desc = prevInfo.desc;
          if (!desc) {
            const enCant = lineas[cantIdx].filter(s => numero(s) === null && !esSeparador(s) && !esUM(s));
            desc = limpiarDescTokens(enCant, false);
          }
        }
      }
    }
    if (!cant) continue;
    items.push({ n: numero(l[0]) || 0, ...(cod ? { cod } : {}), desc, cant: cant.v, precio: precio.v, total: total.v });
  }
  return items;
}
function buscarTotal(lineas, excel = false, suma = 0) {
  const cands = [];
  const esRotulo = s => /^(?:(?:importe|monto|valor|precio)\s+)?total(?:\s+(?:general|a pagar|neto|orden|incluido\s+igv))?(?:\s*s\/\.?)?\s*:?(?:\s*(?:s\/\.?\s*)?\d[\d,.]*)?$/i.test(s.trim())
    && !/^\s*sub\s*total/i.test(s);
  const esCols = s => /\b(?:material|denominacion|cant|codigo|item|descripcion|unitario|marca|modelo|presentacion)\b/i.test(s);
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!l.some(s => esRotulo(s))) continue;
    let encontro = false;
    for (const s of expandirLinea(l)) {
      const limpio = s.replace(/^.*total[^\d]*/i, '');
      const v = numero(limpio);
      if (v !== null && esMonto(limpio, excel)) { cands.push(v); encontro = true; }
    }
    const txt = sinTildes(l.join(' ')).trim();
    if (!encontro && !esCols(txt) && !/\bsub\s*total\b/i.test(txt)
      && /\btotal(?:\s+(?:general|a pagar|neto|orden|incluido\s+igv))?(?:\s*s\/\.?)?\s*:?$/i.test(txt)) {
      const sig = lineas[i + 1];
      const expSig = sig ? expandirLinea(sig) : [];
      if (expSig.length && expSig.length <= 3 && !/\b(mora|penalidad|sub\s*total|igv)\b/i.test(sinTildes(expSig.join(' ')))) {
        for (const s of expSig) {
          const v = numero(s);
          if (v !== null && esMonto(s, excel)) cands.push(v);
        }
      }
    }
  }
  if (!cands.length) return null;
  if (suma > 0) {
    const exacto = cands.find(v => Math.abs(v - suma) <= Math.max(0.05, suma * 0.001));
    if (exacto !== undefined) return exacto;
  }
  return cands[cands.length - 1];
}
const unirLista = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}` : l[0] || '';

// Un monto queda probado por el propio documento: lo repite, cuadra con su IGV o lo escribe en letras
const CIFRAS = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };
function deLetras(texto) {
  const r = [], pal = sinTildes(texto).toLowerCase().replace(/[^a-z0-9/]+/g, ' ').split(' ');
  let tot = 0, act = 0, hay = false;
  for (let i = 0; i < pal.length; i++) {
    const p = pal[i], v = CIFRAS[p] ?? (/^dieci/.test(p) ? 10 + CIFRAS[p.slice(5)] : /^veinti/.test(p) ? 20 + CIFRAS[p.slice(6)] : NaN);
    if (v) { act += v; hay = true; } else if (hay && p === 'mil') { tot += (act || 1) * 1000; act = 0; } else if (hay && /^millon(es)?$/.test(p)) { tot = (tot + act) * 1e6; act = 0; } else if (hay && p === 'y') continue;
    else { const c = (p === 'con' ? pal[i + 1] || '' : p).match(/^(\d{2})\/100/); if (hay && c) r.push(tot + act + c[1] / 100); tot = act = 0; hay = false; }
  }
  return r;
}
function montoProbado(lineas, v) {
  if (!v) return false;
  const montos = lineas.flat().filter(s => esMonto(s)).map(numero).filter(Boolean), igual = (a, b, t = 0.011) => Math.abs(a - b) <= t;
  return montos.filter(x => igual(x, v)).length >= 3 || montos.some(x => igual(x * 1.18, v, 0.03)) || deLetras(lineas.map(l => l.join(' ')).join(' ')).some(x => igual(x, v));
}
// Entre el número impreso y el del nombre del archivo: en una hoja escaneada, si solo cambia alguna cifra, vale el del nombre
function elegirNumero(numDoc, numArch, texto, imagen) {
  if (!numDoc || !numArch || numDoc === numArch || !imagen) return numDoc || numArch;
  if (new RegExp(`(?<!\\d)0*${numArch}(?!\\d)`).test(texto)) return numArch;
  return numDoc.length === numArch.length && [...numDoc].filter((c, i) => c !== numArch[i]).length <= 2 ? numArch : numDoc;
}

function aRomano(s) {
  if (!/^(?=[IVXL]+$)X{0,3}(?:IX|IV|V?I{0,3})$/i.test(s)) return 0;
  const m = { I: 1, V: 5, X: 10, L: 50 };
  let tot = 0, prev = 0;
  for (const ch of s.toUpperCase().split('').reverse()) {
    const v = m[ch] || 0;
    if (!v) return 0;
    tot += v < prev ? -v : v;
    prev = v;
  }
  return tot;
}

// "hola", "hola act 1", "hola act2", "hola ACT III", "hola act. 5": el número puede ser normal o romano, pero no una fecha (act 15.12)
const MARCA = (palabra, r = '') => new RegExp(String.raw`(^|[\s._(-])${palabra}(?:[\s._#(-]*${r}(?:N[°º.]\s*)?(\d{1,2}|[IVXL]+)(?![\d°º]|[.\-/]\d))?(?=$|[\s._)-])\)?`, 'gi');
const MOD = MARCA('MOD(?:IFICAD[OA])?', String.raw`R?[\s._-]*`), ACT = MARCA('ACT(?:UALIZAD[OA]|UALIZACI[OÓ]N)?');
const sinExt = a => (a || '').normalize('NFC').replace(/\.(?:pdf|xlsx)$/i, '');
const mayorMarca = (a, re, solo) => Math.max(-1, ...[...a.matchAll(re)].map(m => !m[2] ? solo : /^\d+$/.test(m[2]) ? +m[2] : aRomano(m[2])));
export function versionDeArchivo(a) {
  const n = sinExt(a), mod = mayorMarca(n, MOD, 0), act = mayorMarca(n, ACT, 1);
  return mod >= 0 ? 100 + mod + (act > 0 ? act * 0.01 : 0) : Math.max(0, act);
}
// El nombre sin la marca de versión: "hola act 2.pdf" y "hola.pdf" son la misma familia
export const familiaDeArchivo = a => sinTildes(sinExt(a).replace(MOD, '$1').replace(ACT, '$1 \u0001').replace(/\u0001\s+E\s*$/i, '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// De cada documento con varias versiones queda una sola: la del número más alto. Devuelve cada registro con el que vale.
export function versionVigente(lista, tipo) {
  const padre = new Map(lista.map(x => [x, x])), raiz = x => { while (padre.get(x) !== x) x = padre.get(x); return x; };
  const ver = new Map(lista.map(x => [x, versionDeArchivo(x.archivo)])), cajas = new Map();
  const poner = (k, x) => { if (!cajas.has(k)) cajas.set(k, []); cajas.get(k).push(x); };
  for (const x of lista) {
    const fam = x.huella || x.ruta ? familiaDeArchivo(x.archivo) : '';
    if (fam) poner(`nombre|${(x.ruta || '').split('/').slice(0, -1).join('/')}|${fam}`, x);
    if (x.numero) poner(`${tipo}|${claveEmpresa(x.empresa)}|${tipo === 'cot' ? x.anio : (x.fecha || '').slice(0, 4)}|${x.numero}|${claveHospital(x.hospital)}`, x);
  }
  for (const [k, l] of cajas) {
    // Una cotización se reconoce por su número. Las órdenes y los nombres iguales solo se juntan si alguno dice ACT o MOD
    if (!k.startsWith('cot|') && new Set(l.map(x => ver.get(x))).size < 2) continue;
    for (const x of l) padre.set(raiz(x), raiz(l[0]));
  }
  const peso = x => [ver.get(x), x.preferida || 0, x.fechaArchivo || 0, x.alta || 0], mejor = new Map();
  for (const x of lista) {
    const g = raiz(x), a = mejor.get(g); if (!a) { mejor.set(g, x); continue; }
    const p = peso(x), q = peso(a), i = p.findIndex((v, k) => v !== q[k]);
    if (i >= 0 && p[i] > q[i]) mejor.set(g, x);
  }
  return new Map(lista.map(x => [x, mejor.get(raiz(x))]));
}

// --- Clasificador: ¿cotización u orden de compra? ---
// Suma puntos por lo que dice el documento, el nombre del archivo y la carpeta. El contenido claro pesa más que la carpeta.
export function tipoDeCarpeta(ruta = '') {
  for (const c of sinTildes(ruta).toLowerCase().split('/').slice(0, -1).reverse()) {
    if (/^(?:ordenes?\b|oc\b|o\.?c\.?$)/.test(c.trim())) return 'oc';
    if (/^cotizacion/.test(c.trim())) return 'cot';
  }
  return '';
}
export function clasificar(lineas, archivo = '', ruta = '', pista = '') {
  const filas = lineas.map(l => sinTildes(l.join(' '))), txt = filas.join('\n'), inicio = filas.slice(0, 25).join('\n'), nom = sinTildes(archivo);
  const oc = [], cot = [], carpeta = tipoDeCarpeta(ruta);
  const orden = /orden\s+de\s+compra/i.test(txt) && (/guia.{0,20}de\s+internamiento/i.test(txt) || /\bexp\.?\s*siaf\b/i.test(txt) || /\bunidad\s+ejecutora\b/i.test(txt) || /\bcuadro\s+adquisic/i.test(txt) || /\bn\S{0,2}\s*orden\s+de\s+compra\s*:/i.test(txt));
  const cartaInt = /autorizacion\s+de\s+internamiento\s+inmediato/i.test(txt), fuerte = orden || cartaInt;
  if (orden) oc.push([6, 'tiene el formato de una orden de compra']);
  if (cartaInt) oc.push([6, 'es una carta de internamiento inmediato']);
  if (!fuerte && /^\W*(?:n\S{0,3}\s*)?orden\s+de\s+compra\b/im.test(inicio)) oc.push([3, 'su título dice orden de compra']);
  if (!fuerte && /essalud|seguro social de salud/i.test(txt) && /\b45\d{8}\b/.test(txt)) oc.push([3, 'tiene número de orden de EsSalud']);
  const nomOC = /^(?:o\s*\/?\s*c\b|orden\b|45\d{8})/i.test(nom) || /\bO\s*\/?\s*C\.?\s*(?:N\W{0,3})?\d{2,}\b/i.test(nom) || /\borden\s+de\s+compra\b/i.test(nom);
  if (nomOC) oc.push([5, 'el nombre del archivo dice OC']);
  if (/U\.?\s*M\.?\s*Nro/i.test(txt) || /COTIZACION\s*Nro\.?\s*:?\s*\d{1,2}\s*[-,.]\s*\d{1,4}\s*-\s*\d{4}/i.test(txt)) cot.push([fuerte ? 2 : 6, 'tiene número de cotización propio']);
  if (!fuerte && /\bcotizacion|\bproforma\b/i.test(txt)) cot.push([3, 'dice cotización']);
  if (!nomOC && (/\bcot(?:izacion)?\b|\bproforma\b/i.test(nom) || /\(\s*\d{1,2}\s*[,.\-]\s*\d{1,4}\s*\)|\b\d{1,2}\s*,\s*\d{3,4}\b/.test(nom))) cot.push([3, 'el nombre del archivo trae número de cotización']);
  if (carpeta) (carpeta === 'oc' ? oc : cot).push([4, 'está en la carpeta de ' + (carpeta === 'oc' ? 'órdenes' : 'cotizaciones')]);
  if (pista && !carpeta) (pista === 'oc' ? oc : cot).push([4, 'se cargó como ' + (pista === 'oc' ? 'orden' : 'cotización')]);
  const pts = l => l.reduce((s, [n]) => s + n, 0), a = pts(oc), b = pts(cot);
  const otro = !fuerte && !carpeta && !pista && !nomOC && b < 6 && /factura\s+electronica|boleta\s+de\s+venta|nota\s+de\s+credito|guia\s+de\s+remision/i.test(inicio);
  const tipo = otro || Math.max(a, b) < 3 ? '' : a === b ? carpeta || pista : a > b ? 'oc' : 'cot';
  return { tipo, por: (tipo === 'oc' ? oc : tipo ? cot : []).map(([, t]) => t),
    aviso: tipo && carpeta && tipo !== carpeta ? `Está en la carpeta de ${carpeta === 'oc' ? 'órdenes' : 'cotizaciones'}, pero parece ${tipo === 'oc' ? 'una orden de compra' : 'una cotización'}` : '' };
}
// Números de cotización que nombra una orden, en el texto o en el nombre del archivo: "12,033" o "12,033|2025"
export function cotizacionesCitadas(texto, archivo = '') {
  const r = new Set(), pon = m => r.add(m[1].padStart(2, '0') + ',' + m[2].padStart(3, '0') + (m[3] ? '|' + m[3] : ''));
  for (const m of sinTildes(texto || '').matchAll(/\b(?:cotizacion(?:es)?|proforma|U\.?\s?M\.?)\s*(?:N(?:ro)?\s*[°ºo*.]{0,2})?\s*:?\s*(\d{1,2})\s*[-,.]\s*(\d{3,4})(?!\d|[.,]\d)(?:\s*-\s*(20\d{2}))?/gi)) pon(m);
  for (const m of (archivo || '').matchAll(/\(\s*(\d{1,2})\s*[,.\-]\s*(\d{3,4})\s*\)/g)) pon(m);
  return [...r];
}

// Un cliente que no es hospital (municipalidad, clínica, empresa): lo escrito junto o debajo de "Señores" o "Cliente"
function clienteDe(lineas) {
  const filas = lineas.map(l => l.join(' ').replace(/\s+/g, ' ').trim()), i = filas.findIndex(f => /^(?:se[ñn]or(?:\(?es\)?)?|cliente|raz[oó]n\s+social\s+del\s+cliente)\b/iu.test(f));
  if (i < 0) return '';
  const s = filas[i].replace(/^(?:se[ñn]or(?:\(?es\)?)?|cliente|raz[oó]n\s+social\s+del\s+cliente)\s*[:.\-]*\s*/iu, '') || filas[i + 1] || '';
  return /\p{L}{3}/u.test(s) && !/^(?:presente|item|descripci|atenci|ruc|fecha)/i.test(s) ? limpiarNombre(s.replace(/\s*\bR\.?U\.?C\b.*$/i, '')) : '';
}
export function leerCotizacion(lineas, archivo, imagen, excel = false) {
  const texto = lineas.map(l => l.join(' ')).join('\n'), avisos = [];
  const m = texto.match(/(?:U\.?\s*M\.?|COTIZACI[OÓ]N)\s*Nro\.?\s*:?\s*(\d{1,2})\s*[-,.]\s*(\d{1,4})\s*-\s*(\d{4})/i)
    || texto.match(/(?:U\.?\s*M\.?|\bCOT(?:IZACI[OÓ]N)?\.?)\s*(?:N(?:ro)?\.?\s*[°ºo*]?\.?)?\s*:?\s*(\d{1,2})\s*[-,.]\s*(\d{3,4})\s*-\s*(20\d{2})\b/i);
  // El número lleva coma y tres cifras: "12,133 (15.12)" es la 12,133 y no la 15,12, que es su fecha
  const f = archivo.match(/\b(\d{1,2})\s*,\s*(\d{3,4})\b/) || archivo.match(/\(\s*(\d{1,2})\s*[.\-]\s*(\d{3,4})\s*\)/) || archivo.match(/\(\s*(\d{1,2})\s*[,\-]\s*(\d{1,2})\s*\)/);
  const fmtCot = r => r ? r[1].padStart(2, '0') + ',' + r[2].padStart(3, '0') : '';
  const numDoc = fmtCot(m), numArch = fmtCot(f);
  // Otras numeraciones ("Cotización N° 0045-2026", "Proforma 001-125"): se guarda tal como está escrita
  const suelto = m || f ? '' : (texto.match(/\b(?:cotizaci[oó]n|proforma|presupuesto)\s*(?:n(?:ro|[uú]mero)?\s*\.?\s*[°ºo*]?\.?)?\s*[:#]?\s*((?:[A-Z]{1,4}-?)?\d{1,8}(?:\s*-\s*\d{2,6})?)(?![\d/.,])/iu) || archivo.match(/\b(?:cot(?:izaci[oó]n)?|proforma|presupuesto)\W*(?:n(?:ro)?\W*)?((?:[A-Z]{1,4}-?)?\d{1,8}(?:-\d{2,6})?)/iu))?.[1].replace(/\s/g, '') || '';
  const numeroCot = numDoc || numArch || suelto;
  const { fecha, aviso, segura } = buscarFecha(lineas, archivo);
  const anio = m ? m[3] : fecha.slice(0, 4);
  const items = buscarProductos(lineas, excel), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  const sumaCalc = redondo(items.reduce((s, i) => s + i.cant * i.precio, 0)), tol = Math.max(0.05, items.length * 0.01);
  let escrito = buscarTotal(lineas, excel, suma);
  if (escrito === null && lineas.some(l => l.length <= 2 && l.some(s => esMonto(s) && numero(s) !== null && Math.abs(numero(s) - suma) < 0.05))) escrito = suma;
  let total = escrito, avisoTotal = false;
  if (total === null) {
    total = suma;
    if (!items.length) { avisos.push(lineas.length < 4 ? 'El PDF parece escaneado: escribe los datos a mano' : 'No se encontró el total'); avisoTotal = true; }
    else if (!excel && !items.every((it, i) => it.n === i + 1)) { avisos.push('Total calculado sumando productos: puede faltar alguno'); avisoTotal = true; }
  } else if (items.length && (Math.abs(total - suma) > tol || Math.abs(total - sumaCalc) > tol)) {
    const ref = Math.abs(total - suma) > tol ? suma : sumaCalc;
    avisos.push(`MONTO ERRÓNEO. REVISAR — En el documento dice S/ ${total.toFixed(2)}, pero el monto real es S/ ${ref.toFixed(2)}`);
    avisoTotal = true;
  }
  if (aviso) avisos.push(aviso);
  if (!numeroCot) avisos.push('No se encontró el número');
  const hospital = leerHospital(lineas, archivo) || clienteDe(lineas);
  if (!hospital) avisos.push('No se encontró el hospital');
  if (imagen && lineas.length >= 4) {
    const numOk = Boolean(numArch ? !numDoc || numDoc === numArch : numDoc);
    const fechaOk = Boolean(fecha && segura);
    const totalOk = Boolean(total > 0 && escrito !== null && items.length > 0 && Math.abs(suma - escrito) <= tol && Math.abs(sumaCalc - escrito) <= tol) || montoProbado(lineas, total);
    const porComprobar = [];
    if (numeroCot && !numOk) porComprobar.push('número');
    if (!fechaOk && !aviso) porComprobar.push('fecha');
    if (!totalOk && !avisoTotal) porComprobar.push('total');
    if (porComprobar.length) avisos.push(`Leída de una imagen: comprueba ${unirLista(porComprobar)}`);
  }
  return { archivo, fechaSegura: segura, numero: numeroCot, anio, fecha, hospital, empresa: empresaDe(texto, archivo) || empresaDelDocumento(lineas, false), total, items, avisos, version: versionDeArchivo(archivo) };
}

function hospitalDeUnidadEjecutora(lineas) {
  const cands = [];
  const esRuidoLinea = s => /\b(?:siaf|orden\s+de\s+compra|version|modulo|logistica|pagina|nro\.?\s*identificaci|datos\s+del\s+proveedor|condiciones\s+generales|dia\s+mes\s+ano|gia\s+mes\s+ano|bia\s+ies\s+ano|dad)\b/i.test(sinTildes(s));
  const limpiar = s => s
    .replace(/^[^\p{L}\d]+/u, '')
    .replace(/^\d{2,4}\s+/, '')
    .replace(/(\s+\d{1,2}){0,2}\s+20\d{2}\s*$/, '')
    .replace(/\s+(?:(?:d[ií]a|g[ií]a|b[ií]a|biz)\s+(?:mes|ies|es)\s+a[ñn]o|(?:la7|a7|an|promo|annie|ve))\b.*$/i, '')
    .replace(/\s+[0-3]?\d\s*$/, '')
    .replace(/(?:,?\s+(?:[A-Za-z]|Lo|El|La|De|Del|En|Al))+$/i, (m, off, str) => {
      const pre = str.slice(0, off).trim();
      if (/^\s*(?:de|del)$/i.test(m) && /(?:hospital|instituto|red|emergencias|ministerio|salud)$/i.test(pre)) return m;
      return /\b(?:hospital|instituto|red|salud|hoz|bartolome|unanue|trujillo|bagua|peru|lima|perinatal|goyeneche|salvador|pediatricas)\b/i.test(pre) ? '' : m;
    })
    .replace(/\.{2,}\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const filas = lineas.map(l => l.join(' ').trim());
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    let m = f.match(/(?:UNIDAD\s+)?EJECUTORA\s*[:“”"']*\s*(?:\d+\s+)?(.{4,110})/i);
    let idx = i;
    if (!m && /\bUNIDAD\b/i.test(f) && filas[i + 1]) {
      const m2 = filas[i + 1].match(/^EJECUTORA\s*[:“”"']*\s*(?:\d+\s+)?(.{4,110})/i);
      if (m2) { m = m2; idx = i + 1; }
    }
    if (m) {
      let nom = limpiar(m[1]);
      const truncado = /(?:(?:\b(?:REGION|HOSPITAL|INSTITUTO|SAN|SANTA|DE|DEL|LA|EL|LOS|LAS|Y))|-)\s*$/i.test(nom) || nom.length <= 14;
      const sig = (filas[idx + 1] || '').trim();
      if (sig && sig.length >= 5 && sig.length <= 40 && truncado
        && !/^(?:nro|identificaci|datos|se[ñn]or|direcci|ruc|moneda|concepto)/i.test(sig)
        && !esRuidoLinea(sig)) {
        nom = limpiar(`${nom} ${sig}`);
      } else if (truncado && idx > 0) {
        const prev = (filas[idx - 1] || '').trim();
        if (prev && prev.length >= 6 && prev.length <= 85 && !esRuidoLinea(prev)
          && /(?:hospital|hosp\.?|instituto|red|salud|diris|diresa|emergencias|lima|arequipa|trujillo|callao|huacho|villa|salvador)/i.test(sinTildes(prev))) {
          nom = limpiar(`${nom} ${prev}`);
        }
      }
      if (nom.split(/\s+/).length >= 2 && nom.length >= 8) cands.push(nom);
    }
    const fac = f.match(/Fac?turar\s+a\s+nombre\s+de\s*:?\s*[.\s]*([A-ZÁÉÍÓÚÑ][^.\n]{6,110})/i);
    if (fac) {
      const nom = limpiar(fac[1]);
      if (/(?:hospital|instituto|red |diris|diresa|geresa|clinica|sanidad)/i.test(sinTildes(nom)) && !/seguro social de salud/i.test(sinTildes(nom))) {
        if (nom.split(/\s+/).length >= 2 && nom.length >= 8) cands.push(nom);
      }
    }
  }
  return cands.sort((a, b) => b.length - a.length)[0] || '';
}

// En una hoja escaneada puede faltar la cantidad o el precio: con dos de los tres datos sale el otro. Solo vale si cuadra con el total del documento
function productosIncompletos(lineas, total) {
  const items = [], num = s => Number(s.replace(/,/g, '').replace(/\.$/, ''));
  for (const l of lineas) {
    const cod = l.findIndex(s => /^\d{11,13}$/.test(s)), um = l.findIndex(s => /^(?:UNIDAD|UND?|PAR|KIT|CAJA|FRASCO|ROLLO)$/i.test(s)), fin = l.length - 1;
    if (cod < 0 || um < 0 || um < cod || !/^\d[\d,]*\.\d{2}$/.test(l[fin])) continue;
    let monto = numero(l[fin]); const pos = l.findIndex((s, i) => i > um && i < fin && /^\d+\.\d{4,6}$/.test(s)), precio = pos > 0 ? num(l[pos]) : 0;
    const escrita = l.slice(cod + 1, um).filter(s => /^\d{1,3}(?:[,.]\d{3})*\.?$|^\d+\.?$/.test(s)).map(s => Number(s.replace(/[,.]/g, '')))[0] || 0;
    const desc = l.slice(um + 1, pos > 0 ? pos : fin).join(' ').replace(/\s+\d{5,}$/, '').trim(), sacada = precio ? Math.round(monto / precio) : 0;
    // Un dígito mal leído en la fila: si cantidad por precio da justo el total del documento, vale el total
    if (escrita && precio && Math.abs(escrita * precio - total) <= 0.02) monto = total;
    const cant = monto === total && escrita && Math.abs(escrita * precio - total) <= 0.02 ? escrita : sacada && Math.abs(sacada * precio - monto) <= 0.02 ? sacada : escrita;
    if (!cant || !/[a-z]{4}/i.test(desc)) continue;
    items.push({ n: items.length + 1, cod: l[cod], desc, cant, precio: Math.round(monto / cant * 1e6) / 1e6, total: monto });
  }
  return items.length && Math.abs(items.reduce((t, i) => t + i.total, 0) - total) < 0.02 ? items : [];
}

export function leerOrden(lineas, archivo, imagen, excel = false) {
  const texto = sinTildes(lineas.map(l => l.join(' ')).join('\n')), avisos = [];
  const cab = texto.split('\n').slice(0, 12).join('\n');
  const essalud = texto.match(/essalud|seguro social de salud/i);
  const red = essalud && texto.match(/\bRED (?:ASISTENCIAL|PRESTACIONAL) [A-Z ]{3,40}?(?=\s*(?:-|\n|$))/i);
  const normNum = s => (s || '').replace(/^0+(?=\d)/, '');
  const mDoc = (essalud && texto.match(/\b(45\d{8})\b/))
    || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,60}(\d[\d\-]{2,})/i)
    || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,50}\n[^\d\n]{0,30}\bN(?:RO\.?|[^\s\dA-Za-z]{0,2})\s*[:.]?\s*(\d[\d\-]{2,})/i)
    || cab.match(/(?:DE\s+INTERNAMIENTO|MODULO\s+DE\s+LOGISTICA)[^\d\n]{0,40}(?:N\S{0,3}\s*)?(0{2,}\d{2,6})\b/i)
    || cab.split('\n').filter(l => !/\b(?:SIAF|IDENTIFICACI|RUC|CUADRO)\b/i.test(l)).join('\n').match(/\bN\s*[°ºo*"'ª?]\s*(0{2,}\d{2,6})\b/i);
  const mArch = archivo.match(/(?:\bO\s*\/?\s*C\b|COMPRA)[^\d]{0,8}(\d+)/i) || archivo.match(/(\d{3,})/);
  const numDoc = normNum(mDoc?.[1]), numArch = normNum(mArch?.[1]), num = !numDoc || /(?:\bO\s*\/?\s*C\b|COMPRA)/i.test(archivo) || numArch.length > 3 ? elegirNumero(numDoc, numArch, texto, imagen) : numDoc;
  const expM = texto.match(/\bEXP(?:EDIENTE)?(?:\s+SGD)?(?!\s*\.?\s*SIAF)(?:[\s.:/\-]*N[°ºo*"”'ª?]?[\s.:/\-]*)?[\s.:/\-]*(\d{8,18}|\d{4,6}-\d{2})\b/i);
  const expediente = expM ? expM[1] : '';
  const ue = hospitalDeUnidadEjecutora(lineas);
  const items = buscarProductos(lineas, excel), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  const sumaCalc = redondo(items.reduce((s, i) => s + i.cant * i.precio, 0)), tol = Math.max(0.05, items.length * 0.01);
  let escrito = buscarTotal(lineas, excel, suma);
  if (escrito === null) {
    const mNarr = texto.match(/(?:el\s+monto|importe\s+total|valor\s+total|precio\s+total)\s+(?:de\s+)?S\/\.?\s*(\d{1,3}(?:,\d{3})*\.\d{2})\b/i);
    if (mNarr) escrito = numero(mNarr[1]);
  }
  if (escrito === null && imagen) {
    // En hojas torcidas el rótulo TOTAL queda en otra fila: vale el mayor monto que se repite 3 veces (no un precio unitario menor a suma)
    const montos = lineas.flat().filter(s => esMonto(s)).map(numero).filter(Boolean);
    escrito = montos.filter(v => (!items.length || suma <= 0 || v >= suma - tol) && montos.filter(x => x === v).length >= 3).sort((a, b) => b - a)[0] ?? null;
  }
  // Si lo leído en TOTAL no se sostiene pero la suma de productos sí, vale la suma
  if (imagen && escrito !== null && !montoProbado(lineas, escrito) && suma > 0 && montoProbado(lineas, suma)) escrito = suma;
  const total = escrito === null ? suma : escrito, probado = montoProbado(lineas, total), { fecha, aviso, segura } = buscarFecha(lineas, archivo);
  const hospital = leerHospital(lineas, archivo, { orden: true, ejecutora: essalud && red ? red[0] : ue, imagen });
  if (imagen && !items.length && total) items.push(...productosIncompletos(lineas, total));
  if (lineas.length < 4) avisos.push('El PDF está escaneado: escribe los datos a mano');
  else {
    let avisoTotal = false;
    if (!total) { avisos.push('No se encontró el total'); avisoTotal = true; }
    else if (escrito === null) {
      if (!probado && (imagen || lineas.flat().filter(s => numero(s) === total).length < 3)) {
        avisos.push('Comprueba el total: no se encontró el total escrito');
        avisoTotal = true;
      }
    } else if (!probado && items.length && (Math.abs(suma - total) > tol || Math.abs(sumaCalc - total) > tol) && (imagen || lineas.flat().filter(s => numero(s) === total).length < 3)) {
      const ref = Math.abs(suma - total) > tol ? suma : sumaCalc;
      avisos.push(`Comprueba el total: los productos suman S/ ${ref.toFixed(2)} y el documento dice S/ ${total.toFixed(2)}`);
      avisoTotal = true;
    }
    if (aviso) avisos.push(aviso);
    if (!hospital) avisos.push('No se encontró el hospital');
    if (imagen) {
      const numOk = Boolean(num && (num === numArch || /^45\d{8}$/.test(num) || /^0{2,}/.test(mDoc?.[1] || '')));
      const fechaOk = Boolean(fecha && segura);
      const totalOk = Boolean(total > 0 && escrito !== null && items.length > 0 && Math.abs(suma - escrito) <= tol && Math.abs(sumaCalc - escrito) <= tol) || probado;
      const porComprobar = [];
      if (!numOk) porComprobar.push('número');
      if (!fechaOk && !aviso) porComprobar.push('fecha');
      if (!totalOk && !avisoTotal) porComprobar.push('total');
      if (porComprobar.length) avisos.push(`Leída de una imagen: comprueba ${unirLista(porComprobar)}`);
    }
  }
  return { archivo, fechaSegura: segura, numero: num, ...(expediente ? { expediente } : {}), fecha, hospital, empresa: empresaDe(texto, archivo) || empresaDelDocumento(lineas, true), total, items, citas: cotizacionesCitadas(texto, archivo), avisos };
}

const PROD_STOP = new Set([
  'PARA', 'CON', 'SIN', 'UNA', 'UNO', 'POR', 'DEL', 'LAS', 'LOS', 'QUE', 'TIPO', 'USO',
  'UNIDAD', 'UNIDADES', 'UNID', 'UND', 'CAJA', 'CAJAS', 'CAJ', 'DESCARTABLE', 'DESCARTABLES',
  'MEDICO', 'MEDICA', 'MEDICOS', 'MEDICAS', 'POLVO', 'TALLA', 'CM', 'MM', 'ML', 'CC'
]);
const singular = w => (w.length > 4 && /[^S]S$/.test(w) && !/SIS$/.test(w)) ? w.slice(0, -1) : w;
function infoProd(desc) {
  // En hojas escaneadas la S sale como $ y la talla queda pegada a la X del empaque: "TALLA $ X 100", "TALLA MX 100"
  const raw = sinTildes(desc || '').toUpperCase().replace(/(\bTALLA\s*[:.]?\s*)\$(?![\w])/, '$1S').replace(/(\bTALLA\s*[:.]?\s*[SML])X(?=\s*\d{2,})/, '$1 X');
  const talla = raw.match(/\bTALLA\s*[:.]?\s*(XXL|XL|XS|S|M|L)\b/)?.[1] || '';
  const numM = raw.match(/\bN[°ºO*]?\s*(\d+(?:\s*1\/2|\.5)?)\b/);
  const numTalla = numM ? numM[1].replace(/\s*1\/2/, '.5').replace(/\s+/g, '') : '';
  const volM = raw.match(/\b(\d+(?:\.\d+)?)\s*(?:ML|CC)\b/);
  const vol = volM ? String(Number(volM[1])) : '';
  const dimM = raw.match(/\b(\d{2,3})\s*(?:CM|MM)?\s*X\s*(\d{2,3})\s*(?:CM|MM)?\b/);
  const dim = dimM ? `${dimM[1]}X${dimM[2]}` : '';
  const nitrilo = /\bNITRILO\b/.test(raw);
  const quirurgico = /\bQUIRURGIC[OA]S?\b/.test(raw);
  const examen = /\bEXAMEN\b/.test(raw);
  const insulina = /\bINSULINA\b/.test(raw);
  const edad = /\bPEDIATRIC[OA]S?\b/.test(raw) ? 'ped' : /\bNEONATAL(?:ES)?\b/.test(raw) ? 'neo' : /\bADULT[OA]S?\b/.test(raw) ? 'adu' : '';
  const pal = new Set(
    raw.replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/)
      .filter(w => w.length > 3 && /^[A-Z]+$/.test(w))
      .map(singular)
      .filter(w => !PROD_STOP.has(w))
  );
  return { pal, talla, numTalla, vol, dim, nitrilo, quirurgico, examen, insulina, edad };
}

const cercaTotal = (a, b) => Math.abs(a - b) < 0.05;
const cercaPrecio = (a, b) => Math.abs(a - b) <= 0.005;

function emparejarItem(o, i) {
  const oCod = normCod(o.cod), cCod = normCod(i.cod);
  if (oCod && cCod && oCod.length === cCod.length && oCod !== cCod) return { fuerza: -1, motivo: '', codIgual: false };
  const po = infoProd(o.desc), pi = infoProd(i.desc);
  if (po.talla && pi.talla && po.talla !== pi.talla) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.numTalla && pi.numTalla && po.numTalla !== pi.numTalla) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.vol && pi.vol && po.vol !== pi.vol) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.dim && pi.dim && po.dim !== pi.dim) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.pal.size && pi.pal.size && po.nitrilo !== pi.nitrilo) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.pal.size && pi.pal.size && ((po.quirurgico && pi.examen) || (po.examen && pi.quirurgico))) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.pal.size && pi.pal.size && po.insulina !== pi.insulina) return { fuerza: -1, motivo: '', codIgual: false };
  if (po.edad && pi.edad && po.edad !== pi.edad) return { fuerza: -1, motivo: '', codIgual: false };

  const codIgual = Boolean(oCod && cCod && oCod === cCod);
  const cantExacta = Boolean(o.cant > 0 && i.cant > 0 && o.cant === i.cant);
  const cantParcial = Boolean(o.cant > 0 && i.cant > 0 && o.cant <= i.cant);
  const precioIgual = Boolean(o.precio > 0 && i.precio > 0 && cercaPrecio(i.precio, o.precio));
  const comunes = [...po.pal].filter(x => pi.pal.has(x)).length;
  const minPal = Math.min(po.pal.size, pi.pal.size);
  const prodMatch = po.pal.size > 0 && pi.pal.size > 0 && comunes >= Math.min(2, minPal);
  const descIncompatible = !codIgual && po.pal.size > 0 && pi.pal.size > 0 && comunes === 0;
  if (descIncompatible) return { fuerza: -1, motivo: '', codIgual: false };

  if (codIgual && cantExacta) return { fuerza: 4, motivo: 'código y cantidad exactos', codIgual: true };
  if (prodMatch && cantExacta) return { fuerza: 4, motivo: 'producto y cantidad exactos', codIgual };
  if (codIgual && cantParcial) return { fuerza: 3, motivo: 'código de producto igual', codIgual: true };
  if (prodMatch && cantParcial) return { fuerza: 3, motivo: 'producto igual', codIgual };
  if (precioIgual && cantParcial) return { fuerza: 3, motivo: 'precio y cantidad compatibles', codIgual };
  if (cantExacta && o.cant >= 10 && (!po.pal.size || !pi.pal.size)) return { fuerza: 3, motivo: 'cantidad exacta', codIgual };
  return { fuerza: 0, motivo: '', codIgual };
}

// Producto por producto: lo cotizado frente a lo comprado en una o varias órdenes. Devuelve [{ i, compras: [item de la orden] }] y lo que no estaba cotizado
export function compararProductos(cot, ordenes) {
  const filas = (cot.items || []).map(i => ({ i, compras: [] })), items = ordenes.flatMap(o => o.items || []), listo = new Set();
  const van = f => f.compras.reduce((s, x) => s + x.cant, 0), dar = (f, it) => { f.compras.push(it); listo.add(it); };
  const cand = items.flatMap(it => filas.map(f => ({ it, f, r: emparejarItem(it, f.i), p: cercaPrecio(f.i.precio, it.precio), c: f.i.cant === it.cant, d: comunes(it.desc, f.i.desc) })));
  // Primero lo más seguro. Una fila no recibe más de lo cotizado mientras haya otra explicación
  const pasar = (vale, orden) => { for (const x of cand.filter(vale).sort(orden)) if (!listo.has(x.it) && van(x.f) + x.it.cant <= x.f.i.cant) dar(x.f, x.it); };
  pasar(x => x.r.fuerza >= 3, (a, b) => b.r.fuerza + b.p * 2 + b.d / 10 - (a.r.fuerza + a.p * 2 + a.d / 10));
  pasar(x => x.p && x.c, (a, b) => b.d - a.d);
  // Compraron más cantidad, o es el único producto que queda en ambos lados
  for (const it of items) if (!listo.has(it)) {
    const libres = cand.filter(x => x.it === it && !x.f.compras.length && x.r.fuerza >= 0).sort((a, b) => b.p - a.p || b.d - a.d), x = libres[0];
    if (x && (x.p || x.d > 1 || items.length === 1 && filas.length === 1)) dar(x.f, it);
  }
  return { filas, sueltos: items.filter(it => !listo.has(it)) };
}
const comunes = (a, b) => { const p = infoProd(a).pal, q = infoProd(b).pal; return [...p].filter(x => q.has(x)).length; };

// Las compras de Minsa Móvil (ambulancias) salen a nombre del Ministerio de Salud: se aceptan si producto, cantidad y precio son iguales
const compraMinsa = (o, c) => o.hospital === 'Ministerio de Salud' && c.hospital === 'Minsa Móvil' && o.items?.length > 0
  && o.items.every(i => c.items?.some(j => i.cant === j.cant && cercaPrecio(i.precio, j.precio) && emparejarItem(i, j).fuerza >= 3));

// Propone la cotización que más se parece a una orden; si la coincidencia es clara, app.js la enlaza sola.
export function sugerir(orden, cotizaciones) {
  const stop = new Set([
    'HOSPITAL', 'HOSP', 'RED', 'ASISTENCIAL', 'PRESTACIONAL', 'REGIONAL', 'APOYO', 'INST', 'INSTITUTO',
    'ESSALUD', 'SALUD', 'DOCENTE', 'MADRE', 'NINO', 'CLINICA', 'SANIDAD', 'GERESA', 'DIRESA', 'DIRIS',
    'SAN', 'SANTA', 'GENERAL', 'CENTRAL', 'SUB', 'MATERNO', 'INFANTIL', 'EMERGENCIA', 'EMERGENCIAS'
  ]);
  const tipoEnt = s => {
    const t = sinTildes(s || '').toUpperCase();
    if (/\b(ESSALUD|RED\s+(?:ASISTENCIAL|PRESTACIONAL)|REBAGLIATI|ALMENARA|SABOGAL)\b/.test(t)) return 'essalud';
    if (/\b(GERESA|DIRESA|DIRIS)\b/.test(t)) return 'diris';
    if (/\b(HOSP(?:ITAL)?|INSTITUTO|CLINICA|SANIDAD)\b/.test(t)) return 'hosp';
    return '';
  };
  const pal = s => new Set(claveHospital(s).split(' ').filter(p => p.length > 2 && !stop.has(p)));
  const conocidoO = conocido(orden.hospital), po = pal(orden.hospital), tipoO = tipoEnt(orden.hospital);
  const empO = claveEmpresa(orden.empresa);
  const mismasEmp = empO ? cotizaciones.filter(c => !claveEmpresa(c.empresa) || claveEmpresa(c.empresa) === empO) : cotizaciones;
  const totalUnico = orden.total ? mismasEmp.filter(c => cercaTotal(orden.total, c.total)).length === 1 : false;
  const oItems = orden.items || [];
  const citas = new Set([...(orden.citas || []), ...cotizacionesCitadas('', orden.archivo)]);

  return cotizaciones.map(c => {
    const empC = claveEmpresa(c.empresa);
    if (empO && empC && empO !== empC) return { c, p: -99, por: ['empresa distinta'], itemsCubiertos: [], montoCubierto: 0, precios: 0 };
    let p = 0; const por = [];
    const tipoC = tipoEnt(c.hospital), distintaEnt = Boolean(tipoO && tipoC && tipoO !== tipoC);
    // Dos instituciones conocidas con nombre distinto no son "parecidas": San José no es José Casimiro Ulloa
    const otroHosp = conocidoO && conocido(c.hospital) && claveHospital(orden.hospital) !== claveHospital(c.hospital) && !compraMinsa(orden, c);
    const pc = pal(c.hospital), comunes = distintaEnt || otroHosp ? 0 : [...po].filter(x => pc.has(x)).length;
    const mismoHosp = Boolean(orden.hospital) && claveHospital(orden.hospital) === claveHospital(c.hospital) || compraMinsa(orden, c) || !distintaEnt && comunes > 0 && comunes >= Math.min(po.size, pc.size);
    if (mismoHosp) { p += 3; por.push('mismo hospital'); }
    else if (comunes) { p += 2; por.push('hospital parecido'); }
    else if (distintaEnt || (po.size && pc.size)) p -= 3;

    const cItems = c.items || [];
    const itemsCubiertos = [];
    let mejorFuerza = 0, mejorMotivo = '', tuvoCod = false, incompatibles = 0, precios = 0;
    for (let oi = 0; oi < oItems.length; oi++) {
      let best = { fuerza: 0, motivo: '', codIgual: false };
      let todosIncomp = cItems.length > 0, precio = false;
      for (const ci of cItems) {
        const res = emparejarItem(oItems[oi], ci);
        if (res.fuerza >= 0) todosIncomp = false;
        if (res.fuerza > best.fuerza) best = res;
        if (res.fuerza > 0 && oItems[oi].precio > 0 && cercaPrecio(ci.precio, oItems[oi].precio)) precio = true;
      }
      if (best.fuerza > 0) {
        itemsCubiertos.push(oi);
        if (precio) precios++;
        if (best.fuerza > mejorFuerza) { mejorFuerza = best.fuerza; mejorMotivo = best.motivo; }
        if (best.codIgual) tuvoCod = true;
      } else if (todosIncomp) {
        incompatibles++;
      }
    }
    const montoCubierto = redondo(itemsCubiertos.reduce((s, oi) => s + (oItems[oi]?.total || 0), 0));
    const todoIncompatible = oItems.length > 0 && itemsCubiertos.length === 0 && incompatibles === oItems.length;

    const mismoTotal = Boolean(orden.total && cercaTotal(orden.total, c.total));
    const itemIgualTotal = Boolean(orden.total && !todoIncompatible && cItems.some(i => cercaTotal(i.total, orden.total)));

    if (mismoTotal && !todoIncompatible) {
      p += 4; por.push('mismo monto');
      if (totalUnico) p += 1;
      if (mejorFuerza >= 3 && !distintaEnt) { p += 1; por.push(mejorMotivo); }
    } else if (mejorFuerza > 0 && !distintaEnt) {
      if (mismoHosp) {
        p += mejorFuerza; por.push(mejorMotivo);
        if (oItems.length > 1 && itemsCubiertos.length === oItems.length) p += 1;
      } else if (comunes > 0) {
        p += tuvoCod ? mejorFuerza : Math.min(2, mejorFuerza);
        por.push(mejorMotivo);
      } else {
        p += 1; por.push(mejorMotivo);
      }
    } else if (itemIgualTotal && !distintaEnt) {
      p += mismoHosp ? 3 : 2; por.push('monto igual al de un producto');
    } else if (mismoTotal && todoIncompatible) {
      p += 1; por.push('mismo monto (producto distinto)');
    }

    // La orden nombra el número de la cotización: es la prueba más clara, salvo que el hospital o el producto digan lo contrario
    if (c.numero && (citas.has(c.numero) || citas.has(`${c.numero}|${c.anio}`)) && !todoIncompatible && (comunes > 0 || (!distintaEnt && !(po.size && pc.size)))) { p += 6; por.unshift('la orden nombra esta cotización'); }
    if (orden.fecha && c.fecha) {
      const dias = (Date.parse(orden.fecha) - Date.parse(c.fecha)) / 864e5;
      if (dias >= 0 && dias <= 180) p += 1;
      else if (dias < 0) p -= 2;
    }
    return { c, p, por, itemsCubiertos, montoCubierto, precios };
  }).sort((a, b) => b.p - a.p || b.montoCubierto - a.montoCubierto || (b.c.fecha || '').localeCompare(a.c.fecha || ''));
}

// Lo que se muestra como "Sugerida": mismo hospital y cotización anterior a la orden. Si no hay una así, no se propone nada
export const sugerencia = (orden, cotizaciones) => sugerir(orden, cotizaciones).find(s => s.p >= 5 && s.por.includes('mismo hospital') && !(orden.fecha && s.c.fecha && s.c.fecha > orden.fecha)) || null;

// Relaciona un conjunto de órdenes con cotizaciones vigentes:
// 1) Coincidencia directa unívoca (p >= 6) o consolidación multi-cotización con ítems disjuntos.
// 2) Propagación por lote/expediente hermano para OCs cuyo OCR omitió la línea del producto.
export function relacionarOrdenes(ordenes, vigentes, yaVinculada, resolverCot) {
  const vigPorId = new Map(vigentes.map(c => [c.id, c]));
  const resCot = resolverCot || (id => vigPorId.get(id));
  const esVinculada = yaVinculada || (o => Boolean(o.desvinculada || o.cotId || (o.cots && o.cots.length)));
  const asignaciones = new Map();

  // Cuánto de cada cotización ya está cubierto por órdenes unidas
  const usado = new Map(), usar = (id, monto) => usado.set(id, (usado.get(id) || 0) + (monto || 0));
  for (const o of ordenes) {
    if (o.cots?.length) for (const x of o.cots) { const c = resCot(x.cotId); if (c) usar(c.id, x.monto); }
    else if (o.cotId) { const c = resCot(o.cotId); if (c) usar(c.id, o.total); }
  }
  // Varias cotizaciones con el mismo puntaje: decide el precio unitario y, si no basta, cuál tiene monto libre. Si sigue la duda, elige la persona
  const desempatar = (o, lista) => {
    let g = lista.filter(x => x.p === lista[0].p && (!o.items?.length || x.itemsCubiertos.length === o.items.length));
    const m = Math.max(0, ...g.map(x => x.precios));
    if (m > 0) g = g.filter(x => x.precios === m);
    if (g.length > 1 && o.total) g = g.filter(x => (usado.get(x.c.id) || 0) + o.total <= x.c.total * 1.005 + 0.05);
    return g.length === 1 ? g[0] : null;
  };

  // Pasada 1: coincidencia directa o consolidación por ítems disjuntos
  for (const o of ordenes) {
    if (esVinculada(o)) continue;
    const lista = sugerir(o, vigentes), s = lista[0], s2 = lista[1];
    if (s && s.p >= 6 && (!s2 || s2.p < s.p)) {
      asignaciones.set(o, { orden: o, cotId: s.c.id, por: s.por }); usar(s.c.id, o.total);
      continue;
    }
    const fuertes = lista.filter(x => x.p >= 6 && x.itemsCubiertos.length > 0);
    const oItems = o.items || [];
    if (oItems.length >= 2 && fuertes.length >= 2) {
      const porCot = new Map();
      let valido = true;
      for (let oi = 0; oi < oItems.length; oi++) {
        const cands = fuertes.filter(x => x.itemsCubiertos.includes(oi)).sort((a, b) => b.p - a.p);
        if (!cands.length) continue;
        if (cands.length >= 2 && cands[0].p === cands[1].p) { valido = false; break; }
        const cid = cands[0].c.id;
        porCot.set(cid, redondo((porCot.get(cid) || 0) + (oItems[oi].total || 0)));
      }
      if (valido && porCot.size >= 2) {
        const cots = [...porCot.entries()]
          .map(([cotId, monto]) => ({ cotId, monto }))
          .sort((a, b) => b.monto - a.monto);
        asignaciones.set(o, { orden: o, cotId: cots[0].cotId, cots, por: ['sus productos vienen de varias cotizaciones'] });
        for (const x of cots) usar(x.cotId, x.monto);
      }
    }
  }
  // Los empates se resuelven al final, cuando ya se sabe qué cotizaciones están cubiertas
  for (const o of ordenes) {
    if (esVinculada(o) || asignaciones.has(o)) continue;
    const lista = sugerir(o, vigentes), g = lista[0]?.p >= 6 ? desempatar(o, lista) : null;
    if (g) { asignaciones.set(o, { orden: o, cotId: g.c.id, por: [...g.por, 'mejor precio o monto disponible'] }); usar(g.c.id, o.total); }
  }

  // Pasada 2: propagación por lote/expediente hermano si OCR no leyó descripción ni código
  const cotVigenteDe = o => {
    const asig = asignaciones.get(o);
    if (asig) return asig.cots?.length ? null : vigPorId.get(asig.cotId) || null;
    if (o.cots?.length || !o.cotId) return null;
    return resCot(o.cotId) || null;
  };
  const sinInfoProd = o => (o.items || []).length > 0 && o.items.every(it => !normCod(it.cod) && !infoProd(it.desc).pal.size);

  for (const o of ordenes) {
    if (esVinculada(o) || asignaciones.has(o) || !sinInfoProd(o)) continue;
    const hClave = claveHospital(o.hospital);
    if (!hClave) continue;
    const preciosO = o.items.map(it => it.precio).filter(v => v > 0);
    if (!preciosO.length) continue;
    const hermanas = ordenes.filter(h => {
      if (h === o) return false;
      const c = cotVigenteDe(h);
      if (!c) return false;
      if (claveHospital(h.hospital) !== hClave) return false;
      const empO = claveEmpresa(o.empresa), empH = claveEmpresa(h.empresa), empC = claveEmpresa(c.empresa);
      if ((empO && empH && empO !== empH) || (empO && empC && empO !== empC)) return false;
      const mismoExp = Boolean(o.expediente && h.expediente && o.expediente === h.expediente);
      const mismaFecha = Boolean(o.fecha && h.fecha && o.fecha === h.fecha);
      if (!mismoExp && !mismaFecha) return false;
      const hItems = h.items || [];
      return preciosO.every(pr => hItems.some(hi => cercaPrecio(hi.precio, pr)));
    });
    if (!hermanas.length) continue;
    const cotsUnicas = [...new Set(hermanas.map(h => cotVigenteDe(h)?.id).filter(Boolean))];
    if (cotsUnicas.length !== 1) continue;
    const c = vigPorId.get(cotsUnicas[0]);
    if (!c) continue;
    if (o.fecha && c.fecha && Date.parse(o.fecha) < Date.parse(c.fecha)) continue;
    // Verifica que la suma de cantidades del lote no exceda la cantidad cotizada
    const cantLote = [...hermanas, o].reduce((s, ord) => s + (ord.items || [])
      .filter(it => preciosO.some(pr => cercaPrecio(it.precio, pr)))
      .reduce((acc, it) => acc + (it.cant || 0), 0), 0);
    const maxCotCant = Math.max(0, ...(c.items || []).map(it => it.cant || 0));
    if (maxCotCant > 0 && cantLote > maxCotCant) continue;
    asignaciones.set(o, { orden: o, cotId: c.id, por: ['mismo lote/expediente'] });
  }

  return [...asignaciones.values()];
}
