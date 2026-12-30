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
  // La primera carga del editor puede tardar en montar las pestañas.
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await p.eval<boolean>(`[...document.querySelectorAll('[role="tab"]')].some((b) => (b.textContent ?? "").trim().startsWith(${JSON.stringify(name)}))`))) await p.wait(200);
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
  // El primer arranque puede abrir el editor antes de que llegue el documento nuevo: se espera al fixture.
  for (let attempt = 0; attempt < 2; attempt++) {
    await p.reload();
    const t0 = Date.now();
    while (Date.now() - t0 < 10000 && !(await p.eval<boolean>(`!!document.querySelector('[data-jav-world] [data-jav-id="u2-board"]')`))) await p.wait(250);
    if (await p.eval<boolean>(`!!document.querySelector('[data-jav-world] [data-jav-id="u2-board"]')`)) break;
  }
  await p.wait(500);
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

const activePage = (p: S8Page) => p.eval<string>(`document.querySelector('[data-page-id][aria-selected="true"]')?.getAttribute("data-page-id") ?? ""`);
/** Id de la selección única según el Inspector (el chip de id junto al nombre). */
const selectedInInspector = (p: S8Page) => p.eval<string>(`(() => { const all = [...document.querySelectorAll('[aria-label^="Copiar id "]')]; return all.length === 1 ? all[0].getAttribute("aria-label").slice("Copiar id ".length) : all.length ? "varias" : ""; })()`);

/** Contraste de un texto contra su fondo real, componiendo los fondos semitransparentes de los ancestros. */
const CONTRAST_JS = `(() => {
  const parse = (c) => { const m = c.match(/[\\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [m[0], m[1], m[2], m.length > 3 ? m[3] : 1]; };
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } }
    let out = [255, 255, 255];
    for (const c of layers.reverse()) out = out.map((v, i) => v * (1 - c[3]) + c[i] * c[3]);
    return out;
  };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (el) => { const fg = parse(getComputedStyle(el).color); const bg = bgOf(el); const a = lum(fg.slice(0, 3)), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const out = [];
  const add = (what, el) => { if (el) out.push([what, ratio(el)]); };
  const empty = document.getElementById("lib-category-empty");
  add("aviso de categoría vacía", empty?.querySelector("span"));
  add("botón «Ver en Todas»", empty?.querySelector("button"));
  const radios = [...document.querySelectorAll('[role="radiogroup"] [role="radio"]')];
  const on = radios.find((r) => r.getAttribute("aria-checked") === "true"), off = radios.find((r) => r.getAttribute("aria-checked") !== "true");
  add("categoría elegida", on); add("recuento de la elegida", on?.querySelector("span"));
  add("categoría sin elegir", off); add("recuento sin elegir", off?.querySelector("span"));
  const dest = document.getElementById("lib-destination");
  add("destino (título)", dest?.querySelector("span")); add("destino (detalle)", dest?.querySelector("span:last-child"));
  return out;
})()`;

const destination = (p: S8Page) => p.eval<string>(`document.getElementById("lib-destination")?.textContent ?? ""`);
const mountedThumbs = (p: S8Page) => p.eval<number>(`[...document.querySelectorAll("[data-jav-thumb]")].filter((t) => t.childElementCount > 0).length`);

async function restore(p: S8Page) {
  await p.eval(`(localStorage.removeItem("jav.panel.layers"), localStorage.removeItem("jav.libraries.recent"), true)`);
  await p.reload();
}

export function statesLibraryDiscovery(ctx: S8Ctx): Record<string, S8State> {
  const notes = ctx.notes;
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
          const focused = await p.eval<string>(`document.activeElement?.getAttribute("aria-label") ?? ""`);
          ctx.expect(`u2-category-${suffix}`, focused === checked, `el foco sigue en la categoría elegida: «${focused}»`);
          await setTheme(p, theme);
          await ctx.shotAs(p, `u2-category-${suffix}-focus`);
          const dest = await destination(p);
          ctx.expect(`u2-category-${suffix}`, dest.includes("Confirmation") && dest.includes("final del auto layout"), `destino: «${dest}»`);
          const thumbs = await mountedThumbs(p);
          ctx.expect(`u2-category-${suffix}`, thumbs < 60, `miniaturas montadas: ${thumbs} (deben ser solo las cercanas)`);
          const st = `u2-category-${suffix}`;
          const pageBefore = await activePage(p);
          ctx.expect(st, pageBefore !== "", `página activa leída de Páginas: «${pageBefore}»`);
          await p.eval(ctx.watchOps);
          await p.eval(`document.querySelector('[role="listbox"][aria-label="Componentes"] [role="option"]')?.click()`);
          await p.wait(700);
          const sent = await ctx.takeOps(p);
          ctx.expect(st, sent.length === 1 && sent[0]!.ops.length === 1 && sent[0]!.ops[0]!.op === "insert", `un lote con una inserción (${JSON.stringify(sent.map((s) => s.ops.map((o) => o.op)))})`);
          const insertedId = (sent[0]?.ops[0] as { node?: { id?: string } } | undefined)?.node?.id ?? "";
          const painted = () => p.eval<boolean>(`!!document.querySelector('[data-jav-world] [data-jav-id="${insertedId}"]')`);
          ctx.expect(st, !!insertedId && (await painted()), `la instancia insertada se pinta (${insertedId})`);
          ctx.expect(st, (await activePage(p)) === pageBefore, "tras insertar sigue la misma página");
          const selected = await selectedInInspector(p);
          ctx.expect(st, selected === insertedId, `la selección es la instancia insertada: «${selected}»`);
          // Deshacer real del editor: un ⌘Z quita la inserción entera.
          await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
          await p.keyMod("z", "KeyZ", 90, 4);
          await p.wait(700);
          ctx.expect(st, !(await painted()), "un ⌘Z quita la instancia insertada");
          const kept = await p.eval<boolean>(`!!document.querySelector('[data-jav-world] [data-jav-id="u2-title"]') && !!document.querySelector('[data-jav-world] [data-jav-id="u2-body"]')`);
          ctx.expect(st, kept, "deshacer no toca el resto del frame");
          ctx.expect(st, (await activePage(p)) === pageBefore, "tras deshacer sigue la misma página");
          await p.keyMod("z", "KeyZ", 90, 12);
          await p.wait(700);
          ctx.expect(st, await painted(), "⇧⌘Z rehace la inserción");
          ctx.expect(st, (await activePage(p)) === pageBefore, "tras rehacer sigue la misma página");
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
  for (const theme of ["light", "dark"] as const) {
    for (const narrow of [false, true]) {
      for (const key of ["Enter", "Space"] as const) {
        const name = `u2-category-empty-${theme}${narrow ? "-narrow" : ""}${key === "Space" ? "-space" : ""}`;
        states[name] = {
          about: `U2: «reserva» en «Componentes»: aviso local, filtro visible con foco; «Ver en Todas» con ${key} lleva el foco a «Todas» (${theme}${narrow ? ", estrecho" : ""})`,
          run: async (p) => {
            await arcDocument(ctx, p, narrow);
            await tab(p, "Librerías");
            await search(p, "reserva");
            await p.eval(`document.querySelector('[role="radiogroup"][aria-label="Categoría de componentes"] [aria-checked="true"]')?.focus()`);
            await p.key("ArrowRight", "ArrowRight", 39);
            await p.wait(300);
            const state = await p.eval<{ group: boolean; focus: string; status: string; nothing: boolean }>(`({
              group: !!document.querySelector('[role="radiogroup"][aria-label="Categoría de componentes"]')?.getClientRects().length,
              focus: document.activeElement?.getAttribute("aria-label") ?? "",
              status: document.getElementById("lib-category-empty")?.textContent ?? "",
              nothing: [...document.querySelectorAll('[role="status"]')].some((s) => /Nada coincide/.test(s.textContent ?? "")),
            })`);
            ctx.expect(name, state.group, "el filtro de categorías sigue visible");
            ctx.expect(name, state.focus.startsWith("Componentes"), `el foco sigue en «Componentes»: «${state.focus}»`);
            ctx.expect(name, /Nada en esta categoría · \d+ en otras/.test(state.status) && !state.nothing, `aviso local: «${state.status}»`);
            await setTheme(p, theme);
            // Contraste medido en el navegador de todo el texto nuevo del panel (WCAG AA, 4,5:1).
            const ratios = await p.eval<[string, number][]>(CONTRAST_JS);
            for (const [what, ratio] of ratios) ctx.expect(name, ratio >= 4.5, `contraste de ${what}: ${ratio.toFixed(2)}:1`);
            notes[name] = ratios.map(([w, r]) => `${w} ${r.toFixed(2)}:1`).join(" · ");
            await p.eval(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Ver en Todas")?.focus()`);
            await p.wait(100);
            await ctx.shotAs(p, `${name}-before`);
            if (key === "Enter") await p.key("Enter", "Enter", 13);
            else await p.key(" ", "Space", 32);
            await p.wait(400);
            const after = await p.eval<{ focus: string; checked: string; shown: number }>(`({
              focus: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "",
              checked: document.querySelector('[role="radiogroup"] [aria-checked="true"]')?.getAttribute("aria-label") ?? "",
              shown: document.querySelectorAll('[role="listbox"][aria-label="Componentes"] [role="option"]').length,
            })`);
            ctx.expect(name, after.checked.startsWith("Todas") && after.shown > 0, `«Ver en Todas» elige Todas y muestra ${after.shown} resultados`);
            ctx.expect(name, after.focus.startsWith("Todas"), `el foco pasa a «Todas»: «${after.focus}»`);
            // Evidencia del foco recuperado antes de que el arnés quite el foco al final del estado.
            const ring = await p.eval<{ visible: boolean; outline: string }>(`(() => { const el = document.activeElement; if (!el) return { visible: false, outline: "" }; const cs = getComputedStyle(el); return { visible: el.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth + " " + cs.outlineColor }; })()`);
            ctx.expect(name, ring.visible, "«Todas» tiene :focus-visible");
            ctx.expect(name, !ring.outline.startsWith("none") && !/ 0px /.test(ring.outline), `contorno de foco del tema visible: «${ring.outline}»`);
            notes[name] = `${notes[name] ?? ""} · foco ${ring.outline}`;
            await ctx.shotAs(p, `${name}-recovered`);
          },
          after: restore,
        };
      }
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
  let originDoc = "";
  const returnCase = (name: string, about: string, act: (p: S8Page) => Promise<void>, check: (p: S8Page) => Promise<void>): S8State => ({
    about,
    run: async (p) => {
      originDoc = await arcDocument(ctx, p, false);
      await ctx.rpc("batch", { ops: [{ op: "addPage", name: "Pantalla", as: "p2" }, { op: "insert", page: "@p2", node: { id: "u2-inst", type: "instance", ref: PRIMARY, name: "Botón", x: 0, y: 0 } }] });
      await p.wait(600);
      const t0 = Date.now();
      while (Date.now() - t0 < 8000 && (await p.eval<number>(`document.querySelectorAll("[data-page-id]").length`)) < 2) await p.wait(200);
      await p.eval(`document.querySelector('[data-page-id]:not([aria-selected="true"])')?.click()`);
      const t1 = Date.now();
      while (Date.now() - t1 < 8000 && !(await p.eval<boolean>(`!!document.querySelector('[data-layer-id="u2-inst"]')`))) await p.wait(200);
      await selectLayer(p, "u2-inst");
      await goToMain(p);
      const page = await activePage(p);
      ctx.expect(name, page !== "" && (await p.eval<boolean>(`!!document.querySelector('[role="region"][aria-label="Volver a la instancia"]')`)), `en la página del principal (${page}) con «Volver a la instancia»`);
      await act(p);
      await p.eval(`document.querySelector('[role="region"][aria-label="Volver a la instancia"] button')?.click()`);
      await p.wait(700);
      await check(p);
    },
    after: restore,
  });
  const errorText = (p: S8Page) => p.eval<string>(`document.querySelector('[role="alert"]')?.textContent ?? ""`);
  states["u2-return-page"] = returnCase("u2-return-page", "U2: instancia en otra página; volver cambia a esa página y la selecciona", async () => {}, async (p) => {
    const page = await activePage(p);
    const sel = await p.eval<string>(`document.querySelector('[data-layer-id][aria-selected="true"]')?.getAttribute("data-layer-id") ?? ""`);
    ctx.expect("u2-return-page", sel === "u2-inst", `selección tras volver: «${sel}» en ${page}`);
    ctx.expect("u2-return-page", (await p.eval<string>(`document.querySelector('[data-page-id][aria-selected="true"]')?.textContent ?? ""`)).includes("Pantalla"), "vuelve a la página «Pantalla»");
  });
  for (const [kind, op, message] of [
    ["deleted", { op: "delete", id: "u2-inst" }, "ya no existe"],
    ["detached", { op: "replace", id: "u2-inst", node: { id: "u2-inst", type: "frame", name: "Botón", width: 120, height: 40 } }, "se desvinculó"],
  ] as const) {
    const name = `u2-return-${kind}`;
    let before = "";
    states[name] = returnCase(name, `U2: la instancia de origen ${kind === "deleted" ? "se borró" : "se desvinculó"}; volver avisa y no navega`, async (p) => {
      before = await activePage(p);
      await ctx.rpc("batch", { ops: [op] });
      await p.wait(600);
    }, async (p) => {
      ctx.expect(name, (await activePage(p)) === before, "no cambia de página");
      const err = await errorText(p);
      ctx.expect(name, err.includes(message), `aviso: «${err}»`);
      ctx.expect(name, !(await p.eval<boolean>(`!!document.querySelector('[role="region"][aria-label="Volver a la instancia"]')`)), "el aviso de vuelta se cierra");
    });
  }
  states["u2-return-other-doc"] = returnCase("u2-return-other-doc", "U2: en otro documento el aviso de vuelta se oculta (sin recargar) y vuelve al regresar al documento de origen", async (p) => {
    const chip = () => p.eval<boolean>(`!!document.querySelector('[role="region"][aria-label="Volver a la instancia"]')`);
    const title = () => p.eval<string>(`document.querySelector("header")?.textContent ?? ""`);
    const { id: other } = await ctx.rpc<{ id: string }>("createDocument", { name: "shot-u2-otro", template: "blank" });
    const t0 = Date.now();
    while (Date.now() - t0 < 8000 && !(await title()).includes("shot-u2-otro")) await p.wait(200);
    ctx.expect("u2-return-other-doc", (await title()).includes("shot-u2-otro"), "el editor cambia al otro documento sin recargar");
    ctx.expect("u2-return-other-doc", !(await chip()), "sin aviso de vuelta en otro documento");
    void other;
    await ctx.rpc("openDocument", { id: originDoc });
    const t1 = Date.now();
    while (Date.now() - t1 < 8000 && !(await chip())) await p.wait(200);
    ctx.expect("u2-return-other-doc", await chip(), "al volver al documento de origen el aviso reaparece (no era un reinicio)");
  }, async (p) => {
    const sel = await p.eval<string>(`document.querySelector('[data-layer-id][aria-selected="true"]')?.getAttribute("data-layer-id") ?? ""`);
    ctx.expect("u2-return-other-doc", sel === "u2-inst", `vuelve a la instancia: «${sel}»`);
  });
  return states;
}

async function goToMain(p: S8Page) {
  await p.eval(`document.querySelector('[data-layer-id="u2-inst"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 300 }))`);
  await p.wait(300);
  await p.clickText("Ir al componente principal");
  await p.wait(700);
}
