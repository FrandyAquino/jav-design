import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

export function statesSprint10Site(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  return {
    "site-export": { about: "Download from Code, offline responsive site, fixed document identity and zero ops", timeout: 90000, run: async p => {
      const name = "site-export";
      const doc = blankDocument("Sitio de prueba aislado");
      doc.pages[0]!.children = [{ id: "site-web", type: "frame", name: "Inicio", width: 1440, height: 600, responsive: { enabled: true }, fill: "#f4f1ea", layout: "vertical", padding: 40, gap: 20, children: [
        { id: "site-title", type: "text", text: "Un sitio que viaja contigo", fontFamily: "Roboto", fontSize: 52, fill: "#172c38", breakpoints: { tablet: { fontSize: 36 }, mobile: { fontSize: 24 } } },
        { id: "site-subtitle", type: "text", text: "Imágenes, fuentes e iconos dentro. Abre index.html sin Jav.", fontFamily: "Roboto", fontSize: 16, width: "fill" },
        { id: "site-icon", type: "icon", icon: "arrow-right", width: 32, height: 32 },
      ] }];
      const { id: docId } = await rpc<{ id: string }>("importDocument", { content: JSON.stringify(doc), name: doc.name, strict: true, open: true });
      await p.reload(); await p.wait(500); await p.eval(ctx.watchOps);
      await p.click('[data-layer-id="site-web"]'); await p.tab("Código"); await p.wait(300);
      expect(name, await p.clickText("Descargar sitio estático"), "botón del panel Código");
      for (let i = 0; i < 100; i++) {
        if (await p.eval<boolean>('document.body.textContent.includes("Sitio descargado")')) break;
        await p.wait(100);
      }
      expect(name, await p.eval<boolean>('document.body.textContent.includes("Sitio descargado")'), "descarga del editor completada");
      await shotAs(p, "site-editor-downloaded");
      expect(name, (await ctx.takeOps(p)).length === 0, "la publicación no envía ops");
      await p.eval(`(() => {
        window.__siteFetch=window.fetch; window.__siteClick=HTMLAnchorElement.prototype.click; window.__siteDownloads=0;
        const gate=new Promise(r=>window.__siteRelease=r);
        window.fetch=async(...args)=>{const response=await window.__siteFetch(...args);if(String(args[0]).includes('format=site'))await gate;return response;};
        HTMLAnchorElement.prototype.click=function(){if(this.download==='index.html')window.__siteDownloads++;else window.__siteClick.call(this);};
      })()`);
      try {
        await p.clickText("Descargar sitio estático"); await p.wait(100);
        await p.click('[data-layer-id="site-title"]'); await p.wait(100);
        await p.eval("window.__siteRelease()"); await p.wait(300);
        expect(name, await p.eval<boolean>("window.__siteDownloads===0&&!document.body.textContent.includes('Sitio descargado')"), "cambiar selección cancela la descarga pendiente");
      } finally {
        await p.eval("window.fetch=window.__siteFetch;HTMLAnchorElement.prototype.click=window.__siteClick;window.__siteRelease()");
      }
      await p.click('[data-layer-id="site-web"]'); await p.wait(100);
      const out = await rpc<{ html: string; revision: string }>("exportSite", { docId, id: "site-web" });
      writeFileSync(join(ctx.out, "index.html"), out.html);
      const temp = await mkdtemp(join(await realpath(tmpdir()), "jav-site-mcp-"));
      const client = new Client({ name: "site-qa", version: "1.0.0" });
      try {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/server/mcp.ts"], cwd: resolve(import.meta.dirname, "../.."), env: { PATH: process.env.PATH ?? "", JAV_PORT: String(ctx.port) }, stderr: "pipe" }));
        const args = { docId, id: "site-web", dir: join(temp, "site") };
        const published = await client.callTool({ name: "jav_export_site", arguments: args });
        expect(name, !published.isError, "MCP real publica la carpeta");
        expect(name, await readFile(join(temp, "site", "index.html"), "utf8") === out.html, "MCP escribe el HTML completo sin recortar fuentes");
        const duplicate = await client.callTool({ name: "jav_export_site", arguments: args });
        expect(name, duplicate.isError === true, "MCP rechaza reemplazar una carpeta existente");
      } finally { await client.close(); await rm(temp, { recursive: true, force: true }); }
      await p.send("Page.navigate", { url: pathToFileURL(join(ctx.out, "index.html")).href });
      for (const width of [1440, 768, 390]) {
        await p.viewport(width, 850); await p.wait(250);
        const result = await p.eval<{ width: number; font: string; network: number; icons: number }>(`(async()=>{const d=document;await d.fonts.ready;return {width:d.body.querySelector('div').offsetWidth,font:d.defaultView.getComputedStyle([...d.querySelectorAll('div')].find(e=>e.textContent==='Un sitio que viaja contigo')).fontSize,network:d.defaultView.performance.getEntriesByType('resource').filter(e=>/^https?:/.test(e.name)).length,icons:d.querySelectorAll('svg path').length};})()`);
        expect(name, result.width === width && result.font === `${width === 1440 ? 52 : width === 768 ? 36 : 24}px`, `responsive real a ${width}px`);
        expect(name, result.network === 0 && result.icons > 0, "sin recursos de red y con icono SVG");
        await shotAs(p, `site-${width}`);
      }
      await p.viewport(); await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/?view=editor` }); await p.wait(500); await p.tab("Código");
      await p.click('[data-layer-id="site-title"]'); await p.wait(150);
      expect(name, await p.eval<boolean>(`[...document.querySelectorAll('button')].find(e=>e.textContent==='Descargar sitio estático')?.disabled===true`), "un hijo no publica otro alcance por accidente");
      ctx.notes[name] = "Chromium aislado: descarga UI, archivo offline a 1440/768/390, cero ops; MCP stdio real crea carpeta y rechaza reemplazo. No acredita Electron/Safari/Firefox.";
    } },
  };
}
