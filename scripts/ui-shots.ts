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

// ——— Semillas (spec 007) ———

/** PNG RGB sin dependencias: degradado de W×H. Sirve de adjunto real (magic bytes y tamaño válidos). */
function makePng(W: number, H: number): Buffer {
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
  for (let y = 0; y < H; y++)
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

/** Cada estado deja la interfaz lista para la captura. Se ejecutan en orden, sobre la misma página. */
const STATES: Record<string, { about: string; run: (p: Page) => Promise<void> }> = {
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
      if (!(await p.click('button[aria-label^="Ver «captura-login"]'))) console.warn("agent-image-preview: no encontré la miniatura");
      await p.wait(800);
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
  disconnected: {
    about: "Servidor caído: banda «Sin conexión»",
    run: async (p) => {
      p.killServer();
      await p.wait(1800);
    },
  },
};

// Estados que cambian el documento (activo o su contenido) o tumban el servidor: siempre van al final y en este orden.
const LAST = ["frame-labels", "canvas-empty", "disconnected"];
const requested = flag("states", Object.keys(STATES).join(",")).split(",").filter(Boolean);
for (const s of requested) if (!STATES[s]) throw new Error(`estado desconocido "${s}"; disponibles: ${Object.keys(STATES).join(", ")}`);
const wanted = [...requested.filter((s) => !LAST.includes(s)), ...LAST.filter((s) => requested.includes(s))];

// Estados donde el foco o el menú abierto es justo lo que se quiere ver (blur cerraría el menú o quitaría el anillo).
const KEEP_FOCUS = new Set(["layers-keyboard", "agent-role-menu", "agent-model-menu", "export-menu", "layer-rename", "page-menu", "page-rename-error", "page-delete", "agent-image-preview"]);
/** Estados que dejan anchos de panel en localStorage. */
const NARROW = new Set(["narrow", "agent-narrow-attachments"]);
/** Estados que cambian la página activa: después se vuelve a la primera. */
const MOVES_PAGE = new Set(["page-rename-error", "page-empty"]);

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
  // `narrow` deja anchos de panel en localStorage; el resto de estados parte de los anchos por defecto.
  if (widthsDirty && !NARROW.has(name)) {
    await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.")) localStorage.removeItem(k); })()`);
    await page.reload();
    await page.tab("Agente");
    widthsDirty = false;
  }
  if (NARROW.has(name)) widthsDirty = true;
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
