import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { frameAncestorsDirective } from "../ide/framePolicy.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json",
  // Spec 034 · D9: ORT (quitar fondo) carga su `.mjs` y su `.wasm` de `dist/assets/`, nunca de un CDN.
  ".mjs": "text/javascript", ".wasm": "application/wasm",
};

/**
 * `frameAncestors`: solo lo pasa el servidor de una sesión de la extensión IDE (orígenes exactos de sus webviews,
 * validados otra vez aquí). Sin ella, como siempre, `frame-ancestors 'none'`.
 */
export function securityHeaders(res: ServerResponse, host: string, frameAncestors?: readonly string[]) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", [
    // `'wasm-unsafe-eval'` (spec 034 · D9, R6): solo deja compilar WebAssembly (de 'self'); nunca `eval` de JS.
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: http: https:",
    "media-src blob:",
    // Sin Google aquí a propósito (spec 011 · D4): sus fuentes llegan por /api/fonts/… (proxy local con caché),
    // así funcionan sin red, html-to-image las puede incrustar en capturas y el navegador no habla con terceros.
    // Las fuentes propias del documento van en `data:`.
    "font-src 'self' data:",
    // Remote images are supported in documents and fetched by html-to-image for captures.
    `connect-src 'self' http: https: ws://${host}`, "object-src 'none'", "base-uri 'none'",
    `frame-ancestors ${frameAncestorsDirective(frameAncestors)}`, "form-action 'none'",
  ].join("; "));
}

/** Stream files instead of retaining a complete buffer per request. Hashed assets survive reloads. */
export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, pathname: string) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" });
    res.end();
    return;
  }
  let dir: string;
  try { dir = await realpath(root); }
  catch {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("Jav Design: el editor no está compilado. Ejecuta `npm run dev` o `npm start`.");
    return;
  }
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); }
  catch { res.writeHead(400); res.end(); return; }
  const candidate = resolve(dir, `.${decoded}`);
  if (candidate !== dir && !candidate.startsWith(dir + sep)) { res.writeHead(403); res.end(); return; }
  const file = await realpath(extname(candidate) ? candidate : resolve(dir, "index.html")).catch(() => null);
  if (!file) { res.writeHead(404); res.end(); return; }
  if (!file.startsWith(dir + sep)) { res.writeHead(403); res.end(); return; }
  const info = await stat(file);
  if (!info.isFile()) { res.writeHead(404); res.end(); return; }
  const etag = `W/"${info.size.toString(16)}-${info.mtimeMs.toString(16)}"`;
  res.setHeader("ETag", etag);
  res.setHeader("Cache-Control", /\/assets\/[^/]+-[\w-]{8,}\.[\w]+$/.test(file) ? "public, max-age=31536000, immutable" : "no-cache");
  res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
  if (req.headers["if-none-match"] === etag) { res.writeHead(304); res.end(); return; }
  res.setHeader("Content-Length", info.size);
  if (req.method === "HEAD") { res.end(); return; }
  await pipeline(createReadStream(file), res);
}
