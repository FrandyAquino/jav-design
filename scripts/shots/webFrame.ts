/**
 * Frame web en el lienzo: capturas del hueco sin web, del cuadro «Nuevo frame web», de una dirección rechazada y del
 * modo vivo en un navegador normal (mensaje honesto: el editor no incrusta webs). Nunca carga ninguna web: crear el
 * frame no navega y el navegador de `ui-shots` no es la app de escritorio. Fuera de `npm test`.
 */
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

const URL_A = "https://brisa-cafe.com/menu";

export function statesWebFrame(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  const until = async (p: Page, expr: string, ms: number, what: string) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await p.eval<boolean>(`(() => { try { return !!(${expr}); } catch { return false; } })()`)) return;
      await p.wait(80);
    }
    throw new Error(`no apareció: ${what}`);
  };
  const fresh = async (p: Page, name: string) => {
    for (let i = 0; i < 3; i++) await p.key("Escape");
    await rpc("createDocument", { name, template: "blank" });
    await p.reload();
    await p.tab("Diseño");
    await until(p, `document.querySelector('[data-jav-viewport]')`, 10_000, "el lienzo");
  };
  /** Pega una dirección en el lienzo como lo haría la persona (evento `paste` con `text/plain`). */
  const pasteUrl = async (p: Page, url: string) => {
    await p.eval(`(() => { document.activeElement?.blur?.(); const dt = new DataTransfer(); dt.setData("text/plain", ${JSON.stringify(url)}); const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }); window.dispatchEvent(ev); window.__webPaste = { prevented: ev.defaultPrevented, text: ev.clipboardData?.getData("text/plain"), active: document.activeElement?.tagName }; return true; })()`);
    try {
      await until(p, `document.querySelector('[data-jav-web-face]')`, 8000, "el frame web");
    } catch (err) {
      const toasts = await p.eval<string>(`[...document.querySelectorAll('[role="alert"], [role="status"]')].map((e) => e.textContent).join(" | ") + " · paste: " + JSON.stringify(window.__webPaste) + " · ids: " + [...document.querySelectorAll('[data-jav-world] [data-jav-id]')].length`);
      throw new Error(`${(err as Error).message} · avisos: ${toasts}`, { cause: err });
    }
    await p.keyMod("1", "Digit1", 49, 8);
    await p.wait(400);
  };
  return {
    "web-frame-idle": {
      about: "Frame web recién pegado: hueco con la dirección y su barra (dirección, dispositivo, acciones); sin red.",
      run: async (p) => {
        await fresh(p, "Frame web");
        await pasteUrl(p, URL_A);
        await until(p, `document.querySelector('[data-web-frame-bar]')`, 4000, "la barra del frame web");
        const bar = await p.eval<string>(`document.querySelector('[data-web-frame-bar] input')?.value ?? ""`);
        expect("web-frame-idle", bar.includes("brisa-cafe.com/menu"), `la barra enseña la dirección (${bar})`);
        const iframes = await p.eval<number>(`document.querySelectorAll('iframe').length`);
        expect("web-frame-idle", iframes === 0, "ningún iframe en el editor");
        await shotAs(p, "web-frame-idle-bar");
      },
    },
    "web-frame-prompt": {
      about: "Herramienta Web: cuadro «Nuevo frame web» y una dirección rechazada (puerto de Jav).",
      run: async (p) => {
        await fresh(p, "Frame web prompt");
        await p.click('button[aria-label="Frame web"]');
        await until(p, `document.querySelector('[role="dialog"][aria-label="Nuevo frame web"] input')`, 4000, "el cuadro");
        await shotAs(p, "web-frame-prompt-dialog");
        await p.eval(`(() => { const i = document.querySelector('#web-frame-url'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "http://127.0.0.1:4573/"); i.dispatchEvent(new Event("input", { bubbles: true })); i.form.requestSubmit(); return true; })()`);
        await until(p, `document.querySelector('#web-frame-problem')`, 4000, "el problema");
        const text = await p.eval<string>(`document.querySelector('#web-frame-problem').textContent`);
        expect("web-frame-prompt", text.length > 0, `problema: ${text}`);
        await shotAs(p, "web-frame-blocked");
        await p.key("Escape");
      },
    },
    "web-frame-live": {
      about: "Doble clic en un frame web en el navegador: mensaje honesto con «Abrir en una pestaña» y «Reproducir en el lienzo».",
      run: async (p) => {
        await fresh(p, "Frame web vivo");
        await pasteUrl(p, URL_A);
        const c = await p.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-jav-web-face]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 1 });
        for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 2 });
        await until(p, `document.querySelector('[data-web-frame-state]')`, 4000, "el estado vivo");
        const text = await p.eval<string>(`document.querySelector('[data-web-frame-state]').textContent`);
        expect("web-frame-live", /no puede mostrar la web/.test(text), "dice que el navegador no incrusta la web");
        expect("web-frame-live", (await p.eval<number>(`document.querySelectorAll('iframe').length`)) === 0, "sin iframe");
        await shotAs(p, "web-frame-live-browser");
        await p.key("Escape");
        await until(p, `!document.querySelector('[data-web-frame-state]')`, 3000, "salir con Esc");
      },
    },
  };
}
