import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * U9 · Texto con formato por tramos en el lienzo: seleccionar parte de un texto, ⌘B/⌘I, enlace desde la barra por
 * teclado (con error de dirección), composición IME, emoji y salto de línea, guardado confirmado, ⌘Z, recarga,
 * instancia con texto propio y conflicto con una escritura concurrente (borrador conservado, Esc descarta).
 * Claro/oscuro y ancho/estrecho.
 */

const until = async (p: S8Page, expr: string, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(expr)) return true;
    await p.wait(120);
  }
  return false;
};

const EDITOR = `document.querySelector('[data-jav-world] [contenteditable="plaintext-only"]')`;
const BAR = `document.querySelector('[role="toolbar"][aria-label="Formato del texto"]')`;

/** Selección por índices UTF-16 sobre los nodos de texto del editor (lo mismo que hace una persona con el ratón). */
const select = (start: number, end: number) => `(() => {
  const el = ${EDITOR}; if (!el) return false;
  const at = (i) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let left = i, last = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) { if (left <= n.data.length) return [n, left]; left -= n.data.length; last = n; }
    return last ? [last, last.data.length] : [el, 0]; };
  const r = document.createRange(); const [a, ao] = at(${start}); const [b, bo] = at(${end});
  r.setStart(a, ao); r.setEnd(b, bo); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`;

const html = `((${EDITOR})?.innerHTML ?? '')`;

const ptr = (p: S8Page, type: string, x: number, y: number, clicks = 1) =>
  p.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : clicks, pointerType: "mouse" });

async function dblclick(p: S8Page, id: string) {
  const at = await p.eval<{ x: number; y: number } | null>(`(() => { const r = document.querySelector('[data-jav-world] [data-jav-id="${id}"]')?.getBoundingClientRect(); return r ? { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 } : null; })()`);
  if (!at) return false;
  await ptr(p, "mouseMoved", at.x, at.y);
  for (const clicks of [1, 2]) {
    await ptr(p, "mousePressed", at.x, at.y, clicks);
    await ptr(p, "mouseReleased", at.x, at.y, clicks);
  }
  return until(p, `!!${EDITOR}`, 4000);
}

const key = async (p: S8Page, key: string, code: string, vk: number, text?: string, modifiers = 0) => {
  for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers, ...(type === "keyDown" && text ? { text } : {}) });
  await p.wait(120);
};
const META = 4;

const FIXTURE = [
  { op: "insert", node: { id: "u9-text", type: "text", x: 40, y: 40, width: 420, fontSize: 28, color: "#7c3aed", text: "Hola 😀 mundo y más" } },
  { op: "insert", node: { id: "u9-card", type: "frame", name: "Tarjeta", reusable: true, x: 40, y: 200, width: 320, layout: "vertical", padding: 16, fill: "#f4f4f5", children: [
    { id: "u9-card-title", type: "text", fontSize: 22, color: "#111111", text: "Precio bajo", textRuns: [{ start: 0, end: 6, italic: true }] },
  ] } },
  { op: "insert", node: { id: "u9-inst", type: "instance", ref: "u9-card", x: 400, y: 200 } },
  { op: "insert", node: { id: "u9-va", type: "text", x: 40, y: 340, width: 360, height: 120, verticalAlign: "middle", fontSize: 24, color: "#7c3aed", fill: "#ede9fe", text: "Frase con negrita y cursiva", textRuns: [{ start: 10, end: 17, bold: true }, { start: 20, end: 27, italic: true }] } },
  { op: "insert", node: { id: "u9-bcard", type: "frame", name: "Botón", reusable: true, x: 440, y: 340, width: 240, padding: 12, layout: "vertical", fill: "#f4f4f5", componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Comprar" }], children: [
    { id: "u9-bcard-label", type: "text", fontSize: 20, color: "#111111", text: "Comprar", bind: { text: "label" } },
  ] } },
  { op: "insert", node: { id: "u9-binst", type: "instance", ref: "u9-bcard", x: 440, y: 440 } },
];

type Node = { propValues?: Record<string, unknown>; text?: string; textRuns?: { start: number; end: number; bold?: boolean; italic?: boolean; href?: string }[]; overrides?: Record<string, { text?: string; textRuns?: unknown[] }> };

export function statesU9RichText(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    for (const narrow of [false, true]) {
      const name = `u9-rich-text-${theme}${narrow ? "-narrow" : ""}`;
      states[name] = {
        about: `U9: negrita, cursiva y enlace por tramos con IME y conflicto (${theme}${narrow ? ", estrecho" : ""})`,
        timeout: 300_000,
        run: async (p) => {
          const previous = (await ctx.rpc<{ active: string }>("listDocuments", {})).active;
          const { id: docId } = await ctx.rpc<{ id: string }>("createDocument", { name: `shot-u9-${theme}${narrow ? "-n" : ""}`, template: "blank" });
          const node = async (id: string) => ((await ctx.rpc<{ nodes: Node[] }>("getNodes", { docId, ids: [id], detail: "full" })).nodes[0] ?? {}) as Node;
          const runsOf = async (id: string, want: unknown, ms = 5000) => {
            const t0 = Date.now();
            let last = "";
            while (Date.now() - t0 < ms) {
              last = JSON.stringify((await node(id)).textRuns ?? null);
              if (last === JSON.stringify(want)) return true;
              await p.wait(150);
            }
            ctx.notes[`${name}-runs`] = last;
            return false;
          };
          try {
            for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
            await ctx.rpc("batch", { docId, ops: FIXTURE, agent: "ui-shots" });
            await p.viewport(...(narrow ? [960, 760] as const : []));
            await p.reload();
            await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
            ctx.expect(name, await until(p, `!!document.querySelector('[data-jav-world] [data-jav-id="u9-text"]')`), "el texto aparece en el lienzo");
            // La instancia pinta la cursiva del componente (mismo texto = mismas marcas).
            ctx.expect(name, await p.eval<boolean>(`!![...document.querySelectorAll('[data-jav-world] [data-jav-run]')].find((s) => s.textContent === 'Precio' && getComputedStyle(s).fontStyle === 'italic')`), "componente e instancia pintan su cursiva");

            // 1. Entrar a editar, seleccionar «mundo» y ⌘B.
            ctx.expect(name, await dblclick(p, "u9-text"), "doble clic abre la edición del texto");
            ctx.expect(name, await until(p, `!!${BAR}`), "aparece la barra de formato");
            await p.eval(select(8, 13));
            await p.wait(150);
            await key(p, "b", "KeyB", 66, undefined, META);
            ctx.expect(name, await until(p, `${html}.includes('font-weight: 700;">mundo</span>')`), "⌘B pone en negrita solo «mundo»");
            ctx.expect(name, await until(p, `${BAR}?.querySelector('[aria-pressed="true"]')?.textContent?.includes('Negrita') ?? false`), "el botón Negrita queda pulsado");
            ctx.expect(name, await runsOf("u9-text", [{ start: 8, end: 13, bold: true }]), "se guarda un único tramo confirmado");
            await ctx.shotAs(p, `${name}-bold`);

            // 2. ⌘I sobre «Hola», IME dentro de la negrita, emoji y salto de línea.
            await p.eval(select(0, 4));
            await key(p, "i", "KeyI", 73, undefined, META);
            ctx.expect(name, await until(p, `${html}.includes('font-style: italic;">Hola</span>')`), "⌘I pone en cursiva «Hola»");
            await p.eval(select(10, 10));
            await p.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
            await p.send("Input.imeSetComposition", { text: "日本", selectionStart: 2, selectionEnd: 2 });
            await p.wait(100);
            ctx.expect(name, (await node("u9-text")).text === "Hola 😀 mundo y más", "durante la composición IME no se guarda nada");
            await p.send("Input.insertText", { text: "日本" });
            await p.send("Input.insertText", { text: "👍" });
            await key(p, "Enter", "Enter", 13, "\r");
            ctx.expect(name, await until(p, `${html}.includes('font-weight: 700;">mu日本👍\\n')`), "lo escrito dentro de la negrita la hereda (IME, emoji y salto)");

            // 3. Enlace por teclado desde la barra: Tab, error con una dirección no válida, luego una válida.
            await p.eval(select(0, 4));
            await key(p, "Tab", "Tab", 9);
            ctx.expect(name, await until(p, `${BAR}?.contains(document.activeElement) ?? false`), "Tab lleva el foco a la barra");
            await key(p, "Tab", "Tab", 9);
            await key(p, "Tab", "Tab", 9);
            ctx.expect(name, await p.eval<boolean>(`document.activeElement?.textContent === 'Enlace…'`), "el tercer control es «Enlace…»");
            await key(p, "Enter", "Enter", 13, "\r");
            ctx.expect(name, await until(p, `document.activeElement?.getAttribute('aria-label') === 'Dirección del enlace'`), "Enter abre el campo de dirección con el foco");
            await p.eval(`(() => { const i = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'javascript:alert(1)'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
            await key(p, "Enter", "Enter", 13, "\r");
            ctx.expect(name, await until(p, `!!${BAR}?.querySelector('[role="alert"]')?.textContent?.includes('Enlace no válido')`), "una dirección no válida da error accesible y no se aplica");
            await ctx.shotAs(p, `${name}-link-error`);
            await p.eval(`(() => { const i = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'https://jav.design'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
            await key(p, "Enter", "Enter", 13, "\r");
            ctx.expect(name, await until(p, `${html}.includes('data-jav-run-href="https://jav.design"')`), "el enlace se aplica como tramo inerte (sin <a>)");
            ctx.expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-world] a[href]')`), "en el lienzo no hay enlaces navegables");
            ctx.expect(name, await until(p, `document.activeElement === ${EDITOR}`), "el foco vuelve al texto");

            // 4. Salir con Escape: un guardado confirmado con texto y tramos.
            await key(p, "Escape", "Escape", 27);
            ctx.expect(name, await until(p, `!${EDITOR}`), "Esc cierra la edición");
            const saved = await node("u9-text");
            ctx.expect(name, saved.text === "Hola 😀 mu日本👍\nndo y más", `texto guardado (${JSON.stringify(saved.text)})`);
            ctx.expect(name, JSON.stringify(saved.textRuns) === JSON.stringify([{ start: 0, end: 4, italic: true, href: "https://jav.design" }, { start: 8, end: 18, bold: true }]), `tramos guardados (${JSON.stringify(saved.textRuns)})`);
            await ctx.shotAs(p, `${name}-saved`);

            // 5. ⌘Z deshace el último paso; recargar conserva lo guardado.
            await key(p, "z", "KeyZ", 90, undefined, META);
            // El enlace se guardó junto con lo escrito pendiente (un único update): ⌘Z vuelve al paso de ⌘I.
            ctx.expect(name, await runsOf("u9-text", [{ start: 0, end: 4, italic: true }, { start: 8, end: 13, bold: true }]) && (await node("u9-text")).text === "Hola 😀 mundo y más", `⌘Z deshace el último guardado (texto y enlace juntos) (${ctx.notes[`${name}-runs`] ?? ""})`);
            await key(p, "z", "KeyZ", 90, undefined, META | 8);
            ctx.expect(name, await runsOf("u9-text", saved.textRuns), "⇧⌘Z lo rehace");
            await p.reload();
            await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
            ctx.expect(name, await until(p, `!!document.querySelector('[data-jav-world] [data-jav-run-href="https://jav.design"]')`), "tras recargar se ven los tramos guardados");

            // En estrecho la instancia queda fuera de la vista: este paso usa el ancho normal y luego vuelve.
            if (narrow) { await p.viewport(); await p.wait(300); }
            // 6. Instancia: formato propio en su texto (override con texto y tramos).
            ctx.expect(name, await dblclick(p, "u9-inst/u9-card-title"), "se edita el texto de la instancia");
            await p.eval(select(7, 11));
            await key(p, "b", "KeyB", 66, undefined, META);
            await key(p, "Escape", "Escape", 27);
            await until(p, `!${EDITOR}`);
            const inst = await node("u9-inst");
            ctx.expect(name, JSON.stringify(inst.overrides?.["u9-card-title"]) === JSON.stringify({ text: "Precio bajo", textRuns: [{ start: 0, end: 6, italic: true }, { start: 7, end: 11, bold: true }] }), `override con su texto y tramos (${JSON.stringify(inst.overrides)})`);
            if (narrow) { await p.viewport(960, 760); await p.wait(300); await key(p, "!", "Digit1", 49, undefined, 8); await p.wait(300); }

            // 7. Conflicto: otro actor cambia el texto mientras se edita; formatear no pisa y conserva el borrador.
            ctx.expect(name, await dblclick(p, "u9-text"), "se vuelve a editar el texto");
            await ctx.rpc("batch", { docId, ops: [{ op: "update", id: "u9-text", props: { text: "Cambio externo" } }], agent: "ui-shots" });
            await p.eval(select(0, 4));
            await key(p, "b", "KeyB", 66, undefined, META);
            ctx.expect(name, await until(p, `!!${BAR}?.querySelector('[role="alert"]')?.textContent?.includes('cambió mientras lo editabas')`), "el conflicto se anuncia y no se guarda");
            ctx.expect(name, !!(await p.eval<boolean>(`!!${EDITOR}`)), "el borrador sigue abierto");
            ctx.expect(name, (await node("u9-text")).text === "Cambio externo", "el cambio ajeno no se pisa");
            await ctx.shotAs(p, `${name}-conflict`);
            await key(p, "Escape", "Escape", 27);
            ctx.expect(name, await until(p, `!${EDITOR}`), "Esc descarta el borrador en conflicto");
            ctx.expect(name, (await node("u9-text")).text === "Cambio externo", "descartar no escribe nada");

            // 8. Alineación vertical: los trozos comparten línea base dentro de la caja centrada (medido en el lienzo).
            const line = await p.eval<{ n: number; bottoms: number[]; box: number[] }>(`(() => { const el = document.querySelector('[data-jav-world] [data-jav-id="u9-va"]'); const wrap = el?.querySelector(':scope > [data-jav-runs]'); const runs = [...(wrap?.querySelectorAll('[data-jav-run]') ?? [])]; const r = el.getBoundingClientRect(); const w = wrap.getBoundingClientRect(); return { n: el.children.length, bottoms: runs.map((s) => Math.round(s.getBoundingClientRect().bottom)), box: [Math.round(r.top), Math.round(r.bottom), Math.round(w.top), Math.round(w.bottom)] }; })()`);
            ctx.expect(name, line.n === 1 && line.bottoms.length === 2 && line.bottoms[0] === line.bottoms[1], `un solo contenedor y misma línea (${JSON.stringify(line)})`);
            ctx.expect(name, Math.abs((line.box[2]! - line.box[0]!) - (line.box[1]! - line.box[3]!)) <= 2, "el texto queda centrado en vertical");
            await ctx.shotAs(p, `${name}-vertical`);

            // 9. Texto vinculado a una propiedad: se edita con guardado confirmado de la propiedad; sin formato.
            ctx.expect(name, await dblclick(p, "u9-binst/u9-bcard-label"), "se edita el texto vinculado");
            ctx.expect(name, await until(p, `${BAR}?.textContent?.includes('vinculado a una propiedad') ?? false`), "la barra explica que el formato es del componente");
            await p.eval(select(7, 7));
            await p.send("Input.insertText", { text: " ya" });
            await key(p, "b", "KeyB", 66, undefined, META);
            await key(p, "Escape", "Escape", 27);
            ctx.expect(name, await until(p, `!${EDITOR}`), `Esc guarda y cierra (${await p.eval<string>(`${BAR}?.textContent ?? ''`)})`);
            const binst = await node("u9-binst");
            ctx.expect(name, JSON.stringify(binst.propValues) === JSON.stringify({ label: "Comprar ya" }) && !binst.overrides, `la propiedad se guarda confirmada, sin override ni tramos (${JSON.stringify(binst)})`);

            // 11. Deshacer DENTRO de la edición: escribir, borrar y formatear se deshacen y rehacen sin salir.
            const VA = "Frase con negrita y cursiva";
            const vaText = `((${EDITOR})?.textContent ?? '')`;
            ctx.expect(name, await dblclick(p, "u9-va"), "se edita el texto alineado");
            await p.eval(select(VA.length, VA.length));
            await p.send("Input.insertText", { text: "X" });
            ctx.expect(name, await until(p, `${vaText} === ${JSON.stringify(VA + "X")}`), "se escribe X");
            await key(p, "z", "KeyZ", 90, undefined, META);
            ctx.expect(name, await until(p, `${vaText} === ${JSON.stringify(VA)}`), "⌘Z mientras se edita quita la X");
            await key(p, "z", "KeyZ", 90, undefined, META | 8);
            ctx.expect(name, await until(p, `${vaText} === ${JSON.stringify(VA + "X")}`), "⇧⌘Z la vuelve a poner");
            await key(p, "Backspace", "Backspace", 8);
            ctx.expect(name, await until(p, `${vaText} === ${JSON.stringify(VA)}`), "Retroceso la borra");
            await key(p, "z", "KeyZ", 90, undefined, META);
            ctx.expect(name, await until(p, `${vaText} === ${JSON.stringify(VA + "X")}`), "⌘Z deshace el borrado");
            await key(p, "z", "KeyZ", 90, undefined, META);
            await p.eval(select(0, 5));
            await key(p, "b", "KeyB", 66, undefined, META);
            ctx.expect(name, await until(p, `${html}.includes('font-weight: 700;">Frase</span>')`), "⌘B pone en negrita «Frase»");
            await key(p, "z", "KeyZ", 90, undefined, META);
            ctx.expect(name, await until(p, `!${html}.includes('font-weight: 700;">Frase</span>') && ${vaText} === ${JSON.stringify(VA)}`), `⌘Z deshace el formato sin salir (${await p.eval<string>(html)} | ${await p.eval<string>(vaText)})`);
            await key(p, "Escape", "Escape", 27);
            ctx.expect(name, await until(p, `!${EDITOR}`), "Esc cierra");
            const vaSaved = await node("u9-va");
            ctx.expect(name, vaSaved.text === VA && JSON.stringify(vaSaved.textRuns) === JSON.stringify([{ start: 10, end: 17, bold: true }, { start: 20, end: 27, italic: true }]), `lo guardado es lo que se ve tras deshacer (${JSON.stringify(vaSaved)})`);

            // 12. Confirmación tardía en la misma edición: lo escrito mientras llega se conserva y no se cierra.
            await p.eval(`(() => { const send = WebSocket.prototype.send; window.__u9Send = send; WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"type":"ops"')) { setTimeout(() => send.call(this, data), 1500); return; } return send.call(this, data); }; })()`);
            ctx.expect(name, await dblclick(p, "u9-va"), "se vuelve a editar");
            await p.eval(select(0, 5));
            await key(p, "b", "KeyB", 66, undefined, META);
            await p.eval(select(VA.length, VA.length));
            await p.send("Input.insertText", { text: "Z" });
            await p.wait(2200);
            ctx.expect(name, !!(await p.eval<boolean>(`!!${EDITOR}`)) && (await p.eval<string>(vaText)) === VA + "Z", "tras la confirmación tardía la edición sigue con la Z");
            ctx.expect(name, await p.eval<boolean>(`${html}.includes('font-weight: 700;">Frase</span>')`), "y conserva la negrita");
            const caret = await p.eval<number | null>(`(() => { const el = ${EDITOR}; const s = getSelection(); if (!el || !s.rangeCount) return null; const r = document.createRange(); r.setStart(el, 0); r.setEnd(s.focusNode, s.focusOffset); return r.toString().length; })()`);
            ctx.expect(name, caret === VA.length + 1, `el cursor sigue tras la Z (${caret})`);
            await key(p, "Escape", "Escape", 27);
            await p.wait(1800);
            await p.eval(`WebSocket.prototype.send = window.__u9Send`);
            ctx.expect(name, await until(p, `!${EDITOR}`), "Esc guarda lo nuevo y cierra");
            const late = await node("u9-va");
            ctx.expect(name, late.text === VA + "Z" && JSON.stringify(late.textRuns?.[0]) === JSON.stringify({ start: 0, end: 5, bold: true }), `se guardan la negrita y la Z (${JSON.stringify(late)})`);

            // 13. Propiedad vinculada con override con formato: editar escribe la propiedad y la siguiente edición no da conflicto falso.
            await ctx.rpc("batch", { docId, ops: [{ op: "update", id: "u9-binst/u9-bcard-label", props: { text: "Comprar ya", textRuns: [{ start: 0, end: 7, bold: true }] } }], agent: "ui-shots" });
            for (const extra of ["!", "?"]) {
              ctx.expect(name, await dblclick(p, "u9-binst/u9-bcard-label"), `se edita el texto vinculado (${extra})`);
              await p.eval(`(() => { const el = ${EDITOR}; const n = el.textContent.length; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let last = null; for (let t = w.nextNode(); t; t = w.nextNode()) last = t; const r = document.createRange(); r.setStart(last, last.data.length); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); return n; })()`);
              await p.send("Input.insertText", { text: extra });
              await key(p, "Escape", "Escape", 27);
              ctx.expect(name, await until(p, `!${EDITOR}`), `se guarda sin conflicto (${extra})`);
            }
            const bseq = await node("u9-binst");
            ctx.expect(name, JSON.stringify(bseq.propValues) === JSON.stringify({ label: "Comprar ya!?" }) && !bseq.overrides, `propiedad confirmada y override con formato retirado (${JSON.stringify(bseq)})`);

            // 14. Cambio ajeno de formato del componente oculto por un override: lo confirmado se lee del documento.
            await ctx.rpc("batch", { docId, ops: [
              { op: "update", id: "u9-binst/u9-bcard-label", props: { text: "Comprar ya!?", textRuns: [] } },
              { op: "update", id: "u9-bcard-label", props: { textRuns: [{ start: 0, end: 7, bold: true }] } },
            ], agent: "ui-shots" });
            for (const extra of ["1", "2"]) {
              ctx.expect(name, await dblclick(p, "u9-binst/u9-bcard-label"), `se edita tras el cambio ajeno (${extra})`);
              await p.eval(`(() => { const el = ${EDITOR}; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let last = null; for (let t = w.nextNode(); t; t = w.nextNode()) last = t; const r = document.createRange(); r.setStart(last, last.data.length); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
              await p.send("Input.insertText", { text: extra });
              await key(p, "Escape", "Escape", 27);
              ctx.expect(name, await until(p, `!${EDITOR}`), `se guarda y cierra sin conflicto falso (${extra})`);
              ctx.expect(name, !(await p.eval<boolean>(`!!document.querySelector('[role="toolbar"] [role="alert"]')`)), `sin aviso de conflicto (${extra})`);
            }
            const hidden = await node("u9-binst");
            ctx.expect(name, JSON.stringify(hidden.propValues) === JSON.stringify({ label: "Comprar ya!?12" }) && !hidden.overrides, `propiedad confirmada (${JSON.stringify(hidden)})`);
            ctx.expect(name, await until(p, `!![...document.querySelectorAll('[data-jav-world] [data-jav-run]')].find((s) => s.textContent === 'Comprar' && getComputedStyle(s).fontWeight === '700')`), "la instancia pinta la negrita del componente");

            // 15. Revisión confirmada inalcanzable (solo en claro y ancho: espera el plazo de 15 s): no se da por guardado,
            // el borrador sigue abierto con un aviso y nada se reenvía.
            if (theme === "light" && !narrow) {
              await p.eval(`(() => { const send = WebSocket.prototype.send; window.__u9Send2 = send; WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"type":"doc:confirm"')) return; return send.call(this, data); }; window.__u9Ops = 0; const s2 = WebSocket.prototype.send; WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"type":"ops"')) window.__u9Ops++; return s2.call(this, data); }; })()`);
              ctx.expect(name, await dblclick(p, "u9-va"), "se edita sin revisión alcanzable");
              await p.eval(select(0, 5));
              await key(p, "i", "KeyI", 73, undefined, META);
              // Mientras ese guardado espera: se escribe y se sale del texto (otro guardado queda en cola).
              await p.eval(select(VA.length + 1, VA.length + 1));
              await p.send("Input.insertText", { text: "Q" });
              await p.eval(`(${EDITOR})?.blur()`);
              ctx.expect(name, await until(p, `!!${BAR}?.querySelector('[role="alert"]')?.textContent?.includes('No se pudo confirmar si el cambio se aplicó')`, 45000), "aviso de resultado sin comprobar");
              // Se espera más allá del plazo que tendría el guardado en cola: no se envía nunca.
              await p.wait(16000);
              ctx.expect(name, !!(await p.eval<boolean>(`!!${EDITOR}`)), "la edición sigue abierta");
              ctx.expect(name, (await p.eval<number>("window.__u9Ops")) === 1, `un solo lote enviado en total, también tras la cola (${await p.eval<number>("window.__u9Ops")})`);
              ctx.expect(name, (await p.eval<string>(vaText)).endsWith("Q"), "lo escrito sigue en el borrador");
              await ctx.shotAs(p, `${name}-uncertain`);
              await p.eval(`(${EDITOR})?.focus()`);
              await key(p, "Escape", "Escape", 27);
              ctx.expect(name, await until(p, `!${EDITOR}`), "Esc cierra sin reenviar");
              ctx.expect(name, (await p.eval<number>("window.__u9Ops")) === 1, "cerrar no reenvía");
              await p.eval(`WebSocket.prototype.send = window.__u9Send2`);
              const va = await node("u9-va");
              ctx.expect(name, va.text === VA + "Z" && JSON.stringify(va.textRuns?.[0]) === JSON.stringify({ start: 0, end: 5, bold: true, italic: true }), `el servidor tiene solo el lote aceptado (${JSON.stringify(va)})`);
            }

            // 15b. Envío sin respuesta (el lote sale pero no llega confirmación: resultado desconocido). Formato + salir en
            // cola, luego otro formato: en total un único lote, el aviso se mantiene, el formato no se aplica y Esc sale.
            if (theme === "light" && !narrow) {
              await p.eval(`(() => { const send = WebSocket.prototype.send; window.__u9Send3 = send; window.__u9Ops3 = 0; WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"type":"ops"')) { window.__u9Ops3++; return; } return send.call(this, data); }; })()`);
              ctx.expect(name, await dblclick(p, "u9-va"), "se edita con envío sin respuesta");
              await p.eval(select(0, 5));
              await key(p, "b", "KeyB", 66, undefined, META);
              await p.eval(select(VA.length + 1, VA.length + 1));
              await p.send("Input.insertText", { text: "W" });
              await p.eval(`(${EDITOR})?.blur()`);
              ctx.expect(name, await until(p, `!!${BAR}?.querySelector('[role="alert"]')?.textContent?.includes('No se pudo confirmar si el cambio se aplicó')`, 45000), "resultado desconocido: aviso persistente");
              await p.eval(`(${EDITOR})?.focus()`);
              await p.eval(select(0, 5));
              await key(p, "i", "KeyI", 73, undefined, META);
              await p.wait(1500);
              ctx.expect(name, await p.eval<boolean>(`!!${BAR}?.querySelector('[role="alert"]')?.textContent?.includes('No se pudo confirmar si el cambio se aplicó')`), "el aviso no se borra al intentar formatear");
              ctx.expect(name, (await p.eval<number>("window.__u9Ops3")) === 1, `un único lote en total (${await p.eval<number>("window.__u9Ops3")})`);
              ctx.expect(name, (await p.eval<string>(vaText)).endsWith("W"), "lo escrito se conserva");
              await ctx.shotAs(p, `${name}-unknown-send`);
              await key(p, "Escape", "Escape", 27);
              ctx.expect(name, await until(p, `!${EDITOR}`), "Esc sale de la edición bloqueada");
              ctx.expect(name, (await p.eval<number>("window.__u9Ops3")) === 1, "salir no reenvía");
              await p.eval(`WebSocket.prototype.send = window.__u9Send3`);
            }

            // 10. Cambiar de documento con una edición abierta: no se guarda en ningún documento ni se cierra otra edición.
            ctx.expect(name, await dblclick(p, "u9-va"), "se abre otra edición");
            await p.eval(select(0, 0));
            await p.send("Input.insertText", { text: "X" });
            const { id: otherId } = await ctx.rpc<{ id: string }>("createDocument", { name: `shot-u9-otro-${theme}${narrow ? "-n" : ""}`, template: "blank" });
            await ctx.rpc("openDocument", { id: otherId });
            await p.wait(800);
            ctx.expect(name, !(await p.eval<boolean>(`!!${EDITOR}`)), "la edición se cancela al cambiar de documento");
            ctx.expect(name, (await node("u9-va")).text === "Frase con negrita y cursivaZ", "el borrador cancelado no se escribe en su documento");
            const otherRoots = (await ctx.rpc<{ nodes: unknown[] }>("getNodes", { docId: otherId })).nodes;
            ctx.expect(name, otherRoots.length === 0, "ni en el documento nuevo");

            // 16. PPTX real: texto con tramos editable por trozos; con `maxLines` (truncado) sigue rasterizado sin mostrar lo oculto.
            if (theme === "light" && !narrow) {
              await ctx.rpc("batch", { docId: otherId, ops: [{ op: "insert", node: { id: "u9-slide", type: "frame", x: 0, y: 0, width: 640, height: 360, fill: "#ffffff", children: [
                { id: "u9-ppt-rich", type: "text", x: 20, y: 20, width: 600, fontSize: 24, color: "#111111", text: "Hola negrita y enlace", textRuns: [{ start: 5, end: 12, bold: true }, { start: 15, end: 21, href: "https://jav.design" }] },
                { id: "u9-ppt-clamp", type: "text", x: 20, y: 120, width: 120, height: 34, maxLines: 1, fontSize: 24, color: "#111111", text: "VisibleOCULTOOCULTOOCULTO", textRuns: [{ start: 0, end: 7, italic: true }] },
              ] } }], agent: "ui-shots" });
              await p.wait(600);
              const res = await ctx.rpc<{ pptx: string; warnings: string[] }>("exportPresentation", { docId: otherId, format: "pptx" });
              const { default: JSZip } = await import("jszip");
              const zip = await JSZip.loadAsync(Buffer.from(res.pptx, "base64"));
              const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
              ctx.expect(name, /<a:rPr[^>]*b="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>negrita<\/a:t>/s.test(slide), "PPTX: «negrita» es un trozo en negrita editable");
              ctx.expect(name, /<a:rPr[^>]*u="sng"[^>]*>(?:(?!<\/a:r>).)*<a:t>enlace<\/a:t>/s.test(slide), "PPTX: el enlace conserva su subrayado");
              ctx.expect(name, !slide.includes("OCULTO") && !slide.includes("Visible"), "PPTX: el texto truncado no aparece como texto (raster)");
              ctx.expect(name, res.warnings.some((w) => w.includes("rasterizado")), `PPTX: aviso de raster (${res.warnings.join(" | ").slice(0, 200)})`);
              ctx.notes[`${name}-pptx`] = `slide1.xml ${slide.length} B; avisos: ${res.warnings.length}`;
            }
          } finally {
            await p.viewport();
            if (previous) await ctx.rpc("openDocument", { id: previous }).catch(() => undefined);
          }
        },
      };
    }
  }
  // Salir del texto sin Esc: cada salida real guarda lo escrito (antes, un clic en el lienzo lo perdía).
  states["u9-text-exit"] = {
    about: "U9: clic en el lienzo, clic derecho, otro texto, otra página, guardado en curso y ⌘B mantenido no pierden texto",
    timeout: 90_000,
    run: async (p) => {
      const name = "u9-text-exit";
      const previous = (await ctx.rpc<{ active: string }>("listDocuments", {})).active;
      const { id: docId } = await ctx.rpc<{ id: string }>("createDocument", { name: "shot-u9-exit", template: "blank" });
      const node = async (id: string) => ((await ctx.rpc<{ nodes: Node[] }>("getNodes", { docId, ids: [id], detail: "full" })).nodes[0] ?? {}) as Node;
      const saved = async (id: string, text: string, onCanvas = true) => {
        const t0 = Date.now();
        // En el servidor y de vuelta en el lienzo: reabrir antes de ese eco partiría del texto anterior (conflicto avisado).
        while (Date.now() - t0 < 6000) {
          if ((await node(id)).text === text && (!onCanvas || await p.eval<boolean>(`document.querySelector('[data-jav-world] [data-jav-id="${id}"]')?.textContent === ${JSON.stringify(text)}`))) return true;
          await p.wait(100);
        }
        return false;
      };
      const type = async (id: string, text: string) => {
        ctx.expect(name, await dblclick(p, id), `se edita ${id}`);
        await p.eval(select(0, 100));
        await p.send("Input.insertText", { text });
        ctx.expect(name, await until(p, `(${EDITOR})?.textContent === ${JSON.stringify(text)}`), `se escribe «${text}»`);
      };
      const at = (id: string, dy: number) => p.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-jav-world] [data-jav-id="${id}"]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 + ${dy} }; })()`);
      const click = async (pt: { x: number; y: number }, button: "left" | "right" = "left") => {
        await ptr(p, "mouseMoved", pt.x, pt.y);
        for (const t of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type: t, x: pt.x, y: pt.y, button, buttons: t === "mousePressed" ? (button === "left" ? 1 : 2) : 0, clickCount: 1, pointerType: "mouse" });
      };
      const toast = `!!document.querySelector('[role="region"][aria-label="Avisos"]')?.textContent?.includes('No se guardó el texto')`;
      try {
        for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
        await ctx.rpc("batch", { docId, ops: [
          { op: "insert", node: { id: "x-a", type: "text", x: 40, y: 40, width: 420, fontSize: 28, color: "#7c3aed", text: "Uno" } },
          { op: "insert", node: { id: "x-b", type: "text", x: 40, y: 240, width: 420, fontSize: 28, color: "#7c3aed", text: "Dos" } },
          { op: "insert", node: { id: "x-c", type: "frame", name: "Botón", reusable: true, x: 520, y: 40, width: 240, padding: 12, layout: "vertical", fill: "#f4f4f5", componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Comprar" }], children: [
            { id: "x-c-label", type: "text", fontSize: 20, color: "#111111", text: "Comprar", bind: { text: "label" } },
          ] } },
          { op: "insert", node: { id: "x-i", type: "instance", ref: "x-c", x: 520, y: 240 } },
          { op: "addPage", id: "x-p2", name: "Otra" },
        ], agent: "ui-shots" });
        await p.reload();
        ctx.expect(name, await until(p, `!!document.querySelector('[data-jav-world] [data-jav-id="x-b"]')`), "los textos aparecen");

        await type("x-a", "Clic fuera");
        await click(await at("x-a", 90));
        ctx.expect(name, await saved("x-a", "Clic fuera"), "un clic en el lienzo vacío guarda lo escrito");
        ctx.expect(name, await until(p, `!${EDITOR}`), "y cierra la edición");

        await type("x-a", "Clic derecho");
        await click(await at("x-a", 90), "right");
        ctx.expect(name, await saved("x-a", "Clic derecho"), "el clic derecho guarda lo escrito");
        await p.key("Escape", "Escape", 27);

        await type("x-a", "Hacia otro texto");
        ctx.expect(name, await dblclick(p, "x-b"), "doble clic en otro texto lo abre");
        ctx.expect(name, await saved("x-a", "Hacia otro texto"), "y el anterior queda guardado");
        await key(p, "Escape", "Escape", 27);
        ctx.expect(name, await until(p, `!${EDITOR}`), "Esc cierra el segundo texto");

        // Formato en curso (el envío sale tarde) y más texto antes del clic: se guardan los dos.
        await p.eval(`(() => { const send = WebSocket.prototype.send; window.__xSend = send; WebSocket.prototype.send = function (d) { if (typeof d === "string" && d.includes('"type":"ops"')) { setTimeout(() => send.call(this, d), 700); return; } return send.call(this, d); }; })()`);
        await type("x-a", "Con formato");
        await p.eval(select(0, 3));
        await key(p, "b", "KeyB", 66, undefined, META);
        await p.eval(select(11, 11));
        await p.send("Input.insertText", { text: " y cola" });
        await click(await at("x-a", 90));
        ctx.expect(name, await saved("x-a", "Con formato y cola"), "lo escrito durante un guardado en curso también llega");
        // Formatear y deshacer antes de que ese guardado termine: gana lo último que vio la persona.
        const reverted = await node("x-a");
        ctx.expect(name, await dblclick(p, "x-a"), "se edita para formatear y deshacer");
        await p.eval(select(12, 18));
        await key(p, "b", "KeyB", 66, undefined, META);
        await key(p, "z", "KeyZ", 90, undefined, META);
        await click(await at("x-a", 90));
        await p.wait(2500);
        ctx.expect(name, JSON.stringify((await node("x-a")).textRuns) === JSON.stringify(reverted.textRuns), `lo deshecho no vuelve al salir (${JSON.stringify((await node("x-a")).textRuns)})`);
        await p.eval(`WebSocket.prototype.send = window.__xSend`);
        ctx.expect(name, JSON.stringify((await node("x-a")).textRuns) === JSON.stringify([{ start: 0, end: 3, bold: true }]), "con su negrita");

        // ⌘B mantenido: una sola alternancia.
        ctx.expect(name, await dblclick(p, "x-b"), "se edita para mantener ⌘B");
        await p.eval(select(0, 3));
        for (let i = 0; i < 4; i++) await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "b", code: "KeyB", windowsVirtualKeyCode: 66, modifiers: META, ...(i ? { autoRepeat: true } : {}) });
        await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "b", code: "KeyB", windowsVirtualKeyCode: 66, modifiers: META });
        await key(p, "Escape", "Escape", 27);
        ctx.expect(name, await until(p, `!${EDITOR}`), "Esc cierra");
        ctx.expect(name, JSON.stringify((await node("x-b")).textRuns) === JSON.stringify([{ start: 0, end: 3, bold: true }]), "⌘B mantenido aplica la negrita una vez");

        // Lote aceptado cuyo resultado no se puede leer, con más texto pendiente al salir. Propio: se guarda todo.
        // Vinculado: no hay base fiable, no se envía nada más y el texto se ofrece para copiar.
        await p.eval(`(() => { const send = WebSocket.prototype.send; window.__xSend = send; window.__xOps = 0; WebSocket.prototype.send = function (d) {
          if (typeof d === "string" && d.includes('"type":"doc:confirm"')) return send.call(this, JSON.stringify({ ...JSON.parse(d), docId: "no-existe" }));
          if (typeof d === "string" && d.includes('"type":"ops"')) { window.__xOps++; setTimeout(() => send.call(this, d), 500); return; }
          return send.call(this, d); }; })()`);
        await type("x-a", "Base");
        await p.eval(select(0, 2));
        await key(p, "b", "KeyB", 66, undefined, META);
        await p.eval(select(4, 4));
        await p.send("Input.insertText", { text: " y más" });
        await click(await at("x-a", 90));
        ctx.expect(name, await saved("x-a", "Base y más"), "sin lectura de vuelta, un texto propio se guarda entero");
        await p.eval("window.__xOps = 0");
        await type("x-i/x-c-label", "Pagar");
        await p.eval(`(${EDITOR})?.blur()`);
        await p.eval(select(5, 5));
        await p.eval(`(${EDITOR})?.focus()`);
        await p.eval(select(5, 5));
        await p.send("Input.insertText", { text: " ya" });
        await click(await at("x-a", 90));
        ctx.expect(name, await until(p, `!!document.querySelector('[role="region"][aria-label="Avisos"]')?.textContent?.includes('No se guardó lo último que escribiste')`), "vinculado: se avisa y se ofrece copiar");
        ctx.expect(name, (await p.eval<number>("window.__xOps")) === 1, "sin enviar un segundo lote");
        ctx.expect(name, JSON.stringify((await node("x-i")).propValues) === JSON.stringify({ label: "Pagar" }), "queda lo aceptado");
        await p.eval(`WebSocket.prototype.send = window.__xSend`);
        await p.eval(`document.querySelector('[role="region"][aria-label="Avisos"] button[aria-label]')?.click()`);

        // Conflicto al salir con un clic: no se pisa lo ajeno y el texto se ofrece para copiar.
        await type("x-b", "Mi versión");
        await ctx.rpc("batch", { docId, ops: [{ op: "update", id: "x-b", props: { text: "Ajeno" } }], agent: "ui-shots" });
        await click(await at("x-a", 90));
        ctx.expect(name, await until(p, toast), "un conflicto al salir se avisa con «Copiar texto»");
        ctx.expect(name, (await node("x-b")).text === "Ajeno", "sin pisar el cambio ajeno");
        await ctx.shotAs(p, `${name}-conflict`);

        // Otra página con el texto a medias (lo cambia un aviso del servidor, sin perder antes el foco).
        await type("x-a", "Cambio de página");
        await ctx.rpc("setActivePage", { docId, page: "x-p2" }).catch(() => null);
        if (!(await until(p, `!${EDITOR}`, 1500))) await p.eval(`[...document.querySelectorAll('[role="treeitem"], [role="option"], button')].find((b) => b.textContent?.trim() === 'Otra')?.click()`);
        ctx.expect(name, await saved("x-a", "Cambio de página", false), "cambiar de página guarda lo escrito");
      } finally {
        await ctx.rpc("openDocument", { id: previous }).catch(() => null);
      }
    },
  };
  return states;
}
