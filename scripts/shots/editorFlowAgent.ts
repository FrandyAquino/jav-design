import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * Pen ha4WG · «Flujo · Editor»: carril del agente (ver docs/design/editor-shell.md). Cada estado compara una pantalla
 * con su frame de Pen a `--width 1440 --height 900`:
 * - `editor-flow-agent-{light,dark}`: pestaña Agente vacía (Estado 5, panel derecho de YJWVE).
 * - `editor-flow-agent-menu-<menú>-light`: Estado 10 (w8jSW), un menú abierto del chat.
 * - `editor-flow-activity-{light,dark}`: Estado 11 (PdWRo / g09nce), la actividad con siete cambios de la persona.
 * Nunca lanza un proveedor: solo abre menús, inyecta conversaciones de muestra en el socket (sin servidor detrás) y
 * genera actividad con lotes firmados «Tú» por RPC.
 */
type Theme = "light" | "dark";

/** Árbol del ejemplo de Pen: un «div» de 1440 × 900 con cabecera, barra y cuerpo (mismo que editorFlowInspector). */
const btn = (id: string) => ({ id, type: "frame", name: "button", width: 96, height: 34, radius: 8, fill: "#f0f0f2" });
const box = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, type: "frame", name, width: "fill", height: 120, fill: "#ffffff", ...extra });
const FRAME_TREE = {
  id: "flow-root",
  type: "frame",
  name: "div",
  x: 0,
  y: 0,
  width: 1440,
  height: 900,
  layout: "vertical",
  fill: "#ffffff",
  children: [
    {
      id: "flow-header",
      type: "frame",
      name: "header",
      width: "fill",
      height: 48,
      layout: "horizontal",
      align: "center",
      padding: [7, 16],
      fill: "#f7f7f8",
      children: [
        { id: "flow-bar", type: "frame", name: "div", width: 941, height: "hug", layout: "horizontal", gap: 10, align: "center", children: [btn("flow-btn-a"), { id: "flow-slash", type: "text", name: "/", text: "/", fontSize: 13, fill: "#8e9098" }, btn("flow-btn-b")] },
        box("flow-header-end", "div", { width: "fill", height: 34, fill: "#f0f0f2" }),
      ],
    },
    { id: "flow-body", type: "frame", name: "div", width: "fill", height: "fill", layout: "horizontal", children: [box("flow-aside", "aside", { width: 288, height: "fill" }), box("flow-section", "section", { height: "fill" }), box("flow-side", "div", { width: 320, height: "fill" })] },
  ],
};

/** Firma de la persona: la actividad del diseño es toda de «Persona». */
const YOU = "Tú";

/** Conversaciones de muestra del menú (Pen · «Popover · Conversaciones»): solo existen en el editor de la captura. */
const SAMPLE_THREADS: [string, number][] = [
  ["Dame el darkmode", 2],
  ["damelo en dark mode", 2],
  ["Mejora el layout con los componentes", 5],
  ["Hazme 3 variantes de esta tabla", 25],
  ["Dashboard con los componentes", 27],
  ["2 variantes de «Contenido»", 28],
];

/** Interceptor del socket: guarda la referencia para inyectar mensajes de servidor falsos. No toca lo que se envía. */
const SOCKET_HOOK = `(()=>{const Native=window.WebSocket;window.WebSocket=class extends Native{constructor(...a){super(...a);if(String(a[0]).endsWith('/ws'))window.__flowSocket=this;}};})()`;

async function openSidePanels(p: S8Page) {
  await p.eval(`(() => { for (const side of ["left", "right"]) [...document.querySelectorAll('[data-panel-toggle="' + side + '"]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
  await p.wait(300);
}

/** Selecciona el «div» de la cabecera desde Capas (lo que muestra el panel izquierdo del diseño) y encuadra el frame. */
async function selectHeaderDiv(p: S8Page) {
  await p.tab("Diseño");
  await p.tab("Capas");
  if (!(await p.click('[data-layer-id="flow-root"]'))) throw new Error("editor-flow-agent: no apareció el frame en Capas");
  await p.wait(200);
  await p.eval(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "@", code: "Digit2", windowsVirtualKeyCode: 50, modifiers: 8 });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "@", code: "Digit2", windowsVirtualKeyCode: 50, modifiers: 8 });
  await p.wait(500);
  await p.click('[data-layer-id="flow-header"] [aria-label^="Desplegar"]');
  await p.wait(200);
  if (!(await p.click('[data-layer-id="flow-bar"]'))) throw new Error("editor-flow-agent: no encontré la capa «div» de la cabecera");
  await p.wait(300);
}

async function setTheme(p: S8Page, theme: Theme) {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(400);
}

/** Documento del ejemplo, paneles abiertos, «div» seleccionado y pestaña Agente en una conversación nueva. */
async function agentScene(ctx: S8Ctx, p: S8Page, theme: Theme) {
  await p.key("Escape", "Escape", 27);
  const { id } = await ctx.rpc<{ id: string }>("createDocument", { name: "Nuevo sistema de diseño", template: "blank" });
  await ctx.rpc("batch", { docId: id, agent: YOU, ops: [{ op: "insert", node: FRAME_TREE }] });
  await p.wait(1500);
  await openSidePanels(p);
  await selectHeaderDiv(p);
  await p.tab("Agente");
  await p.wait(300);
  await p.click('button[aria-label="Nueva conversación"]');
  await p.wait(300);
  await setTheme(p, theme);
  return id;
}

/** Cajas (x, y, ancho, alto) de las piezas del carril, en `report.json`: comparan con las medidas de Pen sin abrir la imagen. */
const MEASURE = [".jav-chat", ".jav-chat-header", ".jav-chat-views", ".jav-chat-hero", ".jav-empty-context", ".jav-chat-ideas", ".jav-composer-surface", ".jav-composer-model-row", ".jav-composer-chips", ".jav-composer-input", ".jav-composer-actions", ".jav-activity", ".jav-activity-summary", ".jav-agent-menu[data-state=\"open\"]"];
async function measure(ctx: S8Ctx, p: S8Page, state: string) {
  const boxes = await p.eval<string>(`JSON.stringify(Object.fromEntries(${JSON.stringify(MEASURE)}.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return [s, r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : null]; }).filter(([, v]) => v)))`);
  ctx.notes[state] = boxes;
}

/** Abre un menú del chat con el puntero (sin foco de teclado: el anillo no forma parte del diseño). */
async function openMenu(ctx: S8Ctx, state: string, p: S8Page, selector: string) {
  await p.eval(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
  ctx.expect(state, await p.click(selector), `existe el disparador ${selector}`);
  await p.wait(350);
  ctx.expect(state, await p.eval<boolean>(`!!document.querySelector('.jav-agent-menu[data-state="open"]')`), "el menú está abierto con la piel del carril");
}

const MENUS: Record<string, { about: string; trigger: string; threads?: boolean }> = {
  conversaciones: { about: "Estado 10 · Menú · Conversaciones (Cbgw7)", trigger: 'button[aria-label="Cambiar de conversación"]', threads: true },
  modelo: { about: "Estado 10 · Menú · Modelo (Zs0zE)", trigger: "[data-jav-model-trigger]" },
  esfuerzo: { about: "Estado 10 · Menú · Esfuerzo (CfnnT)", trigger: 'button[aria-label^="Esfuerzo:"]' },
  adjuntar: { about: "Estado 10 · Menú · Adjuntar (ffGYh)", trigger: 'button[aria-label="Contexto y sugerencias"]' },
  modo: { about: "Estado 10 · Menú · Modo de trabajo (i6rt2P)", trigger: 'button[aria-label^="Rol:"]' },
  agentes: { about: "Estado 10 · Menú · Agentes (Z9cMvY)", trigger: 'button[aria-label^="Ejecución"]' },
  opciones: { about: "Estado 10 · Menú · Opciones (vHb7x)", trigger: 'button[aria-label="Opciones del mensaje"]' },
};

/** Siete cambios de la persona como en PdWRo: crear, mover, pegar de Pen, borrar, mover y dos bordes. */
async function seedActivity(ctx: S8Ctx, p: S8Page, docId: string) {
  const step = async (ops: object[], intent?: string) => {
    await ctx.rpc("batch", { docId, agent: YOU, ops, ...(intent ? { intent } : {}) });
    await p.wait(120);
  };
  await step([{ op: "insert", node: { id: "flow-loose", type: "frame", name: "Frame", x: 1600, y: 0, width: 320, height: 240, fill: "#ffffff" } }]);
  await step([{ op: "update", id: "flow-loose", props: { x: 1640, y: 40 } }]);
  await step([{ op: "insert", node: FRAME_TREE }], "Pegar de Pen");
  await step([{ op: "delete", id: "flow-loose" }]);
  await step([{ op: "update", id: "flow-root", props: { x: 8, y: 8 } }]);
  await step([{ op: "update", id: "flow-root", props: { stroke: { color: "#e8572a", width: 1 } } }]);
  await step([{ op: "update", id: "flow-root", props: { stroke: { color: "#e8572a", width: 2 } } }]);
}

export function statesEditorFlowAgent(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    const tone = theme === "light" ? "claro" : "oscuro";
    states[`editor-flow-agent-${theme}`] = {
      about: `Pen ha4WG · Estado 5 (${tone}): pestaña Agente vacía con «div» como contexto, ideas y compositor`,
      run: async (p) => {
        await agentScene(ctx, p, theme);
        ctx.expect(`editor-flow-agent-${theme}`, await p.eval<boolean>(`!!document.querySelector('.jav-chat-logo') && document.querySelectorAll('.jav-chat-suggestion').length === 3`), "hero y tres ideas para la selección");
        await measure(ctx, p, `editor-flow-agent-${theme}`);
      },
    };
    states[`editor-flow-activity-${theme}`] = {
      about: `Pen ha4WG · Estado 11 (${tone}): Actividad con filtro, línea de tiempo, acciones y resumen de la sesión`,
      timeout: 90_000,
      run: async (p) => {
        await p.key("Escape", "Escape", 27);
        const { id } = await ctx.rpc<{ id: string }>("createDocument", { name: "Nuevo sistema de diseño", template: "blank" });
        await p.wait(1200);
        await seedActivity(ctx, p, id);
        await p.wait(600);
        await openSidePanels(p);
        await selectHeaderDiv(p);
        await p.tab("Agente");
        await p.wait(200);
        await p.click('button[aria-label="Ver actividad del documento"]');
        await p.wait(400);
        await setTheme(p, theme);
        const name = `editor-flow-activity-${theme}`;
        ctx.expect(name, await p.eval<boolean>(`document.querySelectorAll('.jav-event').length === 7`), "siete entradas en la línea de tiempo");
        ctx.expect(name, await p.eval<boolean>(`[...document.querySelectorAll('.jav-event-verb')].map((e) => e.textContent).join('|') === 'Borde|Borde|Mover|Borrar|Pegar de Pen|Mover|Crear'`), "chips en el orden del diseño");
        await measure(ctx, p, name);
        ctx.expect(name, await p.eval<boolean>(`!!document.querySelector('.jav-event[data-open] .jav-event-action') && ![...document.querySelectorAll('.jav-event-action')].some((b) => b.textContent.includes('Deshacer'))`), "la entrada abierta ofrece Localizar y ninguna tarjeta ofrece Deshacer");
        ctx.expect(name, await p.eval<boolean>(`document.querySelector('button[aria-label="Deshacer el último cambio del documento"]')?.disabled === false`), "Deshacer del documento, habilitado con documento y conexión");
        ctx.expect(name, await p.eval<boolean>(`[...document.querySelectorAll('.jav-seg')].every((el) => !el.closest('.jav-chat'))`), "el carril no usa la clase global .jav-seg");
      },
    };
  }
  for (const [menu, spec] of Object.entries(MENUS)) {
    const name = `editor-flow-agent-menu-${menu}-light`;
    let hook: string | null = null;
    states[name] = {
      about: `Pen ha4WG · ${spec.about} (claro)`,
      run: async (p) => {
        if (spec.threads) {
          await p.send("Page.enable", {});
          const added = (await p.send("Page.addScriptToEvaluateOnNewDocument", { source: SOCKET_HOOK })) as { result?: { identifier?: string } };
          hook = added.result?.identifier ?? null;
          await p.reload();
          await p.wait(900);
        }
        await agentScene(ctx, p, "light");
        if (spec.threads) {
          // Conversaciones de muestra: mensajes `agent:thread` falsos en el socket del editor; el servidor no las conoce.
          const now = Date.now();
          const threads = SAMPLE_THREADS.map(([title, days], i) => {
            const at = new Date(now - days * 86_400_000).toISOString();
            return { id: `flow-thread-${i}`, provider: "claude", model: "", title, status: "idle", items: [], sessions: {}, createdAt: at, updatedAt: at };
          });
          // Si la carpeta copiada ya trae conversaciones, se usan esas: las de muestra solo cubren una carpeta vacía.
          ctx.expect(name, await p.eval<boolean>(`(() => { if (document.querySelector('button[aria-label="Cambiar de conversación"]')) return true; const ws = window.__flowSocket; if (!ws) return false; for (const thread of ${JSON.stringify(threads)}) ws.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'agent:thread', thread }) })); return true; })()`), "socket interceptado para las conversaciones de muestra");
          await p.wait(300);
        }
        await openMenu(ctx, name, p, spec.trigger);
        await measure(ctx, p, name);
      },
      after: async (p) => {
        if (hook) await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hook });
        hook = null;
      },
    };
  }
  return states;
}
