import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * U12 · Accesibilidad en el inspector: etiqueta y texto alternativo explícitos, Mixto en selección múltiple,
 * avisos de anidación, tipo sin soporte, error de alt vacía, ⌘Z/⇧⌘Z y teclado. Claro/oscuro y ancho/estrecho.
 */

const section = `[...document.querySelectorAll('.jav-panel-section')].find((s) => s.querySelector('.jav-section-toggle')?.textContent?.includes('Accesibilidad'))`;

const until = async (p: S8Page, expr: string, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(expr)) return true;
    await p.wait(150);
  }
  return false;
};

const pick = (id: string, shift = false) =>
  `(() => { const el = document.querySelector('[data-layer-id="${id}"]'); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, shiftKey: ${shift} })); return !!el; })()`;

const openSection = `(() => { const s = ${section}; const t = s?.querySelector('.jav-section-toggle'); if (t && t.getAttribute('aria-expanded') === 'false') t.click(); s?.scrollIntoView({ block: 'start' }); return !!s; })()`;

/** Enter con `text`: así el navegador activa el botón enfocado (sin `text`, CDP solo emite el keydown). */
const enter = async (p: S8Page) => {
  for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  await p.wait(200);
};

/** Tras cambiar la selección la sección se vuelve a montar plegada: se espera y se abre. */
const reopen = async (p: S8Page) => {
  await p.wait(400);
  await until(p, `!!${section}`);
  await p.eval(openSection);
  return until(p, `${section}?.querySelector('.jav-section-toggle')?.getAttribute('aria-expanded') === 'true'`, 3000);
};

const FIXTURE = [
  { op: "insert", node: { id: "u12-card", type: "frame", name: "Botón comprar", reusable: true, x: 0, y: 0, width: 320, layout: "vertical", gap: 8, padding: 20, fill: "#ffffff", children: [
    { id: "u12-title", type: "text", name: "Nav", text: "Planes", fontSize: 22, color: "#111111" },
    { id: "u12-body", type: "text", text: "Elige el tuyo", semantic: "p", color: "#444444" },
  ] } },
  { op: "insert", node: { id: "u12-list", type: "frame", name: "Lista", x: 0, y: 200, width: 320, height: 80, layout: "vertical", semantic: "ul", fill: "#eeeeee", children: [
    { id: "u12-item", type: "text", text: "Sin elemento de lista", color: "#111111" },
  ] } },
  { op: "insert", node: { id: "u12-photo", type: "rect", name: "Foto héroe", x: 360, y: 0, width: 160, height: 120, fill: "#7aa2f7" } },
  { op: "insert", node: { id: "u12-icon", type: "icon", icon: "star", x: 360, y: 200, width: 24, height: 24 } },
];

export function statesU12Semantics(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    for (const narrow of [false, true]) {
      const name = `u12-semantics-${theme}${narrow ? "-narrow" : ""}`;
      states[name] = {
        about: `U12: semántica y alt explícitos en el inspector (${theme}${narrow ? ", estrecho" : ""})`,
        timeout: 90_000,
        run: async (p) => {
          const previous = (await ctx.rpc<{ active: string }>("listDocuments", {})).active;
          try {
            for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
            const { id: docId } = await ctx.rpc<{ id: string }>("createDocument", { name: `shot-u12-${theme}${narrow ? "-n" : ""}`, template: "blank" });
            await ctx.rpc("batch", { docId, ops: FIXTURE, agent: "ui-shots" });
            await p.viewport(...(narrow ? [960, 760] as const : []));
            await p.reload();
            await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
            await p.eval(`(() => { for (const side of ["left", "right"]) [...document.querySelectorAll('[data-panel-toggle="' + side + '"]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
            ctx.expect(name, await until(p, `!!document.querySelector('[data-layer-id="u12-title"]')`), "la capa aparece en Capas");

            // Texto llamado «Nav» dentro de «Botón comprar»: sin semántica deducida.
            await p.eval(pick("u12-title"));
            ctx.expect(name, await reopen(p), "aparece y se abre la sección Accesibilidad");
            const trigger = `${section}?.querySelector('button[aria-label^="Etiqueta"]')`;
            ctx.expect(name, (await p.eval<string>(`${trigger}?.getAttribute('aria-label') ?? ''`)) === "Etiqueta: Sin etiqueta", "sin etiqueta deducida del nombre");
            const text = await p.eval<string>(`${section}?.textContent ?? ''`);
            ctx.expect(name, !/Botón|button/i.test(text), "no se ofrecen controles de botón");
            await ctx.shotAs(p, `${name}-empty`);

            // Teclado: foco en el disparador, Enter abre el menú y se elige «Encabezado 2».
            await p.eval(ctx.watchOps); await ctx.takeOps(p);
            await p.eval(`${trigger}?.focus()`);
            await enter(p);
            ctx.expect(name, await until(p, `!!document.querySelector('[role="menuitemradio"]')`), "Enter abre el menú");
            const focusVisible = await p.eval<string>(`getComputedStyle(${trigger}).outlineStyle`);
            await ctx.shotAs(p, `${name}-menu`);
            await p.eval(`[...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.includes('· h2'))?.click()`);
            ctx.expect(name, await until(p, `(${trigger}?.getAttribute('aria-label') ?? '').includes('h2')`), "la etiqueta pasa a h2");
            const sent = await ctx.takeOps(p);
            ctx.expect(name, sent.length === 1 && sent[0]!.intent === "Accesibilidad" && sent[0]!.ops[0]?.props?.semantic === "h2" && (sent[0] as { docId?: string }).docId === docId, `un lote con docId «Accesibilidad»: ${JSON.stringify(sent)}`);
            ctx.notes[name] = `foco del disparador: outline ${focusVisible}`;
            await ctx.shotAs(p, `${name}-h2`);

            await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
            await p.keyMod("z", "KeyZ", 90, 4);
            ctx.expect(name, await until(p, `(${trigger}?.getAttribute('aria-label') ?? '') === 'Etiqueta: Sin etiqueta'`), "⌘Z quita la etiqueta");
            await p.keyMod("z", "KeyZ", 90, 4 | 8);
            ctx.expect(name, await until(p, `(${trigger}?.getAttribute('aria-label') ?? '').includes('h2')`), "⇧⌘Z la repone");

            // Mixto: dos textos con valores distintos.
            await p.eval(pick("u12-body", true));
            await reopen(p);
            ctx.expect(name, await until(p, `(${section}?.querySelector('button[aria-label^="Etiqueta"]')?.getAttribute('aria-label') ?? '') === 'Etiqueta: Mixto'`), "selección múltiple muestra Mixto");
            await ctx.shotAs(p, `${name}-mixed`);

            // Lista con un hijo que no es elemento de lista: aviso honesto.
            await p.eval(pick("u12-list"));
            await reopen(p);
            ctx.expect(name, await until(p, `(${section}?.textContent ?? '').includes('deberían ser elementos de lista')`), "aviso de anidación en la lista");
            await ctx.shotAs(p, `${name}-warning`);

            // Rectángulo: texto alternativo; «Descrita» vacía da error accesible y no envía nada.
            await p.eval(pick("u12-photo"));
            await reopen(p);
            await p.eval(`[...${section}.querySelectorAll('button')].find((b) => b.textContent === 'Descrita')?.click()`);
            const altInput = `${section}?.querySelector('input[aria-label="Texto alternativo"]')`;
            ctx.expect(name, await until(p, `!!${altInput}`), "aparece el campo de descripción");
            await p.eval(ctx.watchOps); await ctx.takeOps(p);
            await p.eval(`${altInput}.focus()`);
            await p.key("Enter", "Enter", 13);
            ctx.expect(name, await until(p, `(${section}?.querySelector('[role="status"]')?.textContent ?? '').includes('Escribe la descripción')`), "alt vacía → aviso y sin cambios");
            ctx.expect(name, (await ctx.takeOps(p)).length === 0, "alt vacía no envía nada");
            await p.eval(`(() => { const i = ${altInput}; i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '   '); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
            await p.key("Enter", "Enter", 13);
            ctx.expect(name, await until(p, `(${section}?.querySelector('[role="alert"]')?.textContent ?? '').includes('Escribe una descripción')`), "alt en blanco → error accesible");
            ctx.expect(name, (await ctx.takeOps(p)).length === 0, "alt en blanco no envía nada");
            await ctx.shotAs(p, `${name}-alt-error`);
            await p.eval(`(() => { const i = ${altInput}; i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Cielo azul'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
            await p.key("Enter", "Enter", 13);
            ctx.expect(name, await until(p, `(${altInput}?.value ?? '') === 'Cielo azul' && !${section}?.querySelector('[role="alert"]')`), "alt descrita guardada");
            const altOps = await ctx.takeOps(p);
            ctx.expect(name, altOps.length === 1 && altOps[0]!.ops[0]?.props?.alt === "Cielo azul", `un lote con el alt: ${JSON.stringify(altOps)}`);
            await ctx.shotAs(p, `${name}-alt`);

            // Icono: no admite estos campos.
            await p.eval(pick("u12-icon"));
            ctx.expect(name, await until(p, `(${section}?.textContent ?? '').includes('No disponible') || (${section}?.textContent ?? '').includes('no admite')`), "icono: no disponible");
          } finally {
            await p.viewport();
            await ctx.rpc("openDocument", { id: previous }).catch(() => {});
          }
        },
      };
    }
  }
  return states;
}

