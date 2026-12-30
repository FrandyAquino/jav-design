import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * Pen ha4WG · «Flujo · Editor»: estados de captura de este carril (ver docs/design/editor-shell.md).
 * Cada estado compara una pantalla con su frame de Pen en claro y oscuro (`--width 1440 --height 900`).
 * Estados 7 (Librerías), 8 (Diapositivas), 12 (Código) y 13 (Dev).
 */

type Theme = "light" | "dark";
type Node = Record<string, unknown>;

const DARK = "#17181d";
const PANEL = "#1b1c21";
const LINE = "#26282f";

/** Frame «div» 1440 × 900 que imita la captura del editor del diseño: cabecera, cuerpo con paneles, lienzo. */
function editorFrame(): Node {
  const btn = (id: string): Node => ({ id, type: "frame", name: "button", width: 28, height: 28, radius: 8, fill: LINE });
  return {
    id: "flow-div",
    type: "frame",
    name: "div",
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    fill: DARK,
    layout: "vertical",
    clip: true,
    children: [
      {
        id: "flow-header",
        type: "frame",
        name: "header",
        width: "fill",
        height: 52,
        layout: "horizontal",
        padding: [10, 16],
        gap: 10,
        align: "center",
        children: [
          {
            id: "flow-crumbs",
            type: "frame",
            name: "div",
            width: 941,
            height: 34,
            layout: "horizontal",
            gap: 10,
            align: "center",
            children: [btn("flow-b1"), { id: "flow-slash", type: "text", name: "/", text: "/", fontSize: 13, fill: "#767881" }, btn("flow-b2")],
          },
          { id: "flow-actions", type: "frame", name: "div", width: "fill", height: 34 },
        ],
      },
      {
        id: "flow-body",
        type: "frame",
        name: "div",
        width: "fill",
        height: "fill",
        layout: "horizontal",
        padding: [0, 12, 12, 12],
        gap: 12,
        children: [
          { id: "flow-aside", type: "frame", name: "aside", width: 288, height: "fill", radius: 18, fill: PANEL },
          { id: "flow-section", type: "frame", name: "section", width: "fill", height: "fill", radius: 18, fill: "#111216" },
          { id: "flow-right", type: "frame", name: "div", width: 320, height: "fill", radius: 18, fill: PANEL },
          { id: "flow-spacer", type: "frame", name: "div", width: 1, height: "fill" },
        ],
      },
      { id: "flow-main", type: "frame", name: "main", width: "fill", height: 1 },
      { id: "flow-foot", type: "frame", name: "aside", width: "fill", height: 1 },
    ],
  };
}

async function setTheme(p: S8Page, theme: Theme) {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(300);
}

/** Abre los paneles laterales desde sus accesos del lienzo si están cerrados. */
async function openPanels(p: S8Page) {
  await p.eval(`(() => { [...document.querySelectorAll('[data-panel-toggle]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
  await p.wait(300);
}

/** Pestaña cuyo texto empieza por `name` (Diapositivas lleva contador). */
async function tab(p: S8Page, name: string) {
  // «Dev» vive dentro de la pestaña «Código».
  if (name === "Dev") await tab(p, "Código");
  const ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="tab"]')].find((b) => (b.textContent ?? "").trim().startsWith(${JSON.stringify(name)})); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`editor-flow: no encontré la pestaña «${name}»`);
  await p.wait(300);
}

/** Documento nuevo por RPC; el editor abre el recién creado tras recargar. */
async function freshDocument(ctx: S8Ctx, p: S8Page, name: string, nodes: Node[]) {
  const { id } = await ctx.rpc<{ id: string }>("createDocument", { name, template: "blank" });
  if (nodes.length) await ctx.rpc("batch", { docId: id, ops: nodes.map((node) => ({ op: "insert", node })) });
  await ctx.rpc("openDocument", { id }).catch(() => undefined);
  await p.reload();
  await p.wait(1200);
  await p.key("Escape", "Escape", 27);
  await openPanels(p);
  return id;
}

async function select(p: S8Page, id: string) {
  await tab(p, "Capas");
  // Mismo árbol desplegado que el diseño: header, header › div y el cuerpo.
  for (const row of ["flow-header", "flow-crumbs", "flow-body"]) {
    await p.eval(`document.querySelector('[data-layer-id="${row}"] button[aria-label^="Desplegar"]')?.click()`);
    await p.wait(120);
  }
  if (!(await p.click(`[data-layer-id="${id}"]`))) throw new Error(`editor-flow: no apareció la capa ${id}`);
  await p.wait(250);
}

export function statesEditorFlowContent(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    const label = theme === "light" ? "claro" : "oscuro";
    states[`editor-flow-libraries-${theme}`] = {
      about: `Pen ha4WG · Estado 7 (${label}): pestaña Librerías de un documento sin componentes; comparar con ${theme === "light" ? "tqRHG" : "E0sUAL"}`,
      run: async (p) => {
        await freshDocument(ctx, p, "Nuevo sistema de diseño", []);
        await tab(p, "Librerías");
        await setTheme(p, theme);
      },
    };
    states[`editor-flow-slides-${theme}`] = {
      about: `Pen ha4WG · Estado 8 (${label}): pestaña Diapositivas con el frame «div» como diapositiva 1; comparar con ${theme === "light" ? "FT1PJ" : "ecnP2"}`,
      run: async (p) => {
        await freshDocument(ctx, p, "Nuevo sistema de diseño", [editorFrame()]);
        await select(p, "flow-crumbs");
        await tab(p, "Diapositivas");
        await setTheme(p, theme);
      },
    };
    states[`editor-flow-code-${theme}`] = {
      about: `Pen ha4WG · Estado 12 (${label}): pestaña Código con «header › div» seleccionado; comparar con ${theme === "light" ? "efwuO" : "n0Sg5w"}`,
      run: async (p) => {
        await freshDocument(ctx, p, "Nuevo sistema de diseño", [editorFrame()]);
        await select(p, "flow-crumbs");
        await tab(p, "Código");
        await setTheme(p, theme);
        await p.wait(600);
      },
    };
    states[`editor-flow-dev-${theme}`] = {
      about: `Pen ha4WG · Estado 13 (${label}): pestaña Dev con «header › div» seleccionado; comparar con ${theme === "light" ? "L00Qr" : "DJLj0"}`,
      run: async (p) => {
        await freshDocument(ctx, p, "Nuevo sistema de diseño", [editorFrame()]);
        await select(p, "flow-crumbs");
        await tab(p, "Dev");
        await setTheme(p, theme);
        await p.wait(600);
      },
    };
  }
  return states;
}
