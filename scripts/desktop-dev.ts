/**
 * App de escritorio en desarrollo, sin empaquetar ni instalar:
 *
 *   npm run desktop:dev
 *
 * - Editor (`src/editor`, `src/core`): `vite build --watch` lo recompila en `dist/`; la ventana se recarga sola.
 * - Servidor (`src/server`, `src/core`) o proceso principal (`desktop/`): se reinicia la app (el servidor corre desde
 *   el código fuente con `tsx`, el main se vuelve a empaquetar con esbuild).
 * - Convive con la app instalada: su propio `userData` (`.factory/desktop-dev/userdata`, otro candado de instancia y
 *   otro perfil de captura) y un puerto libre si 4573 está ocupado. Documentos: `documents/` del repo, como `npm run
 *   desktop` (cámbialo con `JAV_DOCS_DIR`).
 * - Ctrl+C cierra todo. Nunca toca la app instalada ni sus procesos.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, watch, type FSWatcher } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const USER_DATA = join(ROOT, ".factory", "desktop-dev", "userdata");
const bin = (name: string) => join(ROOT, "node_modules", ".bin", name);
const say = (text: string) => console.log(`\x1b[36m[desktop:dev]\x1b[0m ${text}`);

function runOnce(cmd: string, args: string[]): boolean {
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  return res.status === 0;
}

/** Mata el proceso y su grupo (Electron arranca el servidor como hijo en su propio grupo). */
function stop(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    try { process.kill(-child.pid!, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  });
}

mkdirSync(USER_DATA, { recursive: true });
say("compilando editor y proceso principal…");
if (!runOnce(bin("vite"), ["build"]) || !runOnce(bin("tsx"), ["scripts/build-desktop.ts"])) process.exit(1);

// Editor: recompila en `dist/` a cada cambio. La ventana recarga cuando termina (ver `reloadEditor`).
const vite = spawn(bin("vite"), ["build", "--watch", "--emptyOutDir", "false"], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
vite.stdout!.on("data", (chunk: Buffer) => {
  const text = chunk.toString();
  process.stdout.write(text);
  if (/built in/.test(text)) reloadEditor();
});

let electron: ChildProcess | null = null;
let restarting = false;
let closing = false;

function startElectron(): void {
  say("abriendo la app (sin empaquetar)…");
  electron = spawn(bin("electron"), ["."], {
    cwd: ROOT,
    stdio: "inherit",
    detached: true,
    env: { ...process.env, JAV_REUSE: "0", JAV_USER_DATA_DIR: USER_DATA, JAV_DEV_RELOAD: "1" },
  });
  electron.once("exit", (code) => {
    if (restarting || closing) return;
    say(`la app se cerró (${code ?? "señal"}). Ctrl+C para salir o guarda un archivo para reabrirla.`);
    electron = null;
  });
}

async function restartElectron(reason: string, rebuildMain: boolean): Promise<void> {
  if (restarting || closing) return;
  restarting = true;
  say(`${reason}: reiniciando la app…`);
  await stop(electron);
  if (rebuildMain && !runOnce(bin("tsx"), ["scripts/build-desktop.ts"])) say("el proceso principal no compila; corrige y guarda otra vez.");
  restarting = false;
  startElectron();
}

/** El main en desarrollo vigila `dist/index.html` (`JAV_DEV_RELOAD`); aquí solo se avisa. */
function reloadEditor(): void {
  if (electron) say("editor recompilado: la ventana se recarga.");
}

// Servidor y main: reinicio con espera corta para agrupar guardados seguidos.
let pending: { main: boolean; why: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const watchers: FSWatcher[] = [];
function onChange(dir: string, main: boolean) {
  return (_event: string, file: string | Buffer | null) => {
    const name = String(file ?? "");
    if (!/\.(ts|tsx|mjs|cjs|json)$/.test(name) || name.includes("node_modules")) return;
    pending = { main: (pending?.main ?? false) || main, why: `${dir}/${name}` };
    clearTimeout(timer);
    timer = setTimeout(() => {
      const p = pending!;
      pending = null;
      void restartElectron(`cambió ${p.why}`, p.main);
    }, 300);
  };
}
for (const [dir, main] of [["src/server", false], ["src/core", false], ["desktop", true]] as const) {
  watchers.push(watch(join(ROOT, dir), { recursive: true }, onChange(dir, main)));
}

startElectron();
say("listo. Editor: se recarga solo. Servidor/escritorio: reinicio automático. Ctrl+C para salir.");

async function shutdown() {
  if (closing) return;
  closing = true;
  watchers.forEach((w) => w.close());
  vite.kill("SIGTERM");
  await stop(electron);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
