/**
 * Capturas de la interfaz de Jav Design para revisión de diseño (lo usan los agentes de .claude/agents).
 *
 *   npx tsx scripts/ui-shots.ts [--states design,variables,…] [--out dir] [--width 1600] [--height 1000] [--no-build]
 *
 * Levanta un servidor aislado (copia de documents/ en un directorio temporal, puerto propio) y Chrome
 * headless, recorre los estados pedidos y guarda un PNG por estado en .factory/shots/<fecha>/.
 * Nunca toca los documentos reales ni el servidor que el usuario tenga abierto.
 * Sale con código 1 si la página lanzó errores de JavaScript.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const PORT = Number(flag("port", "4590"));
const DEBUG_PORT = PORT + 1000;
const WIDTH = Number(flag("width", "1600"));
const HEIGHT = Number(flag("height", "1000"));
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const OUT = flag("out", join(ROOT, ".factory", "shots", stamp));
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Page = {
  eval: <T>(expr: string) => Promise<T>;
  click: (selector: string) => Promise<boolean>;
  clickText: (text: string) => Promise<boolean>;
  key: (key: string, code?: string, vk?: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  reload: () => Promise<void>;
};

/** Cada estado deja la interfaz lista para la captura. Se ejecutan en orden, sobre la misma página. */
const STATES: Record<string, { about: string; run: (p: Page) => Promise<void> }> = {
  design: {
    about: "Canvas con un frame seleccionado y la pestaña Diseño",
    run: async (p) => {
      await p.clickText("Diseño");
      await p.click('[data-jav-world] [data-jav-id="jav-dashboard"]');
      await p.eval(`(() => { const el = document.querySelector('[data-jav-world] [data-jav-id="jav-dashboard"]'); const r = el?.getBoundingClientRect(); if (!r) return; for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: r.left + 20, clientY: r.top + 20, button: 0, pointerId: 1 })); })()`);
    },
  },
  variables: { about: "Pestaña Variables", run: async (p) => void (await p.clickText("Variables")) },
  "agent-empty": {
    about: "Chat de agentes vacío",
    run: async (p) => {
      await p.clickText("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-role-menu": {
    about: "Menú de rol abierto sobre el compositor",
    run: async (p) => {
      await p.clickText("Agente");
      await p.click('button[aria-label^="Rol:"]');
    },
  },
  "agent-model-menu": {
    about: "Menú de modelo abierto",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.click('button[aria-label^="Modelo:"]');
    },
  },
  "agent-thread": {
    about: "Última conversación guardada (si existe)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.click('[aria-label="Cambiar de conversación"]');
      await p.click('[role="menuitemradio"]');
    },
  },
  "export-menu": {
    about: "Menú Exportar de la barra superior",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.clickText("Exportar");
    },
  },
  narrow: {
    about: "Paneles al mínimo (capas 200 px, chat 320 px)",
    run: async (p) => {
      await p.eval(`(() => { localStorage.setItem("jav.panel.layers", "200"); localStorage.setItem("jav.panel.agent", "320"); })()`);
      await p.reload();
      await p.clickText("Agente");
    },
  },
};

const wanted = flag("states", Object.keys(STATES).join(",")).split(",").filter(Boolean);
for (const s of wanted) if (!STATES[s]) throw new Error(`estado desconocido "${s}"; disponibles: ${Object.keys(STATES).join(", ")}`);

const children: ChildProcess[] = [];
const tmp = mkdtempSync(join(tmpdir(), "jav-shots-"));
const cleanup = () => {
  for (const c of children) c.kill("SIGTERM");
  try {
    // Chrome puede seguir escribiendo su perfil un instante después de recibir SIGTERM.
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Es un directorio temporal: el sistema lo limpiará.
  }
};
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, ms: number, what: string) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

// 1. Editor compilado y servidor aislado.
if (!args.includes("--no-build")) {
  const build = spawnSync("npx", ["vite", "build"], { cwd: ROOT, stdio: "ignore" });
  if (build.status !== 0) throw new Error("vite build falló");
}
const docs = join(tmp, "documents");
mkdirSync(docs);
for (const f of readdirSync(join(ROOT, "documents"))) if (f.endsWith(".jav") || f === ".agents.json") cpSync(join(ROOT, "documents", f), join(docs, f));
children.push(
  spawn(join(ROOT, "node_modules/.bin/tsx"), ["src/server/main.ts"], {
    cwd: ROOT,
    env: { ...process.env, JAV_PORT: String(PORT), JAV_DOCS_DIR: docs },
    stdio: "ignore",
  }),
);
await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok, 15_000, "el servidor aislado");

// 2. Chrome headless.
if (!existsSync(CHROME)) throw new Error(`no encontré Chrome en ${CHROME}; usa CHROME_PATH`);
children.push(
  spawn(CHROME, ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${join(tmp, "chrome")}`, `--window-size=${WIDTH},${HEIGHT}`, `http://localhost:${PORT}/`], {
    stdio: "ignore",
  }),
);
let target: { webSocketDebuggerUrl: string } | undefined;
await until(
  async () => {
    const list = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    target = list.find((t) => t.type === "page" && t.url.includes(`:${PORT}`));
    return !!target;
  },
  15_000,
  "Chrome",
);

// 3. Protocolo DevTools mínimo.
const ws = new WebSocket(target!.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const waiting = new Map<number, (v: { result?: Record<string, any> }) => void>();
const errors: string[] = [];
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  }
  if (m.method === "Runtime.exceptionThrown") errors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split("\n")[0]);
};
const send = (method: string, params: object = {}) =>
  new Promise<{ result?: Record<string, any> }>((r) => {
    const id = ++seq;
    waiting.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });

const page: Page = {
  eval: async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value,
  click: async (selector) => {
    const ok = await page.eval<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    await sleep(250);
    return ok;
  },
  clickText: async (text) => {
    const ok = await page.eval<boolean>(
      `(() => { const el = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`,
    );
    await sleep(250);
    return ok;
  },
  key: async (key, code = key, vk = 0) => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk });
    await sleep(150);
  },
  wait: sleep,
  reload: async () => {
    await send("Page.reload", { ignoreCache: true });
    await sleep(2200);
  },
};

await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.")) localStorage.removeItem(k); })()`);
await page.reload();

// 4. Estados.
mkdirSync(OUT, { recursive: true });
const report: { state: string; about: string; file: string }[] = [];
for (const name of wanted) {
  await STATES[name]!.run(page);
  await sleep(350);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(String(shot.result?.data), "base64"));
  report.push({ state: name, about: STATES[name]!.about, file });
}
writeFileSync(join(OUT, "report.json"), JSON.stringify({ width: WIDTH, height: HEIGHT, states: report, errors }, null, 2));
ws.close();

for (const r of report) console.log(`${r.state.padEnd(18)} ${r.file}`);
if (errors.length) {
  console.error(`\nErrores de JavaScript en la página:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(`\nSin errores de JavaScript · ${report.length} capturas en ${OUT}`);
process.exit(0);
