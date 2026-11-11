/** Spec 039: escenario registrado; se ejecutará en la aceptación visual, sin proveedores reales. */
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";
import { readZipDirectory, readZipEntry } from "../../src/core/figma/zip.ts";
export function pptxStates({ ctx, createFixture, st }: { ctx: S8Ctx; createFixture(p: Page): Promise<string>; st(about: string, run: (p: Page) => Promise<void>): S8State }): Record<string, S8State> {
  return {
    "present-pptx-raster": st("PPTX: un subárbol con sombra conserva píxeles visibles y su aviso", async (p) => {
      const name = "present-pptx-raster";
      const docId = await createFixture(p);
      await ctx.rpc("batch", { docId, agent: "ui-shots", ops: [{ op: "update", id: "s8-1-b", props: { shadow: [{ x: 4, y: 4, blur: 8, color: "#00000066" }] } }] });
      await p.wait(200);
      const out = await ctx.rpc<{ pptx: string; warnings: string[] }>("exportPresentation", { docId, page: "page-1", format: "pptx" });
      const bytes = Buffer.from(out.pptx, "base64");
      const images = readZipDirectory(bytes).filter((e) => /^ppt\/media\/.+\.png$/.test(e.name));
      ctx.expect(name, images.length > 0, "contiene el raster del subárbol");
      for (const entry of images) {
        const png = readZipEntry(bytes, entry, 5 * 1024 * 1024);
        if (!png) throw new Error(`No se pudo leer ${entry.name}`);
        const visible = await p.eval<boolean>(`new Promise((resolve, reject) => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const a = g.getImageData(0, 0, c.width, c.height).data; resolve(a.some((v, i) => i % 4 === 3 && v > 0)); }; im.onerror = reject; im.src = ${JSON.stringify(`data:image/png;base64,${Buffer.from(png).toString("base64")}`)}; })`);
        ctx.expect(name, visible, `${entry.name}: conserva píxeles opacos (no un PNG transparente)`);
      }
      ctx.expect(name, out.warnings.some((w) => w.includes("rasterizado")), "avisa de la rasterización");
      await ctx.shotAs(p, name);
    }),
    "present-pptx-options": st("PPTX editable: descarga y notas del orador desactivadas por defecto", async (p) => {
      await createFixture(p);
      ctx.expect("present-pptx-options", await p.eval<boolean>(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Descargar PPTX editable')`), "descarga PPTX visible");
      ctx.expect("present-pptx-options", await p.eval<boolean>(`[...document.querySelectorAll('label')].some(l => l.textContent.includes('Incluir notas del orador') && !l.querySelector('input').checked)`), "notas opt-in");
      await ctx.shotAs(p, "present-pptx-options");
    }),
  };
}
