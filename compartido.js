// Vista compartida: los datos del dueño, cifrados. La clave va en el link después de # y nunca se envía al servidor.
const bytes = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const clave = () => location.hash.match(/^#v=([\w-]{43})$/)?.[1] || '';

async function abrir(ruta) {
  const r = await fetch(ruta, { cache: 'no-cache' });
  if (!r.ok) return null;
  const b = new Uint8Array(await r.arrayBuffer()), k = await crypto.subtle.importKey('raw', bytes(clave()), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, k, b.slice(12)));
}
export async function leerCompartido() {
  const b = await abrir('datos.bin');
  return b && JSON.parse(new TextDecoder().decode(b));
}
export const hayCompartido = async () => { try { return (await fetch('datos.bin', { method: 'HEAD', cache: 'no-cache' })).ok; } catch { return false; } };
export async function pdfCompartido(x) {
  const b = await abrir(`docs/${x.doc || x.id}.bin`);
  if (!b) throw new Error('No disponible');
  return new Blob([b], { type: 'application/pdf' });
}
