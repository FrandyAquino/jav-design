import { clickHeaderAction } from "./headerActions.ts";
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

/** Fixtures independientes: estos estados funcionan también con --blank-docs. */
const ROOT = "ui-refactor-frame";
const TEXT = "ui-refactor-text";
const KEYS = ["jav.editorPrefs", "jav.leftTab", "jav.panels.open", "jav.panels.left", "jav.panels.right", "jav.panel.layers", "jav.panel.right", "jav.lastShape"];
const RAIL = '[role="group"][aria-label="Herramientas"]';
const TOOL_LIST = `${RAIL} [data-jav-tool-list]`;
const PANELS = `${RAIL} button[aria-controls="editor-panel-left editor-panel-right"]`;
const SHAPES = '[aria-label="Formas"]';
const ASSETS = '[data-jav-assets-trigger]';
const MENU = '.jav-popover[role="menu"]';

async function until(p: Page, expression: string, label: string) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    if (await p.eval<boolean>(`!!(${expression})`)) return;
    await p.wait(80);
  }
  throw new Error(`No apareció ${label}`);
}

async function focus(p: Page, selector: string) {
  await p.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
}

/** La activación nativa de un botón requiere el carácter de Enter, no solo keydown para React. */
async function activateFocusedButton(p: Page) {
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await p.wait(150);
}

async function visibleClick(p: Page, selector: string) {
  await p.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
  await p.wait(80);
  const point = await p.eval<{ x: number; y: number; hit: boolean } | null>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
  if (!point?.hit) throw new Error(`El control no recibe puntero: ${selector}`);
  await p.move(point.x, point.y);
  await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await p.wait(120);
}

/** Pen ha4WG: «Modo pizarra» vive en Más acciones › Vista y edición (el carril Vista lleva Reglas). */
const WB_CATEGORY = 'button[aria-label="Vista y edición"]';
const WB_ACTION = '[data-jav-menu-action="whiteboard"]';
async function enterWhiteboardByPointer(p: Page) {
  await visibleClick(p, "[data-jav-more-trigger]");
  await visibleClick(p, WB_CATEGORY);
  await visibleClick(p, WB_ACTION);
}
async function enterWhiteboardByKeyboard(p: Page) {
  for (const selector of ["[data-jav-more-trigger]", WB_CATEGORY, WB_ACTION]) {
    await focus(p, selector);
    await activateFocusedButton(p);
  }
}

async function chooseToolbarTool(p: Page, group: string, item: string) {
  await visibleClick(p, `${RAIL} button[aria-label=${JSON.stringify(group)}]`);
  await until(p, `document.querySelector('.jav-popover[role="menu"] [role^="menuitem"][aria-label=${JSON.stringify(item)}]')`, item);
  await visibleClick(p, `${MENU} [role^="menuitem"][aria-label=${JSON.stringify(item)}]`);
}

export function statesUiRefactor(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs, notes } = ctx;
  let original: string | null = null;
  let preferences: Record<string, string | null> | null = null;
  let docId = "";

  async function setup(p: Page) {
    original = (await rpc<{ active: string }>("listDocuments", {})).active;
    preferences = await p.eval<Record<string, string | null>>(`Object.fromEntries(${JSON.stringify(KEYS)}.map(k=>[k,localStorage.getItem(k)]))`);
    await p.eval(`(()=>{for(const k of ${JSON.stringify(KEYS)})localStorage.removeItem(k);localStorage.setItem('jav.panels.open','1')})()`);
    await p.send("Emulation.setEmulatedMedia", { features: [] });
    await p.viewport(1512, 896);
    docId = (await rpc<{ id: string }>("createDocument", { name: "QA · Sistema de interfaz", template: "blank" })).id;
    await rpc("batch", { docId, ops: [{ op: "insert", node: {
      id: ROOT, type: "frame", name: "Superficie de prueba", x: 80, y: 80, width: 520, height: 300, fill: "#f7f7f7", children: [
        { id: TEXT, type: "text", name: "Tipografía del documento", x: 32, y: 32, width: 420, height: 36, text: "Diseña con precisión", fontFamily: "Inter", fontSize: 24, color: "#202124" },
        { id: "ui-refactor-rect", type: "rect", name: "Muestra", x: 32, y: 100, width: 220, height: 140, fill: "#dce5f2", radius: 4 },
      ],
    } }] });
    await p.reload();
    await until(p, `document.querySelector('[data-layer-id="${ROOT}"]')`, "el fixture independiente");
    await p.tab("Capas");
    await p.tab("Diseño");
    await p.click(`[data-layer-id="${ROOT}"]`);
    await p.keyMod("@", "Digit2", 50, 8);
    await p.eval("document.fonts.ready.then(()=>true)");
    await p.wait(250);
    await p.eval(ctx.watchOps);
  }

  async function cleanup(p: Page) {
    await p.send("Emulation.setEmulatedMedia", { features: [] });
    for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
    if (preferences) await p.eval(`(()=>{for(const [k,v] of Object.entries(${JSON.stringify(preferences)})){if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}})()`);
    preferences = null;
    if (original) await rpc("openDocument", { id: original });
    original = null;
    await p.viewport();
    await p.reload();
  }

  const state = (about: string, run: (p: Page, name: string) => Promise<void>, name: string): S8State => ({
    about, timeout: 90000,
    run: async p => {
      try { await setup(p); await run(p, name); }
      catch (error) { await cleanup(p).catch(() => undefined); throw error; }
    },
    after: cleanup,
  });
  const documentState = () => rpc("getNodes", { docId, ids: [ROOT], depth: 4 });
  const withinViewport = (p: Page, selector: string) => p.eval<boolean>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1})()`);
  const focusedSelected = (p: Page, id: string) => p.eval<boolean>(`document.activeElement?.id===${JSON.stringify(id)}&&document.activeElement.getAttribute('aria-selected')==='true'`);

  async function settings(p: Page) {
    await clickHeaderAction(p, "Ajustes", "Ajustes generales");
    await until(p, "document.querySelector('[data-jav-general-settings]')", "Ajustes generales");
  }
  async function chooseSetting(p: Page, group: string, index: number) {
    await p.eval(`document.querySelectorAll('[data-jav-setting="${group}"] [role="radio"]')[${index}].click()`);
    await p.wait(80);
  }

  return {
    "ui-focus-chrome": state("El foco del lienzo no dibuja un marco y los controles usan el tono neutro en ambos temas", async (p, name) => {
      const canvas = '[aria-label="Canvas de diseño"]';
      for (const theme of ["dark", "light"]) {
        await p.eval(`document.body.dataset.javTheme = document.documentElement.dataset.theme = '${theme}'`);
        const muted = await p.eval<string>(`(() => {
          const probe = document.createElement('span');
          probe.style.color = 'var(--shell-muted)';
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        })()`);
        await p.key("Tab", "Tab", 9);
        await focus(p, canvas);
        await p.wait(150);
        const view = await p.eval<{ focused: boolean; outline: string; shadow: string }>(`(() => {
          const el = document.querySelector('${canvas}'), css = getComputedStyle(el);
          return { focused: el === document.activeElement && el.matches(':focus-visible'), outline: css.outlineStyle, shadow: css.boxShadow };
        })()`);
        expect(name, view.focused && view.outline === "none" && view.shadow === "none", `${theme}: foco en el lienzo sin contorno ni sombra, ${JSON.stringify(view)}`);
        await shotAs(p, `${name}-canvas-${theme}`);
        for (const [selector, property] of [[PANELS, "outlineColor"], ['input[aria-label="Buscar capas"]', "borderTopColor"]] as const) {
          await focus(p, selector);
          await p.wait(250);
          const neutral = await p.eval<boolean>(`(() => {
            const el = document.querySelector('${selector}'), css = getComputedStyle(el);
            return el.matches(':focus-visible') && css.${property} === '${muted}';
          })()`);
          expect(name, neutral, `${theme}: señal de teclado neutra en ${selector}`);
        }
        await shotAs(p, `${name}-input-${theme}`);
        await p.tab("Agente");
        await until(p, "document.querySelector('.jav-composer-input')", "el compositor");
        const surface = "getComputedStyle(document.querySelector('.jav-composer-surface'))";
        await focus(p, canvas);
        await p.wait(200);
        const resting = await p.eval<string>(`${surface}.boxShadow`);
        await focus(p, ".jav-composer-input");
        await p.wait(200);
        expect(name, await p.eval<boolean>(`document.activeElement.matches('.jav-composer-input') && ${surface}.boxShadow === ${JSON.stringify(resting)} && ${surface}.outlineStyle === 'none'`), `${theme}: el chat no añade contornos ni sombras al enfocar`);
        await shotAs(p, `${name}-chat-${theme}`);
        await p.tab("Diseño");
      }
    }, "ui-focus-chrome"),
    "ui-panel-controls": state("Botón conjunto en Herramientas, cierre individual, foco, persistencia y atajo global", async (p, name) => {
      const before = JSON.stringify(await documentState());
      const shown = (side: string) => p.eval<boolean>(`!document.getElementById('editor-panel-${side}').hidden`);
      const clickPanel = async (side: string, open: boolean) => {
        await visibleClick(p, `${open ? "main" : `#editor-panel-${side}`} button[aria-label="${open ? "Mostrar" : "Ocultar"} panel ${side === "left" ? "izquierdo" : "derecho"}"]`);
        expect(name, await shown(side) === open, `${side}: visibilidad ${open}`);
        expect(name, await p.eval<boolean>(`document.activeElement?.dataset.panelToggle === '${side}' && document.activeElement.getClientRects().length > 0`), `${side}: foco vuelve al acceso visible`);
      };
      const checkAlignment = async (compact: boolean) => {
        const aligned = await p.eval<boolean>(`(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const tools = document.querySelector('[data-jav-tool-list]');
          const panel = rect('main [data-panel-toggle="left"]'), rail = rect('.jav-tool-rail');
          const view = rect('main [role="group"][aria-label="Vista"]'), zoom = rect('main [role="group"][aria-label="Zoom"]');
          const center = r => r.left + r.width / 2;
          return [panel, view].every(r => Math.abs(center(r) - center(rail)) < 0.5)
            && panel.bottom < rail.top && rail.bottom < view.top && tools.scrollHeight <= tools.clientHeight + 1
            && (${compact} ? zoom.left > view.right : zoom.left === rail.left && zoom.top > view.bottom);
        })()`);
        expect(name, aligned, "reapertura, herramientas y vista en el mismo eje sin solapar el zoom");
      };
      await shotAs(p, `${name}-headers`);
      const toggleBoth = async (action: "Ocultar" | "Mostrar") => {
        const selector = `${PANELS}[aria-label="${action} paneles"]`;
        expect(name, await p.hover(selector), `${action} paneles está en Herramientas`);
        await until(p, `document.querySelector('[role="tooltip"] span')?.textContent === '${action} ambos paneles' && document.querySelector('[role="tooltip"] kbd')?.textContent.endsWith('\\\\')`, "la ayuda del botón y su atajo");
        await shotAs(p, `${name}-${action.toLowerCase()}`);
        await visibleClick(p, selector);
      };
      await toggleBoth("Ocultar");
      expect(name, !(await shown("left")) && !(await shown("right")), "el botón de Herramientas oculta ambos paneles");
      await toggleBoth("Mostrar");
      expect(name, await shown("left") && await shown("right"), "el mismo botón vuelve a abrir ambos paneles");
      await clickPanel("right", false);
      expect(name, await shown("left"), "cerrar inspector conserva Capas");
      await p.reload();
      expect(name, !(await shown("right")) && await shown("left"), "recargar conserva cierre individual");
      await shotAs(p, `${name}-right-hidden`);
      await clickPanel("left", false);
      await checkAlignment(false);
      await shotAs(p, `${name}-both-hidden`);
      await visibleClick(p, "[data-jav-rulers-toggle]");
      await checkAlignment(false);
      await visibleClick(p, "[data-jav-rulers-toggle]");
      await clickPanel("right", true);
      expect(name, !(await shown("left")), "reabrir inspector no abre Capas");
      await p.tab("Variables");
      expect(name, !(await shown("left")), "cambiar pestaña no abre Capas");
      await clickPanel("left", true);
      await p.tab("Diseño");
      await p.eval("document.activeElement?.blur()");
      await p.keyMod("\\", "Backslash", 220, 4);
      expect(name, !(await shown("left")) && !(await shown("right")), "atajo oculta ambos");
      await p.keyMod("\\", "Backslash", 220, 4);
      expect(name, await shown("left") && await shown("right"), "atajo restaura ambos");
      await p.viewport(960, 600);
      await p.eval("localStorage.setItem('jav.panel.right','320');localStorage.setItem('jav.panel.layers','200')");
      await p.reload();
      await shotAs(p, `${name}-compact-dark`);
      await clickPanel("left", false);
      await checkAlignment(true);
      await shotAs(p, `${name}-compact-left-hidden`);
      await focus(p, PANELS);
      await activateFocusedButton(p);
      expect(name, !(await shown("left")) && !(await shown("right")), "Enter oculta el único panel abierto");
      await activateFocusedButton(p);
      expect(name, await shown("left") && await shown("right"), "el botón mantiene el foco y Enter restaura ambos");
      await clickPanel("left", false);
      await visibleClick(p, "[data-jav-rulers-toggle]");
      await checkAlignment(true);
      await visibleClick(p, "[data-jav-rulers-toggle]");
      await clickPanel("left", true);
      await clickPanel("right", false);
      // Reabrir por teclado desde el acceso que recibió el foco al cerrar.
      await activateFocusedButton(p);
      expect(name, await shown("right"), "Enter reabre el inspector");
      await p.eval("document.body.dataset.javTheme='light';document.documentElement.dataset.theme='light'");
      await shotAs(p, `${name}-compact-light`);
      await clickPanel("left", false);
      await enterWhiteboardByPointer(p);
      expect(name, !(await shown("left")) && !(await shown("right")), "pizarra suspende la vista");
      await clickPanel("right", true);
      await visibleClick(p, "[data-jav-whiteboard-toggle]");
      expect(name, !(await shown("left")) && await shown("right"), "salir de pizarra conserva la vista independiente");
      await clickPanel("left", true);
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "paneles no mutan el documento");
    }, "ui-panel-controls"),
    "ui-refactor-shell": state("Shell 1512×896 y 960×600; pestañas por flechas/Home/End y paneles semánticos", async (p, name) => {
      const before = JSON.stringify(await documentState());
      await shotAs(p, `${name}-wide`);
      for (const [prefix, first, last, second] of [["left", "layers", "slides", "libraries"], ["inspector", "design", "dev", "variables"]]) {
        await focus(p, `#${prefix}-tab-${first}`);
        await p.key("ArrowRight", "ArrowRight", 39);
        expect(name, await focusedSelected(p, `${prefix}-tab-${second}`), `${prefix}: flecha activa la pestaña y mueve foco`);
        await p.key("End", "End", 35);
        expect(name, await focusedSelected(p, `${prefix}-tab-${last}`), `${prefix}: End llega a la última pestaña`);
        await p.key("Home", "Home", 36);
        expect(name, await focusedSelected(p, `${prefix}-tab-${first}`), `${prefix}: Home vuelve a la primera`);
        expect(name, await p.eval<boolean>(`(()=>{const tab=document.activeElement;const panel=document.getElementById(tab.getAttribute('aria-controls'));return panel?.getAttribute('role')==='tabpanel'&&!panel.hidden&&panel.getAttribute('aria-labelledby')===tab.id})()`), `${prefix}: tabpanel visible y asociado`);
      }
      await p.viewport(960, 600);
      await p.wait(150);
      for (const selector of ["header", '[aria-label="Panel derecho"]', '[aria-label="Capas, librerías y diapositivas"]', RAIL]) expect(name, await withinViewport(p, selector), `${selector} cabe a 960×600`);
      expect(name, await p.eval<boolean>("document.documentElement.scrollWidth<=innerWidth"), "el shell no crea scroll horizontal");
      const topbarClear = () => p.eval<boolean>(`(()=>{const buttons=[...document.querySelectorAll('.jav-topbar button')].filter(e=>e.getClientRects().length);return buttons.every((e,i)=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&buttons.slice(i+1).every(b=>{const s=b.getBoundingClientRect();return Math.min(r.right,s.right)-Math.max(r.left,s.left)<=0.5||Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)<=0.5})})})()`);
      expect(name, await topbarClear(), "todos los botones superiores tienen áreas separadas a 960 px");
      expect(name, await p.eval<number>(`[...document.querySelectorAll('.jav-topbar button')].filter(e=>e.getClientRects().length&&!e.closest('[inert]')).length`) <= 6, "la cabecera expone como máximo seis accesos");
      await p.eval("document.documentElement.dataset.javDesktop='mac'");
      expect(name, await topbarClear(), "la reserva de controles nativos macOS no solapa acciones a 960 px");
      await shotAs(p, `${name}-mac-reserved`);
      await p.eval("delete document.documentElement.dataset.javDesktop");
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "pestañas y viewport no escriben diseño");
      await shotAs(p, `${name}-compact`);
    }, "ui-refactor-shell"),

    "ui-refactor-menus": state("Control fijo de paneles, menús completos, desplazamiento y Escape con foco restaurado", async (p, name) => {
      const before = JSON.stringify(await documentState());
      await p.viewport(960, 600);
      for (const [trigger, suffix, count] of [[SHAPES, "shapes", 6], [ASSETS, "assets", 4]] as const) {
        await visibleClick(p, trigger);
        await until(p, `document.querySelector(${JSON.stringify(MENU)})`, "el menú lateral");
        expect(name, await withinViewport(p, MENU), `${suffix}: menú completo dentro del viewport`);
        expect(name, await p.eval<number>(`document.querySelector(${JSON.stringify(MENU)}).querySelectorAll('[role^="menuitem"]').length`) === count, `${suffix}: todas las opciones accesibles`);
        expect(name, await p.eval<boolean>(`(()=>{const m=document.querySelector(${JSON.stringify(MENU)}),r=m.getBoundingClientRect();return !!document.elementFromPoint(r.left+r.width/2,r.top+12)?.closest('.jav-popover')})()`), `${suffix}: hit test real fuera del clipping del rail`);
        await shotAs(p, `${name}-${suffix}`);
        await p.key("Escape", "Escape", 27);
        expect(name, await p.eval<boolean>(`!document.querySelector(${JSON.stringify(MENU)})&&document.activeElement===document.querySelector(${JSON.stringify(trigger)})`), `${suffix}: Escape cierra y restaura foco`);
      }
      const groups: [string, string[]][] = [
        ["Selección", ["Seleccionar", "Escala", "Interactuar"]],
        ["Dibujar", ["Pluma", "Lápiz", "Pincel"]],
        ["Insertar contenido", ["Nota", "Insertar tabla", "Insertar gráfico"]],
        ["Navegación", ["Mano", "Zoom"]],
        ["Agentes", ["Abrir chat con agentes", "Seguir al agente"]],
      ];
      expect(name, await p.eval<number>(`document.querySelector(${JSON.stringify(TOOL_LIST)}).querySelectorAll('button').length`) === 10, "la lista conserva las diez herramientas");
      for (const [group, labels] of groups) {
        const trigger = `${RAIL} button[aria-label=${JSON.stringify(group)}]`;
        await visibleClick(p, trigger);
        await until(p, `document.querySelector(${JSON.stringify(MENU)})`, group);
        expect(name, await withinViewport(p, MENU), `${group}: menú dentro del viewport`);
        expect(name, await p.eval<boolean>(`(()=>{const menu=document.querySelector(${JSON.stringify(MENU)});return ${JSON.stringify(labels)}.every(label=>[...menu.querySelectorAll('[role^="menuitem"]')].some(item=>item.getAttribute('aria-label')===label))})()`), `${group}: conserva todas sus acciones`);
        await p.key("Escape", "Escape", 27);
        expect(name, await p.eval<boolean>(`!document.querySelector(${JSON.stringify(MENU)})&&document.activeElement===document.querySelector(${JSON.stringify(trigger)})`), `${group}: Escape devuelve foco sin activar una opción`);
      }
      await chooseToolbarTool(p, "Dibujar", "Lápiz");
      await visibleClick(p, SHAPES);
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>(`document.querySelector('button[aria-label="Dibujar"]').getAttribute('aria-description')==='Herramienta activa: Lápiz'&&!!document.querySelector('[aria-label="Dibujar con lápiz"]')`), "abrir/cerrar un grupo conserva el dibujo activo");
      await chooseToolbarTool(p, "Selección", "Seleccionar");
      await until(p, "!document.querySelector('.jav-popover')", "la salida del menú de Selección");
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector('${RAIL} button[aria-label="Selección"]')`), "elegir Seleccionar con puntero devuelve foco al grupo después de salir");
      await p.key("Tab", "Tab", 9);
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector('${RAIL} button[aria-label="Frame"]')`), "Tab tras elegir con puntero avanza a Frame, no reinicia el recorrido en Inicio");
      await focus(p, SHAPES);
      await activateFocusedButton(p);
      expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute('role')==='menuitemradio'`), "el teclado entra en una opción de Formas");
      await p.key("End", "End", 35);
      expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute('aria-label')==='Estrella'`), "End recorre las formas agrupadas");
      await p.key("Escape", "Escape", 27);
      const railBefore = await p.eval<{ height: number; content: number }>(`(()=>{const e=document.querySelector(${JSON.stringify(TOOL_LIST)});return {height:e.clientHeight,content:e.scrollHeight}})()`);
      expect(name, railBefore.height <= 400 && railBefore.content <= railBefore.height + 1, "el rail compacto cabe sin scroll a 600 px de alto");
      await p.viewport(960, 400);
      const checkFocus = async (from: string, label: string) => {
        await focus(p, from);
        await p.key("Tab", "Tab", 9);
        await p.wait(100);
        expect(name, await p.eval<boolean>(`(() => {
          const list = document.querySelector('[data-jav-tool-list]').getBoundingClientRect();
          const button = document.activeElement, rect = button.getBoundingClientRect(), css = getComputedStyle(button);
          const outline = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
          return button.getAttribute('aria-label') === ${JSON.stringify(label)} && outline > 0 &&
            Math.min(rect.top - list.top, list.bottom - rect.bottom, rect.left - list.left, list.right - rect.right) >= outline;
        })()`), `${label}: el contorno de foco cabe en la lista desplazable`);
      };
      await checkFocus(PANELS, "Selección");
      await shotAs(p, `${name}-first-focus`);
      const lastTool = `${RAIL} button[aria-label="Agentes"]`;
      await p.eval(`document.querySelector(${JSON.stringify(lastTool)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
      await p.wait(80);
      const railAfter = await p.eval<{ height: number; content: number; scroll: number; hit: boolean }>(`(()=>{const e=document.querySelector(${JSON.stringify(TOOL_LIST)}),b=e.querySelector('button[aria-label="Agentes"]'),r=b.getBoundingClientRect();return {height:e.clientHeight,content:e.scrollHeight,scroll:e.scrollTop,hit:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}})()`);
      notes[name] = JSON.stringify({ railBefore, railAfter });
      expect(name, railAfter.content > railAfter.height && railAfter.scroll > 0 && railAfter.hit, "a altura extrema el fallback permite alcanzar el último grupo");
      expect(name, await p.eval<boolean>(`(() => {
        const button = document.querySelector(${JSON.stringify(PANELS)});
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      })()`), "los paneles siguen accesibles al desplazar las herramientas");
      await shotAs(p, `${name}-scrolled`);
      await checkFocus(lastTool, "Navegador web");
      await shotAs(p, `${name}-last-focus`);
      await p.viewport(960, 600);
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "menús y herramientas no escriben el documento");
    }, "ui-refactor-menus"),

    "ui-refactor-themes": state("Google Sans Flex local cargada; ambos temas preservan fuente y estilos del documento", async (p, name) => {
      const before = JSON.stringify(await documentState());
      const textStyle = () => p.eval<string>(`(()=>{const e=document.querySelector('[data-jav-id="${TEXT}"]'),s=getComputedStyle(e);return JSON.stringify([s.fontFamily,s.fontSize,s.fontWeight,s.color,s.backgroundColor,s.lineHeight])})()`);
      const baseline = await textStyle();
      // El shell usa Inter Tight. La fuente del body puede seguir sin solicitarse con todos los menús cerrados.
      await p.eval(`document.fonts.load('14px "Google Sans Flex"').then(faces => faces.length)`);
      const font = await p.eval<{ body: string; loaded: boolean; document: string }>(`(()=>({body:getComputedStyle(document.body).fontFamily,loaded:[...document.fonts].some(f=>f.family.replaceAll('"','')==='Google Sans Flex'&&f.status==='loaded'),document:getComputedStyle(document.querySelector('[data-jav-id="${TEXT}"]')).fontFamily}))()`);
      expect(name, font.body.includes("Google Sans Flex") && font.loaded, "la fuente del shell está cargada, no solo declarada");
      expect(name, font.document.includes("Inter") && !font.document.includes("Google Sans Flex"), "la fuente explícita del documento sigue siendo Inter");
      notes[name] = JSON.stringify(font);
      await settings(p);
      await chooseSetting(p, "theme", 1);
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>("document.body.dataset.javTheme==='light'"), "Claro se aplica desde Ajustes");
      expect(name, await textStyle() === baseline, "Claro no cambia estilos calculados del texto de diseño");
      await shotAs(p, `${name}-light`);
      await settings(p);
      await chooseSetting(p, "theme", 0);
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>("document.body.dataset.javTheme==='dark'"), "Oscuro se aplica desde Ajustes");
      expect(name, await textStyle() === baseline && JSON.stringify(await documentState()) === before, "temas no cambian estilo ni datos del documento");
      expect(name, (await ctx.takeOps(p)).length === 0, "las preferencias no envían ops");
      await shotAs(p, `${name}-dark`);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      await visibleClick(p, SHAPES);
      expect(name, await p.eval<boolean>(`(()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');return [...document.querySelectorAll('.jav-glass-surface,.jav-popover[data-state="open"]')].every(el=>{const css=getComputedStyle(el);ctx.clearRect(0,0,1,1);ctx.fillStyle=css.backgroundColor;ctx.fillRect(0,0,1,1);return css.backdropFilter==='none'&&ctx.getImageData(0,0,1,1).data[3]===255})})()`), "reducir transparencia elimina blur y deja superficies opacas");
      await shotAs(p, `${name}-reduced-transparency`);
      await p.key("Escape", "Escape", 27);
      await p.send("Emulation.setEmulatedMedia", { features: [] });
    }, "ui-refactor-themes"),

    "ui-refactor-motion": state("Reduced motion por SO y preferencia; apertura/cierre repetido sin overlays residuales", async (p, name) => {
      const before = JSON.stringify(await documentState());
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await until(p, "document.body.dataset.javMotion==='reduce'", "reduced motion del sistema");
      for (let i = 0; i < 3; i++) {
        await visibleClick(p, SHAPES);
        await until(p, `document.querySelector(${JSON.stringify(MENU)})`, "Formas");
        expect(name, await p.eval<boolean>(`(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(MENU)}));return s.animationName==='none'||s.animationDuration.split(',').every(v=>parseFloat(v)<=0.00001)})()`), "menú sin animación espacial con reduced motion");
        await p.key("Escape", "Escape", 27);
      }
      expect(name, await p.eval<number>(`document.querySelectorAll(${JSON.stringify(MENU)}).length`) === 0, "cierre repetido no deja menús residuales");
      await settings(p);
      await chooseSetting(p, "motion", 1);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
      await p.wait(80);
      expect(name, await p.eval<boolean>("document.body.dataset.javMotion==='reduce'"), "la preferencia explícita conserva reduced motion sin apoyo del SO");
      await shotAs(p, `${name}-settings`);
      await p.key("Escape", "Escape", 27);
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "movimiento y menús no modifican diseño");
    }, "ui-refactor-motion"),

    "ui-refactor-home": state("Inicio: búsqueda, vacío, apertura real, foco y aislamiento de atajos/portapapeles", async (p, name) => {
      const destinationName = "QA · Inicio destino";
      const destination = (await rpc<{ id: string }>("createDocument", { name: destinationName, template: "blank" })).id;
      await rpc("batch", { docId: destination, ops: [{ op: "insert", node: { id: "ui-home-destination", type: "frame", name: "Destino abierto desde Inicio", width: 320, height: 220, fill: "#e3e9f1" } }] });
      await rpc("openDocument", { id: docId });
      await until(p, `document.querySelector('[data-layer-id="${ROOT}"]')`, "el documento inicial");
      await p.click(`[data-layer-id="${ROOT}"]`);
      await p.eval(ctx.watchOps);
      const before = JSON.stringify(await documentState());
      const home = "[data-jav-home]";
      const search = `${home} [aria-label="Buscar documentos"]`;
      const openHome = async () => {
        await visibleClick(p, "[data-jav-home-trigger]");
        await until(p, `document.querySelector(${JSON.stringify(home)})`, "Inicio");
      };
      const query = async (text: string) => {
        await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(search)});e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await p.wait(80);
      };
      await openHome();
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector(${JSON.stringify(search)})`), "Inicio pone foco en buscar documentos");
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-home-trigger]').closest('[inert]')`), "el editor detrás de Inicio es inerte");
      await shotAs(p, `${name}-documents`);
      await query("__ningun_documento_ui_refactor__");
      await until(p, "!!document.querySelector('[data-search-empty]')", "sin coincidencias");
      expect(name, await p.eval<boolean>(`document.querySelectorAll('[data-result=hit]').length===0&&document.querySelector('[data-jav-home]').textContent.includes('Sin coincidencias')`), "búsqueda sin coincidencias presenta vacío honesto");
      await shotAs(p, `${name}-empty`);
      await query(destinationName);
      expect(name, await p.eval<number>(`document.querySelectorAll('[data-jav-home] [data-result=hit] [data-home-document]').length`) === 1, "búsqueda filtra al documento de destino");
      await visibleClick(p, '[aria-label="Limpiar búsqueda"]');
      const newButton = `${home} [data-jav-new-document]`;
      await visibleClick(p, newButton);
      await until(p, `document.querySelector('[data-jav-home] .jav-popover[role="dialog"] input')`, "Nuevo documento dentro de Inicio");
      await shotAs(p, `${name}-new-document`);
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-home]')&&!document.querySelector('[data-jav-home] .jav-popover[role="dialog"]')&&document.activeElement===document.querySelector(${JSON.stringify(newButton)})`), "Escape cierra Nuevo, conserva Inicio y devuelve foco al disparador");
      await p.key("r", "KeyR", 82);
      await p.keyMod("d", "KeyD", 68, 4);
      await p.key("Delete", "Delete", 46);
      const clipboard = await p.eval<{ copy: string; cut: string }>(`(()=>{const target=document.querySelector(${JSON.stringify(newButton)});const values={};for(const kind of ['copy','cut']){const data=new DataTransfer();target.dispatchEvent(new ClipboardEvent(kind,{bubbles:true,cancelable:true,clipboardData:data}));values[kind]=data.getData('text/plain')}const paste=new DataTransfer();paste.setData('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');target.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:paste}));return values})()`);
      await p.wait(250);
      expect(name, clipboard.copy === "" && clipboard.cut === "", "copiar/cortar en Inicio no extraen la selección oculta");
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "atajos, cortar y pegar sintéticos no escriben el canvas detrás de Inicio");
      expect(name, await p.eval<boolean>(`document.querySelector('button[aria-label="Selección"]').getAttribute('aria-description')==='Herramienta activa: Seleccionar'`), "atajo R en Inicio no cambia herramienta del editor");
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-home]')&&document.activeElement===document.querySelector('[data-jav-home-trigger]')`), "Escape de Inicio restaura foco al editor");
      await chooseToolbarTool(p, "Dibujar", "Lápiz");
      await until(p, "document.querySelector('[aria-label=\"Dibujar con lápiz\"]')", "el modo Lápiz activo");
      await openHome();
      await focus(p, '[data-jav-home] header button');
      await p.key("Escape", "Escape", 27);
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-home]')&&!!document.querySelector('[aria-label="Dibujar con lápiz"]')&&document.querySelector('button[aria-label="Dibujar"]').getAttribute('aria-description')==='Herramienta activa: Lápiz'`), "Escape desde Volver cierra Inicio sin cancelar el modo Lápiz detrás");
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector('[data-jav-home-trigger]')`), "cerrar Inicio sobre Lápiz devuelve foco al disparador");
      for (const tool of ["Lápiz", "Pincel", "Pluma"]) {
        await chooseToolbarTool(p, "Dibujar", tool);
        await visibleClick(p, '[aria-label^="Documento: "]');
        await until(p, "document.querySelector('.jav-popover[data-state=\"open\"]')", "Documentos sobre una herramienta de dibujo");
        await p.key("Escape", "Escape", 27);
        expect(name, await p.eval<boolean>(`!document.querySelector('.jav-popover[data-state="open"]')&&document.querySelector('button[aria-label="Dibujar"]').getAttribute('aria-description')===${JSON.stringify('Herramienta activa: ' + tool)}`), `Escape cierra Documentos y conserva ${tool}`);
      }
      await chooseToolbarTool(p, "Dibujar", "Lápiz");
      await enterWhiteboardByKeyboard(p);
      await until(p, "document.querySelector('[aria-label=\"Salir de pizarra\"]')", "Pizarra activada con teclado");
      expect(name, await p.eval<boolean>(`!document.querySelector('[aria-label="Dibujar con lápiz"]')&&document.querySelector('button[aria-label="Dibujar"]').getAttribute('aria-pressed')==='false'`), "activar Pizarra con Enter cancela Lápiz y elimina el overlay de dibujo");
      await shotAs(p, `${name}-whiteboard-keyboard`);
      await focus(p, '[data-jav-whiteboard-toggle]');
      await activateFocusedButton(p);
      await until(p, "!document.querySelector('[data-jav-board]') && document.querySelector('[data-jav-rulers-toggle]')", "la salida de Pizarra");
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "Inicio, Lápiz y Pizarra sin dibujar no escriben el documento");
      await openHome();
      await query(destinationName);
      await visibleClick(p, `${home} [aria-label=${JSON.stringify(`Abrir ${destinationName}`)}]`);
      await until(p, `!document.querySelector('[data-jav-home]')&&document.querySelector('[data-layer-id="ui-home-destination"]')`, "el snapshot del destino abierto");
      expect(name, (await rpc<{ active: string }>("listDocuments", {})).active === destination, "Inicio abre de verdad el documento en el servidor");
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector('[data-jav-home-trigger]')`), "abrir documento restaura foco al disparador Inicio");
      await shotAs(p, `${name}-opened`);
    }, "ui-refactor-home"),

    "ui-refactor-editing": state("Campo numérico confirma una vez y deshace; pan/zoom modifica cámara sin escribir diseño", async (p, name) => {
      const nodeX = async () => (await rpc<{ nodes: { x: number }[] }>("getNodes", { docId, ids: [ROOT] })).nodes[0]!.x;
      const initial = await nodeX();
      await p.eval(`(()=>{const label=[...document.querySelectorAll('#inspector-panel-design label')].find(e=>e.querySelector('span')?.textContent==='X');const input=label.querySelector('input');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(String(initial + 37))});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await p.wait(80);
      expect(name, await nodeX() === initial && (await ctx.takeOps(p)).length === 0, "el borrador no escribe antes de confirmar");
      await p.key("Enter", "Enter", 13);
      await p.wait(250);
      expect(name, await nodeX() === initial + 37 && (await ctx.takeOps(p)).length === 1, "Enter confirma el campo en un solo lote");
      await shotAs(p, `${name}-committed`);
      await p.keyMod("z", "KeyZ", 90, 4);
      await p.wait(250);
      expect(name, await nodeX() === initial, "⌘Z restaura la posición original");
      const before = JSON.stringify(await documentState());
      await ctx.takeOps(p);
      const camera = () => p.eval<string>("document.querySelector('[data-jav-world]').style.transform");
      const start = await camera();
      const point = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();return {x:r.left+r.width*0.7,y:r.top+r.height*0.7}})()`);
      await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 50, deltaY: 80, modifiers: 0 });
      await p.wait(150);
      const panned = await camera();
      expect(name, panned !== start, "rueda desplaza la cámara");
      await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 0, deltaY: -100, modifiers: 4 });
      await p.wait(150);
      expect(name, await camera() !== panned, "⌘rueda cambia zoom");
      expect(name, JSON.stringify(await documentState()) === before && (await ctx.takeOps(p)).length === 0, "pan/zoom no escriben diseño");
      await shotAs(p, `${name}-camera`);
    }, "ui-refactor-editing"),
  };
}
