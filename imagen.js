// Lee PDF escaneados (fotos de hojas) dentro del navegador. Nada sale de la computadora.
const ruta = r => new URL('./ocr/' + r, import.meta.url).href;
async function iniciar() {
  const T = (await import('./ocr/tesseract.esm.min.js')).default;
  return T.createWorker('spa', 1, { workerPath: ruta('worker.min.js'), corePath: ruta('').replace(/\/$/, ''), langPath: ruta('').replace(/\/$/, ''), workerBlobURL: false, gzip: true });
}
const limpiar = s => s.replace(/[|\[\]{}()¡—_¦]+/g, ' ').trim();
const normMonto = s => s.replace(/^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})0$/, '$1.$2');

function enFilas(palabras, alto) {
  const filas = [];
  const ord = [...palabras].sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));
  for (const p of ord) {
    const s = limpiar(p.text); if (!s) continue;
    const y = (p.bbox.y0 + p.bbox.y1) / 2;
    let f = null, mejor = alto * 0.0055;
    for (const r of filas) { const d = Math.abs(r.y - y); if (d < mejor) { mejor = d; f = r; } }
    const t = s.split(/\s+/).map((tok, i) => ({ x: p.bbox.x0 + i, s: normMonto(tok) }));
    if (f) f.t.push(...t); else filas.push({ y, t });
  }
  filas.sort((a, b) => a.y - b.y);
  // Si los montos de la derecha caen unos píxeles más abajo que la cantidad o el rótulo TOTAL, se unen a la fila anterior
  const esNum = s => /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s);
  const esMontoTok = s => /^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2,3}$/.test(s);
  const esRotuloMonto = s => /^(?:total:?|van\.{0,3}|s\/\.?)$/i.test(s);
  const out = [];
  for (const f of filas) {
    const toks = f.t.sort((a, b) => a.x - b.x).map(t => t.s);
    const prev = out[out.length - 1];
    if (prev && toks.length <= 2 && toks.every(esNum) && f.y - prev.y < alto * 0.018
      && (prev.toks.some(esNum) || (prev.toks.some(esRotuloMonto) && toks.some(esMontoTok)))) {
      prev.toks.push(...toks);
    } else {
      out.push({ y: f.y, toks });
    }
  }
  return out.map(f => f.toks);
}

function agruparRuns(indices, gap = 4) {
  const runs = [];
  for (const i of indices) {
    const u = runs[runs.length - 1];
    if (u && i <= u[1] + gap) u[1] = i; else runs.push([i, i]);
  }
  return runs;
}

// La fecha de las órdenes SIGA está en casillas: se amplía, se borran los bordes y se agrega margen blanco.
async function fechaEnCasillas(w, pagina, palabras, escala, ancho, alto) {
  const cab = palabras.filter(p => p.bbox.y1 < alto * 0.25 && p.bbox.x0 > ancho * 0.6);
  const anio = cab.find(p => /a[ñnh][oa]/i.test(p.text));
  const a = anio || cab.find(p => /\bmes\b/i.test(p.text));
  if (!a) return [];
  const z = 3, off = anio ? 0.125 : 0.09;
  const x = Math.max(0, a.bbox.x1 - ancho * off), y = Math.max(0, a.bbox.y1 - alto * 0.001);
  const c = document.createElement('canvas'); c.width = Math.round(ancho * 0.145 * z); c.height = Math.round(alto * 0.023 * z);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await pagina.render({ canvasContext: g, viewport: pagina.getViewport({ scale: escala * z, offsetX: -x * z, offsetY: -y * z }), intent: 'print' }).promise;
  const W = c.width, H = c.height, d = g.getImageData(0, 0, W, H).data;
  const negro = (i, j) => { const k = (j * W + i) * 4; return (d[k] + d[k + 1] + d[k + 2]) < 495; };

  // 1) Ubicar bordes horizontales (superior e inferior) antes de buscar divisores verticales
  let yTop = -1, yBot = -1;
  for (let j = 0; j < H; j++) {
    let n = 0; for (let i = 0; i < W; i++) n += negro(i, j);
    if (n > W * 0.32) {
      if (j < H * 0.28) yTop = j;
      else if (j > H * 0.35 && yBot < 0) yBot = j;
    }
  }
  const bandTop = yTop >= 0 ? Math.min(H - 1, yTop + 3) : 0;
  const bandBot = yBot >= 0 ? Math.max(bandTop + 1, yBot - 4) : H;
  const bandH = bandBot - bandTop;

  // 2) Borrar bordes horizontales (incluidas esquinas redondeadas inferiores)
  g.fillStyle = '#fff';
  if (bandTop > 0) g.fillRect(0, 0, W, bandTop);
  if (bandBot < H) g.fillRect(0, bandBot, W, H - bandBot);

  // 3) Detectar bordes/divisores verticales solo dentro de [bandTop, bandBot)
  const cols = [];
  for (let i = 0; i < W; i++) {
    let n = 0; for (let j = bandTop; j < bandBot; j++) n += negro(i, j);
    if (n > bandH * 0.72) cols.push(i);
  }
  const vRuns = agruparRuns(cols, 5);
  for (const [x0, x1] of vRuns) g.fillRect(Math.max(0, x0 - 3), 0, (x1 - x0) + 7, H);
  if (vRuns.length >= 2) {
    if (vRuns[0][1] < W * 0.35) g.fillRect(0, 0, vRuns[0][1] + 4, H);
    const ult = vRuns[vRuns.length - 1];
    if (ult[0] > W * 0.65) g.fillRect(Math.max(0, ult[0] - 3), 0, W - Math.max(0, ult[0] - 3), H);
  }

  // 4) Copiar a un lienzo con margen blanco generoso (y separar casillas si se hallaron los 4 bordes)
  const pad = 24, gap = 28;
  const celdas = [];
  if (vRuns.length >= 4) {
    for (let k = 0; k < vRuns.length - 1; k++) {
      const a0 = vRuns[k][1] + 4, b0 = vRuns[k + 1][0] - 3;
      if (b0 - a0 > W * 0.1) celdas.push([a0, b0]);
    }
  }
  const out = document.createElement('canvas');
  let og;
  if (celdas.length === 3) {
    const totW = celdas.reduce((s, [a0, b0]) => s + (b0 - a0), 0) + gap * 2 + pad * 2;
    out.width = totW; out.height = bandH + pad * 2;
    og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, out.width, out.height);
    let cx = pad;
    for (const [a0, b0] of celdas) {
      og.drawImage(c, a0, bandTop, b0 - a0, bandH, cx, pad, b0 - a0, bandH);
      cx += (b0 - a0) + gap;
    }
  } else {
    out.width = W + pad * 2; out.height = bandH + pad * 2;
    og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, out.width, out.height);
    og.drawImage(c, 0, bandTop, W, bandH, pad, pad, W, bandH);
  }
  c.width = c.height = 0;

  const lecturas = [];
  await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '0123456789 ' });
  try {
    for (const modo of ['6', '7', '11']) {
      await w.setParameters({ tessedit_pageseg_mode: modo });
      const { data: res } = await w.recognize(out);
      const m = res.text.match(/(?<!\d)(\d{2})\s+(\d{2})\s+(20\d{2})(?!\d)/);
      if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) {
        lecturas.push({ fecha: `${m[1]} ${m[2]} ${m[3]}`, conf: res.confidence || 0 });
      }
    }
    return lecturas;
  } finally {
    out.width = out.height = 0;
    await w.setParameters({ tessedit_pageseg_mode: '3', tessedit_char_whitelist: '' });
  }
}

function elegirFechaCasillas(lecturas) {
  if (!lecturas.length) return '';
  const votos = new Map();
  for (const { fecha, conf } of lecturas) {
    const cur = votos.get(fecha) || { fecha, suma: 0, max: 0, veces: 0 };
    cur.suma += Math.max(1, conf);
    cur.max = Math.max(cur.max, conf);
    cur.veces++;
    votos.set(fecha, cur);
  }
  return [...votos.values()].sort((a, b) => b.suma - a.suma || b.max - a.max || b.veces - a.veces)[0].fecha;
}

// En órdenes EsSalud SAP escaneadas, PSM 3 a veces omite la línea de código/descripción justo bajo la raya de cabecera.
async function recuperarTablaEsSalud(w, p) {
  const hdrIdx = p.filas.findIndex(f => {
    const t = f.join(' ');
    return /\bmontototal\b/i.test(t) || (/\bcant\.?\b/i.test(t) && /\bprecio\b/i.test(t));
  });
  if (hdrIdx < 0) return;
  const esItemNum = f => /^(?:\d{1,3}(?:,\d{3})+|\d+)\s+(?:UN|UND|CJ|CAJ|PAR|KIT)\b/i.test(f.join(' '));
  const esCab = f => /\b(?:material|denominaci[oó]n|cant\.?|montototal|precio|unitario)\b/i.test(f.join(' '));
  const tieneCodODesc = f => f.some(s => /^\d{8,12}$/.test(s)) || f.some(s => /[A-Za-zÁÉÍÓÚÑáéíóúñ]{4,}/.test(s) && !esCab([s]));

  let itemIdx = -1;
  for (let i = hdrIdx + 1; i < p.filas.length; i++) {
    if (/\btotal\b/i.test(p.filas[i].join(' '))) break;
    if (esItemNum(p.filas[i]) && (i - 1 === hdrIdx || esCab(p.filas[i - 1]) || !tieneCodODesc(p.filas[i - 1]))) {
      itemIdx = i; break;
    }
  }
  if (itemIdx < 0) return;

  const hdrWords = p.words.filter(wd => /^(?:cant\.?|um|precio|unitario|montototal)$/i.test(limpiar(wd.text)));
  const itemFirst = p.filas[itemIdx][0];
  const itemWords = p.words.filter(wd => limpiar(wd.text) === itemFirst && (!hdrWords.length || wd.bbox.y0 > Math.max(...hdrWords.map(h => h.bbox.y1))));
  if (!hdrWords.length || !itemWords.length) return;

  const yTop = Math.max(...hdrWords.map(h => h.bbox.y1));
  const yBot = Math.min(...itemWords.map(it => it.bbox.y0));
  if (yBot - yTop < 12) return;

  const z = 2, pad = 16;
  const sw = Math.round(p.ancho * z), sh = Math.round((yBot - yTop) * z);
  const c = document.createElement('canvas'); c.width = sw; c.height = sh;
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, sw, sh);
  await p.pagina.render({ canvasContext: g, viewport: p.pagina.getViewport({ scale: p.escala * z, offsetX: 0, offsetY: -yTop * z }), intent: 'print' }).promise;
  // Borrar rayas horizontales de la tabla que confunden a Tesseract
  const d = g.getImageData(0, 0, sw, sh).data;
  g.fillStyle = '#fff';
  for (let j = 0; j < sh; j++) {
    let n = 0; for (let i = 0; i < sw; i++) { const k = (j * sw + i) * 4; if (d[k] + d[k + 1] + d[k + 2] < 495) n++; }
    if (n > sw * 0.45) g.fillRect(0, Math.max(0, j - 1), sw, 3);
  }
  const out = document.createElement('canvas'); out.width = sw + pad * 2; out.height = sh + pad * 2;
  const og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, out.width, out.height);
  og.drawImage(c, pad, pad);
  c.width = c.height = 0;

  await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  try {
    const { data: r } = await w.recognize(out);
    const rec = enFilas(r.words, p.alto * z).filter(f => tieneCodODesc(f) && !esCab(f));
    if (rec.length) p.filas.splice(itemIdx, 0, ...rec);
  } finally {
    out.width = out.height = 0;
    await w.setParameters({ tessedit_pageseg_mode: '3', tessedit_char_whitelist: '' });
  }
}

export async function leerImagen(pdfjs, data) {
  // Un lector nuevo por archivo: si se reutiliza, lo leído antes altera el resultado
  const w = await iniciar();
  const tarea = pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await tarea.promise;
    const paginas = [];
    // La primera hoja trae los datos generales y la última, el total.
    // Leer todas las páginas completas primero, antes de cambiar parámetros de Tesseract.
    for (const n of [...new Set([1, doc.numPages])]) {
      const pagina = await doc.getPage(n), base = pagina.getViewport({ scale: 1 }), escala = Math.min(200 / 72, 2400 / Math.max(base.width, base.height));
      const v = pagina.getViewport({ scale: escala }), c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
      await pagina.render({ canvasContext: c.getContext('2d'), viewport: v, intent: 'print' }).promise;
      const { data: r } = await w.recognize(c), filas = enFilas(r.words, c.height);
      paginas.push({ n, pagina, escala, ancho: c.width, alto: c.height, words: r.words, filas });
      c.width = c.height = 0;
    }
    for (const p of paginas) await recuperarTablaEsSalud(w, p);
    const lecturasFecha = [];
    for (const p of paginas) {
      if (p.filas.some(f => /orden de compra.*gu[ií]a/i.test(f.join(' ')))) {
        lecturasFecha.push(...await fechaEnCasillas(w, p.pagina, p.words, p.escala, p.ancho, p.alto));
      }
    }
    const f = elegirFechaCasillas(lecturasFecha);
    const salida = [];
    if (f) salida.push(['Dia Mes Año'], [f]);
    for (const p of paginas) salida.push(...p.filas);
    return salida;
  } finally { tarea.destroy(); w.terminate(); }
}
