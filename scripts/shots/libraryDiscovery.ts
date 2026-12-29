import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * U2 · Descubrir y colocar componentes: categorías Arc, búsqueda con sinónimos, destino explícito,
 * recientes y vuelta a la instancia. Claro/oscuro y ancho/estrecho (columna de 200 px).
 */

type Node = Record<string, unknown>;
const PRIMARY = "arc-button";

const FIXTURE: Node[] = [
  {
    id: "u2-confirm",
    type: "frame",
    name: "Confirmation",
    x: -900,
    y: 0,
    width: 360,
    height: 220,
    layout: "vertical",
    gap: 12,
    padding: 24,
    fill: "#ffffff",
    children: [
      { id: "u2-title", type: "text", name: "Título", text: "Reserva confirmada", fontSize: 20 },
      { id: "u2-body", type: "text", name: "Cuerpo", text: "Te enviamos los detalles por correo." },
    ],
  },
  { id: "u2-board", type: "frame", name: "Tablero", x: -500, y: 0, width: 360, height: 240, fill: "#f4f4f5", children: [] },
];

async function setTheme(p: S8Page, theme: "light" | "dark") {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(300);
}

async function tab(p: S8Page, name: string) {
  const ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="tab"]')].find((b) => (b.textContent ?? "").trim().startsWith(${JSON.stringify(name)})); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`u2: no encontré la pestaña «${name}»`);
  await p.wait(300);
}

async function search(p: S8Page, text: string) {
  await p.eval(`(() => { const i = document.querySelector('input[aria-label="Buscar en librerías"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await p.wait(500);
}

async function arcDocument(ctx: S8Ctx, p: S8Page, narrow: boolean) {
  for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
  const { id } = await ctx.rpc<{ id: string }>("createDocument", { name: "shot-u2-librerias", template: "blank" });
  await ctx.rpc("importKit", { kit: "arc", includeDemo: false });
  await ctx.rpc("batch", { docId: id, ops: FIXTURE.map((node) => ({ op: "insert", node })) });
  await p.eval(`(localStorage.removeItem("jav.libraries.recent"), ${narrow ? `localStorage.setItem("jav.panel.layers", "200")` : `localStorage.removeItem("jav.panel.layers")`}, true)`);
  await p.reload();
  await p.wait(1500);
  await p.key("Escape", "Escape", 27);
  await p.eval(`(() => { for (const side of ["left", "right"]) [...document.querySelectorAll('[data-panel-toggle="' + side + '"]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
  await p.wait(300);
  return id;
}

async function selectLayer(p: S8Page, id: string) {
  await tab(p, "Capas");
  // Capas es virtualizada y el kit Arc tiene miles de capas: lo sembrado queda al final.
  if (!(await p.eval<boolean>(`!!document.querySelector('[data-layer-id="${id}"]')`))) {
    await p.eval(`(() => { let el = document.querySelector('[role="tree"][aria-label="Capas"]'); while (el) { if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = el.scrollHeight; el = el.parentElement; } return true; })()`);
    await p.wait(400);
  }
  const ok = await p.eval<boolean>(`(() => { const el = document.querySelector('[data-layer-id="${id}"]'); if (!el) return false; el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
  if (!ok) throw new Error(`u2: no apareció la capa ${id}`);
  await p.wait(250);
}

const destination = (p: S8Page) => p.eval<string>(`document.getElementById("lib-destination")?.textContent ?? ""`);
const mountedThumbs = (p: S8Page) => p.eval<number>(`[...document.querySelectorAll("[data-jav-thumb]")].filter((t) => t.childElementCount > 0).length`);

async function restore(p: S8Page) {
  await p.eval(`(localStorage.removeItem("jav.panel.layers"), localStorage.removeItem("jav.libraries.recent"), true)`);
  await p.reload();
}

export function statesLibraryDiscovery(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    for (const narrow of [false, true]) {
      const suffix = `${theme}${narrow ? "-narrow" : ""}`;
      states[`u2-category-${suffix}`] = {
        about: `U2: categoría Arc «Componentes» por teclado, destino «Confirmation · al final del auto layout», recientes tras una inserción (${suffix})`,
        run: async (p) => {
          await arcDocument(ctx, p, narrow);
          await selectLayer(p, "u2-confirm");
          await tab(p, "Librerías");
          await p.eval(`document.querySelector('[role="radiogroup"][aria-label="Categoría de componentes"] [aria-checked="true"]')?.focus()`);
          await p.key("ArrowRight", "ArrowRight", 39);
          await p.wait(300);
          const checked = await p.eval<string>(`document.querySelector('[role="radiogroup"] [aria-checked="true"]')?.getAttribute("aria-label") ?? ""`);
          ctx.expect(`u2-category-${suffix}`, checked.startsWith("Componentes"), `categoría elegida por teclado: «${checked}»`);
          const dest = await destination(p);
          ctx.expect(`u2-category-${suffix}`, dest.includes("Confirmation") && dest.includes("final del auto layout"), `destino: «${dest}»`);
          const thumbs = await mountedThumbs(p);
          ctx.expect(`u2-category-${suffix}`, thumbs < 60, `miniaturas montadas: ${thumbs} (deben ser solo las cercanas)`);
          const pageBefore = await p.eval<string>(`document.querySelector('[data-jav-world]')?.closest("[data-page-id]")?.getAttribute("data-page-id") ?? location.search`);
          await p.eval(ctx.watchOps);
          await p.eval(`document.querySelector('[role="listbox"][aria-label="Componentes"] [role="option"]')?.click()`);
          await p.wait(700);
          const sent = await ctx.takeOps(p);
          ctx.expect(`u2-category-${suffix}`, sent.length === 1 && sent[0]!.ops.length === 1 && sent[0]!.ops[0]!.op === "insert", `un lote con una inserción (${JSON.stringify(sent.map((s) => s.ops.map((o) => o.op)))})`);
          const pageAfter = await p.eval<string>(`document.querySelector('[data-jav-world]')?.closest("[data-page-id]")?.getAttribute("data-page-id") ?? location.search`);
          ctx.expect(`u2-category-${suffix}`, pageBefore === pageAfter, "la inserción no cambia de página");
          // Volver a «Todas» muestra Recientes.
          await p.eval(`document.querySelector('[role="radiogroup"] [role="radio"]')?.click()`);
          await p.wait(400);
          const recents = await p.eval<number>(`document.querySelectorAll('[role="listbox"][aria-label="Componentes recientes"] [role="option"]').length`);
          ctx.expect(`u2-category-${suffix}`, recents === 1, `recientes: ${recents}`);
          await setTheme(p, theme);
          await p.eval(`document.getElementById("lib-destination")?.scrollIntoView({ block: "start" })`);
          await p.wait(200);
        },
        after: restore,
      };
      states[`u2-search-${suffix}`] = {
        about: `U2: búsqueda «reserva» (booking en inglés) con un frame de layout libre como destino: aviso de posible solape (${suffix})`,
        run: async (p) => {
          await arcDocument(ctx, p, narrow);
          await selectLayer(p, "u2-board");
          await tab(p, "Librerías");
          await search(p, "reserva");
          const names = await p.eval<string[]>(`[...document.querySelectorAll('[role="listbox"][aria-label="Componentes"] [role="option"]')].map((o) => o.getAttribute("aria-label"))`);
          ctx.expect(`u2-search-${suffix}`, names.some((n) => /Booking/.test(n)), `«reserva» encuentra Booking: ${names.join(" | ")}`);
          const dest = await destination(p);
          ctx.expect(`u2-search-${suffix}`, dest.includes("Tablero") && dest.includes("Layout libre"), `destino libre explicado: «${dest}»`);
          await setTheme(p, theme);
        },
        after: restore,
      };
    }
  }
  states["u2-return-instance"] = {
    about: "U2: tras «Ir al componente principal», el aviso «Volver a la instancia» devuelve a la instancia de origen",
    run: async (p) => {
      await arcDocument(ctx, p, false);
      await ctx.rpc("batch", { ops: [{ op: "insert", parent: "u2-confirm", node: { id: "u2-inst", type: "instance", ref: PRIMARY, name: "Botón" } }] });
      await p.wait(600);
      await selectLayer(p, "u2-confirm");
      await p.eval(`document.querySelector('[data-layer-id="u2-confirm"] button[aria-label^="Desplegar"]')?.click()`);
      await p.wait(200);
      await selectLayer(p, "u2-inst");
      const opened = await p.eval<boolean>(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /Ir al componente principal/.test(x.textContent ?? "")); if (b) { b.click(); return true; } return false; })()`);
      if (!opened) {
        await p.eval(`document.querySelector('[data-layer-id="u2-inst"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 300 }))`);
        await p.wait(300);
        await p.clickText("Ir al componente principal");
      }
      await p.wait(700);
      const shown = await p.eval<boolean>(`!!document.querySelector('[role="region"][aria-label="Volver a la instancia"]')`);
      ctx.expect("u2-return-instance", shown, "aparece «Volver a la instancia»");
      await ctx.shotAs(p, "u2-return-instance-visible");
      await p.eval(`document.querySelector('[role="region"][aria-label="Volver a la instancia"] button')?.click()`);
      await p.wait(600);
      const sel = await p.eval<string>(`document.querySelector('[data-layer-id][aria-selected="true"]')?.getAttribute("data-layer-id") ?? ""`);
      ctx.expect("u2-return-instance", sel === "u2-inst", `selección tras volver: «${sel}»`);
    },
    after: restore,
  };
  return states;
}
