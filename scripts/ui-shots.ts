/**
 * Capturas de la interfaz de Jav Design para revisión de diseño (lo usan los agentes de .claude/agents).
 *
 *   npx tsx scripts/ui-shots.ts [--states design,variables,…] [--out dir] [--width 1600] [--height 1000] [--clip x,y,w,h] [--port 4590] [--no-build]
 *
 * Levanta un servidor aislado (copia de documents/ en un directorio temporal, puerto propio) y Chrome
 * headless, recorre los estados pedidos y guarda un PNG por estado en .factory/shots/<fecha>/.
 * Nunca toca los documentos reales ni el servidor que el usuario tenga abierto.
 * Sale con código 1 si la página lanzó errores de JavaScript.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { deflateSync } from "node:zlib";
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
// --clip x,y,w,h: captura solo esa región a 2× (p. ej. --clip 1240,640,360,360 para el compositor del chat).
const CLIP = (() => {
  const raw = flag("clip", "");
  if (!raw) return null;
  const [x, y, width, height] = raw.split(",").map(Number);
  if (![x, y, width, height].every((n) => Number.isFinite(n) && n! >= 0) || !width || !height) {
    console.error(`--clip no válido: "${raw}". Usa x,y,ancho,alto en píxeles.`);
    process.exit(2);
  }
  return { x: x!, y: y!, width, height };
})();
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Page = {
  eval: <T>(expr: string) => Promise<T>;
  click: (selector: string) => Promise<boolean>;
  clickText: (text: string) => Promise<boolean>;
  tab: (name: string) => Promise<boolean>;
  killServer: () => void;
  key: (key: string, code?: string, vk?: number) => Promise<void>;
  /** Mueve el puntero real (CDP) al centro del elemento; devuelve false si no existe. */
  hover: (selector: string) => Promise<boolean>;
  /** Mueve el puntero real a unas coordenadas del viewport. */
  move: (x: number, y: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  reload: () => Promise<void>;
};

// ——— Semillas (spec 007) ———

/** PNG RGB sin dependencias: degradado de W×H. Sirve de adjunto real (magic bytes y tamaño válidos). */
function makePng(W: number, H: number, noise = false): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  // Ruido pseudoaleatorio determinista (xorshift): deflate no lo comprime y el PNG pesa ≈ W·H·3 bytes.
  let r = 0x9e3779b9;
  const rnd = () => ((r ^= r << 13), (r ^= r >>> 17), (r ^= r << 5), r & 0xff);
  for (let y = 0; y < H; y++)
    if (noise) for (let x = 1; x <= W * 3; x++) raw[y * (W * 3 + 1) + x] = rnd();
    else
    for (let x = 0; x < W; x++) {
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = ((x * 255) / W) | 0;
      raw[o + 1] = 80;
      raw[o + 2] = ((y * 255) / H) | 0;
    }
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(W, 0);
  ih.writeUInt32BE(H, 4);
  ih[8] = 8;
  ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const SEED_PNG = makePng(1280, 720);
/** El servidor nombra el adjunto con los 32 primeros hex del SHA-256: el hilo sembrado lo conoce antes de subirlo. */
const SEED_ID = createHash("sha256").update(SEED_PNG).digest("hex").slice(0, 32);
const SEED_THREAD = "t-shots-img";
/** Imagen > 3 MB (y < 5 MB, ≤ 8000 px) para «Colocar en el canvas» deshabilitado. */
const HEAVY_PNG = makePng(1100, 1000, true);
const HEAVY_ID = createHash("sha256").update(HEAVY_PNG).digest("hex").slice(0, 32);
const HEAVY_THREAD = "t-shots-heavy";

async function rpc<T = unknown>(method: string, params: Record<string, unknown>): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jav-client": "ui-shots" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json()) as { ok: boolean; error?: string; result?: T };
  if (!body.ok) throw new Error(`rpc ${method}: ${body.error}`);
  return body.result as T;
}

const LONG_PAGE = "Pantallas · Flujo de pago y confirmación";
let pagesSeeded = false;
/** Tres páginas nuevas en el documento activo (una con componente, otra con su instancia, otra vacía) y dos entradas del feed en ellas. */
async function seedPages(p: Page) {
  if (pagesSeeded) return;
  pagesSeeded = true;
  await rpc("batch", {
    agent: "Claude",
    intent: "Sistema y pantallas",
    ops: [
      { op: "addPage", name: "Componentes", as: "comp" },
      {
        op: "insert",
        page: "@comp",
        node: {
          id: "shots-card", type: "frame", name: "Tarjeta de plan", reusable: true, x: 0, y: 0, width: 360, layout: "vertical", gap: 8, padding: 24, radius: 16, fill: "#ffffff",
          children: [
            { id: "shots-card-title", type: "text", text: "Plan Pro", fontSize: 20, fontWeight: 700, color: "#111111" },
            { id: "shots-card-body", type: "text", text: "Todo lo del plan básico y agentes ilimitados.", width: "fill", fontSize: 14, color: "#555555" },
          ],
        },
      },
      { op: "addPage", name: LONG_PAGE, as: "scr" },
      { op: "insert", page: "@scr", node: { id: "shots-screen", type: "frame", name: "Pago", x: 0, y: 0, width: 480, height: 320, layout: "vertical", padding: 40, fill: "#f4f4f6", children: [{ id: "shots-inst", type: "instance", ref: "shots-card" }] } },
      { op: "addPage", name: "Borrador" },
    ],
  });
  await rpc("batch", {
    agent: "Codex",
    intent: "Título del pago",
    page: LONG_PAGE,
    ops: [{ op: "update", id: "shots-inst/shots-card-title", props: { text: "Plan Equipo" } }],
  });
  await p.wait(2900); // deja pasar el resaltado de agente (.jav-flash)
}

/** Clic sobre una fila de página por su nombre exacto (o la primera si no se da). */
const PAGE_ROW = (name?: string) =>
  `[...document.querySelectorAll('[role="listbox"][aria-label="Páginas"] [role="option"]')].find((el, i) => ${name === undefined ? "i === 0" : `el.getAttribute("title") === ${JSON.stringify(name)}`})`;

/** Pega en el compositor dos PNG generados en el navegador (suben de verdad por POST) y un SVG, que se rechaza con aviso. */
const PASTE_IMAGES = `(async () => {
  const mk = (w, h, hue, name) => new Promise((r) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, "hsl(" + hue + ",80%,60%)"); gr.addColorStop(1, "hsl(" + (hue + 60) + ",80%,40%)"); g.fillStyle = gr; g.fillRect(0, 0, w, h); c.toBlob((b) => r(new File([b], name, { type: "image/png" }))); });
  const ta = document.querySelector('textarea[aria-label="Mensaje para el agente"]');
  if (!ta) return false;
  ta.focus();
  const dt = new DataTransfer();
  dt.items.add(await mk(640, 400, 200, "boceto-home.png"));
  dt.items.add(await mk(300, 600, 20, "referencia-movil-con-nombre-largo.png"));
  ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 300));
  const bad = new DataTransfer();
  bad.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "logo.svg", { type: "image/svg+xml" }));
  ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: bad, bubbles: true, cancelable: true }));
  return true;
})()`;

/** Pega en el compositor `n` PNG generados en el navegador (suben de verdad por POST, salvo que `HOLD_UPLOADS` los retenga). */
const PASTE_N = (n: number, from = 0) => `(async () => {
  const ta = document.querySelector('textarea[aria-label="Mensaje para el agente"]');
  if (!ta) return false;
  ta.focus();
  const dt = new DataTransfer();
  for (let i = ${from}; i < ${from + n}; i++) {
    const c = document.createElement("canvas"); c.width = 320; c.height = 200;
    const g = c.getContext("2d"); g.fillStyle = "hsl(" + ((i * 55) % 360) + ",70%,55%)"; g.fillRect(0, 0, 320, 200);
    g.fillStyle = "rgba(255,255,255,.85)"; g.font = "bold 72px sans-serif"; g.fillText(String(i + 1), 130, 125);
    dt.items.add(await new Promise((r) => c.toBlob((b) => r(new File([b], "pantalla-" + (i + 1) + ".png", { type: "image/png" })))));
  }
  ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  return true;
})()`;
/** Retiene los POST a /api/attachments hasta `window.__javRelease()`: las miniaturas se quedan «subiendo». */
const HOLD_UPLOADS = `(() => {
  if (window.__javRelease) return true;
  const original = window.fetch;
  const held = [];
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    if (url.includes("/api/attachments") && (init?.method ?? "GET").toUpperCase() === "POST") return new Promise((ok, ko) => held.push(() => original(input, init).then(ok, ko)));
    return original(input, init);
  };
  window.__javRelease = () => { window.fetch = original; delete window.__javRelease; for (const go of held.splice(0)) go(); };
  return true;
})()`;
const RELEASE_UPLOADS = `(window.__javRelease?.(), true)`;
/** Vacía la bandeja del compositor. */
const CLEAR_TRAY = `(() => { for (const el of document.querySelectorAll('ul[aria-label="Imágenes adjuntas"] button[aria-label^="Quitar"]')) el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`;
/** Escribe en el compositor como lo haría el usuario (onChange de React). */
const TYPE_MESSAGE = (text: string) => `(() => {
  const ta = document.querySelector('textarea[aria-label="Mensaje para el agente"]');
  if (!ta) return false;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`;
const PAGES_TOGGLE = `section[aria-label="Páginas"] button[aria-expanded]`;
let manySeeded = false;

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
  "panels-closed": {
    about: "Paneles ocultos con el botón de la barra superior: el canvas ocupa todo el ancho",
    run: async (p) => void (await p.click('button[aria-label="Ocultar paneles"]')),
  },
  "context-menu": {
    about: "Clic derecho sobre un frame del canvas: menú de acciones con atajos",
    run: async (p) => {
      await p.eval(`(() => { const el = [...document.querySelectorAll('[data-jav-world] > [data-jav-id]')].find((n) => n.getBoundingClientRect().width > 0); const r = el?.getBoundingClientRect(); if (!r) return; const x = r.left + Math.min(60, r.width / 2), y = r.top + Math.min(60, r.height / 2); document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })); })()`);
    },
  },
  "context-menu-layers": {
    about: "Clic derecho sobre una capa: misma lista, junto a la fila",
    run: async (p) => {
      await p.eval(`(() => { const el = document.querySelectorAll('[role="tree"] [data-layer-id]')[1]; const r = el?.getBoundingClientRect(); if (!r) return; el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 80, clientY: r.top + 14, button: 2 })); })()`);
    },
  },
  "context-menu-empty": {
    about: "Clic derecho en el lienzo vacío: pegar, seleccionar todo, ajustar, paneles",
    run: async (p) => {
      await p.eval(`(() => { const v = document.querySelector('[data-jav-world]')?.parentElement; const r = v?.getBoundingClientRect(); if (!r) return; const x = r.right - 40, y = r.bottom - 120; document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })); })()`);
    },
  },
  "page-panel": {
    about: "Pestaña Diseño sin selección: página, lienzo, colores, tipografía y exportar",
    run: async (p) => {
      await p.tab("Diseño");
      await p.key("Escape", "Escape", 27);
      await p.key("Escape", "Escape", 27);
    },
  },
  "page-background": {
    about: "Fondo de página claro: lienzo, puntos neutros y etiquetas oscuras (se deshace al terminar)",
    run: async (p) => {
      await p.tab("Diseño");
      await p.key("Escape", "Escape", 27);
      await p.key("Escape", "Escape", 27);
      await p.eval(`(() => { const el = document.querySelector('input[placeholder="Por defecto"]'); if (!el) return; el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "#F4F3EF"); el.dispatchEvent(new Event("input", { bubbles: true })); el.blur(); })()`);
      await new Promise((r) => setTimeout(r, 400));
      backgroundPage = await p.eval<string>(`document.querySelector('input[placeholder="Nombre de la página"]')?.value ?? ""`);
    },
  },
  shortcuts: {
    about: "Diálogo de atajos abierto desde el botón de la barra superior",
    run: async (p) => void (await p.click('button[aria-label="Atajos de teclado"]')),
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
  "agent-model-effort": {
    about: "Menú de modelo con el esfuerzo dentro: elige «Alto» (cierra) y lo reabre; píldora «Sonnet 5.5 · Alto»",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      await p.click('button[aria-label^="Modelo:"]');
      await p.eval(`(() => { const b = [...document.querySelectorAll('[role="group"][aria-label="Esfuerzo"] [role="menuitemradio"]')].find((x) => x.textContent.trim() === "Alto"); b?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); })()`);
      await p.wait(200);
      await p.click('button[aria-label^="Modelo:"]');
    },
  },
  "agent-model-keyboard": {
    about: "Menú de modelo abierto con teclado (Enter) y foco en el esfuerzo con flechas: anillo interior visible",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      // Click con detail 0 = activación por teclado (Enter/Espacio): el Popover mete el foco en la opción marcada.
      await p.eval(`(() => { const b = document.querySelector('button[aria-label^="Modelo:"]'); b?.focus(); b?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })); })()`);
      await p.wait(150);
      for (let i = 0; i < 9; i++) await p.key("ArrowDown", "ArrowDown", 40);
    },
  },
  "agent-permissions-menu": {
    about: "Menú de permisos del compositor: Solo lectura / Editar / Acceso completo",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      // El estado anterior (agent-model-keyboard) deja el foco de teclado en la píldora del modelo; los clics
      // sintéticos no mueven el foco, así que sin blur la captura mostraba un anillo residual fuera del menú.
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.click('button[aria-label^="Permisos:"]');
    },
  },
  "agent-plan": {
    about: "Modo plan activado con Mayús+Tab en el mensaje: «Plan» resaltado en la fila del compositor",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      await p.eval(`(() => {
        const t = document.querySelector('textarea[aria-label="Mensaje para el agente"]');
        if (!t || document.querySelector('button[aria-label="Modo plan"][aria-pressed="true"]')) return;
        t.focus();
        t.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
      })()`);
    },
  },
  "agent-read-only": {
    about: "Compositor en Solo lectura: píldora «Solo lectura» y Plan visible pero deshabilitado",
    run: async (p) => {
      await setAgentPrefs(p, "claude", { permissions: { level: "read", export: false, remoteImages: false }, plan: false });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-narrow": {
    about: "Chat a 320 px con Plan, Acceso completo y «Opus 5.5 · Máximo» a la vez",
    run: async (p) => {
      await p.eval(`localStorage.setItem("jav.panel.right", "320")`);
      await setAgentPrefs(p, "claude", { model: "claude-opus-5-5", effort: "max", plan: true, permissions: { level: "documents", export: true, remoteImages: false } });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-full-access": {
    about: "Ancho por defecto (340 px) con «Completo» en ámbar, Plan activo y «Sonnet 5.5 · Alto»: el esfuerzo se esconde antes que truncar el modelo",
    run: async (p) => {
      await setAgentPrefs(p, "claude", { effort: "high", plan: true, permissions: { level: "documents", export: true, remoteImages: false } });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-narrow-320": {
    about: "Chat a 320 px con el Crítico en Solo lectura: «Crít.», «Solo lectura» y Plan deshabilitado sin saltos",
    run: async (p) => {
      await p.eval(`localStorage.setItem("jav.panel.right", "320")`);
      await p.eval(`(() => { const k = "jav.agent.prefs"; const prefs = JSON.parse(localStorage.getItem(k) ?? "{}"); prefs.role = "critic"; localStorage.setItem(k, JSON.stringify(prefs)); })()`);
      await setAgentPrefs(p, "claude", { plan: true, permissions: { level: "read", export: false, remoteImages: false } });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-long": {
    about: "Caso más largo a ancho por defecto: Codex «GPT-6.1 Sol · Muy alto» con Acceso completo",
    run: async (p) => {
      await setAgentPrefs(p, "codex", { model: "gpt-6.1-sol", effort: "xhigh", plan: false, permissions: { level: "documents", export: true, remoteImages: false } });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
    },
  },
  "agent-long-menu": {
    about: "Menú de modelo de Codex (esfuerzo con 5 niveles, sin límite por turno)",
    run: async (p) => {
      await setAgentPrefs(p, "codex", { model: "gpt-6.1-sol", effort: "xhigh" });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      await p.click('button[aria-label^="Modelo:"]');
    },
  },
  "agent-wide": {
    about: "Chat al máximo (680 px) con Plan: etiquetas completas de rol, permisos y Plan",
    run: async (p) => {
      await p.eval(`localStorage.setItem("jav.panel.right", "680")`);
      await setAgentPrefs(p, "claude", { effort: "high", plan: true });
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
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
  "agent-markdown": {
    about: "Conversación «Formato del chat»: párrafo + viñetas reales, encabezado, numerada desde 3, hallazgos del Crítico con insignias",
    run: async (p) => {
      await openMarkdownThread(p);
      await p.eval(`(() => {
        const p = [...document.querySelectorAll("p")].find((x) => x.textContent.startsWith("Corregido:"));
        const sc = p?.closest(".overflow-y-auto");
        if (!p || !sc) return;
        sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top - 16;
      })()`);
      await p.wait(300);
    },
  },
  "agent-markdown-away": {
    about: "Hilo desplazado 240 px sobre el final: píldora «Ir al final» a 12 px del borde y borde inferior desvanecido",
    run: async (p) => {
      await openMarkdownThread(p);
      await p.eval(`(() => {
        const p = [...document.querySelectorAll("p")].find((x) => x.textContent.startsWith("Corregido:"));
        const sc = p?.closest(".overflow-y-auto");
        if (sc) sc.scrollTop = sc.scrollHeight - sc.clientHeight - 240;
      })()`);
      await p.wait(400);
    },
  },
  "inspector-frame": {
    about: "Inspector de un frame con auto layout: switches (Envolver encendido, Recortar apagado), Gap/Padding y dirección con texto",
    run: async (p) => {
      await selectShotLayout(p);
    },
  },
  "inspector-frame-lower": {
    about: "Mismo frame, panel desplazado al final: Apariencia, Sombra sin sombra y Componente con «Reutilizable» apagado",
    run: async (p) => {
      await selectShotLayout(p);
      await p.eval(`(() => { for (const sc of document.querySelectorAll("aside .overflow-y-auto, aside.overflow-y-auto")) if (!sc.querySelector('[role="tree"]')) sc.scrollTop = sc.scrollHeight; })()`);
      await p.wait(300);
    },
  },
  "inspector-select-menu": {
    about: "Menú «Alinear» abierto con teclado: 4 opciones, check y foco en la marcada",
    run: async (p) => {
      await selectShotLayout(p);
      const ok = await p.eval<boolean>(`(() => {
        const b = [...document.querySelectorAll("aside button")].find((x) => (x.textContent ?? "").trim().startsWith("Alinear:"));
        if (!b) return false;
        b.scrollIntoView({ block: "center" });
        b.focus();
        // detail 0 = activación por teclado (Enter/Espacio): el Popover mete el foco en la opción marcada.
        b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
        return true;
      })()`);
      if (!ok) console.warn("inspector-select-menu: no hay botón «Alinear:» (¿T2 aún no está?)");
      await p.wait(250);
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
    about: "Documento nuevo en blanco (Lienzo vacío): título, texto con «F», «Crear frame» y «Pedir al agente»; Capas con «Aún no hay capas»",
    run: async (p) => {
      await createBlankDocument(p);
    },
  },
  "canvas-empty-agent": {
    about: "Tras «Pedir al agente» en el lienzo vacío: pestaña Agente activa y compositor enfocado",
    run: async (p) => {
      await p.tab("Diseño");
      if (!(await p.clickText("Pedir al agente"))) throw new Error('canvas-empty-agent: no encontré el botón «Pedir al agente» (¿el lienzo está vacío?)');
      await p.wait(200); // el foco se pone en el siguiente frame de pintura
    },
  },
  "canvas-empty-created": {
    about: "Documento en blanco nuevo tras «Crear frame»: frame de 390 × 844 centrado y seleccionado; Capas con una fila",
    run: async (p) => {
      await createBlankDocument(p);
      if (!(await p.clickText("Crear frame"))) throw new Error('canvas-empty-created: no encontré el botón «Crear frame»');
      await p.wait(600);
      await p.tab("Diseño");
    },
  },
  pages: {
    about: "Sección Páginas con 4 páginas (nombre largo truncado) y el feed con chips «en «página»»",
    run: async (p) => {
      await seedPages(p);
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      if (!(await p.click('button[aria-label="Volver al chat"]'))) await p.wait(0);
      await p.click('button[aria-label="Ver actividad del documento"]');
      await p.wait(300);
    },
  },
  "page-menu": {
    about: "Menú ⋯ de la página «Componentes»",
    run: async (p) => {
      await seedPages(p);
      await p.click('button[aria-label="Volver al chat"]');
      await p.click('button[aria-label="Opciones de «Componentes»"]');
      await p.wait(200);
    },
  },
  "page-rename-error": {
    about: "Renombrado en línea con error (nombre repetido «borrador»)",
    run: async (p) => {
      await seedPages(p);
      await p.key("Escape", "Escape", 27);
      await p.eval(`(() => { const el = ${PAGE_ROW("Componentes")}; el?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); return !!el; })()`);
      await p.wait(250);
      const ok = await p.eval<boolean>(`(() => {
        const inp = document.querySelector('input[aria-label="Nombre de la página"]');
        if (!inp) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp, "borrador");
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        inp.focus();
        return true;
      })()`);
      if (!ok) console.warn("page-rename-error: no apareció el campo de renombrado");
      await p.key("Enter", "Enter", 13);
      await p.wait(200);
    },
  },
  "page-delete": {
    about: "Diálogo «¿Borrar la página «Componentes»?» (tiene capas)",
    run: async (p) => {
      await seedPages(p);
      await p.key("Escape", "Escape", 27); // cancela el renombrado si sigue abierto
      await p.click('button[aria-label="Opciones de «Componentes»"]');
      await p.wait(200);
      await p.eval(`(() => { const el = [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes("Borrar página")); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return !!el; })()`);
      await p.wait(300);
    },
  },
  "page-empty": {
    about: "Página «Borrador» vacía: mensaje del canvas y Capas a 0",
    run: async (p) => {
      await seedPages(p);
      await p.key("Escape", "Escape", 27);
      await p.tab("Diseño");
      await p.eval(`(() => { const el = ${PAGE_ROW("Borrador")}; el?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); return !!el; })()`);
      await p.wait(600);
    },
  },
  "pages-many": {
    about: "14 páginas: la lista hace scroll en su 30 % y la última (activa) queda a la vista",
    run: async (p) => {
      await seedPages(p);
      if (!manySeeded) {
        manySeeded = true;
        await rpc("batch", { agent: "ui-shots", intent: "Muchas páginas", ops: Array.from({ length: 10 }, (_, i) => ({ op: "addPage", name: `Pantalla ${String(i + 1).padStart(2, "0")}` })) });
        await p.wait(2900); // deja pasar el resaltado de agente (.jav-flash)
      }
      await p.key("Escape", "Escape", 27);
      await p.tab("Diseño");
      await p.eval(`(() => { const b = document.querySelector('${PAGES_TOGGLE}'); if (b?.getAttribute("aria-expanded") === "false") b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
      await p.wait(200);
      await p.eval(`(() => { const el = ${PAGE_ROW("Pantalla 10")}; el?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); return !!el; })()`);
      await p.wait(700);
      const info = await p.eval<string>(`(() => {
        const box = document.querySelector('[role="listbox"][aria-label="Páginas"]');
        const row = ${PAGE_ROW("Pantalla 10")};
        if (!box || !row) return "sin lista";
        const b = box.getBoundingClientRect(), r = row.getBoundingClientRect();
        return [box.querySelectorAll('[role="option"]').length, box.scrollHeight > box.clientHeight, r.top >= b.top - 1 && r.bottom <= b.bottom + 1].join("/");
      })()`);
      if (!/^\d+\/true\/true$/.test(info) || Number(info.split("/")[0]) <= 12) console.warn(`pages-many: esperaba > 12 filas con scroll y la activa visible; hay ${info} (filas/scroll/visible)`);
    },
  },
  "pages-collapsed": {
    about: "Sección Páginas plegada: «Páginas · {activa}»",
    run: async (p) => {
      await seedPages(p);
      await p.key("Escape", "Escape", 27);
      await p.tab("Diseño");
      await p.eval(`(() => { const b = document.querySelector('${PAGES_TOGGLE}'); if (b?.getAttribute("aria-expanded") === "true") b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
      await p.wait(300);
      const label = await p.eval<string>(`document.querySelector('${PAGES_TOGGLE}')?.textContent ?? ""`);
      if (!label.includes("·")) console.warn(`pages-collapsed: la cabecera no muestra la página activa («${label}»)`);
    },
  },
  "agent-attachments": {
    about: "Bandeja del compositor con 2 imágenes pegadas (subidas por POST) y aviso por un SVG rechazado",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Volver al chat"]');
      await p.click('button[aria-label="Nueva conversación"]');
      if (!(await p.eval<boolean>(PASTE_IMAGES))) console.warn("agent-attachments: no encontré el compositor");
      await p.wait(1500);
    },
  },
  "agent-attach-uploading": {
    about: "Bandeja con una imagen subida y otra subiendo (POST retenido): spinner y Enviar deshabilitado con texto escrito",
    run: async (p) => {
      await p.eval(RELEASE_UPLOADS);
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Volver al chat"]');
      await p.click('button[aria-label="Nueva conversación"]');
      await p.eval(CLEAR_TRAY);
      if (!(await p.eval<boolean>(PASTE_N(1)))) console.warn("agent-attach-uploading: no encontré el compositor");
      await p.wait(1200);
      await p.eval(HOLD_UPLOADS);
      await p.eval(PASTE_N(1, 1));
      await p.eval(TYPE_MESSAGE("Usa estas dos pantallas como referencia"));
      await p.wait(600);
      const busy = await p.eval<boolean>(`!!document.querySelector('ul[aria-label="Imágenes adjuntas"] [aria-busy="true"]') && !!document.querySelector('button[aria-label="Enviar"]')?.disabled`);
      if (!busy) console.warn("agent-attach-uploading: no hay miniatura subiendo o Enviar no está deshabilitado");
    },
  },
  "agent-attach-full": {
    about: "Bandeja con 6 adjuntos: clip deshabilitado y menú + con «Adjuntar captura» deshabilitado",
    run: async (p) => {
      await p.eval(RELEASE_UPLOADS);
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Volver al chat"]');
      await p.eval(CLEAR_TRAY);
      await p.eval(TYPE_MESSAGE(""));
      if (!(await p.eval<boolean>(PASTE_N(6)))) console.warn("agent-attach-full: no encontré el compositor");
      await p.wait(1800);
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.click('button[aria-label="Contexto y sugerencias"]');
      await p.wait(250);
      const state = await p.eval<string>(`(() => {
        const n = document.querySelectorAll('ul[aria-label="Imágenes adjuntas"] li').length;
        const clip = document.querySelector('button[aria-label^="Adjuntar imagen"]')?.getAttribute("aria-disabled");
        const cap = [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes("Adjuntar captura"))?.getAttribute("aria-disabled");
        return n + "/" + clip + "/" + cap;
      })()`);
      if (state !== "6/true/true") console.warn(`agent-attach-full: esperaba 6 adjuntos con clip y captura deshabilitados; hay ${state} (adjuntos/clip/captura)`);
    },
  },
  "agent-plus-menu": {
    about: "Menú + del compositor abierto con «Adjuntar captura del canvas»",
    run: async (p) => {
      await p.eval(RELEASE_UPLOADS);
      await p.key("Escape", "Escape", 27);
      await p.tab("Agente");
      await p.click('button[aria-label="Volver al chat"]');
      await p.eval(CLEAR_TRAY);
      await p.wait(200);
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.click('button[aria-label="Contexto y sugerencias"]');
      await p.wait(250);
      if (!(await p.eval<boolean>(`[...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent.includes("Adjuntar captura"))`))) console.warn("agent-plus-menu: el menú no muestra «Adjuntar captura…»");
    },
  },
  "agent-attach-drop": {
    about: "Capa «Suelta para adjuntar» al arrastrar archivos sobre el compositor",
    run: async (p) => {
      await p.tab("Agente");
      await p.eval(`(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(10)], "x.png", { type: "image/png" }));
        const ta = document.querySelector('textarea[aria-label="Mensaje para el agente"]');
        ta?.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
        return !!ta;
      })()`);
      await p.wait(400);
    },
  },
  "agent-thread-images": {
    about: "Hilo con imágenes: miniatura real (subida por POST) y otra «Imagen no disponible»",
    run: async (p) => {
      await p.eval(`(window.dispatchEvent(new DragEvent("dragend")), true)`);
      await p.tab("Agente");
      await p.wait(300);
      await p.click('[aria-label="Cambiar de conversación"]');
      const ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.includes("Rehaz este login")); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return !!el; })()`);
      if (!ok) console.warn("agent-thread-images: no encontré el hilo sembrado");
      await p.wait(1000);
    },
  },
  "agent-image-preview": {
    about: "Vista previa de un adjunto con Colocar en el canvas / Cerrar",
    run: async (p) => {
      // El menú + del estado anterior puede seguir abierto: ciérralo y suelta el foco.
      await p.key("Escape", "Escape", 27);
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      // Sin el hilo sembrado a la vista (estado lanzado suelto), lo abre.
      if (!(await p.eval<boolean>(`!!document.querySelector('button[aria-label^="Ver «captura-login"]')`))) {
        await p.tab("Agente");
        await p.click('button[aria-label="Volver al chat"]');
        await p.wait(300);
        await p.click('[aria-label="Cambiar de conversación"]');
        await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.includes("Rehaz este login")); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return !!el; })()`);
        await p.wait(1000);
      }
      if (!(await p.click('button[aria-label^="Ver «captura-login"]'))) console.warn("agent-image-preview: no encontré la miniatura");
      await p.wait(800);
    },
  },
  "agent-image-heavy": {
    about: "Vista previa de una imagen de más de 3 MB: «Colocar en el canvas» deshabilitado",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.eval(`(window.dispatchEvent(new DragEvent("dragend")), true)`);
      await p.tab("Agente");
      await p.click('button[aria-label="Volver al chat"]');
      await p.wait(300);
      await p.click('[aria-label="Cambiar de conversación"]');
      const ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.includes("Coloca esta foto")); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return !!el; })()`);
      if (!ok) console.warn("agent-image-heavy: no encontré el hilo sembrado");
      await p.wait(1000);
      if (!(await p.click('button[aria-label^="Ver «foto-pesada"]'))) console.warn("agent-image-heavy: no encontré la miniatura");
      await p.wait(1000);
      const dis = await p.eval<string | null>(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.includes("Colocar en el canvas"))?.getAttribute("aria-disabled") ?? null`);
      if (dis !== "true") console.warn(`agent-image-heavy: «Colocar en el canvas» no está deshabilitado (aria-disabled=${dis})`);
    },
  },
  "agent-narrow-attachments": {
    about: "Paneles al mínimo (capas 200 px, chat 320 px) con páginas y bandeja de adjuntos",
    run: async (p) => {
      await seedPages(p);
      await p.eval(`(() => { localStorage.setItem("jav.panel.layers", "200"); localStorage.setItem("jav.panel.right", "320"); })()`);
      await p.reload();
      await p.tab("Agente");
      await p.click('button[aria-label="Nueva conversación"]');
      await p.eval<boolean>(PASTE_IMAGES);
      await p.wait(1500);
    },
  },
  "tooltip-toolbar": {
    about: "Tooltip de la barra de herramientas: puntero sobre «Frame» 550 ms («Frame  F», arriba)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.move(4, 4);
      await p.hover('[aria-label="Herramientas"] button[aria-label="Frame"]');
      await p.wait(550);
    },
  },
  "tooltip-warm": {
    about: "Warm-up: tras ver «Frame», el puntero pasa a «Rectángulo» y su tooltip sale sin esperar (captura a los 60 ms)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.move(4, 4);
      await p.hover('[aria-label="Herramientas"] button[aria-label="Frame"]');
      await p.wait(550);
      await p.hover('[aria-label="Herramientas"] button[aria-label="Rectángulo"]');
      await p.wait(60);
    },
  },
  "tooltip-keyboard": {
    about: "Tooltip con foco de teclado: Tab desde «Nuevo documento» llega a «Deshacer» («Deshacer  ⌘Z», debajo)",
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      await p.move(4, 4);
      await p.eval(`(document.querySelector('button[aria-label="Nuevo documento"]')?.focus(), true)`);
      await p.key("Tab", "Tab", 9);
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

/** Fija ajustes del agente en localStorage (preferencias del compositor) y recarga. */
async function setAgentPrefs(p: Page, provider: "claude" | "codex", patch: Record<string, unknown>) {
  await p.eval(`(() => {
    const k = "jav.agent.prefs";
    const prefs = JSON.parse(localStorage.getItem(k) ?? "{}");
    prefs.provider = ${JSON.stringify(provider)};
    prefs.settings = { ...prefs.settings, [${JSON.stringify(provider)}]: { ...(prefs.settings?.[${JSON.stringify(provider)}] ?? {}), ...${JSON.stringify(patch)} } };
    localStorage.setItem(k, JSON.stringify(prefs));
  })()`);
  await p.reload();
}

/** Operaciones por RPC contra el servidor aislado (como hace el MCP). */
async function rpcBatch(ops: object[]) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "ui-shots" }, body: JSON.stringify({ method: "batch", params: { ops, agent: "ui-shots" } }) });
  const body = (await res.json()) as { ok: boolean; error?: string };
  if (!body.ok) throw new Error(`batch: ${body.error}`);
}

/** Abre el menú «Nuevo documento», elige «En blanco» y lo crea. */
async function createBlankDocument(p: Page) {
  await p.key("Escape", "Escape", 27);
  await p.click('button[aria-label="Nuevo documento"]');
  await p.eval(`(() => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent.includes("En blanco")); l?.querySelector("input")?.click(); })()`);
  await p.wait(150);
  await p.clickText("Crear");
  await p.wait(1200);
}

/** Pestaña Agente y conversación sembrada «Formato del chat…» (ver seedMarkdownThread). */
async function openMarkdownThread(p: Page) {
  await p.key("Escape", "Escape", 27);
  await p.tab("Agente");
  await p.wait(400);
  // El historial llega por WebSocket: si el menú aún no la trae, se cierra y se reintenta (hasta ~2 s).
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
    if (i) {
      await p.key("Escape", "Escape", 27);
      await p.wait(400);
    }
    await p.click('[aria-label="Cambiar de conversación"]');
    ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => (b.textContent ?? "").includes("Formato del chat")); if (!el) return false; ${CLICK} return true; })()`);
  }
  if (!ok) throw new Error("no encontré la conversación sembrada «Formato del chat»");
  await p.wait(900); // deja terminar el scroll suave al final del hilo
}

// Nodo de prueba del Inspector: se siembra una vez y se borra antes de los estados que cambian de documento.
let layoutSeeded = false;
async function selectShotLayout(p: Page) {
  await p.key("Escape", "Escape", 27);
  if (!layoutSeeded) {
    await rpcBatch([
      { op: "insert", node: { id: "shot-layout", type: "frame", name: "Prueba de inspector", x: 0, y: 3000, width: 480, height: 320, layout: "vertical", gap: 12, padding: [16, 24], wrap: true, radius: 12, opacity: 0.9, fill: "#ffffff", children: [] } },
    ]);
    layoutSeeded = true;
    await p.wait(2900); // deja pasar el resaltado de agente
  }
  await p.tab("Diseño");
  if (!(await p.click('[data-layer-id="shot-layout"]'))) throw new Error("no encontré la capa shot-layout");
  await p.wait(300);
}
/** Página a la que «page-background» puso fondo (por nombre), para quitárselo tras la captura. */
let backgroundPage = "";

async function dropShotLayout() {
  if (!layoutSeeded) return;
  layoutSeeded = false;
  await rpcBatch([{ op: "delete", id: "shot-layout" }]);
}

/** Hilo con Markdown y hallazgos del Crítico para los estados agent-markdown*. */
function seedMarkdownThread(file: string) {
  let threads: unknown[] = [];
  if (existsSync(file)) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(saved)) threads = saved;
    } catch {
      // Historial ilegible: se parte de cero en la copia aislada.
    }
  }
  const now = new Date().toISOString();
  const filler = [
    "El ritmo vertical se sostiene bien en las secciones centrales. Las tarjetas comparten el mismo radio y la misma sombra, lo que da coherencia. Mantengo el espaciado de 24 px entre ellas.",
    "Revisé la jerarquía tipográfica de punta a punta. El titular usa 56 px y el subtítulo 20 px, con un contraste claro entre ambos. Los textos secundarios quedan en un gris legible.",
    "La cuadrícula del bloque de beneficios pasa de tres columnas a una en vista estrecha. Cada tarjeta conserva su icono y su título. No hay desbordes a 390 px.",
    "Ajusté el pie de página para que los enlaces respiren. Hay tres grupos con encabezado y una línea legal debajo. El color de los enlaces sigue la paleta definida.",
    "El botón principal mantiene el mismo alto en todas las secciones. El estado hover está definido y el foco visible usa el color de acento. Falta probar el estado deshabilitado.",
    "Terminé con una pasada general de alineaciones. Todo cae sobre múltiplos de 4 px y los márgenes laterales son simétricos. Si quieres, sigo con la versión móvil.",
  ];
  const texts: { role: "ui" | "critic"; kind: "user" | "assistant"; text: string }[] = [
    { kind: "user", role: "ui", text: "Formato del chat: listas y hallazgos" },
    { kind: "assistant", role: "ui", text: "Corregido: separé las secciones 80 px y ajusté el CTA.\nFrames para revisión:\n- Landing completa\n- Hero con titular editorial\n  y subtítulo en dos líneas\n- Pie de página\n\n## Siguientes pasos\n3. Revisar el contraste del CTA secundario\n4. Probar a 390 px" },
    { kind: "assistant", role: "critic", text: "- [alta] El CTA secundario no llega a AA sobre el fondo cálido. Usa `$jav.ink` en el texto.\nEl resto de la jerarquía funciona.\nVEREDICTO: CAMBIOS" },
    { kind: "assistant", role: "critic", text: "1) [media] El titular y el subtítulo quedan muy juntos.\nRevisé también el pie.\n2) baja: el icono del pie es 2 px más pequeño que el resto.\nVEREDICTO: CAMBIOS" },
    ...filler.map((text) => ({ kind: "assistant" as const, role: "ui" as const, text })),
  ];
  threads.push({
    id: "shot-markdown",
    provider: "claude",
    model: "sonnet",
    title: "Formato del chat: listas y hallazgos",
    status: "idle",
    items: texts.map((t, i) => ({ id: i + 1, kind: t.kind, role: t.role, text: t.text, at: now })),
    sessions: {},
    // Antiguo a propósito: los estados agent-thread/agent-steps siguen abriendo la conversación más reciente real.
    createdAt: "2000-01-01T00:00:00.000Z",
    updatedAt: "2000-01-01T00:00:00.000Z",
  });
  writeFileSync(file, JSON.stringify(threads, null, 2));
}

// Estados que cambian el documento (activo o su contenido) o tumban el servidor: siempre van al final y en este orden.
const LAST = ["frame-labels", "canvas-empty", "canvas-empty-agent", "canvas-empty-created", "libraries-empty", "disconnected"];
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

const requested = flag("states", Object.keys(STATES).join(",")).split(",").filter(Boolean);
for (const s of requested) if (!STATES[s]) throw new Error(`estado desconocido "${s}"; disponibles: ${Object.keys(STATES).join(", ")}`);
const wanted = [...requested.filter((s) => !LAST.includes(s)), ...LAST.filter((s) => requested.includes(s))];

// Estados donde el foco o el menú abierto es justo lo que se quiere ver (blur cerraría el menú o quitaría el anillo).
const KEEP_FOCUS = new Set([
  "shortcuts",
  "context-menu",
  "context-menu-layers",
  "context-menu-empty",
  "tooltip-keyboard",
  "layers-keyboard",
  "agent-role-menu",
  "agent-model-menu",
  "agent-model-effort",
  "agent-model-keyboard",
  "agent-permissions-menu",
  "agent-long-menu",
  "agent-plan",
  "export-menu",
  "layer-rename",
  "agent-attach-full",
  "agent-plus-menu",
  "agent-image-heavy",
  "page-menu",
  "page-rename-error",
  "page-delete",
  "agent-image-preview",
  "inspector-select-menu",
  "canvas-empty-agent",
  "libraries-focus",
]);
// Estados que dejan anchos de panel o preferencias del agente en localStorage; el siguiente estado parte de los valores por defecto.
const DIRTY = new Set(["panels-closed", "narrow", "agent-model-effort", "agent-plan", "agent-read-only", "agent-narrow", "agent-full-access", "agent-narrow-320", "agent-long", "agent-long-menu", "agent-wide", "agent-narrow-attachments", "agent-markdown", "agent-markdown-away"]);
/** Estados que cambian la página activa: después se vuelve a la primera. */
const MOVES_PAGE = new Set(["page-rename-error", "page-empty", "pages-many"]);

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
if (requested.some((s) => s.startsWith("agent-markdown"))) seedMarkdownThread(join(docs, ".agents.json"));
// Hilo con imágenes (spec 007): una real, que se sube por POST al arrancar, y otra que no existe en disco.
{
  const file = join(docs, ".agents.json");
  let threads: unknown[] = [];
  try {
    threads = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown[]) : [];
  } catch {
    threads = [];
  }
  const now = new Date().toISOString();
  threads.push({
    id: SEED_THREAD, provider: "claude", model: "sonnet", title: "Rehaz este login", status: "idle", sessions: {}, createdAt: now, updatedAt: now,
    items: [
      {
        id: 1, kind: "user", role: "ui", text: "Rehaz este login con el estilo Jav y respeta la jerarquía del boceto.", at: now,
        attachments: [
          { id: SEED_ID, type: "png", width: 1280, height: 720, bytes: SEED_PNG.length, name: "captura-login.png", source: "capture" },
          { id: "0123456789abcdef0123456789abcdef", type: "jpeg", width: 900, height: 1600, bytes: 300000, name: "boceto.jpg", source: "upload" },
        ],
      },
      { id: 2, kind: "assistant", role: "ui", text: "Listo, rehice el login en la página activa.", at: now },
    ],
  });
  // Hilo con una imagen de más de 3 MB; fecha antigua para no ser la «última conversación» de agent-thread.
  const old = "2020-01-01T00:00:00.000Z";
  threads.push({
    id: HEAVY_THREAD, provider: "claude", model: "sonnet", title: "Coloca esta foto", status: "idle", sessions: {}, createdAt: old, updatedAt: old,
    items: [
      {
        id: 1, kind: "user", role: "ui", text: "Coloca esta foto de fondo en la portada.", at: old,
        attachments: [{ id: HEAVY_ID, type: "png", width: 1100, height: 1000, bytes: HEAVY_PNG.length, name: "foto-pesada.png", source: "upload" }],
      },
    ],
  });
  writeFileSync(file, JSON.stringify(threads));
}
children.push(
  spawn(join(ROOT, "node_modules/.bin/tsx"), ["src/server/main.ts"], {
    cwd: ROOT,
    env: { ...process.env, JAV_PORT: String(PORT), JAV_DOCS_DIR: docs },
    stdio: "ignore",
    detached: true, // grupo propio: tsx lanza a node como hijo y hay que matar a los dos
  }),
);
await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok, 15_000, "el servidor aislado");

// Subida real del adjunto del hilo sembrado, como lo hace el editor (Origin + x-jav-client: editor).
{
  const res = await fetch(`http://127.0.0.1:${PORT}/api/attachments?name=captura-login.png&source=capture`, {
    method: "POST",
    headers: { origin: `http://localhost:${PORT}`, "x-jav-client": "editor", "content-type": "image/png" },
    body: new Uint8Array(SEED_PNG),
  });
  const body = (await res.json()) as { ok: boolean; error?: string; attachment?: { id: string } };
  if (!body.ok || body.attachment?.id !== SEED_ID) throw new Error(`subida del adjunto sembrado: ${res.status} ${body.error ?? body.attachment?.id}`);
  const heavy = await fetch(`http://127.0.0.1:${PORT}/api/attachments?name=foto-pesada.png&source=upload`, {
    method: "POST",
    headers: { origin: `http://localhost:${PORT}`, "x-jav-client": "editor", "content-type": "image/png" },
    body: new Uint8Array(HEAVY_PNG),
  });
  const hb = (await heavy.json()) as { ok: boolean; error?: string; attachment?: { id: string; bytes: number } };
  if (!hb.ok || hb.attachment?.id !== HEAVY_ID) throw new Error(`subida del adjunto pesado (${HEAVY_PNG.length} B): ${heavy.status} ${hb.error ?? hb.attachment?.id}`);
}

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
  hover: async (selector) => {
    const c = await page.eval<{ x: number; y: number } | null>(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`,
    );
    if (!c) return false;
    await page.move(c.x, c.y);
    return true;
  },
  move: async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", pointerType: "mouse" });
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
let pageMoved = false;
for (const name of wanted) {
  // Las subidas retenidas por agent-attach-uploading se liberan en cuanto se pasa a otro estado.
  if (name !== "agent-attach-uploading") await page.eval(RELEASE_UPLOADS);
  // pages-collapsed se guarda en localStorage: el resto de estados ven la sección desplegada.
  if (name !== "pages-collapsed")
    await page.eval(`(() => { const b = document.querySelector('${PAGES_TOGGLE}'); if (b?.getAttribute("aria-expanded") === "false") b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
  // Los estados de DIRTY dejan anchos o ajustes en localStorage; los demás parten de los valores por defecto.
  if (widthsDirty) {
    await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.") || k === "jav.agent.prefs") localStorage.removeItem(k); })()`);
    await page.reload();
    await page.tab("Agente");
    widthsDirty = false;
  }
  if (DIRTY.has(name)) widthsDirty = true;
  if (LAST.includes(name)) await dropShotLayout();
  // Tras ver otra página, el resto de estados (y las coordenadas de frame-labels) vuelven a la primera.
  if (pageMoved && !name.startsWith("page")) {
    await page.key("Escape", "Escape", 27);
    await page.eval(`(() => { const el = ${PAGE_ROW()}; el?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); return !!el; })()`);
    await sleep(600);
    pageMoved = false;
  }
  if (MOVES_PAGE.has(name)) pageMoved = true;
  await STATES[name]!.run(page);
  await sleep(350);
  if (!KEEP_FOCUS.has(name)) await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  const shot = await send("Page.captureScreenshot", { format: "png", ...(CLIP ? { clip: { ...CLIP, scale: 2 } } : {}) });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(String(shot.result?.data), "base64"));
  report.push({ state: name, about: STATES[name]!.about, file });
  // El fondo de página se guarda en el documento aislado: se quita para no teñir los estados siguientes.
  if (name === "page-background" && backgroundPage) await rpcBatch([{ op: "updatePage", page: backgroundPage, props: { background: null } }]);
  if (name === "inspector-select-menu") {
    await page.key("Escape", "Escape", 27);
    await dropShotLayout(); // no altera los estados siguientes
  }
  // Los estados de tooltip dejan el puntero o el foco encima de un control: lo apartan para no ensuciar los siguientes.
  if (name.startsWith("tooltip-")) {
    await page.move(4, 4);
    await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  }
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
