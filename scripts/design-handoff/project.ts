import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import type { CodeResult } from "../../src/core/export/code.ts";
import type { Candidate } from "../../src/core/handoff/componentMatch.ts";
import type { DesignAsset } from "../../src/server/api/designPayload.ts";
import type { DesignManifest } from "../../src/server/cli/compareDesign.ts";
import { inspectComponents } from "../../src/server/cli/componentInventory.ts";
import { current, materializeAssets, type LocalReader } from "../../src/server/cli/handoffAssets.ts";
import { chromeEnv, killGroup } from "../../src/server/web/chrome.ts";
import { findChrome } from "../benchmark/chrome.ts";
import { reactProjectFiles, removeReactProject, typecheckReactProject, writeReactProject } from "../check-react-export.ts";
import { LiveBrowser, until } from "../sprint16/liveBrowser.ts";
import { projectCss, projectFiles } from "./fixture.ts";

export interface Context {
  contextId: string;
  revision: string;
  docId: string;
  pageId: string;
  frameId: string;
  components: Candidate[];
  assets: DesignAsset[];
  code: CodeResult;
  status: string;
  capture: { status: string; reason?: string };
}

export async function prepareProject(reader: LocalReader, context: Context) {
  const { code, assets, components, frameId, contextId } = context;
  const card = frameId === "card";
  assert.equal(code.language, "tsx");
  assert.equal(code.filename, card ? "Tarjeta.tsx" : "Adaptable.tsx");
  assert.ok(code.css);
  const files = reactProjectFiles({
    name: code.filename.slice(0, -4), tsx: code.code, css: code.css, themeFile: "proyecto.theme.css",
    warnings: code.warnings, fonts: { googleHref: null },
  });
  files["src/main.tsx"] = files["src/main.tsx"].replace('"fit-content"', '"100%"');
  const dir = writeReactProject({ ...files, ...projectFiles });
  try {
    let component;
    if (card) {
      const target = "src/" + code.filename;
      const verified = await inspectComponents(dir, components, target);
      assert.equal(verified.matches[0]?.status, "explicit", JSON.stringify(verified));
      assert.match(code.code, /import \{ Button as RepoButton \} from "\.\/Button"/);
      const inferred = await inspectComponents(dir, components.map(c => ({ ...c, codeConnect: null })), target);
      const match = inferred.matches[0];
      assert.equal(match.status, "compatible");
      assert.deepEqual(match.mapping, verified.matches[0].mapping);
      assert.ok(match.alternatives.some(a => a.module === "./legacy/Button" && a.reasons.some(r => r.includes("label"))));
      component = { selected: verified.matches[0].mapping, alternatives: match.alternatives };

      const source = join(dir, "src");
      assert.deepEqual(assets.map(a => a.mime).sort(), ["font/woff2", "image/png"]);
      const manifest = await materializeAssets(reader, contextId, assets, source, "assets");
      // Vite resuelve la fuente de la hoja. El src relativo del <img> se resuelve junto al HTML.
      await mkdir(join(dir, "public/assets"), { recursive: true });
      for (const file of manifest.files) if (file.mime === "image/png") {
        await copyFile(join(source, "assets", file.name), join(dir, "public/assets", file.name));
      }
    }
    typecheckReactProject(dir);
    return {
      dir,
      component,
      async compile(defect = "") {
        assert.ok(await current(reader, contextId));
        await writeFile(join(dir, "src/index.css"), files["src/index.css"] + projectCss + defect);
        await build({ root: dir, configFile: false, logLevel: "warn", plugins: [react(), tailwind()] });
        return join(dir, "dist");
      },
      close: () => removeReactProject(dir),
    };
  } catch (error) {
    removeReactProject(dir);
    throw error;
  }
}

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".png": "image/png",
};

async function builtFiles(dist: string) {
  const files = new Map<string, Buffer>();
  const hash = createHash("sha256");
  for (const name of ["index.html", ...(await readdir(join(dist, "assets"))).sort().map(n => "assets/" + n)]) {
    const bytes = await readFile(join(dist, name));
    files.set("/" + name, bytes);
    hash.update(name + ":" + bytes.length + ":").update(bytes);
  }
  return { files, id: hash.digest("hex") };
}

// Todas las cajas y el texto proceden del DOM de producción. El botón real no conoce los ids de Jav.
const measure = `(async () => {
  const root = document.querySelector("#shot > [data-jav-id]");
  const card = root.dataset.javId === "card";
  await Promise.all(Array.from(document.images, img => img.decode()));
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const rect = root.getBoundingClientRect();
  const layers = [...root.querySelectorAll("[data-jav-id]")].map(el => [el.dataset.javId, el]);
  const button = root.querySelector('button[data-component="project"]');
  if (card) {
    if (!button || button.innerText !== "Guardar") throw Error("No se montó el botón real del proyecto");
    layers.push(["save", button], ["save/label", button.querySelector("span")]);
  }
  const regions = layers.map(([name, el]) => {
    const r = el.getBoundingClientRect();
    return { name, text: el.innerText, box: {
      x: Math.round(r.x - rect.x), y: Math.round(r.y - rect.y),
      width: Math.round(r.width), height: Math.round(r.height),
    } };
  });
  const font = [...document.fonts].find(f => f.family.includes("PruebaLocal") && f.status === "loaded");
  const ready = !card || (font?.weight === "100 900" && document.images[0]?.naturalWidth === 24 &&
    [button, root.querySelector('[data-jav-id="title"]')].every((e, i) => {
      const style = getComputedStyle(e);
      return style.fontFamily.includes("PruebaLocal") && style.fontWeight === (i ? "700" : "400");
    }));
  return {
    clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 },
    measurement: {
      frameId: root.dataset.javId, theme: {}, viewportWidth: innerWidth, scale: devicePixelRatio,
      width: rect.width, height: rect.height, regions, crop: "element", resourcesReady: Boolean(ready),
      overflow: root.scrollWidth > root.clientWidth || root.scrollHeight > root.clientHeight,
      clipped: regions.some(({ box: b }) => b.x < 0 || b.y < 0 || b.x + b.width > rect.width || b.y + b.height > rect.height),
    }
  };
})()`;

/** Perfil aparte. El único origen permitido publica exactamente los archivos de dist del proyecto temporal. */
export async function openProjectBrowser(tmp: string, debugPort: number, port: number) {
  const origin = "http://127.0.0.1:" + port;
  let files = new Map<string, Buffer>();
  const server = createServer((req, res) => {
    const path = req.url?.split("?")[0] ?? "";
    const content = files.get(path);
    if (!content || req.headers.host !== "127.0.0.1:" + port) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": mime[extname(path)], "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'",
    }).end(content);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const chrome = spawn(findChrome(), [
    "--headless=new", "--no-first-run", "--disable-extensions", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--no-default-browser-check", "--use-mock-keychain",
    "--proxy-server=http://127.0.0.1:0", "--proxy-bypass-list=<-loopback>;127.0.0.1:" + port,
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--user-data-dir=" + join(tmp, "project"),
    "--remote-debugging-port=" + debugPort, "about:blank",
  ], { stdio: "ignore", detached: true, env: chromeEnv(tmp, process.platform, process.env) });
  let page: LiveBrowser | undefined;
  const close = async () => {
    page?.close();
    server.closeAllConnections();
    server.close();
    if (chrome.exitCode === null && !chrome.signalCode) {
      const exit = once(chrome, "exit", { signal: AbortSignal.timeout(3000) });
      killGroup(chrome, process.platform);
      await exit;
    }
  };
  try {
    const app = page = await LiveBrowser.connect(debugPort);
    return {
      close,
      async capture(dist: string, context: Context, width: number) {
        const build = await builtFiles(dist);
        files = build.files;
        await app.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
        const url = origin + "/index.html?build=" + build.id + "&width=" + width;
        await app.send("Page.navigate", { url });
        await until(() => app.evaluate<boolean>(`location.href === ${JSON.stringify(url)} && document.readyState === "complete" && !!document.querySelector("#shot > [data-jav-id]")`),
          15_000, "el proyecto compilado");
        const { clip, measurement } = await app.evaluate<{ clip: object; measurement: Omit<DesignManifest,
          "contextId" | "revision" | "buildId" | "buildIdAfter"> }>(measure);
        const shot = await app.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
        const manifest: DesignManifest = { ...measurement, contextId: context.contextId, revision: context.revision,
          buildId: build.id, buildIdAfter: (await builtFiles(dist)).id };
        return { image: Buffer.from(shot.data, "base64"), manifest };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
