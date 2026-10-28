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
  "panels-closed": {
    about: "Paneles ocultos con el botón de la barra superior: el canvas ocupa todo el ancho",
    run: async (p) => void (await p.click('button[aria-label="Ocultar paneles"]')),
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
const LAST = ["frame-labels", "canvas-empty", "canvas-empty-agent", "canvas-empty-created", "disconnected"];
const requested = flag("states", Object.keys(STATES).join(",")).split(",").filter(Boolean);
for (const s of requested) if (!STATES[s]) throw new Error(`estado desconocido "${s}"; disponibles: ${Object.keys(STATES).join(", ")}`);
const wanted = [...requested.filter((s) => !LAST.includes(s)), ...LAST.filter((s) => requested.includes(s))];

// Estados donde el foco o el menú abierto es justo lo que se quiere ver (blur cerraría el menú o quitaría el anillo).
const KEEP_FOCUS = new Set(["tooltip-keyboard", "layers-keyboard", "agent-role-menu", "agent-model-menu", "agent-model-effort", "agent-model-keyboard", "agent-permissions-menu", "agent-long-menu", "agent-plan", "export-menu", "layer-rename", "inspector-select-menu", "canvas-empty-agent"]);
// Estados que dejan anchos de panel o preferencias del agente en localStorage; el siguiente estado parte de los valores por defecto.
const DIRTY = new Set(["panels-closed", "narrow", "agent-model-effort", "agent-plan", "agent-read-only", "agent-narrow", "agent-full-access", "agent-narrow-320", "agent-long", "agent-long-menu", "agent-wide", "agent-markdown", "agent-markdown-away"]);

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
for (const name of wanted) {
  // Los estados de DIRTY dejan anchos o ajustes en localStorage; los demás parten de los valores por defecto.
  if (widthsDirty) {
    await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.") || k === "jav.agent.prefs") localStorage.removeItem(k); })()`);
    await page.reload();
    await page.tab("Agente");
    widthsDirty = false;
  }
  if (DIRTY.has(name)) widthsDirty = true;
  if (LAST.includes(name)) await dropShotLayout();
  await STATES[name]!.run(page);
  await sleep(350);
  if (!KEEP_FOCUS.has(name)) await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  const shot = await send("Page.captureScreenshot", { format: "png", ...(CLIP ? { clip: { ...CLIP, scale: 2 } } : {}) });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(String(shot.result?.data), "base64"));
  report.push({ state: name, about: STATES[name]!.about, file });
  if (name === "inspector-select-menu") {
    await page.key("Escape", "Escape", 27);
    await dropShotLayout(); // no altera los estados siguientes
  }
  // Los estados de tooltip dejan el puntero o el foco encima de un control: lo apartan para no ensuciar los siguientes.
  if (name.startsWith("tooltip-")) {
    await page.move(4, 4);
    await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  }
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
