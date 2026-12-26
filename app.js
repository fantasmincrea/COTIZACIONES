import * as pdfjs from './lib/pdf.min.js';
import { leerLineas, leerCotizacion, leerOrden, esOrden, sugerir, claveHospital } from './lector.js?v=7';
import { buscarFecha } from './fechas.js?v=7';
import { prepararVisor, verPDF } from './visor.js?v=7';
import { montarRueda, girar } from './rueda.js?v=7';
import { leerImagen } from './imagen.js?v=7';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.js', import.meta.url).href;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = n => 'S/ ' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (g, c) => c ? (g / c * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%' : '–';
const MES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const nomMes = m => m ? MES[+m.slice(5) - 1] + ' ' + m.slice(0, 4) : 'Sin fecha';
const fechaCorta = f => f ? f.split('-').reverse().join('/') : 'Sin fecha';
const suma = (l, f) => Math.round(l.reduce((s, x) => s + (f(x) || 0), 0) * 100) / 100;
const vacio = () => ({ cotizaciones: [], ordenes: [], alias: {} });

let D = vacio(), vista = 'resumen', anio = 'todos', mes = 'todos', hosp = 'todos', est = 'todas', orden = 'nueva', busca = '', enRueda = '', ocupado = false;
let carpeta = null, permiso = false, ultima = null;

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
// Si la página está abierta en dos pestañas, ambas muestran lo último guardado
const aviso = new BroadcastChannel('cotizaciones');
const traer = async () => {
  D = { ...vacio(), ...(await bd('readonly', s => s.get('todo'))) };
  // Vale la fecha escrita en el documento: se quita la advertencia de versiones anteriores
  for (const c of D.cotizaciones) c.avisos = c.avisos.filter(a => !a.startsWith('La fecha interna es de'));
};
aviso.onmessage = async () => { if (!ocupado && !$('#dialogo').open) { await traer(); pintar(); } };
async function guardar() {
  try { await bd('readwrite', s => s.put(D, 'todo')); aviso.postMessage(1); }
  catch { decir('No se pudo guardar en este navegador. Revisa que no estés en modo incógnito.'); }
}
function decir(t) { const e = $('#estado'); e.textContent = t; e.hidden = !t; }

// --- Cálculos ---
// Lo que ya no está en la carpeta o se marcó como "no contar" se conserva, pero no se muestra ni se suma
const activos = l => l.filter(x => !x.fuera && !x.ignorado);
const cots = () => activos(D.cotizaciones), ords = () => activos(D.ordenes), todo = () => [...D.cotizaciones, ...D.ordenes];
const grupo = c => c.numero ? `${c.anio}|${c.numero}|${claveHospital(c.hospital)}` : c.id;
function calcular() {
  const vig = new Map(), porId = new Map();
  const peso = c => [c.preferida || 0, c.version || 0, c.alta || 0];
  for (const c of cots()) {
    porId.set(c.id, c);
    const a = vig.get(grupo(c)), x = peso(c), y = a && peso(a), i = a ? x.findIndex((v, k) => v !== y[k]) : 0;
    if (!a || (i >= 0 && x[i] > y[i])) vig.set(grupo(c), c);
  }
  const ganado = new Map();
  for (const o of ords()) {
    const c = porId.get(o.cotId); if (!c) continue;
    const v = vig.get(grupo(c)); if (!ganado.has(v.id)) ganado.set(v.id, []);
    ganado.get(v.id).push(o);
  }
  return { vigentes: [...vig.values()], porId, ganado,
    esVigente: c => vig.get(grupo(c)) === c, actual: id => { const c = porId.get(id); return c && vig.get(grupo(c)); } };
}
const enHosp = x => hosp === 'todos' || claveHospital(x.hospital) === hosp;
const enAnio = x => anio === 'todos' || (x.fecha || '').slice(0, 4) === anio;
const enMes = x => enAnio(x) && (mes === 'todos' || (x.fecha || '').slice(5, 7) === mes);
const periodo = () => mes === 'todos' ? (anio === 'todos' ? 'todos los años' : anio || 'sin fecha') : MES[+mes - 1].toLowerCase() + (anio === 'todos' ? ' de todos los años' : ' ' + anio);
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
  if (!cots().length) return '';
  const oc = ords().filter(o => enHosp(o) && enMes(o)), sinRel = ords().filter(o => !k.porId.has(o.cotId)).length;
  const rev = k.vigentes.filter(c => c.avisos.length).length;
  let h = `<p class="mini">Lo ganado se cuenta en el mes de la cotización. Órdenes con fecha de este periodo: ${oc.length}, por ${S(suma(oc, o => o.total))}.</p>`;
  if (sinRel) h += `<p class="nota">${sinRel} ${sinRel > 1 ? 'órdenes de compra no están relacionadas' : 'orden de compra no está relacionada'} con una cotización y no se cuentan como ganadas. <button class="t" data-vista="ordenes">Relacionar</button></p>`;
  if (rev) h += `<p class="nota">${rev} ${rev > 1 ? 'cotizaciones tienen' : 'cotización tiene'} datos por revisar. <button class="t" data-vista="cotizaciones">Revisar</button></p>`;
  if (!sel.length) return h;
  const leyenda = '<p class="leyenda"><span><i></i>Cotizado</span><span><i class="g"></i>Ganado</span></p>';
  h += `<h2>Por hospital: ${esc(periodo())}</h2>` + leyenda + tablaGrupo(agrupar(k, sel, c => claveHospital(c.hospital), c => c.hospital || 'Sin hospital').sort((a, b) => b.cot - a.cot), 'Hospital', 'hosp');
  h += '<h2>Por mes</h2>' + leyenda + tablaGrupo(agrupar(k, dHosp.filter(enAnio), c => c.fecha.slice(0, 7), c => nomMes(c.fecha.slice(0, 7))).sort((a, b) => b.id.localeCompare(a.id)), 'Mes', 'mes');
  return h + '<h2>Exportar</h2><div class="acciones"><button data-a="excel">Descargar para Excel</button><button data-a="imprimir">Imprimir o guardar en PDF</button></div>';
}

// --- Portada: el total del periodo y la rueda de hojas ---
const COLORES = ['#0b5a63', '#8c2f1b', '#27408f', '#6b2458', '#1d5c3f', '#7a4a08'];
const color = t => COLORES[[...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORES.length];
const chip = (t, c = '') => `<span class="chip ${c}">${t}</span>`;
const plural = (n, u, v) => `${n} ${n === 1 ? u : v}`;
let hojas = [];
function verPortada(k) {
  const sel = k.vigentes.filter(c => enHosp(c) && enMes(c)), cot = suma(sel, c => c.total), gan = suma(sel, c => montoOC(k, c)), fav = sel.filter(c => k.ganado.has(c.id)).length;
  hojas = [];
  if (!cots().length) return `<div class="titular"><h1>Cuánto cotizaste y cuánto ganaste, hospital por hospital</h1>${carpeta && permiso ? '<p>Aún no hay cotizaciones en la carpeta.</p>' : ''}</div>`;
  if (vista !== 'resumen') {
    const l = (vista === 'ordenes' ? ords() : cots()).filter(x => enHosp(x) && enMes(x));
    return `<div class="titular"><h1>${vista === 'ordenes' ? plural(l.length, 'orden de compra', 'órdenes de compra') : plural(l.length, 'cotización', 'cotizaciones')}</h1><p>${S(vista === 'ordenes' ? suma(l, o => o.total) : cot)} en ${esc(periodo())}${vista === 'ordenes' ? '' : ', sin repetir versiones'}</p></div>`;
  }
  const cab = `<div class="titular"><p>Cotizado en ${esc(periodo())}</p><h1 class="monto">${S(cot)}</h1>
    <dl><div><dt>Ganado</dt><dd>${S(gan)}</dd></div><div><dt>Efectividad del monto</dt><dd>${pct(gan, cot)}</dd></div><div><dt>Favorables</dt><dd>${fav} de ${sel.length}</dd></div></dl></div>`;
  if (!sel.length) return cab + `<p class="nada">No hay cotizaciones en ${esc(periodo())}${hosp === 'todos' ? '' : ' para este hospital'}. <button data-a="limpiar">Ver todas</button></p>`;
  // Con un hospital elegido, cada hoja es una de sus cotizaciones
  const n = new Set(sel.map(c => claveHospital(c.hospital))).size;
  hojas = hosp === 'todos'
    ? agrupar(k, sel, c => claveHospital(c.hospital), c => c.hospital || 'Sin hospital').sort((a, b) => b.cot - a.cot).map((g, i) => ({ id: g.id, color: COLORES[(i + (i && i === n - 1 && i % 6 === 0 ? 3 : 0)) % 6], hosp: g.id, arriba: plural(g.n, 'cotización', 'cotizaciones'), nombre: g.nombre, monto: g.cot, gan: g.gan, chip: g.fav ? chip(plural(g.fav, 'favorable', 'favorables'), 'si') : chip('Sin orden de compra'), accion: 'Ver sus cotizaciones' }))
    : sel.sort((a, b) => b.fecha.localeCompare(a.fecha)).map(c => ({ id: c.id, color: color(hosp), cot: c, arriba: fechaCorta(c.fecha), nombre: 'N.º ' + (c.numero || 'sin número'), monto: c.total, gan: montoOC(k, c), chip: k.ganado.has(c.id) ? chip('Favorable', 'si') : chip('Sin orden de compra'), accion: c.ruta && permiso ? 'Abrir el PDF' : 'Editar' }));
  return cab + `<div class="rueda" id="rueda" role="group" aria-label="${hosp === 'todos' ? 'Hospitales' : 'Cotizaciones del hospital'}, usa las flechas para girar"><div class="disco"></div>${hojas.map(h => `<button class="hoja"><span class="arriba">${esc(h.arriba)}</span><b>${esc(h.nombre)}</b><span class="precio">${S(h.monto)}</span><span class="pista"><i data-w="${h.monto ? Math.min(100, h.gan / h.monto * 100) : 0}"></i></span><span class="ganado">Ganado ${S(h.gan)}</span>${h.chip}<span class="accion">${h.accion}</span></button>`).join('')}</div>
    <div class="giro"><button data-girar="-1" aria-label="Anterior">‹</button><span id="lugar" aria-live="polite"></span><button data-girar="1" aria-label="Siguiente">›</button></div>`;
}
function ponerRueda() {
  const campo = c => document.documentElement.style.setProperty('--campo', c);
  if (!hojas.length) return campo(hosp === 'todos' ? COLORES[0] : color(hosp));
  montarRueda($('#rueda'), hojas.some(h => h.id === enRueda) ? hojas.findIndex(h => h.id === enRueda) : hojas.length < 8 ? Math.floor((hojas.length - 1) / 2) : 0, i => {
    enRueda = hojas[i].id; campo(hojas[i].color); $('#lugar').textContent = `${i + 1} de ${hojas.length}`;
  }, i => {
    const h = hojas[i];
    if ('hosp' in h) { hosp = h.hosp; cambiarVista('cotizaciones'); }
    else if (h.cot.ruta && permiso) verDoc(h.cot); else editar(h.cot, 'cot');
  });
}
// Cambio de sección con una franja diagonal
function cambiarVista(v) {
  if (v !== vista && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const f = $('#franja'); f.classList.remove('pasa'); f.offsetWidth; f.classList.add('pasa'); setTimeout(() => f.classList.remove('pasa'), 750);
  }
  vista = v; est = 'todas'; busca = ''; decir(''); pintar(); scrollTo(0, 0);
}
const verDoc = x => verPDF(pdfjs, x.archivo, `${x.numero || 'Sin número'} · ${x.hospital || 'Sin hospital'} · ${fechaCorta(x.fecha)} · ${S(x.total)}`, () => archivoDe(x));
// Orden y búsqueda de las listas; funcionan con cualquier año, mes y hospital elegidos
const ORDENES = {
  nueva: ['Fecha: más nueva primero', (a, b) => b.fecha.localeCompare(a.fecha)],
  antigua: ['Fecha: más antigua primero', (a, b) => (a.fecha || '9').localeCompare(b.fecha || '9')],
  mayor: ['Monto: de mayor a menor', (a, b) => b.total - a.total],
  menor: ['Monto: de menor a mayor', (a, b) => a.total - b.total],
  hospital: ['Hospital: de la A a la Z', (a, b) => a.hospital.localeCompare(b.hospital, 'es')],
  numero: ['Número: de menor a mayor', (a, b) => a.numero.localeCompare(b.numero, 'es', { numeric: true })]
};
const ordenar = l => l.sort((a, b) => ORDENES[orden][1](a, b) || ORDENES.nueva[1](a, b) || a.numero.localeCompare(b.numero));
const halla = x => { const t = claveHospital(busca), n = busca.replace(/[^\d]/g, ''); return !busca.trim() || (t && claveHospital(`${x.numero} ${x.hospital} ${x.archivo}`).includes(t)) || (n.length > 1 && !/[a-z]/i.test(busca) && (x.numero + '|' + (x.total || 0).toFixed(2)).replace(/[^\d|]/g, '').includes(n)); };
const herramientas = l => `<div class="acciones filtros"><label>Ordenar por <select id="orden">${Object.entries(ORDENES).map(([v, [t]]) => `<option value="${v}"${v === orden ? ' selected' : ''}>${t}</option>`).join('')}</select></label><label>Buscar <input id="busca" type="search" placeholder="Número, hospital o monto" value="${esc(busca)}"></label><span class="mini">${l.length} en la lista, por ${S(suma(l, x => x.total))}</span></div>`;
const estados = l => `<div class="estados" role="group" aria-label="Estado">${l.map(([id, t, n]) => `<button data-est="${id}" aria-pressed="${est === id}">${t} <b>${n}</b></button>`).join('')}</div>`;

const botonVer = x => x.ruta && carpeta && permiso ? `<button class="t" data-ver="${x.id}">Ver</button>` : '';
function verCotizaciones(k) {
  const base = cots().filter(c => enHosp(c) && enMes(c)), es = { todas: () => true, si: c => k.esVigente(c) && k.ganado.has(c.id), no: c => k.esVigente(c) && !k.ganado.has(c.id), revisar: c => c.avisos.length > 0 };
  const l = ordenar(base.filter(es[est]).filter(halla));
  return estados([['todas', 'Todas'], ['si', 'Favorables'], ['no', 'Sin orden'], ['revisar', 'Por revisar']].map(([i, t]) => [i, t, base.filter(es[i]).length])) + `<div class="acciones"><button data-a="nuevaCot">Agregar a mano</button>${hosp !== 'todos' ? '<button data-a="renombrar">Corregir nombre del hospital</button>' : ''}</div>` + herramientas(l) +
    (l.length ? `<div class="tabla"><table><thead><tr><th>Número</th><th>Fecha</th><th>Hospital</th><th class="n">Total</th><th class="n">Ganado</th><th></th></tr></thead><tbody>${l.map(c => {
      const v = k.esVigente(c);
      return `<tr class="${v ? '' : 'vieja'}"><td>${esc(c.numero || 'Sin número')}</td><td>${fechaCorta(c.fecha)}</td><td>${esc(c.hospital || 'Sin hospital')}<span class="mini">${esc(c.archivo)}</span>${c.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}${v ? '' : '<span class="mini">Versión anterior: no se suma</span>'}</td><td class="n">${S(c.total)}</td><td class="n">${!v ? '–' : k.ganado.has(c.id) ? chip('Favorable', 'si') + `<span class="mini">${S(montoOC(k, c))}</span>` : chip('Sin orden')}</td>
      <td>${c.avisos.length ? `<button class="t" data-ok="${c.id}">Está bien</button>` : ''}${v ? '' : `<button class="t" data-usar="${c.id}">Usar esta</button>`}<button class="t" data-editar="${c.id}">Editar</button>${botonVer(c)}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<p class="nada">No hay cotizaciones ${busca.trim() ? 'que coincidan con la búsqueda' : est === 'todas' ? 'en este periodo' : 'con este estado'}.</p>`);
}

function verOrdenes(k) {
  const base = ords().filter(o => enHosp(o) && enMes(o)), es = { todas: () => true, si: o => k.porId.has(o.cotId), no: o => !k.porId.has(o.cotId), revisar: o => o.avisos.length > 0 };
  const l = ordenar(base.filter(es[est]).filter(halla));
  const fuera = ords().length - base.length;
  return estados([['todas', 'Todas'], ['si', 'Relacionadas'], ['no', 'Sin relacionar'], ['revisar', 'Por revisar']].map(([i, t]) => [i, t, base.filter(es[i]).length])) + `<div class="acciones"><button data-a="nuevaOC">Agregar a mano</button></div>` + herramientas(l) + (fuera ? `<p class="mini">Hay ${fuera} más fuera del año, mes u hospital elegido.</p>` : '') +
    (l.length ? `<div class="tabla"><table><thead><tr><th>Orden</th><th>Fecha</th><th>Hospital</th><th class="n">Total</th><th>Cotización</th><th></th></tr></thead><tbody>${l.map(o => {
      const c = k.actual(o.cotId); let rel;
      if (c) rel = `${chip('Relacionada', 'si')} ${esc(c.numero || 'Sin número')} · ${esc(c.hospital)}<span class="mini">${fechaCorta(c.fecha)} · ${S(c.total)}</span><button class="t" data-soltar="${o.id}">Quitar relación</button>`;
      else {
        const s = sugerir(o, k.vigentes)[0];
        rel = (s && s.p >= 5 ? `Sugerida: ${esc(s.c.numero)} · ${esc(s.c.hospital)}<span class="mini">${S(s.c.total)} · ${esc(s.por.join(', '))}</span><button class="t" data-rel="${o.id}" data-cot="${s.c.id}">Confirmar</button>` : chip('Sin relacionar', 'ojo')) + `<button class="t" data-buscar="${o.id}">Elegir cotización</button>`;
      }
      return `<tr><td>${esc(o.numero || 'Sin número')}</td><td>${fechaCorta(o.fecha)}</td><td>${esc(o.hospital || 'Sin hospital')}<span class="mini">${esc(o.archivo)}</span>${o.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}</td><td class="n">${S(o.total)}</td><td>${rel}</td><td>${o.avisos.length ? `<button class="t" data-ok="${o.id}">Está bien</button>` : ''}<button class="t" data-editar="${o.id}">Editar</button>${botonVer(o)}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<p class="nada">No hay órdenes ${busca.trim() ? 'que coincidan con la búsqueda' : est === 'todas' ? 'en este periodo' : 'con este estado'}.</p>`);
}

const hora = f => f.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
function verCarpeta() {
  const ign = todo().filter(x => x.ignorado && !x.fuera).length;
  const extra = ign ? `<span class="mini">${ign} ${ign > 1 ? 'archivos marcados' : 'archivo marcado'} como "no contar". <button class="t" data-a="contar">Volver a contar</button></span>` : '';
  if (!puedeCarpeta) return zona('cot', 'Arrastra aquí las cotizaciones y órdenes de compra', 'Este navegador no puede leer una carpeta. Usa Chrome o Edge en una computadora para que se carguen solas.') + extra;
  if (!carpeta) return `<div class="soltar"><p><strong>Conecta la carpeta donde guardas tus PDF</strong></p><p class="mini">Se hace una sola vez. La página lee los archivos en tu computadora y no los sube a internet.</p><button class="p" data-a="conectar">Elegir carpeta</button></div>` + extra;
  if (!permiso) return `<div class="soltar"><p><strong>Chrome pide tu permiso para volver a leer la carpeta ${esc(carpeta.name)}</strong></p><p class="mini">Elige "Permitir en cada visita" para que no lo pregunte más.</p><button class="p" data-a="permitir">Dar permiso</button> <button data-a="conectar">Elegir otra carpeta</button></div>` + extra;
  return `<div class="fuente"><span><strong>Carpeta ${esc(carpeta.name)}</strong><span class="mini" id="revision">${textoRevision()}</span>${extra}</span><button data-a="revisar">Revisar ahora</button><button data-a="conectar">Cambiar carpeta</button></div>`;
}
const textoRevision = () => ultima ? `${cots().length} cotizaciones y ${ords().length} órdenes de compra. Se revisa sola cada 15 segundos (última vez: ${hora(ultima)})` : 'Revisando la carpeta…';

function pintar() {
  const k = calcular(), todos = [...cots(), ...ords()], foco = document.activeElement?.id === 'busca' && document.activeElement.selectionStart;
  const anios = [...new Set(['2026', '2027', '2028', '2029', '2030', ...todos.map(x => x.fecha.slice(0, 4))])].sort(), hs = new Map();
  for (const x of todos) if (!hs.has(claveHospital(x.hospital))) hs.set(claveHospital(x.hospital), x.hospital || 'Sin hospital');
  if (anio !== 'todos' && !anios.includes(anio)) anio = 'todos';
  if (anio === '') mes = 'todos';
  if (hosp !== 'todos' && !hs.has(hosp)) hosp = 'todos';
  const op = (v, t, a) => `<option value="${esc(v)}"${v === a ? ' selected' : ''}>${esc(t)}</option>`;
  $('#anio').innerHTML = op('todos', 'Todos', anio) + anios.filter(Boolean).map(a => op(a, a, anio)).join('') + (anios.includes('') ? op('', 'Sin fecha', anio) : '');
  $('#mes').innerHTML = op('todos', 'Todos', mes) + MES.map((m, i) => op(String(i + 1).padStart(2, '0'), m, mes)).join('');
  const orden = [...hs].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  $('#hospital').innerHTML = op('todos', 'Todos', hosp) + orden.map(([v, t]) => op(v, t, hosp)).join('');
  $('#hospitales').innerHTML = orden.map(([, t]) => `<option value="${esc(t)}">`).join('');
  $('.barra').hidden = !todos.length;
  document.body.classList.toggle('sin', !cots().length);
  $('#portada').innerHTML = verPortada(k);
  $('#carpeta').innerHTML = verCarpeta();
  // Mientras falta conectar la carpeta, el aviso va en la portada
  const sitio = todos.length && (!puedeCarpeta || (carpeta && permiso)) ? $('main') : $('#conexion');
  if ($('#carpeta').parentNode !== sitio) sitio.prepend($('#carpeta'));
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.vista === vista));
  $('#vista').innerHTML = { resumen: verResumen, cotizaciones: verCotizaciones, ordenes: verOrdenes}[vista](k);
  document.querySelectorAll('[data-w]').forEach(e => { e.style.width = e.dataset.w + '%'; });
  document.querySelectorAll('.tabla table').forEach(t => { const n = [...t.rows[0].cells].map(c => c.textContent); t.querySelectorAll('tbody td, tfoot td').forEach(c => { c.dataset.l = n[c.cellIndex]; }); });
  ponerRueda();
  if (foco !== false) { $('#busca')?.focus({ preventScroll: true }); $('#busca')?.setSelectionRange(foco, foco); }
}
const cambio = async () => { pintar(); await guardar(); };

// --- Lectura de PDF ---
async function leer(f, tipo, progreso) {
  const bytes = async () => new Uint8Array(await f.arrayBuffer());
  let lineas = await leerLineas(pdfjs, await bytes()), imagen = false;
  if (lineas.flat().join('').length < 40) {
    decir(`${progreso} Es una hoja escaneada: tarda unos segundos.`);
    try { lineas = await leerImagen(pdfjs, await bytes()); imagen = true; } catch (e) { console.warn('No se pudo leer la imagen', e); }
  }
  const conocida = lineas.some(l => /cotizaci[oó]n/i.test(l.join(' ')));
  const real = esOrden(lineas, f.name) ? 'oc' : conocida ? 'cot' : tipo || 'cot';
  const x = (real === 'cot' ? leerCotizacion : leerOrden)(lineas, f.name, imagen);
  // Si el texto no trae una fecha clara, puede estar dentro de una imagen de la hoja
  if (!x.fechaSegura && !imagen) {
    try { const g = buscarFecha(await leerImagen(pdfjs, await bytes()), f.name); if (g.segura) { x.avisos = x.avisos.filter(a => !/fecha/i.test(a)); x.fecha = g.fecha; if (real === 'cot') x.anio ||= g.fecha.slice(0, 4); if (g.aviso) x.avisos.push(g.aviso); } } catch (e) { console.warn(e); }
  }
  if (real === 'cot' && !conocida && !tipo) x.avisos.unshift('No se reconoce como cotización ni como orden de compra');
  x.hospital = D.alias[claveHospital(x.hospital)] || x.hospital;
  if (real === 'oc' && x.numero && ords().some(o => o.archivo !== f.name && o.numero === x.numero && claveHospital(o.hospital) === claveHospital(x.hospital)))
    x.avisos.push('Puede estar repetida: hay otra orden con el mismo número');
  return { x, real };
}
function anotar({ x, real }, previo, datos) {
  const destino = real === 'cot' ? D.cotizaciones : D.ordenes, otra = real === 'cot' ? D.ordenes : D.cotizaciones;
  if (previo) {
    Object.assign(previo, x, datos);
    if (otra.includes(previo)) { otra.splice(otra.indexOf(previo), 1); destino.push(previo); }
  } else destino.push({ ...x, ...datos, id: crypto.randomUUID(), alta: Date.now() });
}
async function cargar(files, tipo) {
  if (ocupado) return decir('Espera a que termine la carga actual.');
  const pdfs = [...files].filter(f => /\.pdf$/i.test(f.name)), mal = [];
  if (!pdfs.length) return decir('Solo se pueden leer archivos PDF.');
  ocupado = true; let bien = 0, rep = 0;
  try {
    for (const [i, f] of pdfs.entries()) {
      const p = `Leyendo ${i + 1} de ${pdfs.length}: ${f.name}.`, huella = f.name + '|' + f.size; decir(p);
      if (todo().some(x => x.huella === huella)) { rep++; continue; }
      try { anotar(await leer(f, tipo, p), null, { huella }); bien++; } catch { mal.push(f.name); }
    }
  } finally { ocupado = false; }
  await cambio();
  decir(`${bien} agregados.` + (rep ? ` ${rep} ya estaban cargados.` : '') + (mal.length ? ` No se pudieron leer: ${mal.join(', ')}.` : ''));
}

// --- Carpeta vigilada ---
const puedeCarpeta = 'showDirectoryPicker' in window, fallidos = new Map();
async function listar(dir, base = '') {
  const l = [];
  for await (const h of dir.values()) {
    if (h.kind === 'directory') l.push(...await listar(h, base + h.name + '/'));
    else if (/\.pdf$/i.test(h.name)) l.push({ ruta: base + h.name, h });
  }
  return l;
}
async function archivoDe(x) {
  const partes = x.ruta.split('/'), nombre = partes.pop(); let dir = carpeta;
  for (const p of partes) dir = await dir.getDirectoryHandle(p);
  return (await dir.getFileHandle(nombre)).getFile();
}
async function revisar() {
  if (!carpeta || !permiso || ocupado || $('#dialogo').open) return;
  // Con varias pestañas abiertas, solo una revisa a la vez
  await navigator.locks.request('revisar-carpeta', { ifAvailable: true }, async turno => { if (turno) await revisarCarpeta(); });
}
async function revisarCarpeta() {
  ocupado = true; let nuevos = 0, cambiados = 0, movio = false;
  try {
    await traer();
    const lista = await listar(carpeta), rutas = new Set(lista.map(a => a.ruta)), porRuta = new Map(todo().filter(x => x.ruta).map(x => [x.ruta, x])), leerlos = [];
    for (let i = 0; i < lista.length; i += 50) await Promise.all(lista.slice(i, i + 50).map(async a => { a.f = await a.h.getFile().catch(() => null); }));
    for (const { ruta, f } of lista) {
      if (!f) continue;
      const datos = { ruta, peso: f.size, fechaArchivo: f.lastModified, huella: f.name + '|' + f.size, fuera: false, lector: 7 };
      let x = porRuta.get(ruta);
      // Cargado antes a mano, o cambiado de nombre o de subcarpeta: se conserva lo corregido y lo relacionado
      if (!x) {
        x = todo().find(x => !x.ruta && x.huella === datos.huella) || todo().find(x => x.ruta && !rutas.has(x.ruta) && x.peso === f.size && x.fechaArchivo === f.lastModified);
        if (x) { Object.assign(x, datos, { archivo: f.name }); movio = true; }
      }
      if (x && x.peso === f.size && x.fechaArchivo === f.lastModified && (x.fecha || x.lector === 7)) { if (x.fuera) { x.fuera = false; movio = true; } continue; }
      const marca = f.size + '|' + f.lastModified, fallo = fallidos.get(ruta);
      if (fallo?.marca === marca && fallo.n >= 3) continue;
      leerlos.push({ f, x, datos, marca });
    }
    for (const x of todo()) if (x.ruta && !rutas.has(x.ruta) && !x.fuera) { x.fuera = true; movio = true; }
    for (const [i, { f, x, datos, marca }] of leerlos.entries()) {
      const p = `Leyendo ${i + 1} de ${leerlos.length}: ${f.name}.`; decir(p);
      try { anotar(await leer(f, null, p), x, datos); x ? cambiados++ : nuevos++; fallidos.delete(datos.ruta); }
      catch { const a = fallidos.get(datos.ruta); fallidos.set(datos.ruta, { marca, n: a?.marca === marca ? a.n + 1 : 1 }); }
      if (i % 10 === 9) await cambio();
    }
    ultima = new Date();
    if (nuevos || cambiados || movio) await cambio();
    const malos = [...fallidos.keys()].filter(r => rutas.has(r));
    if (leerlos.length) decir([nuevos && `${nuevos} ${nuevos > 1 ? 'archivos nuevos' : 'archivo nuevo'}.`, cambiados && `${cambiados} ${cambiados > 1 ? 'actualizados' : 'actualizado'}.`, malos.length && `No se pudieron leer: ${malos.join(', ')}.`].filter(Boolean).join(' '));
  } catch (e) {
    console.warn(e);
    if (e.name === 'NotAllowedError') permiso = false; else decir('No se pudo leer la carpeta. Comprueba que siga en el mismo lugar.');
    pintar();
  } finally { ocupado = false; }
  const t = $('#revision'); if (t) t.textContent = textoRevision();
}
async function usarCarpeta(h) {
  carpeta = h; permiso = true; ultima = null; fallidos.clear();
  await bd('readwrite', s => s.put(h, 'carpeta')); pintar(); await revisar();
}

// --- Edición ---
// Mientras una ventana está abierta, la revisión de la carpeta puede haber vuelto a cargar los datos
const alDia = x => todo().find(y => y.id === x.id) || x;
function editar(x, tipo) {
  const nuevo = !x; x = x || { id: crypto.randomUUID(), archivo: 'Agregado a mano', numero: '', anio: '', fecha: '', hospital: '', total: 0, items: [], avisos: [], alta: Date.now(), version: 0 };
  const d = $('#dialogo');
  d.innerHTML = `<form method="dialog"><h2>${nuevo ? 'Agregar' : 'Editar'} ${tipo === 'cot' ? 'cotización' : 'orden de compra'}</h2>
    <label>Tipo<select name="tipo"><option value="cot"${tipo === 'cot' ? ' selected' : ''}>Cotización</option><option value="oc"${tipo === 'oc' ? ' selected' : ''}>Orden de compra</option></select></label><label>Número<input name="numero" value="${esc(x.numero)}"></label><label>Fecha<input name="fecha" type="date" required value="${esc(x.fecha)}"></label>
    <label>Hospital<input name="hospital" list="hospitales" required value="${esc(x.hospital)}"></label><label>Total S/ con IGV<input name="total" type="number" step="0.01" min="0.01" required value="${x.total || ''}"></label>
    <div class="acciones"><button class="p" value="ok">Guardar</button><button value="no" formnovalidate>Cancelar</button>${nuevo ? '' : `<button class="peligro" value="borrar" formnovalidate>${x.ruta ? 'No contar este archivo' : 'Eliminar'}</button>`}</div></form>`;
  d.returnValue = '';
  d.onclose = async () => {
    x = alDia(x);
    const lista = tipo === 'cot' ? D.cotizaciones : D.ordenes, quitar = () => { const i = lista.indexOf(x); if (i >= 0) lista.splice(i, 1); };
    if (d.returnValue === 'borrar' && x.ruta) x.ignorado = true;
    else if (d.returnValue === 'borrar' && confirm('¿Eliminar este registro? No se puede deshacer.')) quitar();
    else if (d.returnValue === 'ok') {
      const f = new FormData(d.querySelector('form'));
      Object.assign(x, { numero: f.get('numero').trim(), fecha: f.get('fecha'), hospital: f.get('hospital').trim(), total: Number(f.get('total')), avisos: [] });
      x.anio = x.anio || x.fecha.slice(0, 4);
      if (f.get('tipo') !== tipo) quitar();
      if (nuevo || f.get('tipo') !== tipo) (f.get('tipo') === 'cot' ? D.cotizaciones : D.ordenes).push(x);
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
  d.onclose = async () => { if (d.returnValue === 'ok' && sel.value) { alDia(o).cotId = sel.value; await cambio(); } };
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
  bajar([b], `cotizaciones-${[anio, mes].filter(x => x && x !== 'todos').join('-') || 'todas'}.csv`, 'text/csv');
}
const acciones = {
  limpiar: () => { anio = mes = hosp = 'todos'; pintar(); },
  nuevaCot: () => editar(null, 'cot'), nuevaOC: () => editar(null, 'oc'), excel, imprimir: () => print(),
  conectar: async () => {
    if (ocupado) return decir('Espera a que termine la lectura actual.');
    let h; try { h = await showDirectoryPicker({ id: 'cotizaciones', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') decir('Chrome no permitió abrir esa carpeta. Elige la carpeta donde están los PDF.'); return; }
    await usarCarpeta(h);
  },
  permitir: async () => { if (await carpeta.requestPermission({ mode: 'read' }) === 'granted') { permiso = true; pintar(); await revisar(); } },
  revisar: () => { fallidos.clear(); revisar(); },
  contar: async () => { for (const x of todo()) x.ignorado = false; await cambio(); },
  renombrar: async () => {
    const viejo = hosp, n = prompt('Nombre correcto. Si ya existe, ambos hospitales se unen:', $('#hospital').selectedOptions[0].text);
    if (!n || !n.trim()) return;
    for (const x of todo()) if (claveHospital(x.hospital) === viejo) x.hospital = n.trim();
    for (const a in D.alias) if (claveHospital(D.alias[a]) === viejo) D.alias[a] = n.trim();
    if (viejo) D.alias[viejo] = n.trim();
    hosp = claveHospital(n); await cambio();
  }
};
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.closest('dialog')) return;
  const t = b.dataset, orden = id => D.ordenes.find(o => o.id === id), cot = id => D.cotizaciones.find(c => c.id === id);
  if (t.vista) cambiarVista(t.vista);
  else if (t.girar) girar(+t.girar);
  else if (t.est) { est = t.est; pintar(); }
  else if (t.elegir) $(t.elegir === 'cot' ? '#archivosCot' : '#archivosOC').click();
  else if (t.a) acciones[t.a]();
  else if ('hosp' in t) { hosp = t.hosp; cambiarVista('cotizaciones'); }
  else if ('mes' in t) { anio = t.mes.slice(0, 4); mes = t.mes.slice(5) || 'todos'; pintar(); scrollTo(0, 0); }
  else if (t.ver) verDoc(cot(t.ver) || orden(t.ver));
  else if (t.editar) editar(cot(t.editar) || orden(t.editar), cot(t.editar) ? 'cot' : 'oc');
  else if (t.ok) { (cot(t.ok) || orden(t.ok)).avisos = []; await cambio(); }
  else if (t.usar) { cot(t.usar).preferida = Date.now(); await cambio(); }
  else if (t.rel) { orden(t.rel).cotId = t.cot; await cambio(); }
  else if (t.soltar) { delete orden(t.soltar).cotId; await cambio(); }
  else if (t.buscar) elegirCot(orden(t.buscar));
});
$('#vista').addEventListener('change', e => { if (e.target.id === 'orden') { orden = e.target.value; pintar(); $('#orden').focus({ preventScroll: true }); } });
$('#vista').addEventListener('input', e => { if (e.target.id === 'busca') { busca = e.target.value; pintar(); } });
$('#anio').onchange = e => { anio = e.target.value; pintar(); };
$('#mes').onchange = e => { mes = e.target.value; pintar(); };
$('#hospital').onchange = e => { hosp = e.target.value; pintar(); };
for (const [id, f] of [['#archivosCot', l => cargar(l, 'cot')], ['#archivosOC', l => cargar(l, 'oc')]])
  $(id).onchange = async e => { const l = [...e.target.files]; e.target.value = ''; if (l.length) await f(l); };
for (const ev of ['dragover', 'dragleave', 'drop']) document.addEventListener(ev, e => {
  e.preventDefault(); const z = e.target.closest?.('.soltar');
  document.querySelectorAll('.soltar').forEach(x => x.classList.toggle('encima', ev === 'dragover' && x === z));
  if (ev === 'drop' && z) cargar(e.dataTransfer.files, z.dataset.zona);
});

try {
  await traer();
  if (puedeCarpeta) carpeta = await bd('readonly', s => s.get('carpeta')) || null;
  permiso = !!carpeta && await carpeta.queryPermission({ mode: 'read' }) === 'granted';
} catch { decir('Este navegador no permite guardar datos. Evita el modo incógnito.'); }
navigator.storage?.persist?.();
prepararVisor(pdfjs);
pintar();
(async function vigilar() { await revisar(); setTimeout(vigilar, 15000); })();
document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });
