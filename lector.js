// Convierte el texto de un PDF en los datos de una cotización u orden de compra.
import { buscarFecha } from './fechas.js?v=14';
export const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const claveHospital = s => sinTildes(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\b(?:ESSALUD\s+)?RED\s+(?:ASISTENCIAL|PRESTACIONAL)\b/g, 'ESSALUD')
  .replace(/\bHOSP\b/g, 'HOSPITAL').replace(/\bINST\b/g, 'INSTITUTO')
  .replace(/\b(DE|DEL|LA|EL|NACIONAL|MINSA)\b/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(REBAGLIATI|ALMENARA|SABOGAL)$/, 'ESSALUD $1');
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

function buscarProductos(lineas, excel = false) {
  const items = [];
  for (let idx = 0; idx < lineas.length; idx++) {
    const l = expandirLinea(lineas[idx]);
    const nums = l.map((s, i) => ({ i, s, v: numero(s) })).filter(n => n.v !== null);
    let total = null, precio = null, cant = null, desc = '';
    if (nums.length >= 3) {
      for (let j = nums.length - 1; j >= 2; j--) {
        const tj = nums[j], pj = nums[j - 1];
        if (!tj.v || !pj.v) continue;
        if (!excel && !esMonto(tj.s)) continue;
        const cq = nums.slice(0, j - 1).reverse().find(q => q.v > 0 && Math.abs(q.v * pj.v - tj.v) <= Math.max(excel ? 0.05 : 0.02, q.v * (excel ? 0.001 : 0.00051)));
        if (cq) { total = tj; precio = pj; cant = cq; break; }
      }
      if (cant) desc = l.slice(0, cant.i).filter(s => numero(s) === null && s.length > 4).sort((a, b) => b.length - a.length)[0] || '';
    } else if (!excel && nums.length >= 2 && !/\b(sub\s*total|total|igv|mora)\b/i.test(l.join(' '))) {
      // EsSalud SAP separa Material/Denominación, Cantidad/UM y Precio/MontoTotal en 2 o 3 filas seguidas
      const tj = nums[nums.length - 1], pj = nums[nums.length - 2];
      if (tj.v && pj.v && esMonto(tj.s)) {
        const tol = Math.max(0.02, (tj.v / pj.v) * 0.00051);
        const prev = lineas.slice(Math.max(0, idx - 3), idx);
        for (let k = prev.length - 1; k >= 0 && !cant; k--) {
          const cq = expandirLinea(prev[k]).map((s, i) => ({ i, s, v: numero(s) })).find(q => q.v !== null && q.v > 0 && Math.abs(q.v * pj.v - tj.v) <= tol);
          if (cq) { total = tj; precio = pj; cant = cq; }
        }
        if (cant) {
          const textos = prev.concat([l]).flat().filter(s => numero(s) === null && s.length > 4 && !/^(material|denominaci[oó]n|precio\s+unitario|montototal|cant\.?|marca|modelo|presentaci[oó]n)\b/i.test(s.trim()));
          desc = textos.sort((a, b) => b.length - a.length)[0] || '';
        }
      }
    }
    if (!cant) continue;
    items.push({ n: numero(l[0]) || 0, desc, cant: cant.v, precio: precio.v, total: total.v });
  }
  return items;
}
function buscarTotal(lineas, excel = false, suma = 0) {
  const cands = [];
  const esRotulo = s => /^(?:(?:importe|monto|valor|precio)\s+)?total(?:\s+(?:general|a pagar|neto|orden|incluido\s+igv))?(?:\s*s\/\.?)?\s*:?(?:\s*(?:s\/\.?\s*)?\d[\d,.]*)?$/i.test(s.trim())
    && !/^\s*sub\s*total/i.test(s);
  for (const l of lineas) {
    if (!l.some(s => esRotulo(s))) continue;
    for (const s of l) {
      const limpio = s.replace(/^.*total[^\d]*/i, '');
      const v = numero(limpio);
      if (v !== null && esMonto(limpio, excel)) cands.push(v);
    }
  }
  if (!cands.length) return null;
  if (suma > 0) {
    const exacto = cands.find(v => Math.abs(v - suma) <= Math.max(0.05, suma * 0.001));
    if (exacto !== undefined) return exacto;
  }
  return cands[cands.length - 1];
}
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
  const n = m || f, { fecha, aviso, segura } = buscarFecha(lineas, archivo);
  const numeroCot = n ? n[1].padStart(2, '0') + ',' + n[2].padStart(3, '0') : '';
  const anio = m ? m[3] : fecha.slice(0, 4);
  const items = buscarProductos(lineas, excel), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  const sumaCalc = redondo(items.reduce((s, i) => s + i.cant * i.precio, 0)), tol = Math.max(0.05, items.length * 0.01);
  let total = buscarTotal(lineas, excel, suma);
  if (total === null && lineas.some(l => l.length <= 2 && l.some(s => esMonto(s) && numero(s) !== null && Math.abs(numero(s) - suma) < 0.05))) total = suma;
  if (total === null) {
    total = suma;
    if (!items.length) avisos.push(lineas.length < 4 ? 'El PDF parece escaneado: escribe los datos a mano' : 'No se encontró el total');
    else if (!excel && !items.every((it, i) => it.n === i + 1)) avisos.push('Total calculado sumando productos: puede faltar alguno');
  } else if (items.length && (Math.abs(total - suma) > tol || Math.abs(total - sumaCalc) > tol)) {
    const ref = Math.abs(total - suma) > tol ? suma : sumaCalc;
    avisos.push(`MONTO ERRÓNEO. REVISAR — En el documento dice S/ ${total.toFixed(2)}, pero el monto real es S/ ${ref.toFixed(2)}`);
  }
  if (aviso) avisos.push(aviso);
  if (!numeroCot) avisos.push('No se encontró el número');
  const hospital = hospitalDeArchivo(archivo) || hospitalDeTexto(lineas);
  if (!hospital) avisos.push('No se encontró el hospital');
  if (imagen) avisos.push('Leída de una imagen: comprueba los datos');
  return { archivo, fechaSegura: segura, numero: numeroCot, anio, fecha, hospital, total, items, avisos, version: versionDeArchivo(archivo) };
}

export function leerOrden(lineas, archivo, imagen, excel = false) {
  const texto = sinTildes(lineas.map(l => l.join(' ')).join('\n')), avisos = [];
  const essalud = texto.match(/essalud|seguro social de salud/i);
  const red = essalud && texto.match(/\bRED (?:ASISTENCIAL|PRESTACIONAL) [A-Z ]{3,40}?(?=\s*(?:-|\n|$))/i);
  const m = (essalud && texto.match(/\b(45\d{8})\b/)) || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,60}(\d[\d\-]{2,})/i)
    || archivo.match(/(?:\bO\s*\/?\s*C\b|COMPRA)[^\d]{0,8}(\d+)/i) || archivo.match(/(\d{3,})/);
  const ue = lineas.map(l => l.join(' ')).join('\n').match(/UNIDAD EJECUTORA\s*:?\s*(?:\d+\s+)?([^\n]{4,110})/i);
  const items = buscarProductos(lineas, excel), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  const sumaCalc = redondo(items.reduce((s, i) => s + i.cant * i.precio, 0)), tol = Math.max(0.05, items.length * 0.01);
  let escrito = buscarTotal(lineas, excel, suma);
  if (escrito === null && imagen) {
    // En hojas torcidas el rótulo TOTAL queda en otra fila: vale el mayor monto que se repite 3 veces (no un precio unitario menor a suma)
    const montos = lineas.flat().filter(esMonto).map(numero).filter(Boolean);
    escrito = montos.filter(v => (!items.length || suma <= 0 || v >= suma - tol) && montos.filter(x => x === v).length >= 3).sort((a, b) => b - a)[0] ?? null;
  }
  const total = escrito === null ? suma : escrito, { fecha, aviso, segura } = buscarFecha(lineas, archivo);
  const hospital = red ? nombrePropio(red[0]) : ue ? nombrePropio(ue[1].replace(/(\s+\d{1,2}){0,2}\s+20\d{2}\s*$/, '').trim()) : hospitalDeTexto(lineas) || hospitalDeArchivo(archivo);
  if (lineas.length < 4) avisos.push('El PDF está escaneado: escribe los datos a mano');
  else {
    if (imagen) avisos.push('Leída de una imagen: comprueba número, fecha, hospital y total');
    if (!total) avisos.push('No se encontró el total');
    else if (escrito === null) {
      if (lineas.flat().filter(s => numero(s) === total).length < 3) avisos.push('Comprueba el total: no se encontró el total escrito');
    } else if (items.length && (Math.abs(suma - total) > tol || Math.abs(sumaCalc - total) > tol) && lineas.flat().filter(s => numero(s) === total).length < 3) {
      const ref = Math.abs(suma - total) > tol ? suma : sumaCalc;
      avisos.push(`Comprueba el total: los productos suman S/ ${ref.toFixed(2)} y el documento dice S/ ${total.toFixed(2)}`);
    }
    if (aviso) avisos.push(aviso);
    if (!hospital) avisos.push('No se encontró el hospital');
  }
  return { archivo, fechaSegura: segura, numero: m ? m[1].replace(/^0+(?=\d)/, '') : '', fecha, hospital, total, items, avisos };
}

// Propone la cotización que más se parece a una orden; si la coincidencia es clara, app.js la enlaza sola.
export function sugerir(orden, cotizaciones) {
  const stop = new Set(['HOSPITAL', 'HOSP', 'RED', 'ASISTENCIAL', 'PRESTACIONAL', 'REGIONAL', 'APOYO', 'INST', 'INSTITUTO', 'ESSALUD', 'SALUD', 'DOCENTE', 'MADRE', 'NINO', 'CLINICA', 'SANIDAD', 'GERESA', 'DIRESA', 'DIRIS']);
  const tipoEnt = s => {
    const t = sinTildes(s || '').toUpperCase();
    if (/\b(ESSALUD|RED\s+(?:ASISTENCIAL|PRESTACIONAL)|REBAGLIATI|ALMENARA|SABOGAL)\b/.test(t)) return 'essalud';
    if (/\b(GERESA|DIRESA|DIRIS)\b/.test(t)) return 'diris';
    if (/\b(HOSP(?:ITAL)?|INSTITUTO|CLINICA|SANIDAD)\b/.test(t)) return 'hosp';
    return '';
  };
  const pal = s => new Set(claveHospital(s).split(' ').filter(p => p.length > 2 && !stop.has(p)));
  const palProd = s => new Set(sinTildes(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(p => p.length > 3));
  const po = pal(orden.hospital), tipoO = tipoEnt(orden.hospital);
  const cercaTotal = (a, b) => Math.abs(a - b) < 0.05;
  const cercaPrecio = (a, b) => Math.abs(a - b) <= 0.005;
  const totalUnico = orden.total ? cotizaciones.filter(c => cercaTotal(orden.total, c.total)).length === 1 : false;
  const esMismoHosp = c => {
    const tipoC = tipoEnt(c.hospital);
    if (tipoO && tipoC && tipoO !== tipoC) return false;
    const pc = pal(c.hospital), comunes = [...po].filter(x => pc.has(x)).length;
    return comunes > 0 && comunes >= Math.min(po.size, pc.size);
  };
  const cotsMismoHosp = cotizaciones.filter(esMismoHosp).length;
  return cotizaciones.map(c => {
    let p = 0; const por = [];
    const tipoC = tipoEnt(c.hospital), distintaEnt = Boolean(tipoO && tipoC && tipoO !== tipoC);
    const pc = pal(c.hospital), comunes = distintaEnt ? 0 : [...po].filter(x => pc.has(x)).length;
    const mismoHosp = !distintaEnt && comunes > 0 && comunes >= Math.min(po.size, pc.size);
    if (mismoHosp) { p += 3; por.push('mismo hospital'); }
    else if (comunes) { p += 2; por.push('hospital parecido'); }
    else if (distintaEnt || (po.size && pc.size)) p -= 3;

    const mismoTotal = Boolean(orden.total && cercaTotal(orden.total, c.total));
    const esParcial = Boolean(orden.total && c.total && orden.total < c.total - 0.05);
    const itemIgualTotal = Boolean(orden.total && c.items.some(i => cercaTotal(i.total, orden.total)));
    const iguales = orden.items.filter(o => c.items.some(i => {
      if (cercaPrecio(i.precio, o.precio) && o.cant <= i.cant) return true;
      const poDesc = palProd(o.desc), piDesc = palProd(i.desc);
      return [...poDesc].filter(x => piDesc.has(x)).length >= 2 && cercaPrecio(i.precio, o.precio);
    })).length;
    const cantIguales = orden.items.filter(o => o.cant > 0 && c.items.some(i => i.cant === o.cant && (() => {
      const poDesc = palProd(o.desc), piDesc = palProd(i.desc);
      return !poDesc.size || !piDesc.size || [...poDesc].filter(x => piDesc.has(x)).length >= Math.min(2, poDesc.size, piDesc.size);
    })())).length;
    const descIguales = orden.items.filter(o => {
      const poDesc = palProd(o.desc);
      return poDesc.size > 0 && c.items.some(i => {
        const piDesc = palProd(i.desc);
        return [...poDesc].filter(x => piDesc.has(x)).length >= Math.min(2, poDesc.size, piDesc.size);
      });
    }).length;
    const parcialFuerte = itemIgualTotal || iguales > 0 || cantIguales > 0 || (descIguales > 0 && cotsMismoHosp === 1);

    if (mismoTotal) {
      p += 4; por.push('mismo monto');
      if (totalUnico) p += 1;
    } else if (esParcial && comunes > 0 && (parcialFuerte || descIguales > 0)) {
      p += parcialFuerte ? 2 : 1;
      por.push(itemIgualTotal ? 'compra parcial (monto de un producto)' : iguales > 0 ? 'compra parcial (precios iguales)' : cantIguales > 0 ? 'compra parcial (cantidad y producto)' : 'compra parcial (productos iguales)');
      if (parcialFuerte && mismoHosp && p < 5) p = 5;
    } else if (itemIgualTotal && !distintaEnt) {
      p += 3; por.push('monto igual al de un producto');
    } else if (iguales && !distintaEnt) {
      p += 1; por.push('precios iguales');
    }

    if (orden.fecha && c.fecha) {
      const dias = (Date.parse(orden.fecha) - Date.parse(c.fecha)) / 864e5;
      if (dias >= 0 && dias <= 180) { if (!esParcial || mismoTotal || (mismoHosp && parcialFuerte)) p += 1; }
      else if (dias < 0) p -= 2;
    }
    if (esParcial && !mismoTotal && !(mismoHosp && parcialFuerte) && p >= 6) p = 5;
    return { c, p, por };
  }).sort((a, b) => b.p - a.p);
}
