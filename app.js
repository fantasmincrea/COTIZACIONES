import * as pdfjs from './lib/pdf.min.js';
import { leerLineas, leerCotizacion, leerOrden, esOrden, sugerir, claveHospital } from './lector.js?v=3';
import { leerImagen, cerrarLector } from './imagen.js?v=3';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.js', import.meta.url).href;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = n => 'S/ ' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (g, c) => c ? (g / c * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%' : '–';
const MES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const nomMes = m => m ? MES[+m.slice(5) - 1] + ' ' + m.slice(0, 4) : 'Sin fecha';
const fechaCorta = f => f ? f.split('-').reverse().join('/') : 'Sin fecha';
const suma = (l, f) => Math.round(l.reduce((s, x) => s + (f(x) || 0), 0) * 100) / 100;
const vacio = () => ({ cotizaciones: [], ordenes: [], alias: {}, respaldo: '' });

let D = vacio(), vista = 'resumen', mes = 'todos', hosp = 'todos', ocupado = false;

// --- Guardado en este navegador ---
const abrir = () => new Promise((ok, mal) => {
  const r = indexedDB.open('cotizaciones', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('datos');
  r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
});
async function bd(modo, f) {
  const b = await abrir();
  try {
    return await new Promise((ok, mal) => {
      const t = b.transaction('datos', modo), r = f(t.objectStore('datos'));
      t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => mal(t.error);
    });
  } finally { b.close(); }
}
async function guardar() {
  try { await bd('readwrite', s => s.put(D, 'todo')); }
  catch { decir('No se pudo guardar en este navegador. Descarga un respaldo antes de cerrar la página.'); }
}
function decir(t) { const e = $('#estado'); e.textContent = t; e.hidden = !t; }

// --- Cálculos ---
const grupo = c => c.numero ? `${c.anio}|${c.numero}|${claveHospital(c.hospital)}` : c.id;
function calcular() {
  const vig = new Map(), porId = new Map();
  const peso = c => [c.preferida || 0, c.version || 0, c.alta || 0];
  for (const c of D.cotizaciones) {
    porId.set(c.id, c);
    const a = vig.get(grupo(c)), x = peso(c), y = a && peso(a), i = a ? x.findIndex((v, k) => v !== y[k]) : 0;
    if (!a || (i >= 0 && x[i] > y[i])) vig.set(grupo(c), c);
  }
  const ganado = new Map();
  for (const o of D.ordenes) {
    const c = porId.get(o.cotId); if (!c) continue;
    const v = vig.get(grupo(c)); if (!ganado.has(v.id)) ganado.set(v.id, []);
    ganado.get(v.id).push(o);
  }
  return { vigentes: [...vig.values()], porId, ganado,
    esVigente: c => vig.get(grupo(c)) === c, actual: id => { const c = porId.get(id); return c && vig.get(grupo(c)); } };
}
const enHosp = x => hosp === 'todos' || claveHospital(x.hospital) === hosp;
const enMes = x => mes === 'todos' || (x.fecha || '').slice(0, 7) === mes;
const montoOC = (k, c) => suma(k.ganado.get(c.id) || [], o => o.total);

function agrupar(k, lista, clave, nombre) {
  const g = new Map();
  for (const c of lista) {
    const id = clave(c); let r = g.get(id);
    if (!r) g.set(id, r = { id, nombre: nombre(c), n: 0, cot: 0, fav: 0, gan: 0 });
    r.n++; r.cot += c.total || 0; if (k.ganado.has(c.id)) r.fav++; r.gan += montoOC(k, c);
  }
  return [...g.values()];
}

// --- Vistas ---
function tablaGrupo(filas, titulo, accion) {
  const max = Math.max(1, ...filas.map(f => Math.max(f.cot, f.gan))), t = f => suma(filas, f);
  return `<div class="tabla"><table><thead><tr><th>${titulo}</th><th class="n">Cotizaciones</th><th class="n">Cotizado</th><th class="n">Favorables</th><th class="n">Ganado</th><th class="n">Efectividad</th><th><span class="mini">Ganado sobre cotizado</span></th></tr></thead><tbody>` +
    filas.map(f => `<tr><td><button class="t" data-${accion}="${esc(f.id)}">${esc(f.nombre)}</button></td><td class="n">${f.n}</td><td class="n">${S(f.cot)}</td><td class="n">${f.fav}</td><td class="n">${S(f.gan)}</td><td class="n">${pct(f.gan, f.cot)}</td>
    <td class="colbarra"><div class="pista" data-w="${f.cot / max * 100}" title="${esc(f.nombre)}: ganado ${S(f.gan)} de ${S(f.cot)}"><i data-w="${f.cot ? Math.min(100, f.gan / f.cot * 100) : 0}"></i></div></td></tr>`).join('') +
    `</tbody><tfoot><tr><td>Total general</td><td class="n">${t(f => f.n)}</td><td class="n">${S(t(f => f.cot))}</td><td class="n">${t(f => f.fav)}</td><td class="n">${S(t(f => f.gan))}</td><td class="n">${pct(t(f => f.gan), t(f => f.cot))}</td><td></td></tr></tfoot></table></div>`;
}
const zona = (tipo, txt, sub) => `<div class="soltar" data-zona="${tipo}"><p><strong>${txt}</strong></p><p class="mini">${sub}</p><button class="p" data-elegir="${tipo}">Elegir archivos PDF</button></div>`;

function verResumen(k) {
  const dHosp = k.vigentes.filter(enHosp), sel = dHosp.filter(enMes);
  if (!D.cotizaciones.length) return zona('cot', 'Arrastra aquí todas las cotizaciones y órdenes de compra del mes', 'Se leen en tu computadora. No se suben a internet.');
  const cot = suma(sel, c => c.total), gan = suma(sel, c => montoOC(k, c)), fav = sel.filter(c => k.ganado.has(c.id)).length;
  const oc = D.ordenes.filter(o => enHosp(o) && enMes(o)), sinRel = D.ordenes.filter(o => !k.porId.has(o.cotId)).length;
  const rev = k.vigentes.filter(c => c.avisos.length).length;
  let h = `<div class="cifras"><div><span>Cotizado</span><strong>${S(cot)}</strong><small>${sel.length} cotizaciones</small></div>
    <div><span>Ganado</span><strong>${S(gan)}</strong><small>Con orden de compra</small></div>
    <div><span>Efectividad</span><strong>${pct(gan, cot)}</strong><small>Del monto cotizado</small></div>
    <div><span>Favorables</span><strong>${fav} de ${sel.length}</strong><small>${pct(fav, sel.length)} de las cotizaciones</small></div></div>
    <p class="mini">Lo ganado se cuenta en el mes de la cotización. Órdenes con fecha de este periodo: ${oc.length}, por ${S(suma(oc, o => o.total))}.</p>`;
  if (sinRel) h += `<p class="nota">${sinRel} ${sinRel > 1 ? 'órdenes de compra no están relacionadas' : 'orden de compra no está relacionada'} con una cotización y no se cuentan como ganadas. <button class="t" data-vista="ordenes">Relacionar</button></p>`;
  if (rev) h += `<p class="nota">${rev} ${rev > 1 ? 'cotizaciones tienen' : 'cotización tiene'} datos por revisar. <button class="t" data-vista="cotizaciones">Revisar</button></p>`;
  const leyenda = '<p class="leyenda"><span><i></i>Cotizado</span><span><i class="g"></i>Ganado</span></p>';
  h += `<h2>Por hospital: ${mes === 'todos' ? 'todos los meses' : esc(nomMes(mes))}</h2>` + leyenda + tablaGrupo(agrupar(k, sel, c => claveHospital(c.hospital), c => c.hospital || 'Sin hospital').sort((a, b) => b.cot - a.cot), 'Hospital', 'hosp');
  h += '<h2>Por mes</h2>' + leyenda + tablaGrupo(agrupar(k, dHosp, c => c.fecha.slice(0, 7), c => nomMes(c.fecha.slice(0, 7))).sort((a, b) => b.id.localeCompare(a.id)), 'Mes', 'mes');
  return h + '<h2>Exportar</h2><div class="acciones"><button data-a="excel">Descargar para Excel</button><button data-a="imprimir">Imprimir o guardar en PDF</button></div>';
}

function verCotizaciones(k) {
  const l = D.cotizaciones.filter(c => enHosp(c) && enMes(c)).sort((a, b) => (b.avisos.length > 0) - (a.avisos.length > 0) || b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero));
  return zona('cot', 'Arrastra aquí las cotizaciones', 'Puedes soltar las 250 juntas. Las repetidas no se agregan.') +
    `<div class="acciones"><button data-a="nuevaCot">Agregar a mano</button>${hosp !== 'todos' ? '<button data-a="renombrar">Corregir nombre del hospital</button>' : ''}</div><h2>${l.length} cotizaciones</h2>` +
    (l.length ? `<div class="tabla"><table><thead><tr><th>Número</th><th>Fecha</th><th>Hospital</th><th class="n">Total</th><th class="n">Ganado</th><th></th></tr></thead><tbody>${l.map(c => {
      const v = k.esVigente(c);
      return `<tr class="${v ? '' : 'vieja'}"><td>${esc(c.numero || 'Sin número')}</td><td>${fechaCorta(c.fecha)}</td><td>${esc(c.hospital || 'Sin hospital')}<span class="mini">${esc(c.archivo)}</span>${c.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}${v ? '' : '<span class="mini">Versión anterior: no se suma</span>'}</td><td class="n">${S(c.total)}</td><td class="n">${v && k.ganado.has(c.id) ? S(montoOC(k, c)) : '–'}</td>
      <td>${c.avisos.length ? `<button class="t" data-ok="${c.id}">Está bien</button>` : ''}${v ? '' : `<button class="t" data-usar="${c.id}">Usar esta</button>`}<button class="t" data-editar="${c.id}">Editar</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p>No hay cotizaciones en este periodo.</p>');
}

function verOrdenes(k) {
  const l = D.ordenes.filter(o => enHosp(o) && enMes(o)).sort((a, b) => k.porId.has(a.cotId) - k.porId.has(b.cotId) || b.fecha.localeCompare(a.fecha));
  const fuera = D.ordenes.length - l.length;
  return zona('oc', 'Arrastra aquí las órdenes de compra', 'Las escaneadas también se leen, pero tardan más y debes comprobar los datos.') +
    `<div class="acciones"><button data-a="nuevaOC">Agregar a mano</button></div><h2>${l.length} órdenes de compra</h2>` + (fuera ? `<p class="mini">Hay ${fuera} más fuera del mes u hospital elegido.</p>` : '') +
    (l.length ? `<div class="tabla"><table><thead><tr><th>Orden</th><th>Fecha</th><th>Hospital</th><th class="n">Total</th><th>Cotización</th><th></th></tr></thead><tbody>${l.map(o => {
      const c = k.actual(o.cotId); let rel;
      if (c) rel = `${esc(c.numero || 'Sin número')} · ${esc(c.hospital)}<span class="mini">${fechaCorta(c.fecha)} · ${S(c.total)}</span><button class="t" data-soltar="${o.id}">Quitar relación</button>`;
      else {
        const s = sugerir(o, k.vigentes)[0];
        rel = (s && s.p >= 5 ? `Sugerida: ${esc(s.c.numero)} · ${esc(s.c.hospital)}<span class="mini">${S(s.c.total)} · ${esc(s.por.join(', '))}</span><button class="t" data-rel="${o.id}" data-cot="${s.c.id}">Confirmar</button>` : '<span class="mini av">⚠ Sin relacionar</span>') + `<button class="t" data-buscar="${o.id}">Elegir otra</button>`;
      }
      return `<tr><td>${esc(o.numero || 'Sin número')}</td><td>${fechaCorta(o.fecha)}</td><td>${esc(o.hospital || 'Sin hospital')}<span class="mini">${esc(o.archivo)}</span>${o.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}</td><td class="n">${S(o.total)}</td><td>${rel}</td><td>${o.avisos.length ? `<button class="t" data-ok="${o.id}">Está bien</button>` : ''}<button class="t" data-editar="${o.id}">Editar</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p>No hay órdenes en este periodo.</p>');
}

const verRespaldo = () => `<h2>Copia de respaldo</h2><p>Los datos viven solo en este navegador. Si borras su historial o cambias de computadora, los pierdes: descarga una copia cada vez que termines de cargar.</p>
  <p>Último respaldo: ${D.respaldo ? esc(D.respaldo) : 'ninguno'}</p>
  <div class="acciones"><button class="p" data-a="bajar">Descargar respaldo</button><button data-a="subir">Recuperar un respaldo</button><button class="peligro" data-a="borrarTodo">Borrar todos los datos</button></div>`;

function pintar() {
  const k = calcular(), todos = [...D.cotizaciones, ...D.ordenes];
  const meses = [...new Set(todos.map(x => x.fecha.slice(0, 7)))].sort().reverse(), hs = new Map();
  for (const x of todos) if (!hs.has(claveHospital(x.hospital))) hs.set(claveHospital(x.hospital), x.hospital || 'Sin hospital');
  if (mes !== 'todos' && !meses.includes(mes)) mes = 'todos';
  if (hosp !== 'todos' && !hs.has(hosp)) hosp = 'todos';
  const op = (v, t, a) => `<option value="${esc(v)}"${v === a ? ' selected' : ''}>${esc(t)}</option>`;
  $('#mes').innerHTML = op('todos', 'Todos', mes) + meses.map(m => op(m, nomMes(m), mes)).join('');
  const orden = [...hs].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  $('#hospital').innerHTML = op('todos', 'Todos', hosp) + orden.map(([v, t]) => op(v, t, hosp)).join('');
  $('#hospitales').innerHTML = orden.map(([, t]) => `<option value="${esc(t)}">`).join('');
  $('.barra').hidden = vista === 'respaldo' || !todos.length;
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.vista === vista));
  $('#vista').innerHTML = { resumen: verResumen, cotizaciones: verCotizaciones, ordenes: verOrdenes, respaldo: verRespaldo }[vista](k);
  document.querySelectorAll('[data-w]').forEach(e => { e.style.width = e.dataset.w + '%'; });
}
const cambio = async () => { pintar(); await guardar(); };

// --- Carga de PDF ---
async function cargar(files, tipo) {
  if (ocupado) return decir('Espera a que termine la carga actual.');
  files = [...files]; const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
  if (!pdfs.length) return decir('Solo se pueden leer archivos PDF.');
  ocupado = true; let bien = 0, rep = 0; const mal = []; let otro = 0, fotos = 0;
  try {
    for (const [i, f] of pdfs.entries()) {
      decir(`Leyendo ${i + 1} de ${pdfs.length}: ${f.name}`);
      const huella = f.name + '|' + f.size;
      const previo = [...D.cotizaciones, ...D.ordenes].find(x => x.huella === huella);
      // Las escaneadas que quedaron vacías en una carga anterior se vuelven a leer
      if (previo && !(!previo.total && previo.avisos.some(a => /escaneado/.test(a)))) { rep++; continue; }
      try {
        let lineas = await leerLineas(pdfjs, new Uint8Array(await f.arrayBuffer())), imagen = false;
        if (lineas.flat().join('').length < 40) {
          decir(`Leyendo la imagen ${i + 1} de ${pdfs.length} (tarda unos segundos): ${f.name}`);
          try { lineas = await leerImagen(pdfjs, new Uint8Array(await f.arrayBuffer())); imagen = true; fotos++; } catch (e) { console.warn('No se pudo leer la imagen', e); }
        }
        // Si una orden cae entre las cotizaciones, se guarda donde corresponde
        const real = esOrden(lineas, f.name) ? 'oc' : lineas.some(l => /cotizaci[oó]n/i.test(l.join(' '))) ? 'cot' : tipo;
        if (real !== tipo) otro++;
        const x = (real === 'cot' ? leerCotizacion : leerOrden)(lineas, f.name, imagen), lista = real === 'cot' ? D.cotizaciones : D.ordenes;
        x.hospital = D.alias[claveHospital(x.hospital)] || x.hospital;
        const nuevo = { ...x, id: previo?.id || crypto.randomUUID(), huella, alta: Date.now() + i };
        if (previo) { if (previo.cotId) nuevo.cotId = previo.cotId; for (const l of [D.cotizaciones, D.ordenes]) if (l.includes(previo)) l.splice(l.indexOf(previo), 1); }
        lista.push(nuevo); bien++;
      } catch { mal.push(f.name); }
    }
  } finally { ocupado = false; cerrarLector(); }
  await cambio();
  decir(`${bien} agregados.` + (fotos ? ` ${fotos} se leyeron de una imagen: compruébalos.` : '') + (otro ? ` ${otro} se guardaron en ${tipo === 'cot' ? 'Órdenes de compra' : 'Cotizaciones'}.` : '') + (rep ? ` ${rep} ya estaban cargados.` : '') + (files.length > pdfs.length ? ` ${files.length - pdfs.length} no eran PDF.` : '') + (mal.length ? ` No se pudieron leer: ${mal.join(', ')}.` : ''));
}

// --- Edición ---
function editar(x, tipo) {
  const nuevo = !x; x = x || { id: crypto.randomUUID(), archivo: 'Agregado a mano', numero: '', anio: '', fecha: '', hospital: '', total: 0, items: [], avisos: [], alta: Date.now(), version: 0 };
  const d = $('#dialogo');
  d.innerHTML = `<form method="dialog"><h2>${nuevo ? 'Agregar' : 'Editar'} ${tipo === 'cot' ? 'cotización' : 'orden de compra'}</h2>
    <label>Número<input name="numero" value="${esc(x.numero)}"></label><label>Fecha<input name="fecha" type="date" required value="${esc(x.fecha)}"></label>
    <label>Hospital<input name="hospital" list="hospitales" required value="${esc(x.hospital)}"></label><label>Total S/ con IGV<input name="total" type="number" step="0.01" min="0.01" required value="${x.total || ''}"></label>
    <div class="acciones"><button class="p" value="ok">Guardar</button><button value="no" formnovalidate>Cancelar</button>${nuevo ? '' : '<button class="peligro" value="borrar" formnovalidate>Eliminar</button>'}</div></form>`;
  d.returnValue = '';
  d.onclose = async () => {
    const lista = tipo === 'cot' ? D.cotizaciones : D.ordenes;
    if (d.returnValue === 'borrar' && confirm('¿Eliminar este registro? No se puede deshacer.')) lista.splice(lista.indexOf(x), 1);
    else if (d.returnValue === 'ok') {
      const f = new FormData(d.querySelector('form'));
      Object.assign(x, { numero: f.get('numero').trim(), fecha: f.get('fecha'), hospital: f.get('hospital').trim(), total: Number(f.get('total')), avisos: [] });
      x.anio = x.anio || x.fecha.slice(0, 4);
      if (nuevo) lista.push(x);
    } else return;
    await cambio();
  };
  d.showModal();
}
function elegirCot(o) {
  const l = sugerir(o, calcular().vigentes), d = $('#dialogo');
  if (!l.length) return decir('Primero carga las cotizaciones.');
  d.innerHTML = `<form method="dialog"><h2>¿A qué cotización corresponde?</h2><p>Orden ${esc(o.numero)} · ${esc(o.hospital)} · ${S(o.total)}</p>
    <label>Buscar por número, hospital o monto<input id="filtro"></label><label>Cotización<select name="cot" size="8"></select></label>
    <div class="acciones"><button class="p" value="ok">Relacionar</button><button value="no">Cancelar</button></div></form>`;
  const sel = d.querySelector('select'), llenar = () => {
    const q = claveHospital($('#filtro').value);
    sel.innerHTML = l.filter(s => claveHospital(`${s.c.numero} ${s.c.hospital} ${S(s.c.total)}`).includes(q)).map((s, i) => `<option value="${s.c.id}"${i ? '' : ' selected'}>${esc(s.c.numero)} · ${esc(s.c.hospital)} · ${S(s.c.total)} · ${fechaCorta(s.c.fecha)}</option>`).join('');
  };
  llenar(); $('#filtro').oninput = llenar; d.returnValue = '';
  d.onclose = async () => { if (d.returnValue === 'ok' && sel.value) { o.cotId = sel.value; await cambio(); } };
  d.showModal();
}

// --- Descargas ---
function bajar(partes, nombre, tipo) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(partes, { type: tipo })); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function excel() {
  const k = calcular(), limpio = v => typeof v === 'number' ? v.toFixed(2) : String(v ?? '').replace(/[\t\r\n]+/g, ' ').replace(/^([=+\-@])/, "'$1");
  const filas = [['Mes', 'Fecha', 'Número', 'Hospital', 'Cotizado S/', 'Favorable', 'Ganado S/', 'Órdenes de compra', 'Archivo']];
  for (const c of k.vigentes.filter(c => enHosp(c) && enMes(c)).sort((a, b) => a.fecha.localeCompare(b.fecha)))
    filas.push([nomMes(c.fecha.slice(0, 7)), fechaCorta(c.fecha), c.numero, c.hospital, c.total, k.ganado.has(c.id) ? 'Sí' : 'No', montoOC(k, c), (k.ganado.get(c.id) || []).map(o => o.numero).join(' / '), c.archivo]);
  const t = '\ufeff' + filas.map(f => f.map(limpio).join('\t')).join('\r\n'), b = new Uint8Array(t.length * 2);
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); b[i * 2] = c & 255; b[i * 2 + 1] = c >> 8; }
  bajar([b], `cotizaciones-${mes}.csv`, 'text/csv');
}
async function recuperar(f) {
  try {
    const r = JSON.parse(await f.text()), valido = x => x && typeof x.id === 'string' && /^[\w-]+$/.test(x.id) && typeof x.fecha === 'string' && typeof x.numero === 'string' && typeof x.hospital === 'string' && Number.isFinite(x.total) && Array.isArray(x.items) && Array.isArray(x.avisos);
    if (![r.cotizaciones, r.ordenes].every(l => Array.isArray(l) && l.every(valido))) throw 0;
    if (todosN() && !confirm('Esto reemplaza los datos actuales por los del respaldo. ¿Continuar?')) return;
    D = { ...vacio(), ...r }; await cambio(); decir('Respaldo recuperado.');
  } catch { decir('Ese archivo no es un respaldo válido de esta página.'); }
}
const todosN = () => D.cotizaciones.length + D.ordenes.length;

const acciones = {
  nuevaCot: () => editar(null, 'cot'), nuevaOC: () => editar(null, 'oc'), excel, imprimir: () => print(),
  bajar: async () => { D.respaldo = new Date().toLocaleString('es-PE'); bajar([JSON.stringify(D)], `respaldo-cotizaciones-${new Date().toISOString().slice(0, 10)}.json`, 'application/json'); await cambio(); },
  subir: () => $('#archivoRespaldo').click(),
  borrarTodo: async () => { if (confirm('¿Borrar todas las cotizaciones y órdenes de este navegador? No se puede deshacer.')) { D = vacio(); await cambio(); decir('Datos borrados.'); } },
  renombrar: async () => {
    const viejo = hosp, n = prompt('Nombre correcto. Si ya existe, ambos hospitales se unen:', $('#hospital').selectedOptions[0].text);
    if (!n || !n.trim()) return;
    for (const x of [...D.cotizaciones, ...D.ordenes]) if (claveHospital(x.hospital) === viejo) x.hospital = n.trim();
    for (const a in D.alias) if (claveHospital(D.alias[a]) === viejo) D.alias[a] = n.trim();
    if (viejo) D.alias[viejo] = n.trim();
    hosp = claveHospital(n); await cambio();
  }
};
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.closest('dialog')) return;
  const t = b.dataset, orden = id => D.ordenes.find(o => o.id === id), cot = id => D.cotizaciones.find(c => c.id === id);
  if (t.vista) { vista = t.vista; decir(''); pintar(); scrollTo(0, 0); }
  else if (t.elegir) $(t.elegir === 'cot' ? '#archivosCot' : '#archivosOC').click();
  else if (t.a) acciones[t.a]();
  else if ('hosp' in t) { hosp = t.hosp; vista = 'cotizaciones'; pintar(); scrollTo(0, 0); }
  else if ('mes' in t) { mes = t.mes; pintar(); scrollTo(0, 0); }
  else if (t.editar) editar(cot(t.editar) || orden(t.editar), cot(t.editar) ? 'cot' : 'oc');
  else if (t.ok) { (cot(t.ok) || orden(t.ok)).avisos = []; await cambio(); }
  else if (t.usar) { cot(t.usar).preferida = Date.now(); await cambio(); }
  else if (t.rel) { orden(t.rel).cotId = t.cot; await cambio(); }
  else if (t.soltar) { delete orden(t.soltar).cotId; await cambio(); }
  else if (t.buscar) elegirCot(orden(t.buscar));
});
$('#mes').onchange = e => { mes = e.target.value; pintar(); };
$('#hospital').onchange = e => { hosp = e.target.value; pintar(); };
for (const [id, f] of [['#archivosCot', l => cargar(l, 'cot')], ['#archivosOC', l => cargar(l, 'oc')], ['#archivoRespaldo', l => recuperar(l[0])]])
  $(id).onchange = async e => { const l = [...e.target.files]; e.target.value = ''; if (l.length) await f(l); };
for (const ev of ['dragover', 'dragleave', 'drop']) document.addEventListener(ev, e => {
  e.preventDefault(); const z = e.target.closest?.('.soltar');
  document.querySelectorAll('.soltar').forEach(x => x.classList.toggle('encima', ev === 'dragover' && x === z));
  if (ev === 'drop' && z) cargar(e.dataTransfer.files, z.dataset.zona);
});

try { D = { ...vacio(), ...(await bd('readonly', s => s.get('todo'))) }; } catch { decir('Este navegador no permite guardar datos. Evita el modo incógnito.'); }
navigator.storage?.persist?.();
pintar();
