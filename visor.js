// Muestra un PDF en una ventana sobre la misma página.
const $ = s => document.querySelector(s);
let doc = null, zoom = 1, turno = 0;

async function dibujar(pdfjs) {
  const mio = ++turno, hojas = $('#hojas'), ancho = Math.min(hojas.clientWidth - 32, 1000) * zoom, dpr = Math.min(window.devicePixelRatio || 1, 2);
  $('#zoom').textContent = Math.round(zoom * 100) + '%';
  const alto = hojas.scrollHeight, pos = alto ? hojas.scrollTop / alto : 0, nuevas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const pagina = await doc.getPage(n); if (mio !== turno) return;
    const base = pagina.getViewport({ scale: 1 }), v = pagina.getViewport({ scale: ancho / base.width * dpr }), c = document.createElement('canvas');
    c.width = Math.round(v.width); c.height = Math.round(v.height); c.style.width = ancho + 'px'; c.setAttribute('aria-label', `Hoja ${n} de ${doc.numPages}`);
    nuevas.push({ pagina, v, c });
  }
  hojas.replaceChildren(...nuevas.map(h => h.c)); hojas.scrollTop = pos * hojas.scrollHeight;
  for (const { pagina, v, c } of nuevas) {
    await pagina.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    if (mio !== turno) return;
  }
}
const cambiarZoom = (pdfjs, z) => { zoom = Math.min(3, Math.max(0.5, z)); if (doc) dibujar(pdfjs); };

export function prepararVisor(pdfjs) {
  const d = $('#visor');
  $('#cerrarVisor').onclick = () => d.close();
  $('#menos').onclick = () => cambiarZoom(pdfjs, zoom - 0.25);
  $('#mas').onclick = () => cambiarZoom(pdfjs, zoom + 0.25);
  d.onclick = e => { if (e.target === d) d.close(); };
  d.onclose = () => { turno++; doc?.loadingTask.destroy(); doc = null; $('#hojas').replaceChildren(); document.body.classList.remove('fijo'); };
}
export async function verPDF(pdfjs, titulo, detalle, obtener) {
  const d = $('#visor'), hojas = $('#hojas'), mensaje = t => { const p = document.createElement('p'); p.textContent = t; hojas.replaceChildren(p); };
  $('#tituloVisor').textContent = titulo; $('#detalleVisor').textContent = detalle; mensaje('Abriendo el PDF…');
  zoom = 1; document.body.classList.add('fijo'); d.showModal();
  const mio = ++turno;
  try {
    const f = await obtener(), nuevo = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false, verbosity: 0 }).promise;
    if (mio !== turno) return nuevo.loadingTask.destroy();
    doc = nuevo; hojas.scrollTop = 0; await dibujar(pdfjs);
  } catch (e) {
    if (!d.open || (mio !== turno && doc === null)) return;
    console.warn(e); mensaje('No se pudo abrir el PDF. Comprueba que siga en la carpeta y presiona "Revisar ahora".');
  }
}
