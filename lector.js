// Convierte el texto de un PDF en los datos de una cotización u orden de compra.
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
export const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const claveHospital = s => sinTildes(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\b(DE|DEL|LA|EL|NACIONAL|MINSA)\b/g, ' ').replace(/\s+/g, ' ').trim();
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
const esMonto = s => /\d\.\d{2}$/.test(s.trim());

function fechaISO(d, m, a) {
  d = +d; m = +m; a = +a; if (a < 100) a += 2000;
  const f = new Date(Date.UTC(a, m - 1, d));
  if (a < 2000 || a > 2100 || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return '';
  return f.toISOString().slice(0, 10);
}
function buscarFecha(lineas) {
  // Órdenes SIGA: casillas "Dia Mes Año" con "23 09 2026" debajo
  const dma = lineas.findIndex(l => /dia\s+mes\s+ano/i.test(sinTildes(l.join(' '))));
  if (dma >= 0) for (const l of lineas.slice(dma, dma + 4)) {
    const m = l.join(' ').match(/(?:^|\s)(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\s*$/), f = m && fechaISO(m[1], m[2], m[3]);
    if (f) return f;
  }
  // Escaneadas: a veces las casillas quedan en la fila de la unidad ejecutora
  for (const l of lineas.filter(l => /unidad ejecutora/i.test(l.join(' ')))) {
    const m = l.join(' ').match(/\s(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\s*$/), f = m && fechaISO(m[1], m[2], m[3]);
    if (f) return f;
  }
  if (dma >= 0 || lineas.some(l => /orden de compra.*gu[ií]a/i.test(l.join(' ')))) return '';
  // "Lima, 27 de Marzo de 2,024": la última del documento es la de la firma
  let hallada = '';
  for (const l of lineas) {
    const m = sinTildes(l.join(' ')).toLowerCase().match(/(\d{1,2})\s*(?:de\s+)?([a-z]+)\s*(?:de|del)?\s*,?\s*(2\s*[,.]?\s*0\s*\d\s*\d)\b/);
    if (!m) continue;
    const mes = MESES.indexOf(m[2].replace('setiembre', 'septiembre'));
    if (mes >= 0) hallada = fechaISO(m[1], mes + 1, m[3].replace(/\D/g, '')) || hallada;
  }
  if (hallada) return hallada;
  const num = /(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})\b/;
  for (const l of lineas) {
    const m = l.join(' ').match(new RegExp('FECHA.*?' + num.source, 'i'));
    if (m) { const f = fechaISO(m[1], m[2], m[3]); if (f) return f; }
  }
  for (const l of lineas) {
    const m = l.join(' ').match(num);
    if (m) { const f = fechaISO(m[1], m[2], m[3]); if (f) return f; }
  }
  return '';
}

function buscarProductos(lineas) {
  const items = [];
  for (const l of lineas) {
    const nums = l.map((s, i) => ({ i, s, v: numero(s) })).filter(n => n.v !== null);
    if (nums.length < 3) continue;
    const total = nums[nums.length - 1], precio = nums[nums.length - 2];
    if (!esMonto(total.s) || !total.v) continue;
    const cant = nums.slice(0, -2).reverse().find(q => q.v > 0 && Math.abs(q.v * precio.v - total.v) <= Math.max(0.02, q.v * 0.00051));
    if (!cant) continue;
    const desc = l.slice(0, cant.i).filter(s => numero(s) === null && s.length > 4).sort((a, b) => b.length - a.length)[0] || '';
    items.push({ n: numero(l[0]) || 0, desc, cant: cant.v, precio: precio.v, total: total.v });
  }
  return items;
}
function buscarTotal(lineas) {
  let r = null;
  for (const l of lineas) {
    if (!l.some(s => /^(importe |monto |valor |precio )?total( general)?( s\/\.?)?\s*:?$/i.test(s) || /^total\b.*\d\.\d{2}$/i.test(s))) continue;
    for (const s of l) {
      const v = numero(s.replace(/^.*total[^\d]*/i, ''));
      if (v !== null && esMonto(s)) r = v;
    }
  }
  return r;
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
const hospitalDeArchivo = a => { const m = a.match(/^(\D.+?)\s*\(\s*\d/); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };

export function esOrden(lineas, archivo) {
  if (lineas.some(l => /orden de compra\s*-\s*gu[ií]a/i.test(l.join(' ')))) return true;
  if (lineas.some(l => /\bN\S{0,2} Orden de Compra\s*:/i.test(l.join(' ')))) return true;
  if (lineas.some(l => /U\.?\s*M\.?\s*Nro/i.test(l.join(' ')))) return false;
  return /^(o\s*\/?\s*c\b|orden\b|45\d{8})/i.test(archivo);
}

export function leerCotizacion(lineas, archivo, imagen) {
  const texto = lineas.map(l => l.join(' ')).join('\n'), avisos = [];
  const m = texto.match(/(?:U\.?\s*M\.?|COTIZACI[OÓ]N)\s*Nro\.?\s*:?\s*(\d{1,2})\s*[-,.]\s*(\d{1,4})\s*-\s*(\d{4})/i);
  const f = archivo.match(/\(\s*(\d{1,2})\s*[,.\-]\s*(\d{1,4})\s*\)/);
  const n = m || f, fecha = buscarFecha(lineas);
  const numeroCot = n ? n[1].padStart(2, '0') + ',' + n[2].padStart(3, '0') : '';
  const anio = m ? m[3] : fecha.slice(0, 4);
  const items = buscarProductos(lineas), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  let total = buscarTotal(lineas);
  if (total === null && lineas.some(l => l.length <= 2 && l.some(s => esMonto(s) && numero(s) !== null && Math.abs(numero(s) - suma) < 0.05))) total = suma;
  if (total === null) {
    total = suma;
    if (!items.length) avisos.push(lineas.length < 4 ? 'El PDF parece escaneado: escribe los datos a mano' : 'No se encontró el total');
    else if (!items.every((it, i) => it.n === i + 1)) avisos.push('Total calculado sumando productos: puede faltar alguno');
  } else if (Math.abs(total - suma) > 0.05) avisos.push('Los productos leídos no suman el total');
  if (!fecha) avisos.push('No se encontró la fecha');
  if (!numeroCot) avisos.push('No se encontró el número');
  if (fecha && n && +n[1] >= 1 && +n[1] <= 12 && +n[1] !== +fecha.slice(5, 7))
    avisos.push(`La fecha interna es de ${MESES[+fecha.slice(5, 7) - 1]}, pero el número ${numeroCot} parece de ${MESES[+n[1] - 1]}`);
  const hospital = hospitalDeArchivo(archivo) || hospitalDeTexto(lineas);
  if (!hospital) avisos.push('No se encontró el hospital');
  if (imagen) avisos.push('Leída de una imagen: comprueba los datos');
  const v = archivo.match(/MOD\s*R?\s*(\d*)/i);
  return { archivo, numero: numeroCot, anio, fecha, hospital, total, items, avisos, version: v ? 1 + (+v[1] || 0) : 0 };
}

export function leerOrden(lineas, archivo, imagen) {
  const texto = sinTildes(lineas.map(l => l.join(' ')).join('\n')), avisos = [];
  const essalud = texto.match(/essalud|seguro social de salud/i);
  const red = essalud && texto.match(/\bRED (?:ASISTENCIAL|PRESTACIONAL) [A-Z ]{3,40}?(?=\s*(?:-|\n|$))/i);
  const m = (essalud && texto.match(/\b(45\d{8})\b/)) || texto.match(/ORDEN(?:\s+DE)?\s+COMPRA[^\d\n]{0,60}(\d[\d\-]{2,})/i)
    || archivo.match(/(?:\bO\s*\/?\s*C\b|COMPRA)[^\d]{0,8}(\d+)/i) || archivo.match(/(\d{3,})/);
  const ue = lineas.map(l => l.join(' ')).join('\n').match(/UNIDAD EJECUTORA\s*:?\s*(?:\d+\s+)?([^\n]{4,110})/i);
  const items = buscarProductos(lineas), suma = redondo(items.reduce((s, i) => s + i.total, 0));
  let escrito = buscarTotal(lineas);
  if (escrito === null && imagen) {
    // En hojas torcidas el rótulo TOTAL queda en otra fila: vale el mayor monto que se repite 3 veces
    const montos = lineas.flat().filter(esMonto).map(numero).filter(Boolean);
    escrito = montos.filter(v => montos.filter(x => x === v).length >= 3).sort((a, b) => b - a)[0] ?? null;
  }
  const total = escrito === null ? suma : escrito, fecha = buscarFecha(lineas);
  const hospital = red ? nombrePropio(red[0]) : ue ? nombrePropio(ue[1].replace(/(\s+\d{1,2}){0,2}\s+20\d{2}\s*$/, '').trim()) : hospitalDeTexto(lineas) || hospitalDeArchivo(archivo);
  if (lineas.length < 4) avisos.push('El PDF está escaneado: escribe los datos a mano');
  else {
    if (imagen) avisos.push('Leída de una imagen: comprueba número, fecha, hospital y total');
    if (!total) avisos.push('No se encontró el total');
    else if ((escrito === null || Math.abs(suma - total) > 0.05) && lineas.flat().filter(s => numero(s) === total).length < 3) avisos.push('Comprueba el total: los productos leídos no lo confirman');
    if (!fecha) avisos.push('No se encontró la fecha');
    if (!hospital) avisos.push('No se encontró el hospital');
  }
  return { archivo, numero: m ? m[1].replace(/^0+(?=\d)/, '') : '', fecha, hospital, total, items, avisos };
}

// Propone la cotización que más se parece a una orden; la persona siempre confirma.
export function sugerir(orden, cotizaciones) {
  const pal = s => new Set(claveHospital(s).split(' ').filter(p => p.length > 2 && !['HOSPITAL', 'RED', 'ASISTENCIAL', 'REGIONAL', 'APOYO'].includes(p)));
  const po = pal(orden.hospital), cerca = (a, b) => Math.abs(a - b) < 0.05;
  return cotizaciones.map(c => {
    let p = 0; const por = [];
    const pc = pal(c.hospital), comunes = [...po].filter(x => pc.has(x)).length;
    if (comunes && comunes >= Math.min(po.size, pc.size)) { p += 3; por.push('mismo hospital'); }
    else if (po.size && pc.size) p -= 3;
    if (orden.total && cerca(orden.total, c.total)) { p += 4; por.push('mismo monto'); }
    else if (orden.total && c.items.some(i => cerca(i.total, orden.total))) { p += 3; por.push('monto igual al de un producto'); }
    const iguales = orden.items.filter(o => c.items.some(i => cerca(i.precio, o.precio) && o.cant <= i.cant)).length;
    if (iguales) { p += 1; por.push('precios iguales'); }
    if (orden.fecha && c.fecha) {
      const dias = (Date.parse(orden.fecha) - Date.parse(c.fecha)) / 864e5;
      if (dias >= 0 && dias <= 180) p += 1; else if (dias < 0) p -= 2;
    }
    return { c, p, por };
  }).sort((a, b) => b.p - a.p);
}
