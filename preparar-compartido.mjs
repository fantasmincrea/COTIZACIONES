// Uso: node preparar-compartido.mjs datos.json carpetaPDF carpetaSalida archivoClave [--pdf]
// Cifra los datos (y los PDF, si se pide) para la vista compartida. No publica nada.
// El nombre de cada PDF cifrado sale de su contenido: lo que ya estaba cifrado no se toca, solo se agrega lo nuevo y se quita lo que ya no se usa.
import fs from 'fs'; import path from 'path'; import { webcrypto as c, createHmac } from 'crypto'; import { versionVigente } from './lector.js';
const [json, pdfs, salida, archivoClave, conPdf] = process.argv.slice(2);
if (!fs.existsSync(archivoClave)) fs.writeFileSync(archivoClave, Buffer.from(c.getRandomValues(new Uint8Array(32))).toString('base64url'));
const crudo = Buffer.from(fs.readFileSync(archivoClave, 'utf8').trim(), 'base64url'), k = await c.subtle.importKey('raw', crudo, 'AES-GCM', false, ['encrypt']);
const cifrar = async b => { const iv = c.getRandomValues(new Uint8Array(12)); return Buffer.concat([iv, Buffer.from(await c.subtle.encrypt({ name: 'AES-GCM', iv }, k, b))]); };
const D = JSON.parse(fs.readFileSync(json, 'utf8')), docs = path.join(salida, 'docs'), usados = new Set(); let n = 0;
const limpio = async (x, cotizacion) => {
  const { id, numero, anio, fecha, hospital, empresa, total, avisos, archivo, version, preferida, alta, cotId, cots, auto, enlacePor, items, ruta, pdfRuta } = x, hoja = pdfRuta || (/\.pdf$/i.test(ruta || '') ? ruta : ''),
    r = { id, numero, anio, fecha, hospital, ...(empresa ? { empresa } : {}), total, avisos, archivo, version, preferida, alta, cotId, ...(cots?.length ? { cots } : {}), ...(auto ? { auto, enlacePor } : {}), ...(cotizacion && items?.length ? { items: items.map(({ desc, cant, precio, total }) => ({ desc, cant, precio, total })) } : {}) };
  if (conPdf === '--pdf' && hoja && fs.existsSync(path.join(pdfs, hoja))) { fs.mkdirSync(docs, { recursive: true }); const b = fs.readFileSync(path.join(pdfs, hoja)), destino = path.join(docs, (r.doc = createHmac('sha256', crudo).update(b).digest('hex').slice(0, 32)) + '.bin'); if (!fs.existsSync(destino)) { fs.writeFileSync(destino + '.tmp', await cifrar(b)); fs.renameSync(destino + '.tmp', destino); } usados.add(r.doc + '.bin'); r.pdf = true; n++; }
  return r;
};
const uso = x => !x.fuera && !x.ignorado && !x.dudosa, o = { fechaDatos: new Date().toISOString(), alias: {}, cotizaciones: [], ordenes: [] };
// Solo sale la versión más alta de cada documento; lo unido a una anterior pasa a apuntar a la que vale
const vale = versionVigente(D.cotizaciones.filter(uso), 'cot'), actual = new Map([...vale].map(([x, v]) => [x.id, v.id]));
for (const [x, v] of vale) if (x === v) o.cotizaciones.push(await limpio(x, true));
for (const [x, v] of versionVigente(D.ordenes.filter(uso), 'oc')) if (x === v) o.ordenes.push(await limpio({ ...x, cotId: actual.get(x.cotId), cots: x.cots?.map(r => ({ ...r, cotId: actual.get(r.cotId) })).filter(r => r.cotId) }, false));
fs.writeFileSync(path.join(salida, 'datos.bin'), await cifrar(Buffer.from(JSON.stringify(o))));
if (conPdf === '--pdf' && fs.existsSync(docs)) for (const f of fs.readdirSync(docs)) if (!usados.has(f)) fs.rmSync(path.join(docs, f));
console.log(`${o.cotizaciones.length} cotizaciones, ${o.ordenes.length} órdenes, ${n} PDF`);
