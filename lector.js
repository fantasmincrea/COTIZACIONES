// Convierte el texto de un PDF en los datos de una cotización u orden de compra.
import { buscarFecha } from './fechas.js?v=14';
export const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const claveHospital = s => sinTildes(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\b(?:ESSALUD\s+)?RED\s+(?:ASISTENCIAL|PRESTACIONAL)\b/g, 'ESSALUD')
  .replace(/\bHOSP\b/g, 'HOSPITAL').replace(/\bINST\b/g, 'INSTITUTO')
  .replace(/\b(DE|DEL|LA|EL|NACIONAL|MINSA)\b/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(REBAGLIATI|ALMENARA|SABOGAL)$/, 'ESSALUD $1');
export const EMPRESAS = ['Utilitarios Médicos S.A.C.', 'Sanex Peruana S.A.C.', 'Sáenz'];
export const claveEmpresa = s => {
  const t = sinTildes(s || '').toLowerCase().trim();
  if (!t) return '';
  if (/utilitarios|utilmedic|20419385442/.test(t)) return 'utilitarios';
  if (/sanex\s+peruana|20601014654|^sanex$/.test(t)) return 'sanex';
  if (/\bsaenz\b/.test(t)) return 'saenz';
  return t.replace(/[^a-z0-9]+/g, ' ').trim();
};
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
const nombrePropio = s => s.toLowerCase().replace(/(^|[\s.(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|Y)\b/g, m => m.toLowerCase());

function hospitalDeTexto(lineas) {
  const i = lineas.findIndex(l => /^se[ñn]or(es)?\b/i.test(l[0]));
  if (i >= 0) {
    const mismo = l => l && /hospital|red |instituto|centro|clinica|direcci|essalud|sanidad/i.test(sinTildes(l.join(' ')));
    if (mismo(lineas[i + 1])) return nombrePropio(lineas[i + 1].join(' ').replace(/\s*-\s*MINSA\b/i, ''));
  }
  for (const l of lineas) for (const s of l)
    if (/^(hospital|red (asistencial|prestacional|de salud)|instituto nacional)\b/i.test(s) && s.length < 90) return nombrePropio(s.replace(/\s*-\s*MINSA\b/i, ''));
  return '';
}
const hospitalDeArchivo = a => { const m = a.match(/^(\D.+?)\s*(?:\(\s*\d|\b\d{1,2}\s*,\s*\d{3}\b|\bO\s*\/?\s*C\s*\d)/i); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };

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

export function versionDeArchivo(a) {
  let ver = 0;
  const mod = a.match(/(?:^|[\s._(-])MOD(?:IFICAD[OA])?(?:[\s._-]*R?[\s._-]*(\d+|[IVXL]+))?(?=$|[\s._)-])/i);
  if (mod) {
    const n = mod[1] ? (/^\d+$/.test(mod[1]) ? +mod[1] : aRomano(mod[1])) : 0;
    ver = Math.max(ver, 100 + n);
  }
  const act = a.match(/(?:^|[\s._(-])ACT(?:UALIZAD[OA]|UALIZACI[OÓ]N)?(?:[\s._-]*(\d+|[IVXL]+))?(?=$|[\s._)-])/i);
  if (act) {
    const n = act[1] ? (/^\d+$/.test(act[1]) ? +act[1] : aRomano(act[1])) : 1;
    if (mod) ver += (n || 1) * 0.01;
    else ver = Math.max(ver, n || 1);
  }
  return ver;
}

export function esOrden(lineas, archivo) {
  if (lineas.some(l => /orden de compra\s*-\s*gu[ií]a/i.test(l.join(' ')))) return true;
  if (lineas.some(l => /\bN\S{0,2} Orden de Compra\s*:/i.test(l.join(' ')))) return true;
  if (lineas.some(l => /U\.?\s*M\.?\s*Nro/i.test(l.join(' ')))) return false;
  return /^(o\s*\/?\s*c\b|orden\b|45\d{8})/i.test(archivo);
}

export function leerCotizacion(lineas, archivo, imagen, excel = false) {
  const texto = lineas.map(l => l.join(' ')).join('\n'), avisos = [];
  const m = texto.match(/(?:U\.?\s*M\.?|COTIZACI[OÓ]N)\s*Nro\.?\s*:?\s*(\d{1,2})\s*[-,.]\s*(\d{1,4})\s*-\s*(\d{4})/i);
  const f = archivo.match(/\(\s*(\d{1,2})\s*[,.\-]\s*(\d{1,4})\s*\)/) || archivo.match(/\b(\d{1,2})\s*,\s*(\d{3,4})\b/);
  const fmtCot = r => r ? r[1].padStart(2, '0') + ',' + r[2].padStart(3, '0') : '';
  const numDoc = fmtCot(m), numArch = fmtCot(f), numeroCot = numDoc || numArch;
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
  const hospital = hospitalDeArchivo(archivo) || hospitalDeTexto(lineas);
  if (!hospital) avisos.push('No se encontró el hospital');
  if (imagen && lineas.length >= 4) {
    const numOk = Boolean(numDoc && (!numArch || numDoc === numArch));
    const fechaOk = Boolean(fecha && segura);
    const totalOk = Boolean(total > 0 && escrito !== null && items.length > 0 && Math.abs(suma - escrito) <= tol && Math.abs(sumaCalc - escrito) <= tol);
    const porComprobar = [];
    if (numeroCot && !numOk) porComprobar.push('número');
    if (!fechaOk && !aviso) porComprobar.push('fecha');
    if (!totalOk && !avisoTotal) porComprobar.push('total');
    if (porComprobar.length) avisos.push(`Leída de una imagen: comprueba ${unirLista(porComprobar)}`);
  }
  return { archivo, fechaSegura: segura, numero: numeroCot, anio, fecha, hospital, empresa: empresaDe(texto, archivo), total, items, avisos, version: versionDeArchivo(archivo) };
}

function hospitalDeUnidadEjecutora(lineas) {
  const cands = [];
  const limpiar = s => s.replace(/(\s+\d{1,2}){0,2}\s+20\d{2}\s*$/, '').replace(/\.{2,}\s*$/, '').replace(/\s+/g, ' ').trim();
  const filas = lineas.map(l => l.join(' ').trim());
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    let m = f.match(/UNIDAD\s+EJECUTORA\s*:?\s*(?:\d+\s+)?(.{4,110})/i);
    let idx = i;
    if (!m && /\bUNIDAD\b/i.test(f) && filas[i + 1]) {
      const m2 = filas[i + 1].match(/^EJECUTORA\s*:?\s*(?:\d+\s+)?(.{4,110})/i);
      if (m2) { m = m2; idx = i + 1; }
    }
    if (m) {
      let nom = limpiar(m[1]);
      const sig = (filas[idx + 1] || '').trim();
      if (sig && sig.length <= 40 && /(?:(?:\b(?:SAN|SANTA|DE|DEL|LA|EL|LOS|LAS|Y))|-)\s*$/i.test(nom)
        && !/^(?:nro|identificaci|datos|se[ñn]or|direcci|ruc|moneda|concepto)/i.test(sig)) {
        nom = limpiar(`${nom} ${sig}`);
      }
      if (nom.length >= 4) cands.push(nom);
    }
    const fac = f.match(/Fac?turar\s+a\s+nombre\s+de\s*:?\s*[.\s]*([A-ZÁÉÍÓÚÑ][^.\n]{6,110})/i);
    if (fac) {
      const nom = limpiar(fac[1]);
      if (/(?:hospital|instituto|red |diris|diresa|geresa|clinica|sanidad)/i.test(sinTildes(nom)) && !/seguro social de salud/i.test(sinTildes(nom))) {
        cands.push(nom);
      }
    }
  }
  return cands.sort((a, b) => b.length - a.length)[0] || '';
}

export function leerOrden(lineas, archivo, imagen, excel = false) {
  const texto = sinTildes(lineas.map(l => l.join(' ')).join('\n')), avisos = [];
  const essalud = texto.match(/essalud|seguro social de salud/i);
  const red = essalud && texto.match(/\bRED (?:ASISTENCIAL|PRESTACIONAL) [A-Z ]{3,40}?(?=\s*(?:-|\n|$))/i);
  const normNum = s => (s || '').replace(/^0+(?=\d)/, '');
  const mDoc = (essalud && texto.match(/\b(45\d{8})\b/))
    || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,60}(\d[\d\-]{2,})/i)
    || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,50}\n[^\d\n]{0,30}\bN(?:RO\.?|[^\s\dA-Za-z]{0,2})\s*[:.]?\s*(\d[\d\-]{2,})/i);
  const mArch = archivo.match(/(?:\bO\s*\/?\s*C\b|COMPRA)[^\d]{0,8}(\d+)/i) || archivo.match(/(\d{3,})/);
  const numDoc = normNum(mDoc?.[1]), numArch = normNum(mArch?.[1]), num = numDoc || numArch;
  const expM = texto.match(/\bEXP(?:EDIENTE)?(?:\s+SGD)?(?!\s*\.?\s*SIAF)(?:[\s.:/\-]*N[°ºo*"”'ª?]?[\s.:/\-]*)?[\s.:/\-]*(\d{8,18}|\d{4,6}-\d{2})\b/i);
  const expediente = expM ? expM[1] : '';
  const ue = hospitalDeUnidadEjecutora(lineas);
  const items = buscarProductos(lineas, excel), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  const sumaCalc = redondo(items.reduce((s, i) => s + i.cant * i.precio, 0)), tol = Math.max(0.05, items.length * 0.01);
  let escrito = buscarTotal(lineas, excel, suma);
  if (escrito === null && imagen) {
    // En hojas torcidas el rótulo TOTAL queda en otra fila: vale el mayor monto que se repite 3 veces (no un precio unitario menor a suma)
    const montos = lineas.flat().filter(esMonto).map(numero).filter(Boolean);
    escrito = montos.filter(v => (!items.length || suma <= 0 || v >= suma - tol) && montos.filter(x => x === v).length >= 3).sort((a, b) => b - a)[0] ?? null;
  }
  const total = escrito === null ? suma : escrito, { fecha, aviso, segura } = buscarFecha(lineas, archivo);
  const hospital = red ? nombrePropio(red[0]) : ue ? nombrePropio(ue) : hospitalDeTexto(lineas) || hospitalDeArchivo(archivo);
  if (lineas.length < 4) avisos.push('El PDF está escaneado: escribe los datos a mano');
  else {
    let avisoTotal = false;
    if (!total) { avisos.push('No se encontró el total'); avisoTotal = true; }
    else if (escrito === null) {
      if (imagen || lineas.flat().filter(s => numero(s) === total).length < 3) {
        avisos.push('Comprueba el total: no se encontró el total escrito');
        avisoTotal = true;
      }
    } else if (items.length && (Math.abs(suma - total) > tol || Math.abs(sumaCalc - total) > tol) && (imagen || lineas.flat().filter(s => numero(s) === total).length < 3)) {
      const ref = Math.abs(suma - total) > tol ? suma : sumaCalc;
      avisos.push(`Comprueba el total: los productos suman S/ ${ref.toFixed(2)} y el documento dice S/ ${total.toFixed(2)}`);
      avisoTotal = true;
    }
    if (aviso) avisos.push(aviso);
    if (!hospital) avisos.push('No se encontró el hospital');
    if (imagen) {
      const numOk = Boolean(numDoc && (!numArch || numDoc === numArch));
      const fechaOk = Boolean(fecha && segura);
      const totalOk = Boolean(total > 0 && escrito !== null && items.length > 0 && Math.abs(suma - escrito) <= tol && Math.abs(sumaCalc - escrito) <= tol);
      const porComprobar = [];
      if (!numOk) porComprobar.push('número');
      if (!fechaOk && !aviso) porComprobar.push('fecha');
      if (!totalOk && !avisoTotal) porComprobar.push('total');
      if (porComprobar.length) avisos.push(`Leída de una imagen: comprueba ${unirLista(porComprobar)}`);
    }
  }
  return { archivo, fechaSegura: segura, numero: num, ...(expediente ? { expediente } : {}), fecha, hospital, empresa: empresaDe(texto, archivo), total, items, avisos };
}

const PROD_STOP = new Set([
  'PARA', 'CON', 'SIN', 'UNA', 'UNO', 'POR', 'DEL', 'LAS', 'LOS', 'QUE', 'TIPO', 'USO',
  'UNIDAD', 'UNIDADES', 'UNID', 'UND', 'CAJA', 'CAJAS', 'CAJ', 'DESCARTABLE', 'DESCARTABLES',
  'MEDICO', 'MEDICA', 'MEDICOS', 'MEDICAS', 'POLVO', 'TALLA', 'CM', 'MM', 'ML', 'CC'
]);
const singular = w => (w.length > 4 && /[^S]S$/.test(w) && !/SIS$/.test(w)) ? w.slice(0, -1) : w;
function infoProd(desc) {
  const raw = sinTildes(desc || '').toUpperCase();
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
  const po = pal(orden.hospital), tipoO = tipoEnt(orden.hospital);
  const empO = claveEmpresa(orden.empresa);
  const mismasEmp = empO ? cotizaciones.filter(c => !claveEmpresa(c.empresa) || claveEmpresa(c.empresa) === empO) : cotizaciones;
  const totalUnico = orden.total ? mismasEmp.filter(c => cercaTotal(orden.total, c.total)).length === 1 : false;
  const oItems = orden.items || [];

  return cotizaciones.map(c => {
    const empC = claveEmpresa(c.empresa);
    if (empO && empC && empO !== empC) return { c, p: -99, por: ['empresa distinta'], itemsCubiertos: [], montoCubierto: 0 };
    let p = 0; const por = [];
    const tipoC = tipoEnt(c.hospital), distintaEnt = Boolean(tipoO && tipoC && tipoO !== tipoC);
    const pc = pal(c.hospital), comunes = distintaEnt ? 0 : [...po].filter(x => pc.has(x)).length;
    const mismoHosp = !distintaEnt && comunes > 0 && comunes >= Math.min(po.size, pc.size);
    if (mismoHosp) { p += 3; por.push('mismo hospital'); }
    else if (comunes) { p += 2; por.push('hospital parecido'); }
    else if (distintaEnt || (po.size && pc.size)) p -= 3;

    const cItems = c.items || [];
    const itemsCubiertos = [];
    let mejorFuerza = 0, mejorMotivo = '', tuvoCod = false, incompatibles = 0;
    for (let oi = 0; oi < oItems.length; oi++) {
      let best = { fuerza: 0, motivo: '', codIgual: false };
      let todosIncomp = cItems.length > 0;
      for (const ci of cItems) {
        const res = emparejarItem(oItems[oi], ci);
        if (res.fuerza >= 0) todosIncomp = false;
        if (res.fuerza > best.fuerza) best = res;
      }
      if (best.fuerza > 0) {
        itemsCubiertos.push(oi);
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

    if (orden.fecha && c.fecha) {
      const dias = (Date.parse(orden.fecha) - Date.parse(c.fecha)) / 864e5;
      if (dias >= 0 && dias <= 180) p += 1;
      else if (dias < 0) p -= 2;
    }
    return { c, p, por, itemsCubiertos, montoCubierto };
  }).sort((a, b) => b.p - a.p || b.montoCubierto - a.montoCubierto || (b.c.fecha || '').localeCompare(a.c.fecha || ''));
}

// Relaciona un conjunto de órdenes con cotizaciones vigentes:
// 1) Coincidencia directa unívoca (p >= 6) o consolidación multi-cotización con ítems disjuntos.
// 2) Propagación por lote/expediente hermano para OCs cuyo OCR omitió la línea del producto.
export function relacionarOrdenes(ordenes, vigentes, yaVinculada, resolverCot) {
  const vigPorId = new Map(vigentes.map(c => [c.id, c]));
  const resCot = resolverCot || (id => vigPorId.get(id));
  const esVinculada = yaVinculada || (o => Boolean(o.desvinculada || o.cotId || (o.cots && o.cots.length)));
  const asignaciones = new Map();

  // Pasada 1: coincidencia directa o consolidación por ítems disjuntos
  for (const o of ordenes) {
    if (esVinculada(o)) continue;
    const lista = sugerir(o, vigentes), s = lista[0], s2 = lista[1];
    if (s && s.p >= 6 && (!s2 || s2.p < s.p)) {
      asignaciones.set(o, { orden: o, cotId: s.c.id, por: s.por });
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
        asignaciones.set(o, { orden: o, cotId: cots[0].cotId, cots, por: ['consolidación de varias cotizaciones'] });
      }
    }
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
