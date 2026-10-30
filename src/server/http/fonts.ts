import type { IncomingMessage, ServerResponse } from "node:http";
import type { GoogleFontCache } from "../storage/fontCache.ts";
import type { AccessPolicy } from "./access.ts";
import { json, rawPath } from "./respond.ts";

// ── Google Fonts vía el servidor local (spec 011 · D4) ─────────────────
// GET|HEAD /api/fonts/google/<slug>.css[?preview=1] y /api/fonts/google/files/<32hex>.woff2.
// Las rutas se comparan con la ruta cruda (sin decodificar): `..`, `%2e%2e` o mayúsculas no casan nunca.

const CSS_PATH = /^\/api\/fonts\/google\/([a-z0-9-]{1,64})\.css$/;
const FILE_PATH = /^\/api\/fonts\/google\/files\/([a-f0-9]{32})\.woff2$/;
/** Peticiones del propio editor (o escritas a mano): otra web no hace que el servidor descargue fuentes. */
const SAME_ORIGIN_FETCH = new Set(["same-origin", "none"]);

export const isFontRoute = (req: IncomingMessage, url: URL) =>
  url.pathname.startsWith("/api/fonts/") || rawPath(req).startsWith("/api/fonts/");

export function createFontsHandler(fonts: Pick<GoogleFontCache, "css" | "file">, access: AccessPolicy) {
  return async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 404, { ok: false, reason: "not-found" });
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    if ((origin !== undefined && !access.isAllowedOrigin(origin)) || (typeof site === "string" && !SAME_ORIGIN_FETCH.has(site))) {
      return json(res, 403, { ok: false, reason: "forbidden" });
    }
    const path = rawPath(req);

    const css = CSS_PATH.exec(path);
    if (css) {
      const query = url.searchParams;
      // Solo `preview=1`: cualquier otro parámetro no cambia nada (nunca llega a Google).
      const result = await fonts.css(css[1], query.get("preview") === "1");
      if ("reason" in result) return json(res, result.reason === "not-found" ? 404 : 503, { ok: false, reason: result.reason });
      const body = Buffer.from(result.css, "utf8");
      res.writeHead(200, {
        "content-type": "text/css; charset=utf-8",
        "content-length": String(body.byteLength),
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
      });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }

    const file = FILE_PATH.exec(path);
    if (file) {
      const bytes = await fonts.file(file[1]);
      if (!bytes) return json(res, 404, { ok: false, reason: "not-found" });
      res.writeHead(200, {
        "content-type": "font/woff2",
        "content-length": String(bytes.byteLength),
        "cache-control": "public, max-age=31536000, immutable",
        "cross-origin-resource-policy": "same-origin",
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : bytes);
      return;
    }

    return json(res, 404, { ok: false, reason: "not-found" });
  };
}
