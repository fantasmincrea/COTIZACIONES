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

// La cotización a la izquierda y sus órdenes a la derecha. En celular se ve una y se cambia con los botones
let docs = [], zoomD = 1, turnoD = 0;
async function dibujarDos(pdfjs) {
  const mio = ++turnoD, dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Los dos lados se dibujan a la vez, para que ninguno espere al otro
  await Promise.all(docs.map(async ({ caja, doc, donde }) => {
    if (!doc) return;
    // El lado oculto en celular mide cero: se usa el ancho del que se ve
    const ancho = Math.max(200, Math.min((caja.clientWidth || $('.hojasDoble').clientWidth) - 24, 1000)) * zoomD, nuevas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n); if (mio !== turnoD) return;
      const v = pagina.getViewport({ scale: ancho / pagina.getViewport({ scale: 1 }).width * dpr }), c = document.createElement('canvas');
      c.width = Math.round(v.width); c.height = Math.round(v.height); c.style.width = ancho + 'px'; c.setAttribute('aria-label', `Hoja ${n} de ${doc.numPages}`); nuevas.push([pagina, v, c]);
    }
    donde.replaceChildren(...nuevas.map(x => x[2]));
    for (const [pagina, viewport, c] of nuevas) { await pagina.render({ canvasContext: c.getContext('2d'), viewport }).promise; if (mio !== turnoD) return; }
  }));
}
export async function verDos(pdfjs, titulo, izquierda, derecha, S, esc) {
  const d = $('#doble'), lado = l => { d.dataset.lado = l; d.querySelectorAll('[data-lado]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lado === l)); };
  const z = n => { zoomD = Math.min(3, Math.max(0.5, zoomD + n)); dibujarDos(pdfjs); };
  $('#tituloDoble').textContent = titulo; zoomD = 1; docs = []; lado('a');
  d.querySelectorAll('[data-lado]').forEach(b => { b.onclick = () => lado(b.dataset.lado); });
  $('#menosD').onclick = () => z(-0.25); $('#masD').onclick = () => z(0.25); $('#cerrarDoble').onclick = () => d.close();
  d.onclick = e => { if (e.target === d) d.close(); };
  d.onclose = () => { turnoD++; docs.forEach(x => x.doc?.loadingTask.destroy()); docs = []; $('#ladoA').replaceChildren(); $('#ladoB').replaceChildren(); document.body.classList.remove('fijo'); };
  document.body.classList.add('fijo'); d.showModal();
  const mios = docs = [['#ladoA', izquierda], ['#ladoB', derecha]].flatMap(([id, l]) => {
    const caja = $(id); caja.replaceChildren(); caja.scrollTop = 0;
    return l.map(x => { const h = document.createElement('h3'), donde = document.createElement('div'); h.textContent = `${x.titulo} · ${x.detalle}`; donde.textContent = 'Abriendo…'; caja.append(h, donde); return { ...x, caja, donde, doc: null }; });
  });
  await Promise.all(mios.map(async x => {
    // Un Excel sin copia en PDF se muestra con los productos leídos
    if (!x.obtener) { x.donde.innerHTML = `<table><thead><tr><th>Producto</th><th>Cant.</th><th>Precio</th><th>Total</th></tr></thead><tbody>${x.items.map(i => `<tr><td>${esc(i.desc || '')}</td><td>${i.cant}</td><td>${S(i.precio)}</td><td>${S(i.total)}</td></tr>`).join('')}</tbody></table>`; return; }
    try {
      const nuevo = await pdfjs.getDocument({ data: new Uint8Array(await (await x.obtener()).arrayBuffer()), isEvalSupported: false, verbosity: 0 }).promise;
      if (docs !== mios) nuevo.loadingTask.destroy(); else x.doc = nuevo;
    } catch (e) { console.warn(e); x.donde.textContent = 'No se pudo abrir este documento. Comprueba que siga en la carpeta.'; }
  }));
  if (docs === mios) await dibujarDos(pdfjs);
}
