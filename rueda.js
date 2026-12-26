// Rueda giratoria: cada hoja está sobre el borde de un círculo enorme. Se arrastra, se usan las flechas o se toca una hoja.
const PASO = 12.5;
let el, hojas = [], pos = 0, abrir = () => {}, alCambiar = () => {}, movido = false;

// Con suficientes hojas la rueda da la vuelta completa; con pocas, tiene principio y fin
const vuelta = () => hojas.length >= 8, indice = () => { const n = hojas.length; return ((Math.round(pos) % n) + n) % n; };
function lejos(i) {
  const n = hojas.length; let d = i - pos;
  if (vuelta()) { d = ((d % n) + n) % n; if (d > n / 2) d -= n; }
  return d;
}
function colocar() {
  const c = indice();
  hojas.forEach((h, i) => {
    const d = lejos(i);
    // La hoja que pasa de un extremo al otro salta sin cruzar la pantalla
    h.style.transition = Math.abs(d - (h.antes ?? d)) > hojas.length / 2 ? 'none' : '';
    h.antes = d;
    h.style.transform = `rotate(${d * PASO}deg)`;
    h.style.visibility = Math.abs(d) > 5 ? 'hidden' : '';
    h.classList.toggle('centro', i === c);
    h.tabIndex = i === c ? 0 : -1;
  });
}
function ir(p, foco) {
  pos = vuelta() ? p : Math.max(0, Math.min(hojas.length - 1, p));
  colocar(); alCambiar(indice());
  if (foco) hojas[indice()].focus({ preventScroll: true });
}
export const girar = n => ir(Math.round(pos) + n);

export function montarRueda(nodo, inicio, cambia, abre) {
  el = nodo; hojas = [...nodo.querySelectorAll('.hoja')]; alCambiar = cambia; abrir = abre;
  if (!hojas.length) return;
  nodo.classList.add('quieta'); ir(inicio); nodo.offsetWidth; nodo.classList.remove('quieta');
  let x0 = null, p0 = 0;
  nodo.onpointerdown = e => { if (e.button) return; x0 = e.clientX; p0 = pos; movido = false; };
  nodo.onpointermove = e => {
    if (x0 === null) return;
    if (!movido && Math.abs(e.clientX - x0) > 6) { movido = true; nodo.setPointerCapture(e.pointerId); nodo.classList.add('quieta'); }
    if (movido) { pos = p0 - (e.clientX - x0) / (hojas[0].offsetWidth * 1.15); if (!vuelta()) pos = Math.max(-.4, Math.min(hojas.length - .6, pos)); colocar(); }
  };
  nodo.onpointerup = nodo.onpointercancel = () => { x0 = null; nodo.classList.remove('quieta'); if (movido) ir(Math.round(pos)); };
  nodo.onpointerleave = () => { if (!movido) x0 = null; };
  nodo.onclick = e => {
    if (movido) { movido = false; return; }
    const i = hojas.indexOf(e.target.closest('.hoja'));
    if (i < 0) return;
    if (i === indice()) abrir(i); else ir(Math.round(pos + lejos(i)), true);
  };
  nodo.onkeydown = e => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (n) { e.preventDefault(); ir(Math.round(pos) + n, true); } };
}
