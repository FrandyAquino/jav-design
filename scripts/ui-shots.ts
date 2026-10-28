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
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 64535) {
  console.error(`Puerto no válido: ${flag("port", "4590")}. Usa un número entre 1024 y 64535.`);
  process.exit(2);
}
if (PORT === 4573 || PORT === 5173) {
  console.error(`El puerto ${PORT} es el real de Jav/Vite: las capturas usarían tus documentos reales. Elige otro con --port (por defecto 4590).`);
  process.exit(2);
}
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
  tab: (name: string) => Promise<boolean>;
  killServer: () => void;
  key: (key: string, code?: string, vk?: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  reload: () => Promise<void>;
};

/** Cada estado deja la interfaz lista para la captura. Se ejecutan en orden, sobre la misma página. */
const STATES: Record<string, { about: string; run: (p: Page) => Promise<void>; after?: (p: Page) => Promise<void> }> = {
  design: {
    about: "Canvas con un frame seleccionado y la pestaña Diseño",
    run: async (p) => {
      await p.tab("Diseño");
      await p.click('[data-jav-world] [data-jav-id="jav-dashboard"]');
      await p.eval(`(() => { const el = document.querySelector('[data-jav-world] [data-jav-id="jav-dashboard"]'); const r = el?.getBoundingClientRect(); if (!r) return; for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: r.left + 20, clientY: r.top + 20, button: 0, pointerId: 1 })); })()`);
    },
  },
  variables: { about: "Pestaña Variables", run: async (p) => void (await p.tab("Variables")) },
  "agent-empty": {
    about: "Chat de agentes vacío",
    run: async (p) => {
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-role-menu": {
    about: "Menú de rol abierto sobre el compositor",
    run: async (p) => {
      await p.tab("Agente");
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
      await p.tab("Agente");
      await p.wait(400);
      await p.click('[aria-label="Cambiar de conversación"]');
      await p.click('[role="menuitemradio"]');
    },
  },
  "agent-steps": {
    about: "Hilo con el primer grupo de pasos desplegado y visible al inicio del contenedor de mensajes (con chips si el id existe en el documento)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.wait(400);
      await p.click('[aria-label="Cambiar de conversación"]');
      await p.click('[role="menuitemradio"]');
      await p.wait(800); // deja terminar el scroll suave al final del hilo
      const ok = await p.eval<boolean>(`(() => {
        const t = [...document.querySelectorAll('button[aria-expanded]')].find((b) => /^\\d+ pasos/.test((b.textContent ?? "").trim()));
        if (!t) return false;
        if (t.getAttribute("aria-expanded") === "false") t.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
        return true;
      })()`);
      if (!ok) console.warn("agent-steps: el hilo no tiene grupos de más de 3 pasos; la captura no mostrará filas desplegadas");
      await p.wait(300);
      await p.eval(`(() => {
        const t = [...document.querySelectorAll('button[aria-expanded]')].find((b) => /^\\d+ pasos/.test((b.textContent ?? "").trim()));
        const box = t?.parentElement;
        const sc = box?.closest(".overflow-y-auto");
        if (!box || !sc) return;
        sc.scrollTop += box.getBoundingClientRect().top - sc.getBoundingClientRect().top - 24;
      })()`);
    },
  },
  "export-menu": {
    about: "Menú Exportar de la barra superior",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.clickText("Exportar");
    },
  },
  "layers-keyboard": {
    about: "Árbol de capas con foco de teclado: ↓ ↓ y → para desplegar (sin blur)",
    run: async (p) => {
      await p.tab("Diseño");
      for (let i = 0; i < 6; i++) await p.key("Escape", "Escape", 27);
      await p.eval(`(() => { const t = document.querySelector('[role="tree"] [role="treeitem"][tabindex="0"]') ?? document.querySelector('[role="tree"] [role="treeitem"]'); t?.focus(); })()`);
      await p.wait(150);
      await p.key("ArrowDown", "ArrowDown", 40);
      await p.key("ArrowDown", "ArrowDown", 40);
      await p.key("ArrowRight", "ArrowRight", 39);
    },
  },
  "multi-select": {
    about: "Dos capas raíz seleccionadas (Mayús + clic en Capas): alinear y distribuir",
    run: async (p) => {
      await p.tab("Diseño");
      await p.eval(`(() => { const rows = [...document.querySelectorAll('[role="treeitem"][aria-level="1"]')].slice(0, 2); rows.forEach((el, i) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: i > 0 }))); })()`);
      await p.wait(300);
    },
  },
  "layer-rename": {
    about: "Doble clic en una capa: renombrado en línea",
    run: async (p) => {
      await p.tab("Diseño");
      await p.eval(`(() => { const el = document.querySelector('[role="treeitem"][aria-level="1"]'); for (const type of ["click", "dblclick"]) el?.dispatchEvent(new MouseEvent(type, { bubbles: true })); })()`);
      await p.wait(300);
    },
  },
  "design-empty-selection": {
    about: "Pestaña Diseño sin selección (información del documento)",
    run: async (p) => {
      await p.tab("Diseño");
      for (let i = 0; i < 6; i++) await p.key("Escape", "Escape", 27);
    },
  },
  error: {
    about: "Aviso de error forzado desde el editor (evento jav:error)",
    run: async (p) => {
      await p.eval(`window.dispatchEvent(new CustomEvent("jav:error", { detail: "nodo \\"demo\\" no existe" }))`);
    },
  },
  narrow: {
    about: "Paneles al mínimo (capas 200 px, chat 320 px)",
    run: async (p) => {
      await p.eval(`(() => { localStorage.setItem("jav.panel.layers", "200"); localStorage.setItem("jav.panel.right", "320"); })()`);
      await p.reload();
      await p.tab("Agente");
    },
  },
  "frame-labels": {
    about: "Etiquetas de frame: componente con ◇ y frame sin nombre pegados al borde superior (inserta en el servidor aislado)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      // Coordenadas de mundo que caen justo bajo el borde superior del lienzo con la cámara inicial.
      const top = await p.eval<number>(`(() => { const w = document.querySelector('[data-jav-world] [data-jav-id="jav-dashboard"]'); const v = w?.closest('[data-jav-world]')?.parentElement?.getBoundingClientRect(); const r = w?.getBoundingClientRect(); return r && v ? r.top - v.top : 0; })()`);
      const zoom = (await p.eval<number>(`(() => { const w = document.querySelector('[data-jav-world] [data-jav-id="jav-dashboard"]'); return (w?.getBoundingClientRect().width ?? 1280) / 1280; })()`)) || 1;
      const y = Math.round(-(top - 6) / zoom);
      const ops = [
        { op: "insert", node: { id: "shot-card", type: "frame", name: "Tarjeta de plan con un nombre largo que se trunca", reusable: true, x: 520, y, width: 1280, height: 240, fill: "#ffffff" } },
        { op: "insert", node: { id: "shot-blank", type: "frame", x: 0, y: y + 900, width: 900, height: 400, fill: "#ffffff" } },
      ];
      const res = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "ui-shots" }, body: JSON.stringify({ method: "batch", params: { ops, agent: "ui-shots" } }) });
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (!body.ok) throw new Error(`frame-labels: ${body.error}`);
      await p.wait(2900); // deja pasar el resaltado de agente (.jav-flash, 2,6 s)
    },
  },
  "canvas-empty": {
    about: "Documento nuevo en blanco (Lienzo vacío), en el servidor aislado",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.click('button[aria-label="Nuevo documento"]');
      await p.eval(`(() => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent.includes("En blanco")); l?.querySelector("input")?.click(); })()`);
      await p.wait(150);
      await p.clickText("Crear");
      await p.wait(1200);
    },
  },
  disconnected: {
    about: "Servidor caído: banda «Sin conexión»",
    run: async (p) => {
      p.killServer();
      await p.wait(1800);
    },
  },
  libraries: {
    about: "Pestaña Librerías con el documento inicial: componentes con miniatura, kits e iconos",
    run: async (p) => {
      await p.tab("Librerías");
      await setSearch(p, "");
      await p.wait(600);
    },
    after: backToLayers,
  },
  "libraries-icons": {
    about: "Librerías con la búsqueda «arrow» y la sección Iconos visible",
    run: async (p) => {
      await p.tab("Librerías");
      await setSearch(p, "arrow");
      await p.wait(800); // el import() dinámico de los iconos
      await p.eval(`document.querySelector('[role="listbox"][aria-label="Iconos"]')?.scrollIntoView({ block: "center" })`);
      await p.wait(200);
    },
    after: backToLayers,
  },
  "libraries-narrow": {
    about: "Librerías con la columna izquierda al mínimo (200 px); se restaura después",
    run: async (p) => {
      await p.eval(`localStorage.setItem("jav.panel.layers", "200")`);
      await p.reload();
      await p.tab("Librerías");
      await setSearch(p, "");
      await p.wait(600);
    },
    after: async (p) => {
      await backToLayers(p);
      await p.eval(`localStorage.removeItem("jav.panel.layers")`);
      await p.reload();
    },
  },
  "libraries-noresults": {
    about: "Librerías con la búsqueda «zzzz»: sin coincidencias en ninguna sección",
    run: async (p) => {
      await p.tab("Librerías");
      await setSearch(p, "zzzz");
      await p.wait(600);
    },
    after: backToLayers,
  },
  "libraries-focus": {
    about: "Librerías con foco de teclado: buscador y ArrowDown hacia la primera opción (foco visible)",
    run: async (p) => {
      await p.tab("Librerías");
      await setSearch(p, "");
      await p.wait(600);
      await p.eval(`document.querySelector('input[aria-label="Buscar en librerías"]')?.focus()`);
      await p.wait(150);
      await p.key("ArrowDown", "ArrowDown", 40);
      await p.wait(150);
    },
    after: backToLayers,
  },
  "libraries-empty": {
    about: "Librerías en un documento nuevo sin componentes: estado vacío con «Añadir el kit Jav» (crea un documento en el servidor aislado)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.click('button[aria-label="Nuevo documento"]');
      await p.eval(`(() => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent.includes("En blanco")); l?.querySelector("input")?.click(); })()`);
      await p.wait(150);
      await p.clickText("Crear");
      await p.wait(1200);
      await p.tab("Librerías");
      await setSearch(p, "");
      await p.wait(600);
    },
    after: backToLayers,
  },
};

/** Escribe en el buscador de Librerías como lo haría el usuario (setter nativo + evento input). */
async function setSearch(p: Page, q: string) {
  await p.eval(`(() => {
    const el = document.querySelector('input[aria-label="Buscar en librerías"]');
    if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(q)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await p.wait(250);
}

/** Deja la columna izquierda en Capas (la pestaña se recuerda en localStorage). */
async function backToLayers(p: Page) {
  await p.tab("Capas");
  await p.eval(`localStorage.setItem("jav.leftTab", "layers")`);
}

// Estados que cambian el documento (activo o su contenido) o tumban el servidor: siempre van al final y en este orden.
const LAST = ["frame-labels", "canvas-empty", "libraries-empty", "disconnected"];
const requested = flag("states", Object.keys(STATES).join(",")).split(",").filter(Boolean);
for (const s of requested) if (!STATES[s]) throw new Error(`estado desconocido "${s}"; disponibles: ${Object.keys(STATES).join(", ")}`);
const wanted = [...requested.filter((s) => !LAST.includes(s)), ...LAST.filter((s) => requested.includes(s))];

// Estados donde el foco o el menú abierto es justo lo que se quiere ver (blur cerraría el menú o quitaría el anillo).
const KEEP_FOCUS = new Set(["layers-keyboard", "agent-role-menu", "agent-model-menu", "export-menu", "layer-rename", "libraries-focus"]);

const children: ChildProcess[] = [];
const tmp = mkdtempSync(join(tmpdir(), "jav-shots-"));
/** Mata el servidor aislado (primer hijo) y su proceso node, que cuelga de él. */
function killServer() {
  const pid = children[0]?.pid;
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Ya estaba muerto.
  }
}
const cleanup = () => {
  killServer();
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
process.on("SIGTERM", () => process.exit(143));
process.on("SIGHUP", () => process.exit(129));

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
// Si algo ya responde en el puerto, podría ser un servidor real con documentos reales: no lo conduzcas.
const ocupado = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) }).then(
  () => true, // respondió algo: está ocupado
  (e: Error) => e.name === "TimeoutError", // sin respuesta a tiempo: algo escucha; si se rechaza la conexión, está libre
);
if (ocupado) {
  console.error(`El puerto ${PORT} ya está en uso. Cierra lo que lo ocupa o elige otro con --port.`);
  process.exit(2);
}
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
    detached: true, // grupo propio: tsx lanza a node como hijo y hay que matar a los dos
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

// Clic de puntero real (detail 1): `el.click()` da detail 0, que Popover trata como teclado y deja el anillo de foco en las capturas.
const CLICK = `el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));`;

const page: Page = {
  eval: async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value,
  click: async (selector) => {
    const ok = await page.eval<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; ${CLICK} return true; })()`);
    await sleep(250);
    return ok;
  },
  clickText: async (text) => {
    const ok = await page.eval<boolean>(
      `(() => { const el = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el) return false; ${CLICK} return true; })()`,
    );
    await sleep(250);
    return ok;
  },
  key: async (key, code = key, vk = 0) => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk });
    await sleep(150);
  },
  tab: async (name) => {
    const ok = await page.eval<boolean>(
      `(() => { const el = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}); if (!el) return false; ${CLICK} return true; })()`,
    );
    await sleep(250);
    return ok;
  },
  killServer,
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
let widthsDirty = false;
for (const name of wanted) {
  // `narrow` deja anchos de panel en localStorage; el resto de estados parte de los anchos por defecto.
  if (widthsDirty && name !== "narrow") {
    await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.")) localStorage.removeItem(k); })()`);
    await page.reload();
    await page.tab("Agente");
    widthsDirty = false;
  }
  if (name === "narrow") widthsDirty = true;
  await STATES[name]!.run(page);
  await sleep(350);
  if (!KEEP_FOCUS.has(name)) await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(String(shot.result?.data), "base64"));
  report.push({ state: name, about: STATES[name]!.about, file });
  await STATES[name]!.after?.(page); // limpieza tras la captura (pestaña, anchos)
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
