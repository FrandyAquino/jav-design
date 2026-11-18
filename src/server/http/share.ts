import type { IncomingMessage, ServerResponse } from "node:http";
import { SHARE_ACTIONS_MARK } from "../../core/export/shareHtml.ts";
import type { ShareStore } from "../share/store.ts";
import { analyticsViewer } from "../share/analyticsViewer.ts";
import { rawPath } from "./respond.ts";

// ── Snapshots compartidos (Sprint 7) ─────────────────────────────────────
// GET|HEAD /s/<token> (ver) y /s/<token>/download (descargar). Se compara la ruta cruda: `..`, `%2e`, mayúsculas
// en `/S/`, barras de más o cualquier otra forma no casan nunca. Malformado, desconocido y revocado dan **el mismo**
// 404. La respuesta va en un sandbox sin scripts ni mismo origen (origen opaco: no puede leer nada de Jav), con un
// CSP que solo admite estilos en línea e imágenes y fuentes `data:`; `allow-downloads` para el botón de descarga.

const ROUTE = /^\/s\/([A-Za-z0-9_-]{43})(\/download)?$/;

/** CSP de la respuesta (la del `<meta>` del archivo, más lo que solo vale en cabecera). */
export const SHARE_RESPONSE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "sandbox allow-downloads",
].join("; ");

export const isShareRoute = (req: IncomingMessage, url: URL) => rawPath(req).startsWith("/s/") || url.pathname.startsWith("/s/");

function baseHeaders(res: ServerResponse) {
  // Pisan las de `securityHeaders` (el CSP del editor no vale aquí).
  res.setHeader("Content-Security-Policy", SHARE_RESPONSE_CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
}

/** El 404 de todo lo que no es un snapshot activo: mismo estado, cabeceras y cuerpo. */
function gone(res: ServerResponse) {
  baseHeaders(res);
  const body = Buffer.from("no encontrado", "utf8");
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "content-length": String(body.byteLength) });
  res.end(body);
}

/** `Content-Disposition` con un nombre ASCII de reserva y el nombre UTF-8 (RFC 6266/5987). */
export function attachmentHeader(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "snapshot.html";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** Botón de descarga de la vista (solo en la respuesta de ver; el archivo descargado no lo lleva). */
const downloadButton = (token: string) => `<a class="jav-dl" href="/s/${token}/download" download>Descargar HTML</a>`;

export function createShareHandler(shares: Pick<ShareStore, "read"> & Partial<Pick<ShareStore, "analyticsFrames" | "analyticsEvent">>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const tracked = /^\/s\/([A-Za-z0-9_-]{43})\/(view|events)$/.exec(rawPath(req));
    if (tracked) {
      const token = tracked[1]!;
      if (tracked[2] === "events") {
        if (req.method !== "POST" || req.headers.origin !== `http://${req.headers.host}` || req.headers["content-type"] !== "application/json" || !shares.analyticsEvent) return gone(res);
        let body = "";
        const deadline = setTimeout(() => req.destroy(), 5000);
        try {
          for await (const chunk of req) {
            body += chunk.toString("utf8");
            if (Buffer.byteLength(body) > 2048) { gone(res); req.resume(); return; }
          }
          const data: unknown = JSON.parse(body);
          if (!data || typeof data !== "object" || Array.isArray(data)) return gone(res);
          const result = await shares.analyticsEvent(token, data as Record<string, unknown>);
          baseHeaders(res);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch { if (!res.destroyed) gone(res); }
        finally { clearTimeout(deadline); }
        return;
      }
      if ((req.method !== "GET" && req.method !== "HEAD") || !shares.analyticsFrames) return gone(res);
      const found = await shares.read(token).catch(() => null);
      const frames = found ? await shares.analyticsFrames(token).catch(() => null) : null;
      if (!found || !frames) return gone(res);
      const viewer = analyticsViewer(token, found.record.title, frames);
      baseHeaders(res);
      res.setHeader("Content-Security-Policy", viewer.csp);
      res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": String(viewer.html.length) });
      res.end(req.method === "HEAD" ? undefined : viewer.html);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return gone(res);
    const m = ROUTE.exec(rawPath(req));
    if (!m) return gone(res);
    const token = m[1]!;
    const found = await shares.read(token).catch(() => null);
    if (!found) return gone(res);
    baseHeaders(res);
    let body: Buffer;
    const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
    if (m[2]) {
      body = found.html;
      headers["content-disposition"] = attachmentHeader(found.record.fileName);
    } else {
      // El token ya está validado (43 caracteres base64url): no hace falta escaparlo.
      body = Buffer.from(found.html.toString("utf8").replace(SHARE_ACTIONS_MARK, downloadButton(token)), "utf8");
      headers["content-disposition"] = "inline";
    }
    headers["content-length"] = String(body.byteLength);
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  };
}
