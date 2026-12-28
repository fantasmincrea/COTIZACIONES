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
  // Si los montos de la derecha caen unos píxeles más abajo que la cantidad, se unen a la fila anterior
  const esNum = s => /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s);
  const out = [];
  for (const f of filas) {
    const toks = f.t.sort((a, b) => a.x - b.x).map(t => t.s);
    const prev = out[out.length - 1];
    if (prev && toks.length <= 2 && toks.every(esNum) && f.y - prev.y < alto * 0.018 && prev.toks.some(esNum)) {
      prev.toks.push(...toks);
    } else {
      out.push({ y: f.y, toks });
    }
  }
  return out.map(f => f.toks);
}

// La fecha de las órdenes SIGA está en casillas: se amplía y se borran los bordes.
async function fechaEnCasillas(w, pagina, palabras, escala, ancho, alto) {
  const cab = palabras.filter(p => p.bbox.y1 < alto * 0.25 && p.bbox.x0 > ancho * 0.6);
  const anio = cab.find(p => /a[ñnh][oa]/i.test(p.text));
  const a = anio || cab.find(p => /\bmes\b/i.test(p.text));
  if (!a) return '';
  const z = 2, off = anio ? 0.12 : 0.085;
  const x = Math.max(0, a.bbox.x1 - ancho * off), y = a.bbox.y1 + alto * 0.0015;
  const c = document.createElement('canvas'); c.width = Math.round(ancho * 0.14 * z); c.height = Math.round(alto * 0.019 * z);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await pagina.render({ canvasContext: g, viewport: pagina.getViewport({ scale: escala * z, offsetX: -x * z, offsetY: -y * z }), intent: 'print' }).promise;
  const W = c.width, H = c.height, d = g.getImageData(0, 0, W, H).data, negro = (i, j) => d[(j * W + i) * 4] < 150;
  const cols = [], fils = [];
  for (let i = 0; i < W; i++) { let n = 0; for (let j = 0; j < H; j++) n += negro(i, j); if (n > H * 0.55) cols.push(i); }
  for (let j = 0; j < H; j++) { let n = 0; for (let i = 0; i < W; i++) n += negro(i, j); if (n > W * 0.5) fils.push(j); }
  g.fillStyle = '#fff'; for (const i of cols) g.fillRect(i - 2, 0, 5, H); for (const j of fils) g.fillRect(0, j - 2, W, 5);
  await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '0123456789 ' });
  try {
    for (const modo of ['6', '7', '11']) {
      await w.setParameters({ tessedit_pageseg_mode: modo });
      const m = (await w.recognize(c)).data.text.match(/(\d{2})\s*(\d{2})\s*(20\d{2})/);
      if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) return `${m[1]} ${m[2]} ${m[3]}`;
    }
    return '';
  } finally { await w.setParameters({ tessedit_pageseg_mode: '3', tessedit_char_whitelist: '' }); }
}

export async function leerImagen(pdfjs, data) {
  // Un lector nuevo por archivo: si se reutiliza, lo leído antes altera el resultado
  const w = await iniciar();
  const tarea = pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await tarea.promise, salida = [];
    // La primera hoja trae los datos generales y la última, el total
    for (const n of [...new Set([1, doc.numPages])]) {
      const pagina = await doc.getPage(n), base = pagina.getViewport({ scale: 1 }), escala = Math.min(200 / 72, 2400 / Math.max(base.width, base.height));
      const v = pagina.getViewport({ scale: escala }), c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
      await pagina.render({ canvasContext: c.getContext('2d'), viewport: v, intent: 'print' }).promise;
      const { data: r } = await w.recognize(c), filas = enFilas(r.words, c.height);
      if (n === 1 && filas.some(f => /orden de compra.*gu[ií]a/i.test(f.join(' ')))) {
        const f = await fechaEnCasillas(w, pagina, r.words, escala, c.width, c.height);
        if (f) filas.unshift(['Dia Mes Año'], [f]);
      }
      salida.push(...filas); c.width = c.height = 0;
    }
    return salida;
  } finally { tarea.destroy(); w.terminate(); }
}
