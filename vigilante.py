"""Vigilante de Cotizaciones: mira la carpeta de documentos, lee solo lo nuevo y actualiza el link de observación.

  pythonw vigilante.py             se queda vigilando (lo arranca Windows)
  python vigilante.py --una-vez    revisa y publica una vez, y termina
  python vigilante.py --instalar   lo deja encendido siempre (tarea de Windows, sin permisos de administrador)
  python vigilante.py --quitar     lo apaga y lo quita

Lee con la misma página (app.js) dentro de un Edge o Chrome invisible. Todo pasa en esta PC: a GitHub solo suben datos cifrados.
Sus archivos quedan en .vigilante, que Git no sube. Qué hizo: .vigilante/registro.txt
"""
import functools, hashlib, http.server, json, os, re, secrets, shutil, socket, subprocess, sys, threading, time, urllib.parse
from pathlib import Path

REPO = Path(__file__).resolve().parent
CARPETA = REPO.parent                       # donde están Cotizaciones y Ordenes de Compra
CASA, CLAVE = REPO / ".vigilante", REPO / ".clave-compartir"
PUERTO = int(os.environ.get("VIGILANTE_PUERTO", 8797))  # fijo: el navegador guarda lo ya leído según la dirección
CADA, QUIETO, TAREA = 10, 8, "Vigilante de Cotizaciones"
OCULTO = getattr(subprocess, "CREATE_NO_WINDOW", 0)
CODIGO = ("app.js", "lector.js", "hospitales.js", "fechas.js", "imagen.js", "xlsx.js", "preparar-compartido.mjs")


def anotar(t):
    CASA.mkdir(exist_ok=True); r = CASA / "registro.txt"
    if r.exists() and r.stat().st_size > 500_000: r.replace(CASA / "registro-anterior.txt")
    linea = f"{time.strftime('%d/%m/%Y %H:%M:%S')}  {t}"
    with r.open("a", encoding="utf-8") as f: f.write(linea + "\n")
    if sys.stdout: print(linea.encode(sys.stdout.encoding or 'utf-8', 'replace').decode(sys.stdout.encoding or 'utf-8'), flush=True)


def correr(cmd, limite=300, **k):
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=limite, creationflags=OCULTO, **k)


def git(*a, limite=600):
    r = correr(["git", "-C", str(REPO), *a], limite, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    if r.returncode: raise RuntimeError(f"git {a[0]}: {(r.stderr or r.stdout).strip()[-300:]}")
    return r.stdout.strip()


def documentos():
    """{ruta: (tamaño, fecha)} de los PDF y Excel. Falla si la carpeta no está, para no dar por borrado todo."""
    l = {}
    def mirar(d):
        with os.scandir(d) as it:
            for e in it:
                p = Path(e.path)
                if e.is_dir():
                    if p == REPO or e.name.startswith("."): continue
                    mirar(p)
                elif re.search(r"\.(pdf|xlsx)$", e.name, re.I) and not e.name.startswith("~$"):
                    s = e.stat(); l[p.relative_to(CARPETA).as_posix()] = (s.st_size, s.st_mtime_ns // 1_000_000)
    mirar(CARPETA)
    return l


def originales(l): return {r: v for r, v in l.items() if not r.startswith("_pdfs/")}


# --- Excel a PDF, para poder verlo desde el celular ---
EXCEL = r'''
$ErrorActionPreference='Stop'
Add-Type 'using System;using System.Runtime.InteropServices;public class V{[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);}'
$x=New-Object -ComObject Excel.Application
$p=0; [void][V]::GetWindowThreadProcessId([IntPtr]$x.Hwnd,[ref]$p); [IO.File]::WriteAllText($env:V_PID,"$p")
try { $x.Visible=$false; $x.DisplayAlerts=$false; $x.AskToUpdateLinks=$false; $x.AutomationSecurity=3
  $w=$x.Workbooks.Open($env:V_DE,0,$true); $w.ExportAsFixedFormat(0,$env:V_A); $w.Close($false) } finally { $x.Quit() }
'''


def hacer_pdfs(l, fallidos):
    for ruta, (peso, fecha) in l.items():
        if not ruta.lower().endswith(".xlsx") or ruta.startswith("_pdfs/"): continue
        rel = "_pdfs/" + ruta[:-5] + ".pdf"; ya = l.get(rel)
        if ya and ya[1] >= fecha or fallidos.get(ruta) == [peso, fecha]: continue
        salida, tmp, pid = CARPETA / rel, CASA / "hoja.pdf", CASA / "excel.pid"
        for t in (tmp, pid): t.unlink(missing_ok=True)
        try:
            r = correr(["powershell", "-NoProfile", "-NonInteractive", "-Command", EXCEL], 90,
                       env={**os.environ, "V_DE": str(CARPETA / ruta), "V_A": str(tmp), "V_PID": str(pid)})
            if not tmp.exists(): raise RuntimeError(r.stderr.strip()[-200:])
            salida.parent.mkdir(parents=True, exist_ok=True); shutil.move(tmp, salida)
        except Exception as e:
            # Solo se cierra el Excel que abrió este programa
            if isinstance(e, subprocess.TimeoutExpired) and pid.exists() and pid.read_text().strip().isdigit() and pid.read_text() != "0":
                correr(["taskkill", "/F", "/PID", pid.read_text().strip()], 20)
            fallidos[ruta] = [peso, fecha]; anotar(f"Sin copia en PDF: {ruta} ({type(e).__name__})")


# --- Lectura: la página de siempre, en un navegador invisible ---
PUENTE = r'''
(() => { const T = "%s", pide = r => fetch('/' + T + r), partes = {};
const archivo = (nombre, ruta, [size, lastModified]) => ({ kind: 'file', name: nombre, getFile: async () => ({ name: nombre, size, lastModified,
  arrayBuffer: async () => { const r = await pide('/doc/' + ruta.split('/').map(encodeURIComponent).join('/')); if (!r.ok) throw new Error('No se pudo abrir'); return r.arrayBuffer(); } }) });
const dir = (nombre, base) => ({ kind: 'directory', name: nombre, queryPermission: async () => 'granted',
  async *values() { if (!base) partes.l = await (await pide('/lista')).json(); const vistos = new Set();
    for (const [r, d] of Object.entries(partes.l)) { if (!r.startsWith(base)) continue; const [a, ...resto] = r.slice(base.length).split('/');
      if (!resto.length) yield archivo(a, r, d); else if (!vistos.has(a)) { vistos.add(a); yield dir(a, base + a + '/'); } } },
  async getDirectoryHandle(n) { partes.l ||= await (await pide('/lista')).json(); if (!Object.keys(partes.l).some(r => r.startsWith(base + n + '/'))) throw new DOMException('No existe', 'NotFoundError'); return dir(n, base + n + '/'); },
  async getFileHandle(n) { const d = partes.l[base + n]; if (!d) throw new DOMException('No existe', 'NotFoundError'); return archivo(n, base + n, d); } });
window.CARPETA_VIGILANTE = dir('documentos', ''); window.showDirectoryPicker ||= async () => window.CARPETA_VIGILANTE;
const manda = (r, b) => fetch('/' + T + r, { method: 'POST', body: b }).catch(() => {});
setInterval(() => manda('/avance', document.querySelector('#estado')?.textContent || ''), 3000);
const avisar = (...a) => manda('/aviso', a.map(x => x?.stack || x?.message || String(x)).join(' ').slice(0, 400));
console.warn = avisar; console.error = avisar; addEventListener('error', e => avisar(e.message)); addEventListener('unhandledrejection', e => avisar(e.reason));
let listo = false;
// Un archivo que falló se intenta tres veces antes de seguir sin él
window.alRevisar = (D, ultima) => { if (listo || !ultima || Object.values(D.fallidos).some(f => f.n < 3)) return; listo = true; manda('/listo', JSON.stringify(D)); };
})();
'''


def navegador():
    for base in (os.environ.get("ProgramFiles(x86)", ""), os.environ.get("ProgramFiles", ""), os.environ.get("LOCALAPPDATA", "")):
        for r in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            if base and (Path(base) / r).exists(): return Path(base) / r
    raise RuntimeError("No encontré Edge ni Chrome")


def leer(lista):
    ficha, fin, estado = secrets.token_urlsafe(24), threading.Event(), {"txt": "", "vivo": time.time(), "cambio": time.time(), "datos": None}
    sitio = f"127.0.0.1:{PUERTO}"

    class Sitio(http.server.SimpleHTTPRequestHandler):
        extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".html": "text/html; charset=utf-8"}
        def log_message(self, *a): pass
        def end_headers(self): self.send_header("Cache-Control", "no-store"); super().end_headers()
        def dar(self, b, tipo="application/octet-stream"):
            self.send_response(200); self.send_header("Content-Type", tipo); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        def do_GET(self):
            # Otra página abierta en la PC no puede leer los documentos: hace falta la ficha de esta lectura
            if self.headers.get("Host") != sitio: return self.send_error(403)
            u = urllib.parse.unquote(self.path.split("?")[0])
            if u == f"/{ficha}/":
                h = (REPO / "index.html").read_text(encoding="utf-8")
                h = h.replace("<head>", f'<head><base href="/">', 1).replace("base-uri 'none'", "base-uri 'self'").replace('<script type="module"', f'<script src="/{ficha}/puente.js"></script><script type="module"', 1)
                return self.dar(h.encode(), "text/html; charset=utf-8")
            if u == f"/{ficha}/puente.js": return self.dar((PUENTE % ficha).encode(), "text/javascript; charset=utf-8")
            if u == f"/{ficha}/lista": return self.dar(json.dumps(lista).encode(), "application/json")
            if u.startswith(f"/{ficha}/doc/"):
                r = u[len(ficha) + 6:]
                if r not in lista: return self.send_error(404)
                try: return self.dar((CARPETA / r).read_bytes())
                except OSError: return self.send_error(503)
            if any(p.startswith(".") for p in u.split("/")) or u.startswith("/docs"): return self.send_error(404)
            return super().do_GET()
        do_HEAD = do_GET
        def do_POST(self):
            if self.headers.get("Host") != sitio or not self.path.startswith(f"/{ficha}/"): return self.send_error(403)
            b = self.rfile.read(int(self.headers.get("Content-Length", 0))); self.send_response(204); self.end_headers()
            estado["vivo"] = time.time()
            if self.path.endswith("/listo"): estado["datos"] = b; fin.set()
            elif self.path.endswith("/aviso"): anotar("Aviso de la página: " + b.decode("utf-8", "replace"))
            elif (t := b.decode("utf-8", "replace")) != estado["txt"]: estado.update(txt=t, cambio=time.time())

    s = http.server.ThreadingHTTPServer(("127.0.0.1", PUERTO), functools.partial(Sitio, directory=str(REPO)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    p = subprocess.Popen([str(navegador()), "--headless=new", f"--user-data-dir={CASA / 'navegador'}", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
                          "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-gpu", f"http://{sitio}/{ficha}/#mi-carpeta"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=OCULTO)
    try:
        while not fin.wait(2):
            ahora = time.time()
            if ahora - estado["vivo"] > 120 or ahora - estado["cambio"] > 600: raise RuntimeError("La lectura se detuvo en: " + (estado["txt"] or "el inicio"))
        time.sleep(2)  # que el navegador termine de guardar
        return estado["datos"]
    finally:
        correr(["taskkill", "/T", "/F", "/PID", str(p.pid)], 30); s.shutdown(); s.server_close()


# --- Publicar ---
def huella(D):
    limpio = [[{k: v for k, v in x.items() if k not in ("lector", "sha", "alta", "fechaArchivo", "peso", "huella")} for x in D[t]] for t in ("cotizaciones", "ordenes")]
    return json.dumps(limpio, sort_keys=True, ensure_ascii=False)


def subir():
    if git("rev-list", "--count", "@{u}..HEAD") == "0": return False
    git("pull", "--rebase", "--autostash", "-q"); git("push", "-q"); return True


def procesar(lista, est):
    hacer_pdfs(lista, est.setdefault("sin_pdf", {})); lista = documentos()
    crudo = leer(lista); D = json.loads(crudo)
    # Lo leído queda en la PC para que la página de edición lo tome sin leer otra vez los documentos. Git no lo sube
    nuevo = CASA / "leido.nuevo"; nuevo.write_bytes(crudo); nuevo.replace(CASA / "leido.json")
    vivos = sum(not x.get("fuera") for t in ("cotizaciones", "ordenes") for x in D[t])
    if vivos < est.get("vivos", 0) * 0.7 and (not vivos or time.time() - est.setdefault("faltan", time.time()) < 3600):
        raise RuntimeError(f"Faltan muchos archivos de golpe ({est['vivos']} a {vivos}). No publiqué. Si siguen faltando en una hora, se publica así; vacío, nunca.")
    est.pop("faltan", None)
    h = hashlib.sha256((huella(D) + json.dumps({r: v for r, v in lista.items() if r.startswith("_pdfs/")}, sort_keys=True)).encode()).hexdigest()
    if h != est.get("publicado"):
        if not CLAVE.exists(): raise RuntimeError("Falta .clave-compartir: sin ella cambiaría el link")
        tmp = CASA / "datos.json"; tmp.write_bytes(crudo)
        try: r = correr([shutil.which("node") or "node", "--no-warnings", "preparar-compartido.mjs", str(tmp), str(CARPETA), ".", ".clave-compartir", "--pdf"], 900, cwd=REPO)
        finally: tmp.unlink(missing_ok=True)
        if r.returncode: raise RuntimeError("Al cifrar: " + r.stderr.strip()[-300:])
        git("add", "-A", "--", "docs", "datos.bin"); git("commit", "-q", "-m", "Datos cifrados al día", "--", "docs", "datos.bin")
        est["publicado"] = h; anotar("Preparado: " + r.stdout.strip())
    dudas = [x["archivo"] for t in ("cotizaciones", "ordenes") for x in D[t] if x.get("dudosa") and not x.get("fuera")]
    if dudas: anotar("Por clasificar (no salen en el link): " + ", ".join(dudas))
    if D["fallidos"]: anotar("No se pudieron leer: " + ", ".join(D["fallidos"]))
    est["vivos"] = vivos


def main(una_vez):
    CASA.mkdir(exist_ok=True)
    # Un solo vigilante a la vez
    turno = socket.socket()
    try: turno.bind(("127.0.0.1", PUERTO + 1)); turno.listen(1)
    except OSError: return 0
    ex = Path(git("rev-parse", "--absolute-git-dir")) / "info/exclude"; ex.parent.mkdir(exist_ok=True)
    if ".vigilante/" not in (ex.read_text() if ex.exists() else ""):
        with ex.open("a") as f: f.write("\n.vigilante/\n")
    f_est = CASA / "estado.json"; est = json.loads(f_est.read_text(encoding="utf-8")) if f_est.exists() else {}
    guardar = lambda: f_est.write_text(json.dumps(est, ensure_ascii=False), encoding="utf-8")
    yo, antes, desde, espera, sin_subir, mal = Path(__file__).stat().st_mtime, None, 0, 0, 0, 0
    anotar("Vigilando")
    while True:
        try:
            if Path(__file__).stat().st_mtime != yo and not una_vez: anotar("Hay una versión nueva del vigilante: Windows lo vuelve a abrir"); return 0
            l = originales(documentos()); firma = json.dumps([sorted(l.items()), [(REPO / c).stat().st_mtime_ns for c in CODIGO]], ensure_ascii=False)
            if firma != antes: antes, desde = firma, time.time()
            # Se espera a que el archivo termine de copiarse
            if est.get("firma") != firma and time.time() >= espera and (una_vez or time.time() - desde >= QUIETO):
                viejos = {r: tuple(v) for r, v in est.get("lista", {}).items()}
                nuevos = [r for r, v in l.items() if viejos.get(r) != v]
                anotar(f"Cambios: {len(nuevos)} nuevos o cambiados, {len(viejos.keys() - l.keys())} quitados" + (": " + ", ".join(nuevos[:5]) if nuevos else ""))
                procesar(documentos(), est); est.update(firma=firma, lista=l); mal = 0; guardar(); sin_subir = 0
            if time.time() >= sin_subir:
                sin_subir = time.time() + 120
                if subir(): anotar("Publicado. El link se actualiza en uno o dos minutos")
            if una_vez: return 0
        except Exception as e:
            mal += 1; espera = time.time() + min(1800, 60 * 2 ** mal); guardar(); anotar(f"Falló: {e}")
            if una_vez: return 1
        time.sleep(CADA)


def tarea(quitar):
    if quitar: ps = f"Stop-ScheduledTask '{TAREA}' -ErrorAction SilentlyContinue; Unregister-ScheduledTask '{TAREA}' -Confirm:$false"
    else:
        py = Path(sys.executable).with_name("pythonw.exe")
        ps = (f"$a=New-ScheduledTaskAction -Execute '{py}' -Argument '\"{Path(__file__).resolve()}\"' -WorkingDirectory '{REPO}';"
              "$t=New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5);"
              "$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero);"
              f"Register-ScheduledTask '{TAREA}' -Action $a -Trigger $t -Settings $s -Force | Out-Null; Start-ScheduledTask '{TAREA}'")
    r = correr(["powershell", "-NoProfile", "-Command", "$ErrorActionPreference='Stop';" + ps], 60)
    print("Falló: " + r.stderr[-400:] if r.returncode else "Vigilante quitado" if quitar else "Vigilante encendido"); return r.returncode


if __name__ == "__main__":
    if {"--instalar", "--quitar"} & set(sys.argv): sys.exit(tarea("--quitar" in sys.argv))
    sys.exit(main("--una-vez" in sys.argv))
