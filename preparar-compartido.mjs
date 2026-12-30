// Uso: node preparar-compartido.mjs datos.json carpetaPDF carpetaSalida archivoClave [--pdf]
// Cifra los datos (y los PDF, si se pide) para la vista compartida. No publica nada.
import fs from 'fs'; import path from 'path'; import { webcrypto as c } from 'crypto';
const [json, pdfs, salida, archivoClave, conPdf] = process.argv.slice(2);
if (!fs.existsSync(archivoClave)) fs.writeFileSync(archivoClave, Buffer.from(c.getRandomValues(new Uint8Array(32))).toString('base64url'));
const k = await c.subtle.importKey('raw', Buffer.from(fs.readFileSync(archivoClave, 'utf8').trim(), 'base64url'), 'AES-GCM', false, ['encrypt']);
const cifrar = async b => { const iv = c.getRandomValues(new Uint8Array(12)); return Buffer.concat([iv, Buffer.from(await c.subtle.encrypt({ name: 'AES-GCM', iv }, k, b))]); };
const D = JSON.parse(fs.readFileSync(json, 'utf8')), docs = path.join(salida, 'docs'); let n = 0;
fs.rmSync(docs, { recursive: true, force: true });
const limpio = async x => {
  const { id, numero, anio, fecha, hospital, empresa, total, avisos, archivo, version, preferida, alta, cotId, cots, ruta } = x,
    r = { id, numero, anio, fecha, hospital, ...(empresa ? { empresa } : {}), total, avisos, archivo, version, preferida, alta, cotId, ...(cots?.length ? { cots } : {}) };
  if (conPdf === '--pdf' && ruta) { fs.mkdirSync(docs, { recursive: true }); fs.writeFileSync(path.join(docs, id + '.bin'), await cifrar(fs.readFileSync(path.join(pdfs, ruta)))); r.pdf = true; n++; }
  return r;
};
const uso = x => !x.fuera && !x.ignorado && !x.dudosa, o = { fechaDatos: new Date().toISOString(), alias: {}, cotizaciones: [], ordenes: [] };
for (const t of ['cotizaciones', 'ordenes']) for (const x of D[t].filter(uso)) o[t].push(await limpio(x));
fs.writeFileSync(path.join(salida, 'datos.bin'), await cifrar(Buffer.from(JSON.stringify(o))));
console.log(`${o.cotizaciones.length} cotizaciones, ${o.ordenes.length} órdenes, ${n} PDF`);
