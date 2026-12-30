import * as pdfjs from './lib/pdf.min.js';
import { leerLineas, leerCotizacion, leerOrden, clasificar, tipoDeCarpeta, sugerir, sugerencia, compararProductos, relacionarOrdenes, claveHospital, sinTildes, versionDeArchivo, versionVigente, EMPRESAS, claveEmpresa, empresaDe } from './lector.js?v=32';
import { leerLineasXlsx, leerHojaXlsx } from './xlsx.js?v=4';
import { buscarFecha } from './fechas.js?v=15';
import { prepararVisor, verPDF, verDos } from './visor.js?v=14';
import { crearExcel, celda, columna, dia } from './excel.js?v=13';
import { clave, leerCompartido, hayCompartido, pdfCompartido } from './compartido.js?v=14';
import { leerImagen } from './imagen.js?v=17';
import { conocido } from './hospitales.js?v=1';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.js', import.meta.url).href;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = n => 'S/ ' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (g, c) => c ? (g / c * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%' : '–';
const MES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const nomMes = m => m ? MES[+m.slice(5) - 1] + ' ' + m.slice(0, 4) : 'Sin fecha';
const fechaCorta = f => f ? f.split('-').reverse().join('/') : 'Sin fecha';
const suma = (l, f) => Math.round(l.reduce((s, x) => s + (f(x) || 0), 0) * 100) / 100;
const vacio = () => ({ cotizaciones: [], ordenes: [], alias: {}, fallidos: {} });
// Súbelos cuando cambie lector.js o imagen.js. Lo ya leído se vuelve a interpretar con el texto guardado, sin abrir otra vez los archivos
const LECTOR = 29, OCR = 17;

let D = vacio(), vista = 'resumen', anio = 'todos', mes = 'todos', hosp = 'todos', empresa = 'todas', est = 'todas', orden = 'nueva', busca = '', pDesde = '', pHasta = '', pOrden = 'nueva', tabla = 'hosp', columnaG = '', sube = false, ocupado = false;
// En la vista compartida (link con clave) solo se mira: no se guarda ni se cambia nada
let lectura = false, aviso0 = '';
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
  D = { ...vacio(), ...(await bd('readonly', s => s.get('todo'))) }; ocVale = null;
  // Vale la fecha escrita en el documento: se quita la advertencia de versiones anteriores
  for (const c of D.cotizaciones) c.avisos = c.avisos.filter(a => !a.startsWith('La fecha interna es de'));
};
aviso.onmessage = async () => { if (!lectura && !ocupado && !$('#dialogo').open) { await traer(); pintar(); } };
async function guardar() {
  if (lectura) return;
  try { await bd('readwrite', s => s.put(D, 'todo')); aviso.postMessage(1); }
  catch { decir('No se pudo guardar en este navegador. Revisa que no estés en modo incógnito.'); }
}
// El texto de cada archivo se guarda aparte: así una mejora de la página no obliga a releer la carpeta
const textoDe = id => bd('readonly', s => s.get('texto|' + id)).catch(() => null);
const guardarTexto = (id, t) => bd('readwrite', s => s.put(t, 'texto|' + id)).catch(e => console.warn(e));
function decir(t) { const e = $('#estado'); e.textContent = t; e.hidden = !t; }
function autoRelacionar() {
  if (lectura) return false;
  let cambioAlgo = false;
  const k0 = calcular();
  // Limpiar cualquier enlace antiguo entre empresas distintas (ej. Sanex vs Utilitarios Médicos)
  for (const o of ords()) {
    const empO = claveEmpresa(o.empresa);
    if (!empO) continue;
    if (Array.isArray(o.cots) && o.cots.length) {
      const validas = o.cots.filter(r => { const c = k0.actual(r.cotId); return !c || !claveEmpresa(c.empresa) || claveEmpresa(c.empresa) === empO; });
      if (validas.length !== o.cots.length) {
        if (validas.length) { o.cots = validas; o.cotId = validas[0].cotId; } else { delete o.cots; delete o.cotId; }
        cambioAlgo = true;
      }
    } else if (o.cotId) {
      const c = k0.actual(o.cotId);
      if (c && claveEmpresa(c.empresa) && claveEmpresa(c.empresa) !== empO) { delete o.cotId; cambioAlgo = true; }
    }
  }
  // La versión nueva de una orden hereda la cotización que la persona eligió para la anterior
  for (const [o, v] of valeOC()) if (o !== v && o.cotId && !o.auto && !v.cotId && !v.desvinculada) { v.cotId = o.cotId; if (o.cots) v.cots = o.cots; cambioAlgo = true; }
  const k = calcular();
  const yaVinculada = o => o.desvinculada || k.estaRelacionada(o);
  const nuevas = relacionarOrdenes(ords(), k.vigentes, yaVinculada, k.actual);
  for (const a of nuevas) {
    a.orden.cotId = a.cotId; a.orden.auto = true; a.orden.enlacePor = a.por || [];
    if (a.cots?.length) a.orden.cots = a.cots;
    else delete a.orden.cots;
    cambioAlgo = true;
  }
  return cambioAlgo;
}

// --- Cálculos ---
// Lo que ya no está en la carpeta o se marcó como "no contar" se conserva, pero no se muestra ni se suma
const activos = l => l.filter(x => !x.fuera && !x.ignorado && !x.dudosa);
// De cada orden con versiones (ACT 1, ACT II…) solo cuenta y se ve la más alta. Se recalcula al empezar cada cálculo
let ocVale = null;
const valeOC = () => ocVale ||= lectura ? new Map(activos(D.ordenes).map(o => [o, o])) : versionVigente(activos(D.ordenes), 'oc');
const cots = () => activos(D.cotizaciones), ords = () => [...valeOC()].filter(([o, v]) => o === v).map(([o]) => o), todo = () => [...D.cotizaciones, ...D.ordenes];
function calcular() {
  ocVale = null;
  const l = cots(), vale = lectura ? new Map(l.map(c => [c, c])) : versionVigente(l, 'cot'), porId = new Map(l.map(c => [c.id, c]));
  const actual = id => vale.get(porId.get(id));
  const enlaces = o => {
    if (Array.isArray(o.cots) && o.cots.length) {
      const res = [];
      for (const r of o.cots) {
        const v = actual(r.cotId);
        if (v) res.push({ c: v, monto: Number(r.monto) || 0 });
      }
      return res;
    }
    const v = actual(o.cotId);
    return v ? [{ c: v, monto: o.total || 0 }] : [];
  };
  const ganado = new Map();
  for (const o of ords()) {
    for (const { c: v, monto } of enlaces(o)) {
      if (!ganado.has(v.id)) ganado.set(v.id, []);
      ganado.get(v.id).push({ o, monto });
    }
  }
  return { vigentes: l.filter(c => vale.get(c) === c), porId, ganado,
    esVigente: c => vale.get(c) === c, actual, enlaces, estaRelacionada: o => enlaces(o).length > 0 };
}
const enEmp = x => empresa === 'todas' || claveEmpresa(x.empresa) === empresa;
const enHosp = x => enEmp(x) && (hosp === 'todos' || claveHospital(x.hospital) === hosp);
const enAnio = x => anio === 'todos' || (x.fecha || '').slice(0, 4) === anio;
const enMes = x => enAnio(x) && (mes === 'todos' || (x.fecha || '').slice(5, 7) === mes);
const periodo = () => mes === 'todos' ? (anio === 'todos' ? 'todos los años' : anio || 'sin fecha') : MES[+mes - 1].toLowerCase() + (anio === 'todos' ? ' de todos los años' : ' ' + anio);
const montoOC = (k, c) => suma(k.ganado.get(c.id) || [], x => x.monto);

// Las tres empresas de siempre solo se ofrecen si hay algún documento suyo; otra persona ve únicamente las suyas
const empresasFijas = () => todo().some(x => EMPRESAS.some(e => claveEmpresa(e) === claveEmpresa(x.empresa))) ? EMPRESAS : [];
const NOM_CORTO_EMP = {
  utilitarios: 'Utilitarios Médicos',
  sanex: 'Sanex Peruana',
  saenz: 'Sáenz'
};
const nombreCortoEmp = e => NOM_CORTO_EMP[claveEmpresa(e)] || e || 'Sin empresa';
function listaEmpresas() {
  const m = new Map(empresasFijas().map(e => [claveEmpresa(e), e]));
  for (const x of [...cots(), ...ords()]) if (x.empresa && !m.has(claveEmpresa(x.empresa))) m.set(claveEmpresa(x.empresa), x.empresa);
  return [...m].map(([id, nombre], i) => ({ id, nombre, corto: nombreCortoEmp(nombre), cls: `e${i % 6}` }));
}
function infoEmp(e) {
  const id = claveEmpresa(e);
  if (!id) return { id: '', nombre: 'Sin empresa', corto: 'Sin empresa', cls: 'ex' };
  return listaEmpresas().find(x => x.id === id) || { id, nombre: e, corto: nombreCortoEmp(e), cls: 'ex' };
}
function desgloseEmp(k, lista) {
  const m = new Map();
  for (const c of lista) {
    const e = infoEmp(c.empresa);
    let r = m.get(e.id);
    if (!r) m.set(e.id, r = { ...e, n: 0, cot: 0, gan: 0 });
    r.n++; r.cot += c.total || 0; r.gan += montoOC(k, c);
  }
  const orden = new Map(listaEmpresas().map((e, i) => [e.id, i]));
  return [...m.values()].sort((a, b) => (orden.get(a.id) ?? 99) - (orden.get(b.id) ?? 99));
}
const leyendaEmp = (k, lista) => {
  const presentes = new Set(lista.map(c => claveEmpresa(c.empresa)));
  const btns = listaEmpresas().map(e => `<button type="button" class="leg-emp${presentes.has(e.id) ? '' : ' vacia'}" data-emp="${esc(e.id)}" title="Filtrar por ${esc(e.nombre)}"><i class="${e.cls}"></i>${esc(e.corto)}</button>`).join('');
  return `${btns}<span><i class="g"></i>Ganado</span>`;
};

function agrupar(k, lista, clave, nombre) {
  const g = new Map();
  for (const c of lista) {
    const id = clave(c); let r = g.get(id);
    if (!r) g.set(id, r = { id, nombre: nombre(c), n: 0, cot: 0, fav: 0, gan: 0, lista: [] });
    r.n++; r.cot += c.total || 0; if (k.ganado.has(c.id)) r.fav++; r.gan += montoOC(k, c); r.lista.push(c);
  }
  return [...g.values()].map(r => ({ ...r, porEmp: desgloseEmp(k, r.lista) }));
}

// --- Vistas ---
// Los ceros van en gris para que resalte lo que sí tiene monto
const tdN = (v, t) => `<td class="n${v ? '' : ' cero'}">${t}</td>`;
const VALOR = { nombre: f => f.nombre, n: f => f.n, cot: f => f.cot, fav: f => f.fav, gan: f => f.gan, ef: f => f.cot ? f.gan / f.cot : 0 };
function tablaGrupo(filas, titulo, accion) {
  if (columnaG) filas = [...filas].sort((a, b) => { const v = VALOR[columnaG], x = accion === 'hosp' || columnaG !== 'nombre' ? v(a) : a.id, y = accion === 'hosp' || columnaG !== 'nombre' ? v(b) : b.id; return (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y) * (sube ? 1 : -1); });
  const th = (c, t, n) => `<th${n ? ' class="n"' : ''}${columnaG === c ? ` aria-sort="${sube ? 'ascending' : 'descending'}"` : ''}><button data-columna="${c}" title="Ordenar">${t}</button></th>`;
  const max = Math.max(1, ...filas.map(f => Math.max(f.cot, f.gan))), t = f => suma(filas, f), multi = empresa === 'todas';
  const barra = f => {
    if (!multi) { const ec = infoEmp(empresa).cls; return `<div class="pista ${ec}" data-w="${f.cot / max * 100}" title="${esc(f.nombre)}: ganado ${S(f.gan)} de ${S(f.cot)}"><i data-w="${f.cot ? Math.min(100, f.gan / f.cot * 100) : 0}"></i></div>`; }
    const tip = `${f.nombre}: ${f.porEmp.map(e => `${e.corto} ${S(e.cot)}`).join(' · ')} | Ganado ${S(f.gan)}`;
    const segs = f.porEmp.filter(e => e.cot > 0).map(e => `<i class="seg-h ${e.cls}" data-w="${f.cot ? e.cot / f.cot * 100 : 0}"></i>`).join('');
    return `<div class="pista apilada" data-w="${f.cot / max * 100}" title="${esc(tip)}">${segs}</div>` + (f.gan ? `<div class="pista-gan" data-w="${f.cot / max * 100}" title="${esc(f.nombre)}: ganado ${S(f.gan)}"><i data-w="${f.cot ? Math.min(100, f.gan / f.cot * 100) : 0}"></i></div>` : '');
  };
  const subEmp = f => multi && f.porEmp.length > 1 ? `<span class="mini emp-desglose">${f.porEmp.map(e => `<span><i class="dot ${e.cls}"></i>${esc(e.corto)} ${S(e.cot)}</span>`).join('')}</span>` : '';
  return `<div class="tabla grupo"><table><thead><tr>${th('nombre', titulo)}${th('n', 'Cotizaciones', 1)}${th('cot', 'Cotizado', 1)}${th('fav', 'Favorables', 1)}${th('gan', 'Ganado', 1)}${th('ef', 'Efectividad', 1)}<th>${multi ? 'Por empresa y ganado' : 'Ganado sobre cotizado'}</th></tr></thead><tbody>` +
    filas.map(f => `<tr><td><button class="t" data-${accion}="${esc(f.id)}">${esc(f.nombre)}</button>${subEmp(f)}</td><td class="n">${f.n}</td><td class="n">${S(f.cot)}</td>${tdN(f.fav, f.fav)}${f.gan ? `<td class="n"><button class="t gana" data-gano="${esc(f.id)}" data-de="${accion}" title="Ver qué se ganó, junto a sus órdenes">${S(f.gan)}</button></td>` : tdN(0, S(0))}${tdN(f.gan, pct(f.gan, f.cot))}
    <td class="colbarra">${barra(f)}</td></tr>`).join('') +
    `</tbody><tfoot><tr><td>Total general</td><td class="n">${t(f => f.n)}</td><td class="n">${S(t(f => f.cot))}</td><td class="n">${t(f => f.fav)}</td><td class="n">${S(t(f => f.gan))}</td><td class="n">${pct(t(f => f.gan), t(f => f.cot))}</td><td></td></tr></tfoot></table></div>`;
}
const zona = (tipo, txt, sub) => `<div class="soltar" data-zona="${tipo}"><p><strong>${txt}</strong></p><p class="mini">${sub}</p><button class="p" data-elegir="${tipo}">Elegir archivos PDF o Excel</button></div>`;

function resumenEmpresas(k) {
  if (empresa !== 'todas') return '';
  const emps = listaEmpresas(), enHospSinEmp = x => hosp === 'todos' || claveHospital(x.hospital) === hosp;
  const rows = emps.map(e => {
    const vig = k.vigentes.filter(c => claveEmpresa(c.empresa) === e.id && enHospSinEmp(c) && enMes(c));
    const oc = ords().filter(o => claveEmpresa(o.empresa) === e.id && enHospSinEmp(o) && enMes(o));
    return { ...e, nCot: vig.length, cot: suma(vig, c => c.total), gan: suma(vig, c => montoOC(k, c)), nOC: oc.length, ocTot: suma(oc, o => o.total) };
  });
  const totCot = suma(rows, r => r.cot), totOC = suma(rows, r => r.ocTot), baseRep = totCot || totOC;
  const reparto = baseRep ? `<div class="emp-reparto" aria-label="${totCot ? 'Participación de cotizado por empresa' : 'Participación de órdenes por empresa'}">${rows.map(r => { const v = totCot ? r.cot : r.ocTot; return v > 0 ? `<i class="${r.cls}" data-w="${v / baseRep * 100}" title="${esc(r.nombre)}: ${S(v)} (${pct(v, baseRep)})"></i>` : ''; }).join('')}</div>` : '';
  return `<section class="emp-panel" aria-label="Resumen por empresa"><div class="emp-cab"><h2>Por empresa: ${esc(periodo())}</h2><span class="mini">Toca una empresa para ver solo sus datos</span></div>${reparto}<div class="emp-cards">${rows.map(r => `<button type="button" class="emp-card ${r.cls}" data-emp="${esc(r.id)}" title="Ver solo ${esc(r.nombre)}"><span class="emp-tit"><i class="dot ${r.cls}"></i><strong>${esc(r.nombre)}</strong></span><span class="emp-met"><span><small>Cotizado (${r.nCot})</small><b>${S(r.cot)}</b></span><span><small>Órdenes (${r.nOC})</small><b>${S(r.ocTot)}</b></span><span><small>Ganado</small><b class="${r.gan ? 'gana' : 'cero'}">${S(r.gan)}</b></span></span></button>`).join('')}</div></section>`;
}

function verResumen(k) {
  const dHosp = k.vigentes.filter(enHosp), sel = dHosp.filter(enMes);
  if (!cots().length) return '';
  if (!dHosp.length && empresa !== 'todas') return `<p class="nada">No hay cotizaciones de ${esc(EMPRESAS.find(e => claveEmpresa(e) === empresa) || empresa)} todavía. <button data-a="limpiar">Ver todas las empresas</button></p>`;
  const TABLAS = { hosp: 'Por hospital', mes: 'Por mes', anio: 'Por año', hospAnio: 'Hospital por año', hospMes: 'Hospital por mes' };
  const boton = (d, v, t, a) => `<button data-${d}="${v}" aria-pressed="${a}">${t}</button>`;
  // Las tablas por año muestran siempre todos los años, así que ahí no hace falta elegir uno
  const porAnio = tabla === 'anio' || tabla === 'hospAnio';
  let h = resumenEmpresas(k) + `<div class="mando"><div class="estados" role="group" aria-label="Tabla">${Object.entries(TABLAS).map(([v, t]) => boton('tabla', v, t, tabla === v)).join('')}</div>${porAnio ? '' : `<label class="elige">Año <select id="anioTabla">${opcionesAnio()}</select></label>`}</div>`;
  const solo = l => mes === 'todos' ? l : l.filter(c => c.fecha.slice(5, 7) === mes), nomHosp = c => c.hospital || 'Sin hospital', porMonto = (a, b) => b.cot - a.cot;
  const enTabla = { hosp: sel, mes: dHosp.filter(enAnio), anio: solo(dHosp), hospAnio: solo(dHosp), hospMes: dHosp.filter(enAnio) }[tabla];
  const deAnio = anio === 'todos' ? 'todos los años' : anio || 'sin fecha', deMes = mes === 'todos' ? '' : `, solo ${MES[+mes - 1].toLowerCase()}`;
  const esMatriz = tabla === 'hospAnio' || tabla === 'hospMes';
  const leyendaT = esMatriz ? '<p class="leyenda">Montos cotizados en S/, sin céntimos <span class="gana">En verde, lo ganado</span></p>' : `<p class="leyenda">${empresa === 'todas' ? leyendaEmp(k, enTabla) : `<span><i class="${infoEmp(empresa).cls}"></i>${esc(infoEmp(empresa).corto)}</span><span><i class="g"></i>Ganado</span>`}</p>`;
  h += `<div class="cabtabla"><h2>${TABLAS[tabla]}: ${{ hosp: periodo(), mes: deAnio, anio: 'todos los años' + deMes, hospAnio: 'todos los años' + deMes, hospMes: deAnio }[tabla]}</h2>${!enTabla.length ? '' : leyendaT}</div>`;
  if (!enTabla.length) h += '<p class="nada">No hay cotizaciones en este periodo.</p>';
  else if (esMatriz) {
    const pos = tabla === 'hospAnio' ? [0, 4] : [5, 7], cols = tabla === 'hospMes' ? MES.map((m, i) => [String(i + 1).padStart(2, '0'), m.slice(0, 3)]) : [...new Set(enTabla.map(c => c.fecha.slice(0, 4)))].sort().map(a => [a, a || 'Sin fecha']);
    h += matriz(k, enTabla, cols, c => c.fecha.slice(...pos));
  } else {
    const filas = tabla === 'hosp' ? agrupar(k, enTabla, c => claveHospital(c.hospital), nomHosp).sort(porMonto)
      : tabla === 'mes' ? agrupar(k, enTabla, c => c.fecha.slice(0, 7), c => nomMes(c.fecha.slice(0, 7))).sort((a, b) => b.id.localeCompare(a.id))
      : agrupar(k, enTabla, c => c.fecha.slice(0, 4), c => c.fecha.slice(0, 4) || 'Sin fecha').sort((a, b) => b.id.localeCompare(a.id));
    h += tablaGrupo(filas, { hosp: 'Hospital', mes: 'Mes', anio: 'Año' }[tabla], { hosp: 'hosp', mes: 'mes', anio: 'veranio' }[tabla]);
  }
  const sinRel = ords().filter(o => enEmp(o) && !k.estaRelacionada(o)).length, rev = dHosp.filter(c => c.avisos.length).length;
  if (sinRel) h += `<p class="nota">${sinRel} ${sinRel > 1 ? 'órdenes de compra no están relacionadas' : 'orden de compra no está relacionada'} con una cotización y no se cuentan como ganadas. <button class="t" data-vista="ordenes">Relacionar</button></p>`;
  if (rev) h += `<p class="nota">${rev} ${rev > 1 ? 'cotizaciones tienen' : 'cotización tiene'} datos por revisar. <button class="t" data-vista="cotizaciones">Revisar</button></p>`;
  return h + '<p class="mini pie">Lo ganado se cuenta en el mes de la cotización. <button class="t" data-a="imprimir">Imprimir esta tabla</button></p>';
}
// Un hospital por fila y un año o un mes por columna
function matriz(k, lista, cols, clave) {
  const g = new Map(), E = n => Math.round(n).toLocaleString('en-US');
  for (const c of lista) {
    const id = claveHospital(c.hospital); if (!g.has(id)) g.set(id, { id, nombre: c.hospital || 'Sin hospital', l: [] });
    g.get(id).l.push(c);
  }
  const td = l => { const c = suma(l, c => c.total), w = suma(l, c => montoOC(k, c)), ems = empresa === 'todas' ? desgloseEmp(k, l) : []; const detEmp = ems.length > 1 ? ' · ' + ems.map(e => `${e.corto}: ${S(e.cot)}`).join(', ') : ''; return `<td class="n"${l.length ? ` title="${esc(plural(l.length, 'cotización', 'cotizaciones') + ': ' + S(c) + ', ganado ' + S(w) + detEmp)}"` : ''}>${l.length ? E(c) + (w ? `<span class="mini gana">${E(w)}</span>` : '') : ''}</td>`; };
  const fila = l => cols.map(([v]) => td(l.filter(c => clave(c) === v))).join('') + td(l);
  return `<div class="tabla matriz${cols.length > 8 ? ' ancha' : ''}"><table><thead><tr><th>Hospital</th>${cols.map(([, t]) => `<th class="n">${t}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${[...g.values()].sort((a, b) => suma(b.l, c => c.total) - suma(a.l, c => c.total)).map(f => `<tr><td><button class="t" data-hosp="${esc(f.id)}">${esc(f.nombre)}</button></td>${fila(f.l)}</tr>`).join('')}</tbody><tfoot><tr><td>Total general</td>${fila(lista)}</tr></tfoot></table></div>`;
}

// --- Portada: el total del periodo ---
const chip = (t, c = '') => `<span class="chip ${c}">${t}</span>`;
const plural = (n, u, v) => `${n} ${n === 1 ? u : v}`;
// Gráfico de la portada: años, y al tocar un año, sus meses. Al tocar un mes se filtra todo
const corto = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : n ? String(Math.round(n)) : '';
function grafico(k) {
  const l = k.vigentes.filter(c => enHosp(c) && enAnio(c) && c.fecha), porMes = anio !== 'todos', multi = empresa === 'todas';
  if (!l.length) return '';
  const as = l.map(c => +c.fecha.slice(0, 4)), min = Math.min(...as), cl = porMes ? MES.map((m, i) => [String(i + 1).padStart(2, '0'), m.slice(0, 3), m]) : Array.from({ length: Math.max(...as) - min + 1 }, (_, i) => [String(min + i), String(min + i), String(min + i)]);
  const d = cl.map(([id, t, largo]) => { const x = l.filter(c => (porMes ? c.fecha.slice(5, 7) : c.fecha.slice(0, 4)) === id); return { id, t, largo, n: x.length, cot: suma(x, c => c.total), gan: suma(x, c => montoOC(k, c)), porEmp: desgloseEmp(k, x) }; }), max = Math.max(1, ...d.map(x => Math.max(x.cot, x.gan)));
  const ley = multi ? leyendaEmp(k, l) : `<span><i class="${infoEmp(empresa).cls}"></i>${esc(infoEmp(empresa).corto)}</span><span><i class="g"></i>Ganado</span>`;
  const barraCol = x => {
    if (!multi) return `<i class="${infoEmp(empresa).cls}" data-h="${x.cot / max * 100}"></i>${x.gan ? `<i class="g" data-h="${x.gan / max * 100}"></i>` : ''}`;
    const segs = x.porEmp.filter(e => e.cot > 0).map(e => `<i class="seg ${e.cls}" data-h="${x.cot ? e.cot / x.cot * 100 : 0}"></i>`).join('');
    return `${segs ? `<span class="stack" data-h="${x.cot / max * 100}">${segs}</span>` : ''}${x.gan ? `<i class="g" data-h="${x.gan / max * 100}"></i>` : ''}`;
  };
  const globo = x => multi
    ? `<b>${x.largo}</b>${x.porEmp.map(e => `<span class="gl-emp"><i class="dot ${e.cls}"></i>${esc(e.corto)}: ${S(e.cot)} (${e.n})</span>`).join('')}Total ${S(x.cot)}<br>Ganado ${S(x.gan)}`
    : `<b>${x.largo}</b>${plural(x.n, 'cotización', 'cotizaciones')}<br>Cotizado ${S(x.cot)}<br>Ganado ${S(x.gan)}`;
  return `<div class="grafico"><div class="gcab"><span>${porMes ? 'Cotizado por mes en ' + anio : 'Cotizado por año'}</span>${porMes ? '<button data-barra="todos">Ver todos los años</button>' : ''}<span class="leyenda">${ley}</span></div>
    <div class="barras">${d.map(x => `<button data-barra="${x.id}"${x.n ? '' : ' disabled'} class="${porMes && mes !== 'todos' && mes !== x.id ? 'apagada' : ''}" aria-label="${x.largo}: ${plural(x.n, 'cotización', 'cotizaciones')}, ${S(x.cot)} cotizado, ${S(x.gan)} ganado"${porMes ? ` aria-pressed="${mes === x.id}"` : ''}>
      <span class="globo">${globo(x)}</span><span class="valor">${corto(x.cot)}</span><span class="col">${barraCol(x)}</span><span class="pieb">${x.t}</span></button>`).join('')}</div></div>`;
}
let portadaAntes = '';
function verPortada(k) {
  const sel = k.vigentes.filter(c => enHosp(c) && enMes(c)), cot = suma(sel, c => c.total), gan = suma(sel, c => montoOC(k, c)), fav = sel.filter(c => k.ganado.has(c.id)).length;
  if (!cots().length) return `<div class="titular"><h1>Cuánto cotizaste y cuánto ganaste, hospital por hospital</h1>${carpeta && permiso ? '<p>Aún no hay cotizaciones en la carpeta.</p>' : ''}</div>`;
  if (vista !== 'resumen') {
    if (vista === 'productos') return `<div class="titular"><h1>Precios por producto</h1><p>Historial de precios cotizados en ${esc(periodo())}${hosp === 'todos' ? '' : ' para este hospital'}</p></div>`;
    if (vista === 'comparar') {
      const l = pares(k), g = suma(l, p => suma(p.ords, x => x.monto));
      return `<div class="titular"><h1>Cotización y orden, lado a lado</h1><p>${plural(l.length, 'cotización ganada', 'cotizaciones ganadas')} por ${S(g)} en ${esc(periodo())}${hosp === 'todos' ? '' : ' para este hospital'}</p></div>`;
    }
    const l = (vista === 'ordenes' ? ords() : k.vigentes).filter(x => enHosp(x) && enMes(x));
    return `<div class="titular"><h1>${vista === 'ordenes' ? plural(l.length, 'orden de compra', 'órdenes de compra') : plural(l.length, 'cotización', 'cotizaciones')}</h1><p>${S(vista === 'ordenes' ? suma(l, o => o.total) : cot)} en ${esc(periodo())}${vista === 'ordenes' ? '' : ', sin repetir versiones'}</p></div>`;
  }
  const cab = `<div class="titular doble"><div><p>Cotizado en ${esc(periodo())}</p><h1 class="monto">${S(cot)}</h1>
    <dl><div><dt>Ganado</dt><dd>${S(gan)}</dd></div><div><dt>Efectividad del monto</dt><dd>${pct(gan, cot)}</dd></div><div><dt>Favorables</dt><dd>${fav} de ${sel.length}</dd></div></dl></div>${grafico(k)}</div>`;
  if (!sel.length) return cab + `<p class="nada">No hay cotizaciones en ${esc(periodo())}${hosp === 'todos' ? '' : ' para este hospital'}. <button data-a="limpiar">Ver todas</button></p>`;
  return cab;
}
const cambiarVista = v => { vista = v; est = 'todas'; busca = ''; decir(''); pintar(); scrollTo(0, 0); };
const esXlsx = a => /\.xlsx$/i.test(a || '');
const verDoc = x => (x.pdf || x.pdfRuta || !esXlsx(x.archivo))
  ? verPDF(pdfjs, x.archivo, `${x.numero || 'Sin número'} · ${x.hospital || 'Sin hospital'} · ${fechaCorta(x.fecha)} · ${S(x.total)}`, () => x.pdf ? pdfCompartido(x) : archivoDe({ ruta: x.pdfRuta || x.ruta }))
  : verTablaXlsx(x);

async function verTablaXlsx(x) {
  const d = $('#visor'), hojas = $('#hojas');
  $('#tituloVisor').textContent = x.archivo;
  $('#detalleVisor').textContent = `${x.numero || 'Sin número'} · ${x.hospital || 'Sin hospital'} · ${fechaCorta(x.fecha)} · ${S(x.total)}`;
  hojas.innerHTML = '<p style="color:#334155;padding:20px">Abriendo Excel…</p>';
  document.body.classList.add('fijo');
  d.showModal();
  let tablaHtml = '', archivoObj = null;
  try {
    if (x.ruta && carpeta && permiso) {
      archivoObj = await archivoDe(x);
      const { filas, maxCols } = await leerHojaXlsx(new Uint8Array(await archivoObj.arrayBuffer()));
      if (filas.length) {
        const cols = Math.max(1, maxCols);
        tablaHtml = filas.map(r => {
          const celdas = Array.from({ length: cols }, (_, i) =>
            `<td style="border:1px solid #cbd5e1;padding:6px 10px;color:#0f172a;background:#fff;white-space:pre-wrap;font-size:13px">${esc(r[i] || '')}</td>`
          ).join('');
          return `<tr>${celdas}</tr>`;
        }).join('');
      }
    }
  } catch (e) { console.warn(e); }
  if (!tablaHtml) {
    const items = (x.items || []).map(it =>
      `<tr><td style="border:1px solid #cbd5e1;padding:6px 10px">${it.n || ''}</td><td style="border:1px solid #cbd5e1;padding:6px 10px">${esc(it.desc || '')}</td><td style="border:1px solid #cbd5e1;padding:6px 10px;text-align:right">${it.cant}</td><td style="border:1px solid #cbd5e1;padding:6px 10px;text-align:right">${S(it.precio)}</td><td style="border:1px solid #cbd5e1;padding:6px 10px;text-align:right">${S(it.total)}</td></tr>`
    ).join('');
    tablaHtml = items ? `<thead><tr><th>#</th><th>Producto</th><th>Cant.</th><th>P. Unit.</th><th>Total</th></tr></thead><tbody>${items}</tbody>` : '';
  } else {
    tablaHtml = `<tbody>${tablaHtml}</tbody>`;
  }
  const barra = archivoObj ? `<div style="display:flex;justify-content:flex-end;margin-bottom:10px;width:100%"><button id="bAbrirXlsx" class="p" style="cursor:pointer">Abrir Excel original</button></div>` : '';
  hojas.innerHTML = tablaHtml
    ? `${barra}<div style="width:100%;overflow:auto;background:#fff;border-radius:10px;padding:12px;border:1px solid #cbd5e1"><table style="border-collapse:collapse;width:100%;background:#fff;color:#0f172a">${tablaHtml}</table></div>`
    : `${barra}<p style="color:#334155;padding:20px">No se encontraron filas para mostrar.</p>`;
  const btn = $('#bAbrirXlsx');
  if (btn && archivoObj) {
    btn.onclick = () => {
      const u = URL.createObjectURL(archivoObj);
      const a = document.createElement('a');
      a.href = u;
      a.download = x.archivo;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    };
  }
}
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
const thL = (t, a, b, n) => `<th${n ? ' class="n"' : ''}${orden === a || orden === b ? ` aria-sort="${orden === 'antigua' || orden === 'menor' || orden === 'hospital' || orden === 'numero' ? 'ascending' : 'descending'}"` : ''}><button data-orden="${orden === a ? b : a}" title="Ordenar">${t}</button></th>`;
const herramientas = l => `<div class="acciones filtros"><label>Ordenar por <select id="orden">${Object.entries(ORDENES).map(([v, [t]]) => `<option value="${v}"${v === orden ? ' selected' : ''}>${t}</option>`).join('')}</select></label><label>Buscar <input id="busca" type="search" placeholder="Número, hospital o monto" value="${esc(busca)}"></label><span class="mini">${l.length} en la lista, por ${S(suma(l, x => x.total))}</span></div>`;
const estados = (l, botones) => `<div class="mando"><div class="estados" role="group" aria-label="Estado">${l.map(([id, t, n]) => `<button data-est="${id}" aria-pressed="${est === id}">${t} <b>${n}</b></button>`).join('')}</div><div class="acciones">${botones}</div></div>`;

const chipEmp = x => {
  if (!x.empresa) return '';
  const i = infoEmp(x.empresa);
  return `<span class="chip emp ${i.cls}">${esc(i.nombre)}</span>`;
};
const chipEmpCorto = x => {
  if (!x.empresa) return '<span class="cero">–</span>';
  const i = infoEmp(x.empresa);
  return `<span class="chip emp ${i.cls}">${esc(i.corto)}</span>`;
};
const botonVer = x => x.pdf || (x.ruta && carpeta && permiso) ? `<button class="t" data-ver="${x.id}">${(x.pdf || x.pdfRuta || !esXlsx(x.archivo)) ? 'Ver PDF' : 'Ver Excel'}</button>` : '';
function verCotizaciones(k) {
  const base = cots().filter(c => k.esVigente(c) && enHosp(c) && enMes(c)), es = { todas: () => true, si: c => k.ganado.has(c.id), no: c => !k.ganado.has(c.id), revisar: c => c.avisos.length > 0 };
  const l = ordenar(base.filter(es[est]).filter(halla));
  return estados([['todas', 'Todas'], ['si', 'Favorables'], ['no', 'Sin orden'], ['revisar', 'Por revisar']].map(([i, t]) => [i, t, base.filter(es[i]).length]), `${hosp !== 'todos' ? '<button data-a="renombrar">Corregir nombre del hospital</button>' : ''}<button data-a="nuevaCot">Agregar a mano</button>`) + herramientas(l) +
    (l.length ? `<div class="tabla lista"><table><thead><tr>${thL('Número', 'numero', 'numero')}${thL('Fecha', 'nueva', 'antigua')}${thL('Hospital', 'hospital', 'hospital')}${thL('Total', 'mayor', 'menor', 1)}<th>Estado</th><th></th></tr></thead><tbody>${l.map(c => {
      const v = k.esVigente(c);
      return `<tr class="${v ? '' : 'vieja'}"><td class="num">${esc(c.numero || 'Sin número')}</td><td>${fechaCorta(c.fecha)}</td><td><b>${esc(c.hospital || 'Sin hospital')}</b> ${chipEmp(c)}<span class="mini arch" title="${esc(c.archivo + (c.clase ? '. Clasificada como cotización: ' + c.clase : ''))}">${esc(c.archivo)}</span>${c.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}${v ? '' : '<span class="mini">Versión anterior: no se suma</span>'}</td><td class="n">${S(c.total)}</td><td>${!v ? '–' : k.ganado.has(c.id) ? chip('Favorable', 'si') + `<span class="mini">${S(montoOC(k, c))}</span><span class="mini">OC ${esc([...new Set(k.ganado.get(c.id).map(x => x.o.numero || 'sin número'))].join(', '))}</span>` : chip('Sin orden')}</td>
      <td class="acc">${c.avisos.length ? `<button class="t" data-ok="${c.id}">Está bien</button>` : ''}${v ? '' : `<button class="t" data-usar="${c.id}">Usar esta</button>`}<button class="t" data-editar="${c.id}">Editar</button>${botonVer(c)}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<p class="nada">No hay cotizaciones ${busca.trim() ? 'que coincidan con la búsqueda' : est === 'todas' ? 'en este periodo' : 'con este estado'}.</p>`);
}

// --- Comparar: cada cotización ganada junto a sus órdenes, producto por producto ---
function pares(k) {
  return k.vigentes.filter(c => k.ganado.has(c.id) && enHosp(c) && enMes(c)).map(c => {
    const l = k.ganado.get(c.id), { filas, sueltos } = compararProductos(c, l.map(x => x.o));
    // Si la orden cubre dos cotizaciones, lo que pertenece a la otra no es una diferencia
    const ajenos = l.flatMap(x => k.enlaces(x.o).map(e => e.c)).filter(z => z.id !== c.id), extra = sueltos.filter(s => !ajenos.some(z => compararProductos(z, [{ items: [s] }]).sueltos.length === 0));
    const f = filas.map(({ i, compras }) => {
      const cant = suma(compras, x => x.cant), otroPrecio = compras.find(x => Math.abs(x.precio - i.precio) > 0.005);
      const r = !compras.length ? ['no', 'No lo compraron'] : otroPrecio ? ['mal', `Precio distinto: ${otroPrecio.precio < i.precio ? 'más bajo' : 'más alto'}`] : cant < i.cant ? ['menos', 'Compraron menos'] : cant > i.cant ? ['mal', 'Compraron más'] : ['igual', 'Igual'];
      return { i, compras, cant, r };
    });
    const sinDetalle = l.some(x => !x.o.items?.length), dif = extra.length || f.some(x => x.r[0] === 'mal');
    const mismo = Math.abs(suma(l, x => x.monto) - c.total) <= 0.05, e = sinDetalle ? mismo ? 'total' : 'mirar' : dif ? 'mal' : f.every(x => x.r[0] === 'igual') ? 'igual' : 'menos';
    return { c, ords: l, f, extra, sinDetalle, e, numero: c.numero, hospital: c.hospital, fecha: c.fecha, total: c.total, archivo: c.archivo + ' ' + l.map(x => x.o.numero + ' ' + x.o.archivo).join(' ') };
  });
}
const ESTADO_PAR = { igual: ['si', 'Todo coincide'], menos: ['parte', 'Compraron una parte'], total: ['si', 'Mismo total'], mal: ['ojo', 'Hay diferencias'], mirar: ['ojo', 'Compara los documentos'] };
const cifra = n => (n || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
const precio = n => 'S/ ' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
function verComparar(k) {
  const base = pares(k), solas = ords().filter(o => enHosp(o) && enMes(o) && !k.estaRelacionada(o));
  const es = { todas: () => true, si: p => p.e === 'igual' || p.e === 'total', parte: p => p.e === 'menos', revisar: p => p.e === 'mal' || p.e === 'mirar' };
  if (est !== 'no' && !es[est]) est = 'todas';
  const l = ordenar((est === 'no' ? [...solas] : base.filter(es[est])).filter(halla));
  const cab = estados([...[['todas', 'Todas'], ['si', 'Todo coincide'], ['parte', 'Una parte'], ['revisar', 'Con diferencias']].map(([i, t]) => [i, t, base.filter(es[i]).length]), ['no', 'Órdenes sin cotización', solas.length]], '') + herramientas(l);
  if (!l.length) return cab + `<p class="nada">${busca.trim() ? 'No hay nada que coincida con la búsqueda.' : 'No hay nada con este estado en este periodo.'}</p>`;
  const lado = (tipo, x, monto) => `<div class="lado ${tipo}"><small>${tipo === 'cot' ? 'Cotización' : 'Orden de compra'}</small><strong>${esc(x.numero || 'Sin número')}</strong><span>${fechaCorta(x.fecha)}</span><b>${S(x.total)}</b>${monto !== undefined && Math.abs(monto - x.total) > 0.05 ? `<span class="mini">De esta cotización: ${S(monto)}</span>` : ''}<span class="mini arch" title="${esc(x.archivo)}">${esc(x.archivo)}</span>${botonVer(x)}</div>`;
  if (est === 'no') return cab + `<div class="pares">${l.map(o => `<article class="par"><div class="parcab"><h3>${esc(o.hospital || 'Sin hospital')} ${chipEmp(o)}</h3>${chip('Falta su cotización', 'ojo')}</div><div class="lados"><div class="lado vacio"><small>Cotización</small><p>No se encontró en la carpeta</p><button class="t" data-buscar="${o.id}">Elegir cotización</button></div>${lado('oc', o)}</div></article>`).join('')}</div>`;
  return cab + `<div class="pares">${l.map(p => {
    const [cl, t] = ESTADO_PAR[p.e], gan = suma(p.ords, x => x.monto), abre = botonVer(p.c) && p.ords.every(x => botonVer(x.o));
    return `<article class="par"><div class="parcab"><h3>${esc(p.c.hospital || 'Sin hospital')} ${chipEmp(p.c)}</h3>${chip(t, cl)}</div>
      <div class="lados">${lado('cot', p.c)}<div class="ords">${p.ords.map(x => lado('oc', x.o, x.monto)).join('')}</div></div>
      ${p.sinDetalle ? p.e === 'total' ? '<p class="mini">La lista de productos de la orden no se pudo leer, pero el total es el mismo.</p>' : '<p class="mini av">No se pudieron leer los productos de la orden. Abre los dos documentos para compararlos.</p>' : `<div class="tabla cmp"><table><thead><tr><th>Producto</th><th class="n">Cotizado</th><th class="n">Comprado</th><th>Resultado</th></tr></thead><tbody>${p.f.map(({ i, compras, cant, r }) => `<tr class="r-${r[0]}"><td>${esc(i.desc || 'Sin descripción')}</td><td class="n">${cifra(i.cant)} × ${precio(i.precio)}</td><td class="n">${compras.length ? [...new Set(compras.map(x => x.precio))].length === 1 ? `${cifra(cant)} × ${precio(compras[0].precio)}` : compras.map(x => `${cifra(x.cant)} × ${precio(x.precio)}`).join('<br>') : '–'}</td><td><span class="res">${r[1]}</span></td></tr>`).join('')}${p.extra.map(x => `<tr class="r-mal"><td>${esc(x.desc || 'Sin descripción')}</td><td class="n">–</td><td class="n">${cifra(x.cant)} × ${precio(x.precio)}</td><td><span class="res">No está en la cotización</span></td></tr>`).join('')}</tbody></table></div>`}
      <footer class="parpie"><span>Cotizado <b>${S(p.c.total)}</b></span><span>Ganado <b class="gana">${S(gan)}</b></span><span>Efectividad <b>${pct(gan, p.c.total)}</b></span>${abre ? `<button class="p" data-dos="${p.c.id}">Ver los dos documentos</button>` : ''}</footer></article>`;
  }).join('')}</div>`;
}
const paraVer = (x, tipo) => ({ titulo: `${tipo} ${x.numero || 'sin número'}`, detalle: `${fechaCorta(x.fecha)} · ${S(x.total)}`, items: x.items || [], obtener: x.pdf || x.pdfRuta || !esXlsx(x.archivo) ? () => x.pdf ? pdfCompartido(x) : archivoDe({ ruta: x.pdfRuta || x.ruta }) : null });

function verOrdenes(k) {
  const base = ords().filter(o => enHosp(o) && enMes(o)), es = { todas: () => true, si: o => k.estaRelacionada(o), no: o => !k.estaRelacionada(o), revisar: o => o.avisos.length > 0 };
  const l = ordenar(base.filter(es[est]).filter(halla));
  const fuera = ords().length - base.length;
  return estados([['todas', 'Todas'], ['si', 'Relacionadas'], ['no', 'Sin relacionar'], ['revisar', 'Por revisar']].map(([i, t]) => [i, t, base.filter(es[i]).length]), '<button data-a="nuevaOC">Agregar a mano</button>') + herramientas(l) + (fuera ? `<p class="mini">Hay ${fuera} más fuera del año, mes u hospital elegido.</p>` : '') +
    (l.length ? `<div class="tabla lista"><table><thead><tr>${thL('Orden', 'numero', 'numero')}${thL('Fecha', 'nueva', 'antigua')}${thL('Hospital', 'hospital', 'hospital')}${thL('Total', 'mayor', 'menor', 1)}<th>Cotización</th><th></th></tr></thead><tbody>${l.map(o => {
      const rels = k.enlaces(o); let rel;
      if (rels.length === 1) {
        const c = rels[0].c;
        rel = `${chip('Relacionada', 'si')} ${esc(c.numero || 'Sin número')} · ${esc(c.hospital)}<span class="mini">${fechaCorta(c.fecha)} · ${S(c.total)}</span>${o.auto && o.enlacePor?.length ? `<span class="mini">Unida sola: ${esc(o.enlacePor.join(', '))}</span>` : ''}<button class="t" data-soltar="${o.id}">Quitar relación</button>`;
      } else if (rels.length > 1) {
        rel = `${chip(`Relacionada (${rels.length})`, 'si')} ${rels.map(r => `${esc(r.c.numero || 'Sin número')} (${S(r.monto)})`).join(' + ')}<span class="mini">${esc(rels[0].c.hospital)}</span>${o.auto && o.enlacePor?.length ? `<span class="mini">Unida sola: ${esc(o.enlacePor.join(', '))}</span>` : ''}<button class="t" data-soltar="${o.id}">Quitar relación</button>`;
      } else {
        const s = lectura ? null : sugerencia(o, k.vigentes);
        rel = (s ? `Sugerida: ${esc(s.c.numero)} · ${esc(s.c.hospital)}<span class="mini">${S(s.c.total)} · ${esc(s.por.join(', '))}</span><button class="t" data-rel="${o.id}" data-cot="${s.c.id}">Confirmar</button>` : chip('Sin relacionar', 'ojo')) + `<button class="t" data-buscar="${o.id}">Elegir cotización</button>`;
      }
      return `<tr><td class="num">${esc(o.numero || 'Sin número')}</td><td>${fechaCorta(o.fecha)}</td><td><b>${esc(o.hospital || 'Sin hospital')}</b> ${chipEmp(o)}<span class="mini arch" title="${esc(o.archivo + (o.clase ? '. Clasificada como orden: ' + o.clase : ''))}">${esc(o.archivo)}</span>${o.avisos.map(a => `<span class="mini av">⚠ ${esc(a)}</span>`).join('')}</td><td class="n">${S(o.total)}</td><td class="rel">${rel}</td><td class="acc">${o.avisos.length ? `<button class="t" data-ok="${o.id}">Está bien</button>` : ''}<button class="t" data-editar="${o.id}">Editar</button>${botonVer(o)}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<p class="nada">No hay órdenes ${busca.trim() ? 'que coincidan con la búsqueda' : est === 'todas' ? 'en este periodo' : 'con este estado'}.</p>`);
}

const ORDENES_PRECIOS = {
  nueva: ['Fecha: más reciente', (a, b) => (b.c.fecha || '').localeCompare(a.c.fecha || '') || (b.it.precio || 0) - (a.it.precio || 0)],
  antigua: ['Fecha: más antigua', (a, b) => (a.c.fecha || '9').localeCompare(b.c.fecha || '9') || (a.it.precio || 0) - (b.it.precio || 0)],
  menor: ['Precio: menor a mayor', (a, b) => (a.it.precio || 0) - (b.it.precio || 0) || (b.c.fecha || '').localeCompare(a.c.fecha || '')],
  mayor: ['Precio: mayor a menor', (a, b) => (b.it.precio || 0) - (a.it.precio || 0) || (b.c.fecha || '').localeCompare(a.c.fecha || '')]
};

function verProductos(k) {
  if (lectura && !k.vigentes.some(c => c.items?.length)) return '<p class="nada">El buscador de precios por producto está disponible al abrir tu carpeta original en la PC.</p>';
  const q = sinTildes(busca).toUpperCase().trim().split(/\s+/).filter(Boolean);
  const nombresProd = new Set();
  const filas = [];
  for (const c of k.vigentes) {
    if (!enEmp(c)) continue;
    for (const it of c.items || []) if (it.desc) nombresProd.add(it.desc.trim());
    if (!enHosp(c) || !enMes(c)) continue;
    if (pDesde && (!c.fecha || c.fecha < pDesde)) continue;
    if (pHasta && (!c.fecha || c.fecha > pHasta)) continue;
    const fav = k.ganado.has(c.id);
    for (const it of c.items || []) {
      const txt = sinTildes(`${it.desc} ${c.hospital} ${c.empresa || ''} ${c.numero}`).toUpperCase();
      if (q.length && !q.every(p => txt.includes(p))) continue;
      filas.push({ c, it, fav });
    }
  }
  filas.sort(ORDENES_PRECIOS[pOrden][1]);
  const hayFiltro = !!(busca.trim() || pDesde || pHasta || anio !== 'todos' || mes !== 'todos' || hosp !== 'todos' || empresa !== 'todas');
  const tope = hayFiltro ? filas : filas.slice(0, 200);
  const listaProds = [...nombresProd].sort((a, b) => a.localeCompare(b, 'es'));
  const selEmp = op('todas', 'Todas', empresa) + listaEmpresas().map(e => op(e.id, e.nombre, empresa)).join('');
  const selAnio = opcionesAnio();
  const selMes = op('todos', 'Todos', mes) + MES.map((m, i) => op(String(i + 1).padStart(2, '0'), m, mes)).join('');
  const selOrden = Object.entries(ORDENES_PRECIOS).map(([v, [t]]) => `<option value="${v}"${v === pOrden ? ' selected' : ''}>${t}</option>`).join('');
  let stats = '';
  if (filas.length && busca.trim()) {
    const precios = filas.map(x => Number(x.it.precio) || 0).filter(p => p > 0);
    if (precios.length) {
      const minP = Math.min(...precios), maxP = Math.max(...precios);
      const promP = precios.reduce((a, b) => a + b, 0) / precios.length;
      const ult = [...filas].sort((a, b) => (b.c.fecha || '').localeCompare(a.c.fecha || ''))[0];
      const porE = new Map();
      for (const x of filas) {
        const p = Number(x.it.precio) || 0;
        if (p <= 0) continue;
        const ie = infoEmp(x.c.empresa);
        if (!porE.has(ie.id)) porE.set(ie.id, { ...ie, ps: [], ult: x });
        const g = porE.get(ie.id);
        g.ps.push(p);
        if ((x.c.fecha || '').localeCompare(g.ult.c.fecha || '') > 0) g.ult = x;
      }
      const compEmp = porE.size ? `<div class="precios-emp">${[...porE.values()].map(g => `<button type="button" class="leg-emp ${empresa === g.id ? 'activa' : ''}" data-emp="${esc(g.id)}" title="Filtrar por ${esc(g.nombre)}"><i class="${g.cls}"></i>${esc(g.corto)}: <b>${S(Math.min(...g.ps))}${Math.min(...g.ps) !== Math.max(...g.ps) ? ' – ' + S(Math.max(...g.ps)) : ''}</b> <small>(últ. ${S(g.ult.it.precio)})</small></button>`).join('')}</div>` : '';
      stats = `<div class="resumen-precios"><span>Mínimo: <b>${S(minP)}</b></span><span>Promedio: <b>${S(promP)}</b></span><span>Máximo: <b>${S(maxP)}</b></span><span>Último: <b>${S(ult.it.precio)}</b> <small>(${fechaCorta(ult.c.fecha)})</small></span>${compEmp}</div>`;
    }
  }
  return `<div class="acciones filtros filtros-precios">` +
    `<label>Producto <input id="busca" type="search" list="listaProductos" placeholder="Ej. guante, jeringa, hospital..." value="${esc(busca)}"></label>` +
    `<datalist id="listaProductos">${listaProds.map(p => `<option value="${esc(p)}">`).join('')}</datalist>` +
    `<label>Empresa <select id="pEmpresa">${selEmp}</select></label>` +
    `<label>Año <select id="pAnio">${selAnio}</select></label>` +
    `<label>Mes <select id="pMes">${selMes}</select></label>` +
    `<label>Desde <input id="pDesde" type="date" value="${esc(pDesde)}"></label>` +
    `<label>Hasta <input id="pHasta" type="date" value="${esc(pHasta)}"></label>` +
    `<label>Ordenar <select id="pOrden">${selOrden}</select></label>` +
    (hayFiltro ? `<button type="button" class="t" data-a="limpiarPrecios">Limpiar filtros</button>` : '') +
    `<span class="mini">${filas.length} ${filas.length === 1 ? 'registro' : 'registros'}${!hayFiltro && filas.length > 200 ? ' (mostrando los 200 más recientes)' : ''}</span></div>` +
    stats +
    (tope.length ? `<div class="tabla lista"><table><thead><tr><th>Producto</th><th>Fecha</th><th>Empresa</th><th>Hospital</th><th class="n">Precio unit.</th><th class="n">Cant.</th><th>Cotización</th><th></th></tr></thead><tbody>${tope.map(({ c, it, fav }) => `<tr><td><button type="button" class="t" data-prod="${esc(it.desc || '')}" title="Ver todos los precios de este producto">${esc(it.desc || 'Sin descripción')}</button></td><td>${fechaCorta(c.fecha)}</td><td>${chipEmpCorto(c)}</td><td>${esc(c.hospital || 'Sin hospital')}</td><td class="n"><b>${S(it.precio)}</b></td><td class="n">${it.cant}</td><td>${esc(c.numero || 'Sin número')} ${fav ? chip('Favorable', 'si') : ''}</td><td class="acc">${botonVer(c)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="nada">${hayFiltro ? 'Ningún producto coincide con esos filtros.' : 'No hay productos leídos en este periodo.'}</p>`);
}

const hora = f => f.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
function verCarpeta() {
  if (aviso0) return `<div class="soltar"><p><strong>${aviso0}</strong></p>${!clave() && puedeCarpeta ? '<p class="mini">¿Quieres usar esta página con tus propios documentos? No hay que instalar nada y nadie más los ve.</p><button class="p" data-a="propia">Usar con mis documentos</button>' : ''}</div>`;
  if (lectura) return '';
  if (!puedeCarpeta) return zona('cot', 'Arrastra aquí las cotizaciones y órdenes de compra', 'Este navegador no puede leer una carpeta. Usa Chrome o Edge en una computadora para que se carguen solas.');
  if (!carpeta) return `<div class="soltar"><p><strong>Conecta la carpeta donde guardas tus PDF o Excel</strong></p><p class="mini">Puede tener todo junto o en carpetas. La página separa las cotizaciones de las órdenes de compra, lee los datos y las une.</p><p class="mini">Tus archivos no se suben a internet. Deja la página abierta y lo que agregues a la carpeta aparecerá solo.</p><button class="p" data-a="conectar">Elegir carpeta</button></div>`;
  if (!permiso) return `<div class="soltar"><p><strong>Chrome pide tu permiso para volver a leer la carpeta ${esc(carpeta.name)}</strong></p><p class="mini">Elige "Permitir en cada visita" para que no lo pregunte más.</p><button class="p" data-a="permitir">Dar permiso</button> <button data-a="conectar">Elegir otra carpeta</button></div>`;
  return '';
}
const textoRevision = () => lectura ? `Datos al ${new Date(D.fechaDatos).toLocaleDateString('es-PE')}, ${hora(new Date(D.fechaDatos))}` : !carpeta || !permiso ? '' : ultima ? `Última vez: ${hora(ultima)}` : 'Revisando…';
const ignorados = () => { const n = todo().filter(x => x.ignorado && !x.fuera).length; return n ? `<p class="mini">${plural(n, 'archivo marcado', 'archivos marcados')} como "no contar". <button class="t" data-a="contar">Volver a contar</button></p>` : ''; };

const op = (v, t, a) => `<option value="${esc(v)}"${v === a ? ' selected' : ''}>${esc(t)}</option>`;
// Todos los años seguidos, del 2022 al 2030, y más si hay documentos de otros años
function listaAnios() {
  const usados = [...cots(), ...ords()].map(x => x.fecha.slice(0, 4)), desde = Math.min(2022, ...usados.filter(Boolean)), hasta = Math.max(2030, ...usados);
  return [...(usados.includes('') ? [''] : []), ...Array.from({ length: hasta - desde + 1 }, (_, i) => String(desde + i))];
}
const opcionesAnio = () => op('todos', 'Todos', anio) + listaAnios().filter(Boolean).map(a => op(a, a, anio)).join('') + (listaAnios().includes('') ? op('', 'Sin fecha', anio) : '');

function pintar() {
  const k = calcular(), todos = [...cots(), ...ords()], foco = document.activeElement?.id === 'busca' && document.activeElement.selectionStart;
  const anios = listaAnios(), hs = new Map();
  for (const x of todos) if (!hs.has(claveHospital(x.hospital))) hs.set(claveHospital(x.hospital), x.hospital || 'Sin hospital');
  const emps = new Map(empresasFijas().map(e => [claveEmpresa(e), e]));
  for (const x of todos) if (x.empresa && !emps.has(claveEmpresa(x.empresa))) emps.set(claveEmpresa(x.empresa), x.empresa);
  if (empresa !== 'todas' && !emps.has(empresa)) empresa = 'todas';
  $('#empresa').innerHTML = op('todas', 'Todas', empresa) + [...emps].map(([v, t]) => op(v, t, empresa)).join('');
  $('#empresas').innerHTML = [...emps.values()].map(t => `<option value="${esc(t)}">`).join('');
  if (anio !== 'todos' && !anios.includes(anio)) anio = 'todos';
  if (anio === '') mes = 'todos';
  if (hosp !== 'todos' && !hs.has(hosp)) hosp = 'todos';
  $('#anio').innerHTML = opcionesAnio();
  $('#mes').innerHTML = op('todos', 'Todos', mes) + MES.map((m, i) => op(String(i + 1).padStart(2, '0'), m, mes)).join('');
  const orden = [...hs].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  $('#hospital').innerHTML = op('todos', 'Todos', hosp) + orden.map(([v, t]) => op(v, t, hosp)).join('');
  $('#hospitales').innerHTML = orden.map(([, t]) => `<option value="${esc(t)}">`).join('');
  $('.barra').hidden = !todos.length;
  document.body.classList.toggle('sin', !cots().length);
  // Solo se redibuja si cambió, para no repetir la animación del gráfico
  const portada = verPortada(k);
  if (portada !== portadaAntes) $('#portada').innerHTML = portadaAntes = portada;
  $('#carpeta').innerHTML = verCarpeta();
  // Sin carpeta, la zona para soltar archivos va junto a las listas
  const sitio = todos.length && !puedeCarpeta && !lectura ? $('main') : $('#conexion');
  if ($('#carpeta').parentNode !== sitio) sitio.prepend($('#carpeta'));
  $('#revision').textContent = textoRevision();
  $('#elegir').hidden = !puedeCarpeta || lectura || !!aviso0; document.body.classList.toggle('lectura', lectura); $('#elegir').title = carpeta ? `Carpeta actual: ${carpeta.name}` : ''; $('#descargar').hidden = !todos.length;
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.vista === vista));
  $('#vista').innerHTML = porClasificar() + { resumen: verResumen, comparar: verComparar, cotizaciones: verCotizaciones, ordenes: verOrdenes, productos: verProductos }[vista](k) + (vista === 'resumen' ? '' : ignorados());
  document.querySelectorAll('[data-w]').forEach(e => { e.style.width = e.dataset.w + '%'; });
  document.querySelectorAll('[data-h]').forEach(e => { e.style.height = e.dataset.h + '%'; });
  document.querySelectorAll('.tabla table').forEach(t => { const n = [...t.rows[0].cells].map(c => c.textContent); t.querySelectorAll('tbody td, tfoot td').forEach(c => { c.dataset.l = n[c.cellIndex]; }); });
  if (foco !== false) { $('#busca')?.focus({ preventScroll: true }); $('#busca')?.setSelectionRange(foco, foco); }
}
// Mientras se leen archivos no se une nada: primero deben estar todos
const cambio = async () => { if (!ocupado) autoRelacionar(); pintar(); await guardar(); };
const enlazar = (o, cotId) => { for (const c of ['cots', 'auto', 'enlacePor', 'desvinculada', 'cotId']) delete o[c]; if (cotId) o.cotId = cotId; else o.desvinculada = true; };

// --- Lectura de PDF ---
async function sacarTexto(f, progreso) {
  const bytes = async () => new Uint8Array(await f.arrayBuffer());
  const excel = esXlsx(f.name);
  let lineas = excel ? await leerLineasXlsx(await bytes()) : await leerLineas(pdfjs, await bytes()), imagen = false;
  if (!excel && lineas.flat().join('').length < 40) {
    decir(`${progreso} Es una hoja escaneada: tarda unos segundos.`);
    try { lineas = await leerImagen(pdfjs, await bytes()); imagen = true; } catch (e) { console.warn('No se pudo leer la imagen', e); }
  }
  return { lineas, imagen, ocr: OCR };
}
// Una letra mal leída en una hoja escaneada no crea otra empresa: se usa el nombre que ya está en los demás documentos
function empresaConocida(e) {
  const k = claveEmpresa(e); if (!k || k.length < 8) return e;
  for (const y of todo()) { const q = claveEmpresa(y.empresa); if (q === k) return y.empresa; if (q && Math.abs(q.length - k.length) < 3 && distancia(k, q) <= 2) return y.empresa; }
  return e;
}
function distancia(a, b) {
  let f = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const g = [i]; for (let j = 1; j <= b.length; j++) g[j] = Math.min(f[j] + 1, g[j - 1] + 1, f[j - 1] + (a[i - 1] !== b[j - 1])); f = g; }
  return f[b.length];
}
// Del texto a los datos: clasifica el documento y saca número, fecha, hospital, empresa y total
function interpretar(t, nombre, { ruta = '', tipo = '', manual = '' } = {}) {
  const k = clasificar(t.lineas, nombre, ruta, tipo), real = manual || k.tipo || 'cot';
  const x = (real === 'cot' ? leerCotizacion : leerOrden)(t.lineas, nombre, t.imagen, esXlsx(nombre));
  x.empresa = empresaConocida(x.empresa || empresaDe('', ruta));
  x.clase = manual ? 'lo elegiste tú' : k.por.join(', ');
  x.dudosa = !manual && !k.tipo;
  if (k.aviso && !manual) x.avisos.unshift(k.aviso);
  // Si el texto no trae una fecha clara, puede estar dentro de una imagen de la hoja
  if (t.extra && !x.fechaSegura) { const g = buscarFecha(t.extra, nombre); if (g.segura) { x.avisos = x.avisos.filter(a => !/fecha/i.test(a)); x.fecha = g.fecha; x.fechaSegura = true; if (real === 'cot') x.anio ||= g.fecha.slice(0, 4); if (g.aviso) x.avisos.push(g.aviso); } }
  x.hospital = D.alias[claveHospital(x.hospital)] || x.hospital;
  if (real === 'oc' && x.numero && activos(D.ordenes).some(o => o.archivo !== nombre && versionDeArchivo(o.archivo) === versionDeArchivo(nombre) && o.numero === x.numero && claveHospital(o.hospital) === claveHospital(x.hospital)))
    x.avisos.push('Puede estar repetida: hay otra orden con el mismo número');
  return { x, real };
}
async function leer(f, progreso, op = {}, guardado = null) {
  const t = guardado || await sacarTexto(f, progreso); let res = interpretar(t, f.name, op);
  if (!esXlsx(f.name) && !res.x.fechaSegura && !t.imagen && !t.extra) {
    try { t.extra = await leerImagen(pdfjs, new Uint8Array(await f.arrayBuffer())); } catch (e) { console.warn(e); t.extra = []; }
    res = interpretar(t, f.name, op);
  }
  return { ...res, t };
}
function anotar({ x, real }, previo, datos) {
  const destino = real === 'cot' ? D.cotizaciones : D.ordenes, otra = real === 'cot' ? D.ordenes : D.cotizaciones;
  if (previo) {
    // La unión automática se vuelve a buscar con los datos nuevos; la que eligió la persona se respeta
    if (previo.auto) for (const c of ['cotId', 'cots', 'auto', 'enlacePor']) delete previo[c];
    Object.assign(previo, x, datos);
    if (otra.includes(previo)) { otra.splice(otra.indexOf(previo), 1); destino.push(previo); }
    return previo;
  }
  const nuevo = { ...x, ...datos, id: crypto.randomUUID(), alta: Date.now() };
  destino.push(nuevo); return nuevo;
}
// Lo que la página no pudo clasificar no se suma en ningún total hasta que la persona elige
async function clasificarA(id, tipo) {
  const x = todo().find(y => y.id === id); if (!x) return;
  const t = await textoDe(id), datos = { tipoManual: tipo, dudosa: false };
  if (t) anotar(interpretar(t, x.archivo, { ruta: x.ruta, manual: tipo }), x, datos);
  else {
    Object.assign(x, datos);
    const de = tipo === 'oc' ? D.cotizaciones : D.ordenes, i = de.indexOf(x);
    if (i >= 0) { de.splice(i, 1); (tipo === 'oc' ? D.ordenes : D.cotizaciones).push(x); }
  }
  await cambio();
}
function porClasificar() {
  if (lectura) return '';
  const l = todo().filter(x => x.dudosa && !x.fuera && !x.ignorado), malos = Object.entries(D.fallidos).filter(([, f]) => f.n >= 3).map(([ruta]) => ruta.split('/').pop());
  return (l.length ? `<div class="nota"><strong>${plural(l.length, 'archivo por clasificar', 'archivos por clasificar')}.</strong> No parecen cotización ni orden de compra. No se suman hasta que elijas.${l.map(x => `<p class="clasificar"><b>${esc(x.archivo)}</b> <button data-clase="cot" data-id="${x.id}">Es cotización</button> <button data-clase="oc" data-id="${x.id}">Es orden de compra</button> <button data-clase="no" data-id="${x.id}">No contar</button> ${botonVer(x)}</p>`).join('')}</div>` : '')
    + (malos.length ? `<p class="nota">No se ${malos.length > 1 ? 'pudieron' : 'pudo'} leer: ${esc(malos.join(', '))}. <button class="t" data-a="reintentar">Intentar otra vez</button></p>` : '');
}
async function cargar(files, tipo) {
  if (ocupado) return decir('Espera a que termine la carga actual.');
  if (lectura || aviso0) return;
  const pdfs = [...files].filter(f => /\.(pdf|xlsx)$/i.test(f.name)), mal = [];
  if (!pdfs.length) return decir('Solo se pueden leer archivos PDF o Excel (.xlsx).');
  ocupado = true; let bien = 0, rep = 0;
  try {
    for (const [i, f] of pdfs.entries()) {
      const p = `Leyendo ${i + 1} de ${pdfs.length}: ${f.name}.`, huella = f.name + '|' + f.size; decir(p);
      if (todo().some(x => x.huella === huella)) { rep++; continue; }
      try { const l = await leer(f, p, { tipo }), x = anotar(l, null, { huella, lector: LECTOR }); await guardarTexto(x.id, l.t); bien++; } catch { mal.push(f.name); }
    }
  } finally { ocupado = false; }
  await cambio();
  decir(`${bien} agregados.` + (rep ? ` ${rep} ya estaban cargados.` : '') + (mal.length ? ` No se pudieron leer: ${mal.join(', ')}.` : ''));
}

// --- Carpeta vigilada ---
const puedeCarpeta = 'showDirectoryPicker' in window;
async function listar(dir, base = '') {
  const l = [];
  for await (const h of dir.values()) {
    if (h.kind === 'directory') {
      if (!base && (h.name === '_pdfs' || h.name === 'pagina-cotizaciones')) continue;
      l.push(...await listar(h, base + h.name + '/'));
    }
    else if (/\.(pdf|xlsx)$/i.test(h.name) && !h.name.startsWith('~$')) l.push({ ruta: base + h.name, h });
  }
  return l;
}
async function listarPdfsOcultos() {
  const set = new Set();
  try {
    const d = await carpeta.getDirectoryHandle('_pdfs');
    async function rec(sub, base = '_pdfs/') {
      for await (const h of sub.values()) {
        if (h.kind === 'directory') await rec(h, base + h.name + '/');
        else if (/\.pdf$/i.test(h.name)) set.add(base + h.name);
      }
    }
    await rec(d);
  } catch {}
  return set;
}
async function archivoDe(x) {
  const partes = x.ruta.split('/'), nombre = partes.pop(); let dir = carpeta;
  for (const p of partes) dir = await dir.getDirectoryHandle(p);
  return (await dir.getFileHandle(nombre)).getFile();
}
// Lo que ya leyó el vigilante de esta PC, por ruta. Así esta página no repite la lectura de las hojas escaneadas
const abierta = Date.now();
let leido = null, leidoDe = 0;
async function traerLeido() {
  if (window.CARPETA_VIGILANTE) return null;
  try {
    const f = await (await (await (await carpeta.getDirectoryHandle('pagina-cotizaciones')).getDirectoryHandle('.vigilante')).getFileHandle('leido.json')).getFile();
    if (f.lastModified !== leidoDe) {
      const d = JSON.parse(await f.text());
      leido = new Map([['cot', d.cotizaciones], ['oc', d.ordenes]].flatMap(([real, l]) => l.filter(x => x.ruta && !x.fuera).map(x => [x.ruta, { real, x }]))); leidoDe = f.lastModified;
    }
  } catch { leido = null; leidoDe = 0; }
  return leido;
}
const PROPIOS = ['id', 'alta', 'cotId', 'cots', 'auto', 'enlacePor', 'desvinculada', 'preferida', 'ignorado', 'manual', 'tipoManual', 'pdfRuta'];
async function revisar() {
  if (!carpeta || !permiso || ocupado || $('#dialogo').open) return;
  // Con varias pestañas abiertas, solo una revisa a la vez
  await navigator.locks.request('revisar-carpeta', { ifAvailable: true }, async turno => { if (turno) await revisarCarpeta(); });
}
async function revisarCarpeta() {
  ocupado = true; let nuevos = 0, cambiados = 0, mejorados = 0, movio = false;
  try {
    await traer(); const hechos = await traerLeido();
    const [lista, pdfsOcultos] = await Promise.all([listar(carpeta), listarPdfsOcultos()]);
    const rutas = new Set(lista.map(a => a.ruta)), porRuta = new Map(todo().filter(x => x.ruta).map(x => [x.ruta, x])), leerlos = [];
    for (const x of porRuta.values()) {
      const esperado = esXlsx(x.archivo) ? '_pdfs/' + x.ruta.replace(/\.xlsx$/i, '.pdf') : '';
      const nuevoPdf = esperado && pdfsOcultos.has(esperado) ? esperado : '';
      if ((x.pdfRuta || '') !== nuevoPdf) {
        if (nuevoPdf) x.pdfRuta = nuevoPdf; else delete x.pdfRuta;
        movio = true;
      }
    }
    for (let i = 0; i < lista.length; i += 50) await Promise.all(lista.slice(i, i + 50).map(async a => { a.f = await a.h.getFile().catch(() => null); }));
    for (const { ruta, f } of lista) {
      if (!f) continue;
      const pdfEsperado = esXlsx(f.name) ? '_pdfs/' + ruta.replace(/\.xlsx$/i, '.pdf') : '';
      const pdfRuta = pdfEsperado && pdfsOcultos.has(pdfEsperado) ? pdfEsperado : '';
      const datos = { ruta, peso: f.size, fechaArchivo: f.lastModified, huella: f.name + '|' + f.size, fuera: false, lector: LECTOR, ...(pdfRuta ? { pdfRuta } : {}) };
      let x = porRuta.get(ruta), otraCarpeta = false;
      // Cargado antes a mano, o cambiado de nombre o de subcarpeta: se conserva lo corregido y lo relacionado
      if (!x) {
        x = todo().find(x => !x.ruta && x.huella === datos.huella) || todo().find(x => x.ruta && !rutas.has(x.ruta) && x.peso === f.size && x.fechaArchivo === f.lastModified);
        if (x) { otraCarpeta = !!x.ruta && tipoDeCarpeta(x.ruta) !== tipoDeCarpeta(ruta) && !x.manual && !x.tipoManual; Object.assign(x, datos, { archivo: f.name, lector: x.lector }); if (!x.empresa) x.empresa = empresaDe('', ruta); movio = true; }
      }
      const marca = f.size + '|' + f.lastModified + '|' + LECTOR, fallo = D.fallidos[ruta], igual = x && x.peso === f.size && x.fechaArchivo === f.lastModified;
      let t = null;
      if (igual) {
        if (x.fuera) { x.fuera = false; movio = true; }
        if (x.lector === LECTOR && !otraCarpeta) continue;
        // Cambió la página, no el archivo: se usa el texto guardado. Solo se abre de nuevo lo que no lo tiene
        t = x.manual ? null : await textoDe(x.id);
        // Lo corregido a mano se respeta; solo se ordena el nombre del hospital, o se saca del archivo si quedó un resto como ": 010"
        if (x.manual) { const h = conocido(x.hospital) || (/^[^\p{L}]*$|^regi[oó]n \S+$/iu.test(x.hospital) && conocido(x.archivo.replace(/\.\w+$/, ''))); if (h && !h.floja) x.hospital = h.nombre; }
        if (x.manual) { x.lector = LECTOR; movio = true; continue; }
        // Mejoró la lectura de imágenes: las hojas escaneadas se leen otra vez, aunque no tuvieran avisos
        if (t && t.ocr !== OCR && (t.imagen || t.extra)) t = null;
      }
      const y = hechos?.get(ruta), listo = y && y.x.lector >= LECTOR && y.x.peso === f.size && y.x.fechaArchivo === f.lastModified && !x?.tipoManual;
      if (listo) {
        const z = structuredClone(y.x); for (const c of PROPIOS) delete z[c];
        z.hospital = D.alias[claveHospital(z.hospital)] || z.hospital;
        if (x && !igual) delete x.manual;
        const v = anotar({ x: z, real: y.real }, x, { ...datos, sha: y.x.sha }); if (pdfRuta) v.pdfRuta = pdfRuta;
        await bd('readwrite', s => s.delete('texto|' + v.id)).catch(() => {});
        delete D.fallidos[ruta]; if (!x) nuevos++; else if (igual) mejorados++; else cambiados++;
        continue;
      }
      // El vigilante está releyendo con la versión nueva: se le espera hasta media hora antes de leer aquí
      if (y && igual && y.x.lector < LECTOR && Date.now() - abierta < 18e5) continue;
      if (fallo?.marca === marca && fallo.n >= 3) continue;
      leerlos.push({ f, x, datos, marca, igual, t });
    }
    for (const x of todo()) if (x.ruta && !rutas.has(x.ruta) && !x.fuera) { x.fuera = true; movio = true; }
    for (const ruta in D.fallidos) if (!rutas.has(ruta)) { delete D.fallidos[ruta]; movio = true; }
    for (const [i, { f, x, datos, marca, igual, t }] of leerlos.entries()) {
      const p = `Leyendo ${i + 1} de ${leerlos.length}: ${f.name}.`; if (!t) decir(p);
      try {
        datos.sha = t && x?.sha || [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
        // Solo cambió la fecha del archivo (una copia o un "guardar" sin cambios): no hace falta leerlo
        if (x && !igual && x.sha === datos.sha && x.lector === LECTOR) { Object.assign(x, datos); movio = true; continue; }
        const l = await leer(f, p, { ruta: datos.ruta, manual: x?.tipoManual || '' }, t);
        if (x && !igual) delete x.manual;
        const y = anotar(l, x, datos);
        await guardarTexto(y.id, l.t);
        if (!x) nuevos++; else if (igual) mejorados++; else cambiados++;
        delete D.fallidos[datos.ruta];
      } catch (e) { console.warn(f.name, e); const a = D.fallidos[datos.ruta]; D.fallidos[datos.ruta] = { marca, n: a?.marca === marca ? a.n + 1 : 1 }; movio = true; }
      // Se guarda cada archivo: si se cierra la página a la mitad, sigue donde quedó
      if (!t || i % 25 === 24) await guardar();
      if (i % 10 === 9) pintar();
    }
    ultima = new Date();
    // Con todo leído, cada orden busca su cotización; también las órdenes antiguas cuando llega una cotización nueva
    if (nuevos || cambiados || mejorados || movio) { autoRelacionar(); pintar(); await guardar(); }
    const malos = Object.keys(D.fallidos).map(r => r.split('/').pop());
    if (leerlos.length || nuevos || cambiados || mejorados) decir([nuevos && `${nuevos} ${nuevos > 1 ? 'archivos nuevos' : 'archivo nuevo'}.`, cambiados && `${cambiados} ${cambiados > 1 ? 'actualizados' : 'actualizado'}.`, mejorados && `${mejorados} revisados con la nueva versión.`, malos.length && `No se pudieron leer: ${malos.join(', ')}.`].filter(Boolean).join(' '));
  } catch (e) {
    console.warn(e);
    if (e.name === 'NotAllowedError') permiso = false; else decir('No se pudo leer la carpeta. Comprueba que siga en el mismo lugar.');
    pintar();
  } finally { ocupado = false; }
  $('#revision').textContent = textoRevision();
}
async function usarCarpeta(h) {
  carpeta = h; permiso = true; ultima = null; D.fallidos = {}; await guardar();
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
    <label>Hospital<input name="hospital" list="hospitales" required value="${esc(x.hospital)}"></label><label>Empresa<input name="empresa" list="empresas" value="${esc(x.empresa || '')}" placeholder="Nombre de la empresa que vende"></label><label>Total S/ con IGV<input name="total" type="number" step="0.01" min="0.01" required value="${x.total || ''}"></label>
    <div class="acciones"><button class="p" value="ok">Guardar</button><button value="no" formnovalidate>Cancelar</button>${nuevo ? '' : `<button class="peligro" value="borrar" formnovalidate>${x.ruta ? 'No contar este archivo' : 'Eliminar'}</button>`}</div></form>`;
  d.returnValue = '';
  d.onclose = async () => {
    x = alDia(x);
    const lista = tipo === 'cot' ? D.cotizaciones : D.ordenes, quitar = () => { const i = lista.indexOf(x); if (i >= 0) lista.splice(i, 1); };
    if (d.returnValue === 'borrar' && x.ruta) x.ignorado = true;
    else if (d.returnValue === 'borrar' && confirm('¿Eliminar este registro? No se puede deshacer.')) quitar();
    else if (d.returnValue === 'ok') {
      const f = new FormData(d.querySelector('form'));
      Object.assign(x, { numero: f.get('numero').trim(), fecha: f.get('fecha'), hospital: f.get('hospital').trim(), empresa: (f.get('empresa') || '').trim(), total: Number(f.get('total')), avisos: [], manual: true, dudosa: false });
      if (f.get('tipo') !== tipo) x.tipoManual = f.get('tipo');
      x.anio = x.anio || x.fecha.slice(0, 4);
      if (f.get('tipo') !== tipo) quitar();
      if (nuevo || f.get('tipo') !== tipo) (f.get('tipo') === 'cot' ? D.cotizaciones : D.ordenes).push(x);
    } else return;
    await cambio();
  };
  d.showModal();
}
function elegirCot(o) {
  const l = sugerir(o, calcular().vigentes.filter(c => !claveEmpresa(o.empresa) || !claveEmpresa(c.empresa) || claveEmpresa(c.empresa) === claveEmpresa(o.empresa))), d = $('#dialogo');
  if (!l.length) return decir('Primero carga las cotizaciones.');
  d.innerHTML = `<form method="dialog"><h2>¿A qué cotización corresponde?</h2><p>Orden ${esc(o.numero)} · ${esc(o.hospital)} · ${S(o.total)}</p>
    <label>Buscar por número, hospital, producto o monto<input id="filtro" placeholder="Ej. Tacna, 2025-01, guantes, 1500"></label><label>Cotización<select name="cot" size="8"></select></label>
    <div class="acciones"><button class="p" value="ok">Relacionar</button><button value="no" formnovalidate>Cancelar</button></div></form>`;
  const sel = d.querySelector('select'), llenar = () => {
    const q = sinTildes($('#filtro').value).toUpperCase().trim().split(/\s+/).filter(Boolean);
    sel.innerHTML = l.filter(s => {
      if (!q.length) return true;
      const prods = (s.c.items || []).map(it => it.desc || '').join(' ');
      const txt = sinTildes(`${s.c.numero} ${s.c.hospital} ${S(s.c.total)} ${s.c.total || ''} ${prods}`).toUpperCase();
      return q.every(p => txt.includes(p));
    }).map((s, i) => `<option value="${s.c.id}"${i ? '' : ' selected'}>${esc(s.c.numero)} · ${esc(s.c.hospital)} · ${S(s.c.total)} · ${fechaCorta(s.c.fecha)}</option>`).join('');
  };
  llenar(); $('#filtro').oninput = llenar; d.returnValue = '';
  d.onclose = async () => {
    if (d.returnValue === 'ok' && sel.value) {
      const ord = alDia(o);
      enlazar(ord, sel.value);
      await cambio();
    }
  };
  d.showModal();
}

// --- Descargas ---
function bajar(partes, nombre, tipo) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(partes, { type: tipo })); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// Excel maestro: siempre lleva todo, sin importar los filtros de la pantalla
function excel() {
  const k = calcular(), v = k.vigentes, H = 'cabeza', N = 'cabezaN', hoy = new Date();
  const nomH = c => c.hospital || 'Sin hospital', nomA = a => a || 'Sin fecha', anioDe = c => c.fecha.slice(0, 4), porMonto = (a, b) => b.cot - a.cot;
  const titulo = (t, nota) => [[celda(t, 'titulo')], [celda(nota, 'nota')], []];
  // Tabla con totales por fórmula: cotizaciones, cotizado, favorables, ganado, efectividad
  const grupoXL = (filas, cabezas, nombres, desde) => {
    const n = cabezas.length, [c1, c2, c3, c4] = [0, 1, 2, 3].map(i => columna(n + i)), a = desde + 1, b = desde + filas.length, f = b + 1;
    const ef = (r, x, s) => celda(x.cot ? x.gan / x.cot : 0, s, `IF(${c2}${r}=0,0,${c4}${r}/${c2}${r})`), t = q => suma(filas, q), S1 = c => `SUM(${c}${a}:${c}${b})`;
    return [[...cabezas.map(c => celda(c, H)), ...['Cotizaciones', 'Cotizado', 'Favorables', 'Ganado', 'Efectividad'].map(c => celda(c, N))],
      ...filas.map((x, i) => [...nombres(x), celda(x.n, 'entero'), celda(x.cot, 'monto'), celda(x.fav, 'entero'), celda(x.gan, 'monto'), ef(a + i, x, 'pct')]),
      [celda('Total general', 'total'), ...Array(n - 1).fill(celda('', 'total')), celda(t(x => x.n), 'totalN', S1(c1)), celda(t(x => x.cot), 'totalM', S1(c2)), celda(t(x => x.fav), 'totalN', S1(c3)), celda(t(x => x.gan), 'totalM', S1(c4)), ef(f, { cot: t(x => x.cot), gan: t(x => x.gan) }, 'totalP')]];
  };
  const cruce = (lista, cols, clave) => {
    const hs = agrupar(k, lista, c => claveHospital(c.hospital), nomH).sort(porMonto), u = columna(cols.length), z = columna(cols.length + 1), a = 5, b = 4 + hs.length;
    return [[celda('Hospital', H), ...cols.map(([, t]) => celda(t, N)), celda('Total', N)],
      ...hs.map((h, i) => { const l = lista.filter(c => claveHospital(c.hospital) === h.id); return [celda(h.nombre), ...cols.map(([q]) => { const m = l.filter(c => clave(c) === q); return celda(m.length ? suma(m, c => c.total) : '', 'monto'); }), celda(h.cot, 'montoN', `SUM(B${a + i}:${u}${a + i})`)]; }),
      [celda('Total general', 'total'), ...cols.map(([q], i) => celda(suma(lista.filter(c => clave(c) === q), c => c.total), 'totalM', `SUM(${columna(i + 1)}${a}:${columna(i + 1)}${b})`)), celda(suma(lista, c => c.total), 'totalM', `SUM(${z}${a}:${z}${b})`)]];
  };
  const pAnio = agrupar(k, v, anioDe, c => nomA(anioDe(c))).sort((a, b) => a.id.localeCompare(b.id)), pHosp = agrupar(k, v, c => claveHospital(c.hospital), nomH).sort(porMonto);
  const pMes = agrupar(k, v, c => c.fecha.slice(0, 7), c => c.fecha).sort((a, b) => a.id.localeCompare(b.id)), anios = pAnio.map(a => a.id);
  const cot = suma(v, c => c.total), gan = suma(v, c => montoOC(k, c)), fav = v.filter(c => k.ganado.has(c.id)).length, oc = ords(), num = x => /^\d+$/.test(x) && x.length < 15 ? celda(+x, 'numero') : celda(x);
  const hojas = [{ nombre: 'Resumen', anchos: [34, 15, 20, 13, 20, 13], filas: [...titulo('Resumen de cotizaciones y órdenes de compra', `Todos los años y hospitales. Generado el ${hoy.toLocaleDateString('es-PE')} a las ${hora(hoy)}`),
    [celda('Total cotizado'), celda(cot, 'claveM')], [celda('Total ganado con orden de compra'), celda(gan, 'claveM')], [celda('Efectividad del monto'), celda(cot ? gan / cot : 0, 'claveP', 'IF(B4=0,0,B5/B4)')], [celda('Cotizaciones'), celda(v.length, 'clave')], [celda('Cotizaciones favorables'), celda(fav, 'clave')], [celda('Órdenes de compra recibidas'), celda(oc.length, 'clave')], [celda('Órdenes sin relacionar'), celda(oc.filter(o => !k.estaRelacionada(o)).length, 'clave')], [],
    ...grupoXL(pAnio, ['Año'], x => [num(x.nombre)], 12)] }];
  hojas[0].anchos[1] = 24;
  hojas.push({ nombre: 'Por hospital', congelar: 4, primera: true, filtro: `A4:F${4 + pHosp.length}`, anchos: [44, 14, 20, 13, 20, 13], filas: [...titulo('Por hospital', 'Todos los años, de mayor a menor monto cotizado'), ...grupoXL(pHosp, ['Hospital'], x => [celda(x.nombre)], 4)] });
  hojas.push({ nombre: 'Por mes', congelar: 4, filtro: `A4:G${4 + pMes.length}`, anchos: [16, 16, 14, 20, 13, 20, 13], filas: [...titulo('Por mes', 'Lo ganado se cuenta en el mes de la cotización'), ...grupoXL(pMes, ['Año', 'Mes'], x => [num(nomA(x.id.slice(0, 4))), celda(x.id ? MES[+x.id.slice(5) - 1] : '')], 4)] });
  hojas.push({ nombre: 'Hospital por año', congelar: 4, primera: true, anchos: [44, ...anios.map(() => 18), 20], filas: [...titulo('Hospital por año', 'Monto cotizado en S/'), ...cruce(v, anios.map(a => [a, nomA(a)]), anioDe)] });
  for (const a of anios.filter(Boolean)) hojas.push({ nombre: a, congelar: 4, primera: true, anchos: [44, ...MES.map(() => 17), 19], filas: [...titulo(`Año ${a}: hospital por mes`, 'Monto cotizado en S/'), ...cruce(v.filter(c => anioDe(c) === a), MES.map((m, i) => [String(i + 1).padStart(2, '0'), m]), c => c.fecha.slice(5, 7))] });
  const lc = [...v].sort((a, b) => a.fecha.localeCompare(b.fecha)), fc = 4 + lc.length, partes = f => [num(nomA(f.slice(0, 4))), celda(f ? MES[+f.slice(5, 7) - 1] : '')];
  hojas.push({ nombre: 'Cotizaciones', congelar: 4, filtro: lc.length ? `A4:K${fc}` : '', anchos: [11, 14, 14, 14, 28, 42, 19, 18, 19, 24, 62], filas: [...titulo('Todas las cotizaciones', 'De cada cotización aparece solo la versión más alta'), [...['Año', 'Mes', 'Fecha', 'Número', 'Empresa', 'Hospital'].map(c => celda(c, H)), celda('Cotizado', N), celda('Estado', H), celda('Ganado', N), celda('Órdenes de compra', H), celda('Archivo', H)],
    ...lc.map(c => { const e = k.esVigente(c); return [...partes(c.fecha), dia(c.fecha), celda(c.numero || 'Sin número'), celda(c.empresa || ''), celda(nomH(c)), celda(c.total || 0, 'monto'), celda(!e ? 'Versión anterior' : k.ganado.has(c.id) ? 'Favorable' : 'Sin orden'), celda(e ? montoOC(k, c) : 0, 'monto'), celda(e ? [...new Set((k.ganado.get(c.id) || []).map(x => x.o.numero))].join(' / ') : ''), celda(c.archivo)]; }),
    [celda('Total general', 'total'), ...Array(5).fill(celda('', 'total')), celda(cot, 'totalM', lc.length ? `SUMIF(H5:H${fc},"<>Versión anterior",G5:G${fc})` : ''), celda('', 'total'), celda(gan, 'totalM', lc.length ? `SUM(I5:I${fc})` : ''), celda('', 'total'), celda('', 'total')]] });
  const lo = [...oc].sort((a, b) => a.fecha.localeCompare(b.fecha)), fo = 4 + lo.length;
  hojas.push({ nombre: 'Órdenes de compra', congelar: 4, filtro: lo.length ? `A4:J${fo}` : '', anchos: [11, 14, 14, 16, 28, 46, 19, 18, 22, 52], filas: [...titulo('Todas las órdenes de compra', 'El año y el mes son los de la fecha escrita en la orden'), [...['Año', 'Mes', 'Fecha', 'Orden', 'Empresa', 'Hospital'].map(c => celda(c, H)), celda('Total', N), celda('Estado', H), celda('Cotización', H), celda('Archivo', H)],
    ...lo.map(o => { const rels = k.enlaces(o); return [...partes(o.fecha), dia(o.fecha), celda(o.numero || 'Sin número'), celda(o.empresa || ''), celda(nomH(o)), celda(o.total || 0, 'monto'), celda(rels.length ? 'Relacionada' : 'Sin relacionar'), celda(rels.map(r => r.c.numero || 'Sin número').join(' / ')), celda(o.archivo)]; }),
    [celda('Total general', 'total'), ...Array(5).fill(celda('', 'total')), celda(suma(lo, o => o.total), 'totalM', lo.length ? `SUM(G5:G${fo})` : ''), ...Array(3).fill(celda('', 'total'))]] });
  const f = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  bajar(crearExcel(hojas), `Excel maestro de cotizaciones ${f}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
const acciones = {
  limpiar: () => { anio = mes = hosp = 'todos'; empresa = 'todas'; pintar(); },
  limpiarPrecios: () => { busca = pDesde = pHasta = ''; anio = mes = hosp = 'todos'; empresa = 'todas'; pOrden = 'nueva'; pintar(); },
  nuevaCot: () => editar(null, 'cot'), nuevaOC: () => editar(null, 'oc'), excel, imprimir: () => print(),
  propia: () => { aviso0 = ''; location.hash = '#mi-carpeta'; pintar(); },
  conectar: async () => {
    if (ocupado) return decir('Espera a que termine la lectura actual.');
    let h; try { h = await showDirectoryPicker({ id: 'cotizaciones', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') decir('Chrome no permitió abrir esa carpeta. Elige la carpeta donde están los PDF.'); return; }
    await usarCarpeta(h);
  },
  permitir: async () => { if (await carpeta.requestPermission({ mode: 'read' }) === 'granted') { permiso = true; pintar(); await revisar(); } },
  reintentar: async () => { if (ocupado) return decir('Espera a que termine la lectura actual.'); D.fallidos = {}; await guardar(); await revisar(); },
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
  if (lectura && b.matches('[data-editar],[data-ok],[data-usar],[data-rel],[data-soltar],[data-buscar],[data-clase],[data-elegir],[data-a]:not([data-a=excel]):not([data-a=imprimir]):not([data-a=limpiar]):not([data-a=limpiarPrecios])')) return;
  const t = b.dataset, oc = id => D.ordenes.find(o => o.id === id), cot = id => D.cotizaciones.find(c => c.id === id);
  if (t.vista) cambiarVista(t.vista);
  else if (t.tabla) { tabla = t.tabla; columnaG = ''; pintar(); }
  else if (t.columna) { sube = columnaG === t.columna ? !sube : t.columna === 'nombre'; columnaG = t.columna; pintar(); }
  else if (t.orden) { orden = t.orden; pintar(); }
  else if (t.barra) { if (t.barra === 'todos') { anio = mes = 'todos'; } else if (t.barra.length === 4) { anio = t.barra; mes = 'todos'; } else mes = mes === t.barra ? 'todos' : t.barra; pintar(); document.querySelector(`[data-barra="${t.barra}"]`)?.focus({ preventScroll: true }); }
  else if ('veranio' in t) { anio = t.veranio; mes = 'todos'; tabla = 'mes'; pintar(); }
  else if (t.est) { est = t.est; pintar(); }
  else if ('emp' in t) { empresa = t.emp === empresa ? 'todas' : t.emp; pintar(); }
  else if (t.elegir) $(t.elegir === 'cot' ? '#archivosCot' : '#archivosOC').click();
  else if (t.a) acciones[t.a]();
  else if ('hosp' in t) { hosp = t.hosp; cambiarVista('cotizaciones'); }
  else if ('mes' in t) { anio = t.mes.slice(0, 4); mes = t.mes.slice(5) || 'todos'; tabla = 'hosp'; pintar(); }
  else if ('gano' in t) { if (t.de === 'hosp') hosp = t.gano; else { anio = t.gano.slice(0, 4); mes = t.gano.slice(5) || 'todos'; } cambiarVista('comparar'); }
  else if (t.dos) { const c = cot(t.dos), k = calcular(); verDos(pdfjs, c.hospital, [paraVer(c, 'Cotización')], k.ganado.get(c.id).map(x => paraVer(x.o, 'Orden')), S, esc); }
  else if (t.ver) verDoc(cot(t.ver) || oc(t.ver));
  else if (t.editar) editar(cot(t.editar) || oc(t.editar), cot(t.editar) ? 'cot' : 'oc');
  else if (t.ok) { Object.assign(cot(t.ok) || oc(t.ok), { avisos: [], manual: true }); await cambio(); }
  else if (t.usar) { cot(t.usar).preferida = Date.now(); await cambio(); }
  else if (t.rel) { enlazar(oc(t.rel), t.cot); await cambio(); }
  else if (t.soltar) { enlazar(oc(t.soltar), ''); await cambio(); }
  else if (t.clase === 'no') { todo().find(x => x.id === t.id).ignorado = true; await cambio(); }
  else if (t.clase) await clasificarA(t.id, t.clase);
  else if (t.prod !== undefined) { busca = t.prod; pintar(); }
  else if (t.buscar) elegirCot(oc(t.buscar));
});
$('#vista').addEventListener('change', e => {
  if (e.target.id === 'anioTabla') { anio = e.target.value; pintar(); $('#anioTabla')?.focus({ preventScroll: true }); }
  if (e.target.id === 'orden') { orden = e.target.value; pintar(); $('#orden').focus({ preventScroll: true }); }
  if (e.target.id === 'pEmpresa') { empresa = e.target.value; pintar(); $('#pEmpresa')?.focus({ preventScroll: true }); }
  if (e.target.id === 'pAnio') { anio = e.target.value; if (anio === '') mes = 'todos'; pintar(); $('#pAnio')?.focus({ preventScroll: true }); }
  if (e.target.id === 'pMes') { mes = e.target.value; pintar(); $('#pMes')?.focus({ preventScroll: true }); }
  if (e.target.id === 'pDesde') { pDesde = e.target.value; pintar(); $('#pDesde')?.focus({ preventScroll: true }); }
  if (e.target.id === 'pHasta') { pHasta = e.target.value; pintar(); $('#pHasta')?.focus({ preventScroll: true }); }
  if (e.target.id === 'pOrden') { pOrden = e.target.value; pintar(); $('#pOrden')?.focus({ preventScroll: true }); } });
$('#vista').addEventListener('input', e => { if (e.target.id === 'busca') { busca = e.target.value; pintar(); } });
$('#empresa').onchange = e => { empresa = e.target.value; pintar(); };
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

if (clave()) {
  lectura = true;
  try { const d = await leerCompartido(); if (d) D = { ...vacio(), ...d }; else throw 0; }
  catch { lectura = false; aviso0 = 'Este link ya no sirve o está incompleto. Pide que te lo envíen otra vez.'; }
} else {
  try {
    await traer();
    // El vigilante de la PC (vigilante.py) entrega la carpeta directamente
    if (puedeCarpeta) carpeta = window.CARPETA_VIGILANTE || await bd('readonly', s => s.get('carpeta')) || null;
    permiso = !!carpeta && await carpeta.queryPermission({ mode: 'read' }) === 'granted';
  } catch { decir('Este navegador no permite guardar datos. Evita el modo incógnito.'); }
  // Quien llega sin carpeta propia y sin la clave no ve datos ni puede cargar los suyos; el dueño entra con #mi-carpeta
  if (!carpeta && !todo().length && location.hash !== '#mi-carpeta' && await hayCompartido()) aviso0 = 'Para ver las cotizaciones, abre el link completo que te compartieron.';
}
addEventListener('hashchange', () => location.reload());
if (!lectura) navigator.storage?.persist?.();
prepararVisor(pdfjs);
if (!lectura && autoRelacionar()) await guardar();
pintar();
// El link de observación vuelve a mirar cada minuto si el vigilante publicó algo nuevo
async function actualizarLectura() {
  if (document.hidden || $('#visor').open || $('#dialogo').open) return;
  const d = await leerCompartido().catch(() => null);
  if (d && d.fechaDatos !== D.fechaDatos) { D = { ...vacio(), ...d }; pintar(); }
}
// Una pestaña que quedó abierta toma sola la versión nueva de la página
let miradaVersion = Date.now();
async function hayVersionNueva() {
  if (window.CARPETA_VIGILANTE || Date.now() - miradaVersion < 120000 || document.hidden || ocupado || $('#visor').open || $('#doble').open || $('#dialogo').open) return;
  miradaVersion = Date.now();
  const v = t => t.match(/app\.js\?v=(\d+)/)?.[1], t = await fetch('./index.html', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '');
  if (+v(t) > +(v(document.querySelector('script[src*="app.js"]')?.src || '') || Infinity)) location.reload();
}
(async function vigilar() {
  await (lectura ? actualizarLectura() : revisar());
  window.alRevisar?.(D, ultima); await hayVersionNueva(); setTimeout(vigilar, lectura ? 60000 : 15000);
})();
document.addEventListener('visibilitychange', () => { if (!document.hidden) (lectura ? actualizarLectura : revisar)(); });
