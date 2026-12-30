import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { unsafePort } from "../safePorts.ts";
import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * U10 · Recibo de importación web: una importación real (Chrome aislado contra una página local con dos imágenes
 * rotas y un texto canario), recibo en el inspector, seleccionar por teclado con retorno del foco, capa eliminada
 * con error accesible y reemplazo confirmado con un ⌘Z. Claro/oscuro y ancho/estrecho.
 */

const CANARY = "CANARIO-u10";
const PAGE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${CANARY}</title><style>body{margin:0;font-family:sans-serif;background:#fafafa}main{padding:32px;display:flex;gap:16px;flex-wrap:wrap}img{width:160px;height:120px;border-radius:8px}</style></head>
<body><main><h1>${CANARY} tienda</h1><img src="/falta-1.png" alt="${CANARY}"><img src="/falta-2.png" alt="${CANARY}"></main></body></html>`;
// PNG 1×1 válido para el reemplazo local.
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4+vw1AAVsArjSAflTAAAAAElFTkSuQmCC";

async function serve(): Promise<{ server: Server; port: number }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const server = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/tienda")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(PAGE);
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const { port } = server.address() as AddressInfo;
    if (!unsafePort({ fixture: port })) return { server, port };
    server.close();
  }
  throw new Error("u10: no hay un puerto libre seguro para la página de prueba");
}

async function setTheme(p: S8Page, theme: "light" | "dark") {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(300);
}

const until = async (p: S8Page, expr: string, ms = 10000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(expr)) return true;
    await p.wait(200);
  }
  return false;
};

/** Pulsa «Reemplazar…» del recurso y entrega un PNG al selector (el diálogo nativo no se abre sin ventana). */
const pickFor = (target: string, before = "") =>
  `(async () => { const row = document.querySelector('[data-receipt-target="${target}"]').parentElement; row.querySelector('button[aria-label^="Reemplazar"]').click(); ${before} const input = document.querySelector('input[type=file][accept^="image/png"]'); const bytes = Uint8Array.from(atob("${PNG_B64}"), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([bytes], "local.png", { type: "image/png" })); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`;

const receiptSection = `[...document.querySelectorAll('.jav-panel-section')].find((s) => s.querySelector('.jav-section-toggle')?.textContent?.includes('Recibo de importación'))`;

export function statesImportReceipt(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) {
    for (const narrow of [false, true]) {
      const name = `u10-receipt-${theme}${narrow ? "-narrow" : ""}`;
      states[name] = {
        about: `U10: importar una web local real, recibo en el inspector, teclado, capa eliminada y reemplazo con ⌘Z (${theme}${narrow ? ", estrecho" : ""})`,
        timeout: 120_000,
        run: async (p) => {
          const { server, port } = await serve();
          // Los estados siguientes trabajan sobre el documento activo: se devuelve el que había al terminar.
          const previous = (await ctx.rpc<{ active: string }>("listDocuments", {})).active;
          try {
            for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
            const { id: docId } = await ctx.rpc<{ id: string }>("createDocument", { name: `shot-u10-${theme}${narrow ? "-n" : ""}`, template: "blank" });
            await p.viewport(...(narrow ? [960, 760] as const : []));
            const result = await ctx.rpc<{ id: string; origin: string }>("importWeb", { url: `http://localhost:${port}/tienda/privada?token=abc123#pedido`, docId, agent: "Claude" });
            await p.reload();
            ctx.expect(name, await until(p, `!!document.querySelector('[data-jav-world] [data-jav-id="${result.id}"]')`), "el frame importado se pinta");
            await p.eval(`(() => { for (const side of ["left", "right"]) [...document.querySelectorAll('[data-panel-toggle="' + side + '"]')].find((b) => b.getAttribute("aria-expanded") === "false" && b.getClientRects().length)?.click(); })()`);
            await p.eval(`(() => { const el = document.querySelector('[data-layer-id="${result.id}"]'); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return !!el; })()`);
            ctx.expect(name, await until(p, `!!${receiptSection}`), "aparece la sección «Recibo de importación»");
            const text = await p.eval<string>(`${receiptSection}?.textContent ?? ""`);
            ctx.expect(name, text.includes(`http://localhost:${port}`) && !/tienda|privada|token|abc123|pedido|CANARIO/.test(text), `el recibo solo muestra el origen: «${text.slice(0, 200)}»`);
            ctx.expect(name, text.includes("Recursos ausentes (2)") && text.includes("Imágenes no disponibles: 2"), "dos recursos ausentes enlazados");
            await setTheme(p, theme);
            await p.eval(`${receiptSection}?.scrollIntoView({ block: "start" })`);
            await ctx.shotAs(p, `${name}-receipt`);

            // Teclado: Enter en el primer recurso selecciona la capa y el foco vuelve al recibo.
            await p.eval(`document.querySelector('[data-receipt-target]')?.focus()`);
            const first = await p.eval<string>(`document.querySelector('[data-receipt-target]')?.dataset.receiptTarget ?? ""`);
            await p.key("Enter", "Enter", 13);
            await p.wait(600);
            const selected = await p.eval<string>(`[...document.querySelectorAll('[aria-label^="Copiar id "]')].map((b) => b.getAttribute("aria-label").slice(10)).join(",")`);
            ctx.expect(name, selected === first, `selección tras Enter: «${selected}» (esperado ${first})`);
            const focus = await p.eval<string>(`document.activeElement?.dataset?.receiptTarget ?? document.activeElement?.getAttribute("aria-label") ?? ""`);
            ctx.expect(name, focus === first, `el foco vuelve al recurso del recibo: «${focus}»`);
            await ctx.shotAs(p, `${name}-keyboard`);

            // Reemplazo local confirmado, y un ⌘Z lo deshace.
            const second = await p.eval<string>(`document.querySelectorAll('[data-receipt-target]')[1]?.dataset.receiptTarget ?? ""`);
            await p.eval(pickFor(second));
            ctx.expect(name, await until(p, `(${receiptSection}?.textContent ?? "").includes("Imagen reemplazada")`), "aviso de reemplazo confirmado");
            ctx.expect(name, await until(p, `(document.querySelector('[data-receipt-target="${second}"]')?.textContent ?? "").includes("Con imagen")`), "el recurso pasa a «Con imagen»");
            await p.eval(`${receiptSection}?.querySelector('[role="alert"], [role="status"]')?.scrollIntoView({ block: "center" })`);
            await ctx.shotAs(p, `${name}-replaced`);
            await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
            await p.keyMod("z", "KeyZ", 90, 4);
            ctx.expect(name, await until(p, `(document.querySelector('[data-receipt-target="${second}"]')?.textContent ?? "").includes("Falta")`), "un ⌘Z devuelve el marcador");

            // Espacio también activa el botón (sin atajos del lienzo de por medio) y el foco vuelve al recibo.
            await p.eval(`document.querySelector('[data-receipt-target="${second}"]')?.focus()`);
            await p.key(" ", "Space", 32);
            await p.wait(600);
            const spaced = await p.eval<string>(`[...document.querySelectorAll('[aria-label^="Copiar id "]')].map((b) => b.getAttribute("aria-label").slice(10)).join(",")`);
            ctx.expect(name, spaced === second, `selección tras Espacio: «${spaced}»`);
            ctx.expect(name, (await p.eval<string>(`document.activeElement?.dataset?.receiptTarget ?? ""`)) === second, "tras Espacio el foco sigue en el recurso");

            // Archivo ilegible: error accesible, nada enviado y el foco vuelve al recurso.
            await p.eval(`(window.__u10Read = File.prototype.arrayBuffer, File.prototype.arrayBuffer = () => Promise.reject(new DOMException("ilegible", "NotReadableError")), true)`);
            await p.eval(ctx.watchOps);
            await p.eval(pickFor(second));
            ctx.expect(name, await until(p, `(${receiptSection}?.querySelector('[role="alert"]')?.textContent ?? "") === "No se pudo leer el archivo. Elige otro y vuelve a intentarlo."`), "lectura rechazada → error accesible");
            await p.eval(`(File.prototype.arrayBuffer = window.__u10Read, true)`);
            ctx.expect(name, (await ctx.takeOps(p)).length === 0, "una lectura rechazada no envía nada");
            ctx.expect(name, await until(p, `document.activeElement?.dataset?.receiptTarget === "${second}"`, 3000), "tras el error el foco vuelve al recurso");
            ctx.expect(name, await p.eval<boolean>(`!document.querySelector('[data-receipt-target="${second}"]').parentElement.querySelector('button[aria-label^="Reemplazar"]').disabled`), "se puede reintentar");

            // Capa eliminada por otro actor: seleccionar avisa en español sin navegar.
            await p.eval(`document.querySelector('[data-layer-id="${result.id}"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }))`);
            await p.wait(300);
            await ctx.rpc("batch", { docId, ops: [{ op: "delete", id: first }], agent: "Claude" });
            ctx.expect(name, await until(p, `(document.querySelector('[data-receipt-target="${first}"]')?.textContent ?? "").includes("Eliminada")`), "la capa borrada aparece como «Eliminada»");
            await p.eval(`document.querySelector('[data-receipt-target="${first}"]')?.click()`);
            await p.wait(300);
            const alert = await p.eval<string>(`${receiptSection}?.querySelector('[role="alert"]')?.textContent ?? ""`);
            ctx.expect(name, alert === "La capa ya no está en este frame.", `error accesible: «${alert}»`);
            await p.eval(`${receiptSection}?.querySelector('[role="alert"], [role="status"]')?.scrollIntoView({ block: "center" })`);
            await ctx.shotAs(p, `${name}-gone`);

            // El documento cambia mientras el selector está abierto: se revalida y no se escribe nada.
            await p.eval(`document.querySelector('[data-receipt-target="${second}"]').parentElement.querySelector('button[aria-label^="Reemplazar"]').click()`);
            await ctx.rpc("batch", { docId, ops: [{ op: "delete", id: second }], agent: "Claude" });
            await until(p, `(document.querySelector('[data-receipt-target="${second}"]')?.textContent ?? "").includes("Eliminada")`);
            await p.eval(ctx.watchOps);
            await p.eval(`(() => { const input = document.querySelector('input[type=file][accept^="image/png"]'); const bytes = Uint8Array.from(atob("${PNG_B64}"), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([bytes], "local.png", { type: "image/png" })); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
            ctx.expect(name, await until(p, `(${receiptSection}?.querySelector('[role="alert"]')?.textContent ?? "") === "La capa ya no está en este frame."`), "reparación pendiente sobre capa borrada → error accesible");
            ctx.expect(name, (await ctx.takeOps(p)).length === 0, "la reparación obsoleta no envía nada");
          } finally {
            await ctx.rpc("openDocument", { id: previous }).catch(() => undefined);
            await p.viewport();
            server.close();
          }
        },
      };
    }
  }
  return states;
}
