// Lee PDF escaneados (fotos de hojas) dentro del navegador. Nada sale de la computadora.
let motor = null;
const ruta = r => new URL('./ocr/' + r, import.meta.url).href;
async function iniciar() {
  const T = (await import('./ocr/tesseract.esm.min.js')).default;
  return T.createWorker('spa', 1, { workerPath: ruta('worker.min.js'), corePath: ruta('').replace(/\/$/, ''), langPath: ruta('').replace(/\/$/, ''), workerBlobURL: false, gzip: true });
}
export async function cerrarLector() {
  const m = motor; motor = null;
  if (m) { try { (await m).terminate(); } catch { /* no llegó a iniciar */ } }
}
const limpiar = s => s.replace(/[|\[\]{}()¡—_¦]+/g, ' ').trim();

function enFilas(palabras, alto) {
  const filas = [];
  for (const p of palabras) {
    const s = limpiar(p.text); if (!s) continue;
    const y = (p.bbox.y0 + p.bbox.y1) / 2, f = filas.find(f => Math.abs(f.y - y) < alto * 0.0055);
    const t = s.split(/\s+/).map((s, i) => ({ x: p.bbox.x0 + i, s }));
    if (f) f.t.push(...t); else filas.push({ y, t });
  }
  return filas.sort((a, b) => a.y - b.y).map(f => f.t.sort((a, b) => a.x - b.x).map(t => t.s));
}

// La fecha de las órdenes SIGA está en casillas: se amplía y se borran los bordes.
async function fechaEnCasillas(w, pagina, palabras, escala, ancho, alto) {
  const cab = palabras.filter(p => p.bbox.y1 < alto * 0.25 && p.bbox.x0 > ancho * 0.6);
  const a = cab.find(p => /a[ñn]o/i.test(p.text)) || cab.find(p => /\bmes\b/i.test(p.text));
  if (!a) return '';
  const z = 2, x = Math.max(0, a.bbox.x1 - ancho * 0.115), y = a.bbox.y1 + alto * 0.0015;
  const c = document.createElement('canvas'); c.width = Math.round(ancho * 0.135 * z); c.height = Math.round(alto * 0.0165 * z);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await pagina.render({ canvasContext: g, viewport: pagina.getViewport({ scale: escala * z, offsetX: -x * z, offsetY: -y * z }), intent: 'print' }).promise;
  const W = c.width, H = c.height, d = g.getImageData(0, 0, W, H).data, negro = (i, j) => d[(j * W + i) * 4] < 150;
  const cols = [], fils = [];
  for (let i = 0; i < W; i++) { let n = 0; for (let j = 0; j < H; j++) n += negro(i, j); if (n > H * 0.5) cols.push(i); }
  for (let j = 0; j < H; j++) { let n = 0; for (let i = 0; i < W; i++) n += negro(i, j); if (n > W * 0.5) fils.push(j); }
  g.fillStyle = '#fff'; for (const i of cols) g.fillRect(i - 6, 0, 18, H); for (const j of fils) g.fillRect(0, j - 2, W, 5);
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
  motor ||= iniciar();
  let w; try { w = await motor; } catch (e) { motor = null; throw e; }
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
  } finally { tarea.destroy(); }
}
