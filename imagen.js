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

// Detecta el ángulo de inclinación de la caja usando proyección horizontal de píxeles oscuros (inmune a bboxes de OCR).
function detectarAnguloCaja(src) {
  const W = src.width, H = src.height;
  const g = src.getContext('2d', { willReadFrequently: true });
  const d = g.getImageData(0, 0, W, H).data;
  const pts = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = (j * W + i) * 4;
      if (d[k] + d[k + 1] + d[k + 2] < 495) pts.push(i - W / 2, j - H / 2);
    }
  }
  if (pts.length < 160) return 0;
  let bestAng = 0, bestScore = -1;
  const maxBins = H + W;
  const bins = new Int32Array(maxBins);
  const off = Math.floor(maxBins / 2);
  const minBin = Math.max(30, Math.round(W * 0.25));
  for (let deg = -5; deg <= 5; deg += 0.25) {
    const rad = deg * Math.PI / 180, ca = Math.cos(-rad), sa = Math.sin(-rad);
    bins.fill(0);
    for (let p = 0; p < pts.length; p += 2) {
      const y = Math.round(pts[p] * sa + pts[p + 1] * ca) + off;
      if (y >= 0 && y < maxBins) bins[y]++;
    }
    let score = 0;
    for (let b = 0; b < maxBins; b++) { const v = bins[b]; if (v > minBin) score += v * v; }
    if (score > bestScore) { bestScore = score; bestAng = rad; }
  }
  return bestAng;
}

function binarizarCanvas(src, umbral) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    const v = gray < umbral ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Lee una casilla comparando su tinta con la forma de cada valor posible ("01"…"31"). El lector de texto confunde "17" con "07".
const MA = 48, MH = 32, moldes = new Map();
const caja = (tinta, W, H, x0, y0, x1, y1) => {
  // Reduce la zona a una cuadrícula fija promediando la tinta
  const r = new Float32Array(MA * MH), n = new Float32Array(MA * MH), fx = MA / (x1 - x0), fy = MH / (y1 - y0);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = Math.min(MH - 1, Math.floor((y - y0) * fy)) * MA + Math.min(MA - 1, Math.floor((x - x0) * fx)); r[k] += tinta[y * W + x]; n[k]++; }
  for (let i = 0; i < r.length; i++) r[i] = n[i] ? r[i] / n[i] : 0;
  // Se suaviza para que no importe si la tinta salió gruesa, fina o movida
  for (let v = 0; v < 2; v++) { const a = Float32Array.from(r); for (let y = 0; y < MH; y++) for (let x = 0; x < MA; x++) { let q = 0, k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (y + j >= 0 && y + j < MH && x + i >= 0 && x + i < MA) { q += a[(y + j) * MA + x + i]; k++; } r[y * MA + x] = q / k; } }
  let m = 0; for (let i = 0; i < r.length; i++) m += r[i]; m /= r.length;
  let q = 0; for (let i = 0; i < r.length; i++) { r[i] -= m; q += r[i] * r[i]; } q = Math.sqrt(q) || 1;
  for (let i = 0; i < r.length; i++) r[i] /= q;
  return { v: r, prop: (x1 - x0) / (y1 - y0) };
};
const tintaDe = c => { const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, t = new Float32Array(c.width * c.height); for (let i = 0; i < t.length; i++) t[i] = 255 - (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; return t; };
function molde(txt) {
  if (moldes.has(txt)) return moldes.get(txt);
  const c = document.createElement('canvas'); c.width = 60 * txt.length + 40; c.height = 120;
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.font = '90px Arial, Helvetica, "Liberation Sans", sans-serif'; g.fillText(txt, 20, 100);
  const t = tintaDe(c); let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (t[y * c.width + x] > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  const m = caja(t, c.width, c.height, x0, y0, x1, y1); moldes.set(txt, m); c.width = c.height = 0; return m;
}
function leerCasilla(c, posibles) {
  const W = c.width, H = c.height, t = tintaDe(c), orden = Float32Array.from(t).sort(), fondo = orden[Math.floor(orden.length / 2)], negro = orden[Math.floor(orden.length * 0.995)];
  if (negro - fondo < 40) return null;
  const corte = fondo + (negro - fondo) * 0.45, visto = new Uint8Array(W * H), piezas = [];
  for (let i = 0; i < t.length; i++) {
    if (visto[i] || t[i] < corte) continue;
    const pila = [i], p = { x0: W, y0: H, x1: 0, y1: 0 }; visto[i] = 1;
    while (pila.length) {
      const k = pila.pop(), x = k % W, y = (k - x) / W;
      p.x0 = Math.min(p.x0, x); p.x1 = Math.max(p.x1, x + 1); p.y0 = Math.min(p.y0, y); p.y1 = Math.max(p.y1, y + 1);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const a = x + dx, b = y + dy, j = b * W + a; if (a >= 0 && b >= 0 && a < W && b < H && !visto[j] && t[j] >= corte) { visto[j] = 1; pila.push(j); } }
    }
    piezas.push(p);
  }
  // Cifras: las piezas altas. Se descartan motas, restos del borde y esquinas redondeadas
  const alta = Math.max(0, ...piezas.filter(p => p.y1 - p.y0 < H * 0.75 && p.x1 - p.x0 < W * 0.85).map(p => p.y1 - p.y0));
  const buenas = piezas.filter(p => p.y1 - p.y0 >= Math.max(alta * 0.7, 12) && p.y1 - p.y0 < H * 0.75 && p.x1 - p.x0 < W * 0.85);
  if (!buenas.length) return null;
  const x0 = Math.min(...buenas.map(p => p.x0)), y0 = Math.min(...buenas.map(p => p.y0)), x1 = Math.max(...buenas.map(p => p.x1)), y1 = Math.max(...buenas.map(p => p.y1));
  const limpia = t.map(v => Math.min(1, Math.max(0, (v - fondo) / (negro - fondo)))), z = caja(limpia, W, H, x0, y0, x1, y1);
  const notas = posibles.map(txt => { const m = molde(txt); let s = 0; for (let i = 0; i < z.v.length; i++) s += z.v[i] * m.v[i]; return { txt, p: s * Math.sqrt(Math.min(z.prop / m.prop, m.prop / z.prop)) }; }).sort((a, b) => b.p - a.p);
  return { txt: notas[0].txt, p: notas[0].p, margen: notas[0].p - notas[1].p };
}
const DOS = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(2, '0'));
function fechaPorForma(celdas) {
  if (celdas.length !== 3) return null;
  const este = new Date().getFullYear(), r = [leerCasilla(celdas[0], DOS(1, 31)), leerCasilla(celdas[1], DOS(1, 12)), leerCasilla(celdas[2], Array.from({ length: este + 2 - 2015 }, (_, i) => String(2015 + i)))];
  if (r.some(x => !x)) return null;
  const [d, m, a] = r, f = new Date(Date.UTC(+a.txt, +m.txt - 1, +d.txt));
  if (f.getUTCDate() !== +d.txt) return null;
  return { fecha: `${d.txt} ${m.txt} ${a.txt}`, p: Math.min(...r.map(x => x.p)), margen: Math.min(...r.map(x => x.margen)) };
}

// La fecha de las órdenes SIGA está en una caja de 2 filas ("Dia | Mes | Año" / "DD | MM | YYYY").
// Recortamos la caja COMPLETA, la enderezamos por proyección de líneas, aislamos la fila inferior y las 3 celdas.
async function fechaEnCasillas(w, pagina, palabras, escala, ancho, alto) {
  const maxAnio = new Date().getFullYear() + 1;
  const anioOk = y => y >= 2015 && y <= maxAnio;
  const cab = palabras.filter(p => p.bbox.y1 < alto * 0.25 && p.bbox.x0 > ancho * 0.55);
  const anio = cab.find(p => /a[ñnh][oa]/i.test(limpiar(p.text)));
  const mes = cab.find(p => /^(?:mes|ies|es)$/i.test(limpiar(p.text)));
  const diaW = cab.find(p => /^(?:d[ií]a|g[ií]a|b[ií]a)$/i.test(limpiar(p.text)));
  const hallados = [diaW, mes, anio].filter(Boolean);

  const z = 3;
  let x, y, cropW, cropH;
  if (hallados.length) {
    const minY0 = Math.min(...hallados.map(h => h.bbox.y0));
    const maxY1 = Math.max(...hallados.map(h => h.bbox.y1));
    const rightRef = anio ? anio.bbox.x1 : mes ? mes.bbox.x1 + ancho * 0.045 : diaW.bbox.x1 + ancho * 0.09;
    const leftRef = diaW ? diaW.bbox.x0 : rightRef - ancho * 0.115;
    x = Math.max(0, leftRef - ancho * 0.02);
    y = Math.max(0, minY0 - alto * 0.015);
    cropW = Math.max(ancho * 0.15, (rightRef - leftRef) + ancho * 0.045);
    cropH = Math.max(alto * 0.058, (maxY1 - minY0) + alto * 0.04);
  } else {
    // Respaldo cuando "Dia Mes Año" no se leyó (ej. OC 915): anclar a la derecha del número de OC
    const ocNum = cab.find(p => /^0{2,}\d{2,6}$/.test(limpiar(p.text)));
    if (ocNum) {
      x = Math.max(0, ocNum.bbox.x1 - ancho * 0.005);
      y = Math.max(0, ocNum.bbox.y0 + alto * 0.005);
      cropW = ancho * 0.16;
      cropH = alto * 0.075;
    } else {
      x = Math.max(0, ancho * 0.72);
      y = Math.max(0, alto * 0.045);
      cropW = ancho * 0.22;
      cropH = alto * 0.085;
    }
  }
  cropW = Math.min(ancho - x, cropW);
  cropH = Math.min(alto - y, cropH);

  // Primero renderizar a escala 1 para estimar ángulo rápido (5 ms)
  const estC = document.createElement('canvas');
  estC.width = Math.max(1, Math.round(cropW));
  estC.height = Math.max(1, Math.round(cropH));
  const estG = estC.getContext('2d', { willReadFrequently: true });
  estG.fillStyle = '#fff'; estG.fillRect(0, 0, estC.width, estC.height);
  await pagina.render({ canvasContext: estG, viewport: pagina.getViewport({ scale: escala, offsetX: -x, offsetY: -y }), intent: 'print' }).promise;
  const ang = detectarAnguloCaja(estC);
  estC.width = estC.height = 0;

  // Renderizar recorte completo en alta resolución (z=3) y enderezar
  const rawC = document.createElement('canvas');
  rawC.width = Math.max(1, Math.round(cropW * z));
  rawC.height = Math.max(1, Math.round(cropH * z));
  const rg = rawC.getContext('2d', { willReadFrequently: true });
  rg.fillStyle = '#fff'; rg.fillRect(0, 0, rawC.width, rawC.height);
  await pagina.render({ canvasContext: rg, viewport: pagina.getViewport({ scale: escala * z, offsetX: -x * z, offsetY: -y * z }), intent: 'print' }).promise;

  const c = document.createElement('canvas'); c.width = rawC.width; c.height = rawC.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  if (Math.abs(ang) > 0.002) {
    g.save();
    g.translate(c.width / 2, c.height / 2);
    g.rotate(-ang);
    g.translate(-c.width / 2, -c.height / 2);
    g.drawImage(rawC, 0, 0);
    g.restore();
  } else {
    g.drawImage(rawC, 0, 0);
  }
  rawC.width = rawC.height = 0;

  const W = c.width, H = c.height, d = g.getImageData(0, 0, W, H).data;
  const negro = (i, j) => { const k = (j * W + i) * 4; return (d[k] + d[k + 1] + d[k + 2]) < 495; };

  // 1) Detectar rayas horizontales y elegir la última franja que tenga exactamente 3 celdas verticales (fila DD | MM | YYYY)
  const hLines = [];
  for (let j = 0; j < H; j++) {
    let n = 0; for (let i = 0; i < W; i++) n += negro(i, j);
    if (n > W * 0.36) hLines.push(j);
  }
  const hRuns = agruparRuns(hLines, 6);
  const medirVerticales = (a0, b0) => {
    const bh = Math.max(1, b0 - a0);
    const cols = [];
    for (let i = 0; i < W; i++) {
      let n = 0; for (let j = a0; j < b0; j++) n += negro(i, j);
      if (n > bh * 0.58) cols.push(i);
    }
    const vr = agruparRuns(cols, 6);
    const cds = [];
    if (vr.length >= 4) {
      for (let k = 0; k < vr.length - 1; k++) {
        const x0 = vr[k][1] + 5, x1 = vr[k + 1][0] - 4;
        if (x1 - x0 > W * 0.08) cds.push([x0, x1]);
      }
    }
    return { vr, cds };
  };

  let bandTop = 0, bandBot = H, vRuns = [], celdas = [];
  const pares = [];
  for (let k = 1; k < hRuns.length; k++) {
    const a0 = hRuns[k - 1][1] + 4, b0 = hRuns[k][0] - 4;
    if (b0 - a0 >= H * 0.12 && b0 - a0 <= H * 0.48) {
      pares.push({ a0, b0, ...medirVerticales(a0, b0) });
    }
  }
  const conTres = pares.filter(p => p.cds.length === 3);
  if (conTres.length) {
    const elegido = conTres[conTres.length - 1];
    bandTop = elegido.a0; bandBot = elegido.b0; vRuns = elegido.vr; celdas = elegido.cds;
  } else if (pares.length) {
    const mejor = [...pares].sort((a, b) => b.vr.length - a.vr.length || b.a0 - a.a0)[0];
    bandTop = mejor.a0; bandBot = mejor.b0; vRuns = mejor.vr; celdas = mejor.cds;
  } else {
    const m = medirVerticales(0, H);
    vRuns = m.vr; celdas = m.cds;
  }
  const bandH = Math.max(1, bandBot - bandTop);

  // 2) Borrar bordes horizontales y verticales
  g.fillStyle = '#fff';
  if (bandTop > 0) g.fillRect(0, 0, W, bandTop);
  if (bandBot < H) g.fillRect(0, bandBot, W, H - bandBot);
  for (const [x0, x1] of vRuns) g.fillRect(Math.max(0, x0 - 4), 0, (x1 - x0) + 9, H);
  if (vRuns.length >= 2) {
    g.fillRect(0, 0, vRuns[0][1] + 5, H);
    const ult = vRuns[vRuns.length - 1];
    g.fillRect(Math.max(0, ult[0] - 4), 0, W - Math.max(0, ult[0] - 4), H);
  }

  // 3) Extraer las 3 celdas individuales (Día, Mes, Año) con amplio margen blanco
  const pad = 28, gap = 36;
  const cellCvs = [];
  const out = document.createElement('canvas');
  let og;
  if (celdas.length === 3) {
    const totW = celdas.reduce((s, [a0, b0]) => s + (b0 - a0), 0) + gap * 2 + pad * 2;
    out.width = totW; out.height = bandH + pad * 2;
    og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, out.width, out.height);
    let cx = pad;
    for (const [a0, b0] of celdas) {
      og.drawImage(c, a0, bandTop, b0 - a0, bandH, cx, pad, b0 - a0, bandH);
      const cc = document.createElement('canvas'); cc.width = (b0 - a0) + pad * 2; cc.height = bandH + pad * 2;
      const cg = cc.getContext('2d'); cg.fillStyle = '#fff'; cg.fillRect(0, 0, cc.width, cc.height);
      cg.drawImage(c, a0, bandTop, b0 - a0, bandH, pad, pad, b0 - a0, bandH);
      cellCvs.push(cc);
      cx += (b0 - a0) + gap;
    }
  } else {
    out.width = W + pad * 2; out.height = bandH + pad * 2;
    og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, out.width, out.height);
    og.drawImage(c, 0, bandTop, W, bandH, pad, pad, W, bandH);
  }
  c.width = c.height = 0;

  const parseFecha = txt => {
    const m = txt.match(/(?<!\d)([0-3]?\d)\s+([01]?\d)\s+(20\d{2})(?!\d)/);
    if (!m) return '';
    const dd = +m[1], mm = +m[2], yyyy = +m[3];
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || !anioOk(yyyy)) return '';
    return `${String(dd).padStart(2, '0')} ${String(mm).padStart(2, '0')} ${yyyy}`;
  };

  const lecturas = [], forma = fechaPorForma(cellCvs);
  // Con la forma clara basta y además es más rápido. Si no, sus lecturas pesan junto a las del lector de texto
  if (forma && forma.p >= 0.65 && forma.margen >= 0.02) { out.width = out.height = 0; for (const cc of cellCvs) cc.width = cc.height = 0; return [{ fecha: forma.fecha, conf: 1000 }]; }
  if (forma) lecturas.push({ fecha: forma.fecha, conf: forma.p >= 0.5 && forma.margen >= 0.008 ? 500 : 100 });
  await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789 ' });
  try {
    // 1) Si aislamos las 3 celdas exactas, leer cada una con varios umbrales (130 adelgaza tinta gruesa como "6" vs "8")
    if (cellCvs.length === 3) {
      const vistos = new Map();
      for (const umbral of [0, 130, 165, 205]) {
        const partes = [];
        let confSum = 0;
        for (const cc of cellCvs) {
          const src = umbral ? binarizarCanvas(cc, umbral) : cc;
          try {
            const { data: res } = await w.recognize(src);
            partes.push((res.text || '').replace(/\D+/g, ''));
            confSum += res.confidence || 0;
          } finally { if (umbral) src.width = src.height = 0; }
        }
        const f = parseFecha(partes.join(' '));
        if (f) {
          lecturas.push({ fecha: f, conf: (confSum / 3) + (umbral ? 0 : 5) });
          const n = (vistos.get(f) || 0) + 1;
          vistos.set(f, n);
          if (n >= 2) break;
        }
      }
    }
    // 2) Leer la tira completa con los 3 modos clásicos
    for (const modo of ['7', '6', '11']) {
      await w.setParameters({ tessedit_pageseg_mode: modo });
      const { data: res } = await w.recognize(out);
      const f = parseFecha(res.text);
      if (f) lecturas.push({ fecha: f, conf: res.confidence || 0 });
    }
    // 3) Si aún no hay lectura válida, intentar suavizado/antialiasing (corrige escaneos pixelados 1-bit como "6" leído "8") y luego binarización
    if (!lecturas.length) {
      for (const blur of [2.5, 3, 2]) {
        const sm = document.createElement('canvas'); sm.width = out.width; sm.height = out.height;
        const sg = sm.getContext('2d'); sg.fillStyle = '#fff'; sg.fillRect(0, 0, sm.width, sm.height);
        sg.filter = `blur(${blur}px)`; sg.drawImage(out, 0, 0);
        try {
          await w.setParameters({ tessedit_pageseg_mode: '7' });
          const { data: res } = await w.recognize(sm);
          const f = parseFecha(res.text);
          if (f) lecturas.push({ fecha: f, conf: res.confidence || 0 });
        } finally { sm.width = sm.height = 0; }
      }
    }
    if (!lecturas.length) {
      for (const umbral of [130, 170, 205]) {
        const bw = binarizarCanvas(out, umbral);
        try {
          for (const modo of ['7', '6']) {
            await w.setParameters({ tessedit_pageseg_mode: modo });
            const { data: res } = await w.recognize(bw);
            const f = parseFecha(res.text);
            if (f) lecturas.push({ fecha: f, conf: res.confidence || 0 });
          }
        } finally { bw.width = bw.height = 0; }
        if (lecturas.length) break;
      }
    }
    return lecturas;
  } finally {
    out.width = out.height = 0;
    for (const cc of cellCvs) cc.width = cc.height = 0;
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
      const txtP = p.filas.map(f => f.join(' ')).join(' ');
      if (/orden\s+de\s+compra/i.test(txtP) && (/gu[ií]a/i.test(txtP) || /exp\.?\s*siaf/i.test(txtP) || /unidad\s+ejecutora/i.test(txtP))) {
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
