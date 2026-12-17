import type { S8Ctx, S8State } from "./sprint8Present.ts";
import type { Page } from "./page.ts";

type Theme = "light" | "dark";

/**
 * Árbol del Estado 6 (Pen ha4WG · capas del ejemplo): `div` › `header` › `div` (button, /, button). La capa
 * seleccionada es ese `div` (id corto como los de Jav): 941 de ancho fijo, alto «Ajustar», horizontal con gap 10.
 */
const SELECTED = "fwdu6h";
const btn = (id: string) => ({ id, type: "frame", name: "button", width: 96, height: 34, radius: 8, fill: "#f0f0f2" });
const box = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, type: "frame", name, width: "fill", height: "fill", fill: "#ffffff", ...extra });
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
      fill: "#f7f7f8",
      children: [
        { id: SELECTED, type: "frame", name: "div", width: 941, height: "hug", layout: "horizontal", gap: 10, align: "center", children: [btn("flow-btn-a"), { id: "flow-slash", type: "text", name: "/", text: "/", fontSize: 13, fill: "#8e9098" }, btn("flow-btn-b")] },
        box("flow-header-end", "div", { height: 34, fill: "#f0f0f2" }),
      ],
    },
    {
      id: "flow-body",
      type: "frame",
      name: "div",
      width: "fill",
      height: "fill",
      layout: "horizontal",
      children: [box("flow-aside", "aside", { width: 288 }), box("flow-section", "section"), box("flow-side", "div", { width: 320 }), { id: "flow-rect", type: "rect", name: "div", width: 1, height: "fill", fill: "#e8e8e9" }],
    },
    box("flow-main", "main", { height: 0 }),
    box("flow-foot", "aside", { height: 0 }),
  ],
};

/** Eje «Modo» Claro/Oscuro: el Estado 6 muestra «Tema» con Heredado · Claro (lo que crea «Añadir eje › Claro y oscuro»). */
const MODE_AXIS = { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } };

/** Colección «jav.text» del Estado 9: 9 tamaños, 3 tracking, 5 pesos y 1 interlineado (18). */
const TEXT_VARS: [string, number, string][] = [
  ["size.display", 56, "Título de hero"],
  ["size.h1", 40, "Título de página"],
  ["size.h2", 32, "Título de sección"],
  ["size.h3", 24, "Subsección"],
  ["size.h4", 20, "Título de tarjeta"],
  ["size.lg", 16, "Cuerpo destacado"],
  ["size.body", 14, "Cuerpo"],
  ["size.sm", 13, "Texto secundario"],
  ["size.eyebrow", 12, "Antetítulos y etiquetas"],
  ["tracking.tight", -0.8, "Títulos grandes"],
  ["tracking.normal", 0, "Espaciado normal"],
  ["tracking.wide", 0.6, "Antetítulos y etiquetas"],
  ["weight.regular", 400, "Cuerpo"],
  ["weight.medium", 500, "Énfasis"],
  ["weight.semibold", 600, "Títulos"],
  ["weight.bold", 700, "Titulares"],
  ["weight.black", 800, "Display"],
  ["leading.body", 1.5, "Cuerpo"],
];

async function setTheme(p: Page, theme: Theme) {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(400);
}

/** Abre los dos paneles laterales si están cerrados (mismos accesos que ui-shots). */
async function openSidePanels(p: Page) {
  await p.eval(`(() => { for (const side of ["left", "right"]) [...document.querySelectorAll('[data-panel-toggle="' + side + '"]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
  await p.wait(300);
}

/** Encuadra la selección (⇧2) con el lienzo enfocado. */
async function fitSelection(p: Page) {
  await p.eval(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "@", code: "Digit2", windowsVirtualKeyCode: 50, modifiers: 8 });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "@", code: "Digit2", windowsVirtualKeyCode: 50, modifiers: 8 });
  await p.wait(500);
}

/**
 * Pen ha4WG · «Flujo · Editor», Estados 6 (frame seleccionado) y 9 (variables) en claro y oscuro.
 * Comparar con los frames ySB1p/EbS8N y M4d4e/tnUNB (`--width 1440 --height 900`).
 */
export function statesEditorFlowInspector({ rpc, shotAs }: S8Ctx): Record<string, S8State> {
  const frameState = (theme: Theme): S8State => ({
    about: `Pen ha4WG · Estado 6 (${theme === "light" ? "claro" : "oscuro"}): frame «div» seleccionado dentro de la cabecera; inspector de Diseño con Frame, Tema, Posición y tamaño y Auto layout`,
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      const { id } = await rpc<{ id: string }>("createDocument", { name: "Nuevo sistema de diseño", template: "blank" });
      await rpc("batch", { docId: id, ops: [{ op: "insert", node: FRAME_TREE }] });
      await rpc("setVariables", { docId: id, variables: {}, themes: MODE_AXIS });
      await p.wait(1500);
      await openSidePanels(p);
      await p.tab("Diseño");
      await p.tab("Capas");
      if (!(await p.click('[data-layer-id="flow-root"]'))) throw new Error("editor-flow-frame: no apareció el frame en Capas");
      await p.wait(200);
      await fitSelection(p);
      await p.click('[data-layer-id="flow-header"] [aria-label^="Desplegar"]');
      await p.wait(200);
      if (!(await p.click(`[data-layer-id="${SELECTED}"]`))) throw new Error("editor-flow-frame: no encontré la capa «div» de la cabecera");
      await p.wait(300);
      await p.tab("Diseño");
      await setTheme(p, theme);
    },
  });

  const variablesState = (theme: Theme): S8State => ({
    about: `Pen ha4WG · Estado 9 (${theme === "light" ? "claro" : "oscuro"}): pestaña Variables con la colección «jav.text», grupos plegables, escala y valor en px`,
    run: async (p) => {
      await p.key("Escape", "Escape", 27);
      const { id } = await rpc<{ id: string }>("createDocument", { name: "Nuevo sistema de diseño", template: "blank" });
      await rpc("batch", { docId: id, ops: [{ op: "insert", node: FRAME_TREE }] });
      // La plantilla ya trae su «jav.text» (otros pesos e interlineados): se quita y se escribe la del diseño, en su orden.
      const { variables: seeded } = await rpc<{ variables: Record<string, unknown> }>("getVariables", { docId: id });
      const drop = Object.fromEntries(Object.keys(seeded).filter((k) => k.startsWith("jav.text.")).map((k) => [k, null]));
      await rpc("setVariables", { docId: id, variables: drop });
      const variables = Object.fromEntries(TEXT_VARS.map(([name, value, description]) => [`jav.text.${name}`, { type: "number", value, description }]));
      await rpc("setVariables", { docId: id, variables });
      await p.wait(1500);
      await openSidePanels(p);
      await p.tab("Capas");
      await p.click('[data-layer-id="flow-root"]');
      await p.wait(200);
      await fitSelection(p);
      await p.tab("Variables");
      await p.wait(300);
      // La plantilla trae sus propias variables (radius, space…): se elige la colección «jav.text», como el diseño.
      await p.click(".jav-vars-collection");
      await p.wait(200);
      await p.eval(`[...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.startsWith("jav.text"))?.click()`);
      await p.wait(200);
      // Pesos e interlineado plegados, como el diseño (muestran su resumen «5 · 400–800» y «1»).
      await p.eval(`[...document.querySelectorAll(".jav-var-group-head")].filter((b) => /text\\.(weight|leading)/.test(b.textContent)).forEach((b) => b.click())`);
      await p.wait(150);
      // Fila «size.h1» activa (foco en su valor), como en el diseño.
      await p.eval(`document.querySelector('[data-variable-row="jav.text.size.h1"] [data-variable-value]')?.focus()`);
      await setTheme(p, theme);
      // El runner quita el foco antes de su captura (KEEP_FOCUS no es de este módulo): la fila activa se captura aparte.
      await p.wait(250);
      await shotAs(p, `editor-flow-variables-${theme}-focus`);
    },
  });

  return {
    "editor-flow-frame-light": frameState("light"),
    "editor-flow-frame-dark": frameState("dark"),
    "editor-flow-variables-light": variablesState("light"),
    "editor-flow-variables-dark": variablesState("dark"),
  };
}
