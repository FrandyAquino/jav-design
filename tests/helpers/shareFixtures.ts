// Sprint 7 · fixtures de snapshots compartidos: documento con todo lo que hay que incrustar (imágenes `data:`,
// fuentes de Google y propias, iconos de las tres familias, vectores, textos hostiles) y una caché de Google Fonts
// sembrada en una carpeta temporal y **sin red** (offline), con woff2 reales de `@fontsource-variable/inter`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { createAccessPolicy } from "../../src/server/http/access.ts";
import { createShareHandler, isShareRoute } from "../../src/server/http/share.ts";
import { securityHeaders } from "../../src/server/http/static.ts";
import type { ShareStore } from "../../src/server/share/store.ts";
import { GoogleFontCache, rebuildGoogleCss } from "../../src/server/storage/fontCache.ts";

const ROOT = resolve(import.meta.dirname, "../..");
export const WOFF2_LATIN = readFileSync(join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-latin-standard-normal.woff2"));
export const WOFF2_LATIN_ITALIC = readFileSync(join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-latin-standard-italic.woff2"));
export const WOFF2_GREEK = readFileSync(join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-greek-ext-standard-normal.woff2"));

/** PNG 1×1 rojo. */
export const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
/** SVG subido (dato hostil: un script dentro que en `<img>`/CSS no se ejecuta). */
export const SVG_DATA = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10" fill="blue"/></svg>').toString("base64")}`;

export const HOSTILE = `</div><script>alert(1)</script><img src=x onerror=alert(2)> url(http://evil.example/x) "'\`\\ <!-- -->`;

/** Documento con dos páginas, una página oculta de librería y todo lo que hay que incrustar. */
export function richDocument(name = `Doc ${HOSTILE}`): JavDocument {
  const doc = blankDocument(name);
  doc.fonts = { "f-0123456789ab": { family: "Mi Fuente", weight: 400, style: "normal", format: "woff2", data: WOFF2_LATIN.toString("base64"), file: "mi.woff2" } };
  const page1 = doc.pages[0]!;
  page1.name = `Inicio ${HOSTILE}`.slice(0, 60);
  page1.children = [
    {
      id: "hero",
      type: "frame",
      name: `Hero ${HOSTILE}`,
      x: -120,
      y: -40,
      width: 480,
      height: 360,
      fill: "#ffffff",
      layout: "vertical",
      gap: 8,
      padding: 16,
      children: [
        { id: "t-inter", type: "text", text: `Hola ${HOSTILE}`, fontSize: 18 },
        { id: "t-italic", type: "text", text: "Cursiva", fontStyle: "italic", fontWeight: 600 },
        { id: "t-lobster", type: "text", text: "Lobster", fontFamily: "Lobster", fontSize: 22 },
        { id: "t-own", type: "text", text: "Propia", fontFamily: "Mi Fuente" },
        { id: "t-api", type: "text", text: "enlace interno", href: "/api/rpc" },
        { id: "t-local", type: "text", text: "enlace local", href: "http://127.0.0.1:4573/api/export" },
        { id: "t-ext", type: "text", text: "enlace externo", href: "https://example.com/ok" },
        { id: "ic-lucide", type: "icon", icon: "arrow-right" },
        { id: "ic-material", type: "icon", icon: "home", iconSet: "material" },
        { id: "ic-phosphor", type: "icon", icon: "heart", iconSet: "phosphor" },
        { id: "img", type: "image", name: "Foto", src: PNG, width: 40, height: 40 },
        { id: "img-svg", type: "image", name: "Logo SVG", src: SVG_DATA, width: 40, height: 40 },
        {
          id: "vec",
          type: "path",
          name: "Flecha",
          width: 100,
          height: 50,
          viewBox: [0, 0, 100, 50],
          paths: [{ points: [{ x: 0, y: 50 }, { x: 100, y: 0 }] }],
          fill: "#FF0000",
          stroke: { color: "#14131A", width: 2 },
        },
      ],
    } as unknown as JavNode,
  ];
  doc.pages.push({ id: "p-two", name: "Segunda", background: "#101010", children: [{ id: "t-two", type: "text", text: "Página dos", x: 10, y: 10, fill: "#ffffff" } as JavNode] });
  doc.pages.push({ id: "p-lib", name: "Librería", library: "lib-x", children: [{ id: "t-lib", type: "text", text: "OCULTA-LIB", x: 0, y: 0 } as JavNode] });
  return doc;
}

const GOOGLE_SOURCE: Record<string, { family: string; css: string; files: Record<string, Buffer> }> = {
  inter: {
    family: "Inter",
    css: [
      "@font-face { font-family: 'Inter'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/inter/v1/latin.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+2000-206F; }",
      "@font-face { font-family: 'Inter'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/inter/v1/greek.woff2) format('woff2'); unicode-range: U+0370-03FF; }",
      "@font-face { font-family: 'Inter'; font-style: italic; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/inter/v1/latin-italic.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+2000-206F; }",
    ].join("\n"),
    files: {
      "https://fonts.gstatic.com/s/inter/v1/latin.woff2": WOFF2_LATIN,
      "https://fonts.gstatic.com/s/inter/v1/greek.woff2": WOFF2_GREEK,
      "https://fonts.gstatic.com/s/inter/v1/latin-italic.woff2": WOFF2_LATIN_ITALIC,
    },
  },
  lobster: {
    family: "Lobster",
    css: "@font-face { font-family: 'Lobster'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/lobster/v1/latin.woff2) format('woff2'); unicode-range: U+0000-00FF; }",
    files: { "https://fonts.gstatic.com/s/lobster/v1/latin.woff2": WOFF2_LATIN },
  },
};

/**
 * `GoogleFontCache` real en `dir`, sembrada como la deja una descarga (hoja reconstruida + woff2 por id) y
 * **offline**: cualquier intento de red falla la prueba. `families` limita qué familias se siembran.
 */
export function seededFontCache(dir: string, families: string[] = Object.keys(GOOGLE_SOURCE)): { cache: GoogleFontCache; fetches: string[] } {
  mkdirSync(join(dir, "css"), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, "files"), { recursive: true, mode: 0o700 });
  for (const slug of families) {
    const src = GOOGLE_SOURCE[slug]!;
    const rebuilt = rebuildGoogleCss(src.css, src.family);
    writeFileSync(join(dir, "css", `${slug}.css`), rebuilt.css, { mode: 0o600 });
    for (const [id, url] of rebuilt.files) writeFileSync(join(dir, "files", `${id}.woff2`), src.files[url]!, { mode: 0o600 });
  }
  const fetches: string[] = [];
  const cache = new GoogleFontCache({
    dir,
    offline: true,
    fetch: (async (url: string) => {
      fetches.push(String(url));
      throw new Error("sin red en las pruebas");
    }) as unknown as typeof fetch,
  });
  return { cache, fetches };
}

/**
 * Servidor HTTP real con la composición que pide la receta de integración del router: política de Host, cabeceras
 * de seguridad del editor y la ruta `/s/…` antes del fallback del SPA (aquí, un 200 «spa» para detectar fugas).
 */
export async function startShareServer(shares: () => Pick<ShareStore, "read">): Promise<{ server: Server; port: number; close: () => Promise<void> }> {
  let port = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const access = createAccessPolicy(port, null);
      if (!access.isAllowedHost(req.headers.host)) {
        res.writeHead(421);
        res.end();
        return;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      securityHeaders(res, req.headers.host!);
      if (isShareRoute(req, url)) return await createShareHandler(shares())(req, res);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("spa");
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
  // Cierra también las conexiones keep-alive (un navegador de QA las deja abiertas y `close` esperaría para siempre).
  return { server, port, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) };
}

export interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** Petición con la ruta cruda (sin normalizar). */
export function httpRaw(port: number, method: string, path: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}
