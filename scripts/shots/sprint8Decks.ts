/** Spec 038: escenarios registrados, sin abrir navegadores ni proveedores al importar. */
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";
interface Helpers {
  ctx: S8Ctx;
  createFixture(p: Page): Promise<string>;
  st(about: string, run: (p: Page) => Promise<void>): S8State;
}
export function deckStates({ ctx, createFixture, st }: Helpers): Record<string, S8State> {
  return {
    "present-deck-templates": st("Cuatro plantillas desde Diapositivas; cada inserción es un lote editable", async (p) => {
      const name = "present-deck-templates";
      await createFixture(p);
      await p.clickText("Plantillas y deck desde brief");
      for (const [value, label] of [["portada", "Portada"], ["seccion", "Sección"], ["contenido", "Contenido"], ["cierre", "Cierre"]]) {
        // El picker nativo de macOS no se conduce con clics sintéticos + Home/ArrowDown.
        await p.eval(`(() => { const e = document.querySelector('select[aria-label="Plantilla de diapositiva"]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await p.wait(100);
        await p.eval(`(() => { const e = document.querySelector('input[aria-label="Título de plantilla"]'); e.focus(); e.select(); })()`);
        await p.send("Input.insertText", { text: `Prueba ${label}` });
        await p.clickText("Insertar plantilla");
        await p.wait(200);
      }
      const ops = await ctx.takeOps(p);
      ctx.expect(name, ops.filter((o) => o.intent === "Insertar plantilla").length === 4, "cuatro lotes de plantilla");
      ctx.expect(name, (await p.eval<number>(`document.querySelectorAll('[role="option"][aria-label*="Prueba"]').length`)) === 4, "cuatro diapositivas nuevas");
      for (const label of ["Portada", "Sección", "Contenido", "Cierre"]) ctx.expect(name, await p.eval<boolean>(`[...document.querySelectorAll('[role="option"]')].some(e => e.getAttribute('aria-label')?.includes(${JSON.stringify(`${label} · Prueba ${label}`)}))`), `plantilla ${label} con título propio`);
      await ctx.shotAs(p, name);
      await p.eval(`localStorage.setItem('jav.panel.layers', '240')`);
      await p.reload();
      await p.tab("Diapositivas");
      await p.clickText("Plantillas y deck desde brief");
      await p.viewport(600, 800);
      // 240 px de contenido más el margen de la hoja (content-box, 10 px por lado).
      const stray = await p.eval<string[]>(`(() => { const panel = document.querySelector('[aria-label="Capas, librerías y diapositivas"]'); const r = panel.getBoundingClientRect(); const out = [...panel.querySelectorAll('select,input,textarea')].filter(e => { const b = e.getBoundingClientRect(); return b.left < r.left || b.right > r.right + 1; }).map(e => (e.getAttribute('aria-label') || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().right)); return Math.abs(r.width - 260) <= 1 ? out : ['ancho ' + r.width, ...out]; })()`);
      ctx.expect(name, stray.length === 0, `controles dentro del panel de 240 px en ventana de 600 px${stray.length ? ` (${stray.join(", ")})` : ""}`);
      await ctx.shotAs(p, `${name}-panel-240-window-600`);
    }),
    "present-deck-brief": st("Preparar brief rellena chat sin enviar ni lanzar proveedor", async (p) => {
      const name = "present-deck-brief";
      await createFixture(p);
      await p.tab("Agente");
      for (let attempt = 0; attempt < 40 && !await p.eval<boolean>(`!!document.querySelector('[data-jav-model-trigger]')`); attempt++) await p.wait(100);
      ctx.expect(name, await p.click('button[data-jav-model-trigger]'), "abre el selector de modelo");
      await p.clickText("GPT-6.1 Sol");
      await p.key("Escape", "Escape", 27);
      await p.clickText("Plantillas y deck desde brief");
      await p.click('textarea[aria-label="Brief del deck"]');
      await p.eval(`document.querySelector('textarea[aria-label="Brief del deck"]').focus()`);
      await p.send("Input.insertText", { text: "Presentar una propuesta al equipo, con datos por confirmar y un siguiente paso." });
      await p.clickText("Preparar en el chat");
      await p.wait(300);
      const draft = await p.eval<string>(`[...document.querySelectorAll('textarea')].map((e) => e.value).find((s) => s.includes('Crea un deck editable')) ?? ''`);
      ctx.expect(name, draft.includes("Destino fijo docId=") && draft.includes("datos por confirmar"), "brief y destino explícitos en el compositor");
      ctx.expect(name, await p.eval<boolean>(`document.querySelector('button[data-jav-model-trigger]')?.textContent.includes('GPT-6.1 Sol') ?? false`), "conserva Codex seleccionado, sin enviar");
      ctx.expect(name, (await ctx.takeOps(p)).length === 0, "preparar no muta documentos");
      await ctx.shotAs(p, name);
    }),
  };
}
