import type { IncomingMessage, ServerResponse } from "node:http";
import type { ShareStore } from "../share/store.ts";
import { createShareHandler, isShareRoute } from "./share.ts";
import type { Rpc } from "../api/rpc.ts";
import { HOME_PREVIEW_ABORT, HOME_PREVIEW_EDITOR } from "../api/homePreview.ts";
import { PPTX_ABORT } from "../api/pptxRpc.ts";
import { CODE_ABORT } from "../api/codeRpc.ts";
import { PROPOSAL_PREVIEW_ABORT } from "../api/proposalPreview.ts";
import type { AttachmentStore } from "../storage/attachments.ts";
import type { DocStore } from "../storage/documents.ts";
import type { GoogleFontCache } from "../storage/fontCache.ts";
import type { AccessPolicy } from "./access.ts";
import { createAttachmentsHandler, isAttachmentRoute } from "./attachments.ts";
import { createExportHandler } from "./exports.ts";
import { createFontsHandler, isFontRoute } from "./fonts.ts";
import { createModelsHandler, isModelRoute, type ModelStore } from "./models.ts";
import { errorMessage, json, readBody } from "./respond.ts";
import { securityHeaders, serveStatic } from "./static.ts";

interface Deps {
  access: AccessPolicy;
  rpc: Rpc;
  store: DocStore;
  attachments: AttachmentStore;
  /** Proxy y caché de Google Fonts (`/api/fonts/…`). */
  fonts: Pick<GoogleFontCache, "css" | "file">;
  /** Modelo de «Quitar fondo» (spec 034 · S12). Sin él, `/api/models/…` da 404. */
  models?: Pick<ModelStore, "read">;
  shares?: Pick<ShareStore, "read">;
  /** Carpeta del editor compilado (`dist/`). */
  dist: string;
  frameAncestors?: () => readonly string[];
  /** Se llama tras cada RPC que termina bien (presencia de agentes). */
  onRpc?: (method: string, params: Record<string, unknown>, result: unknown) => void;
}

/** Rutas HTTP: /api/rpc (MCP y scripts), /api/attachments, /api/fonts, /api/models, /api/export, /api/health y el editor estático. */
export function createHttpHandler({ access, rpc, store, attachments, fonts, models, shares, dist, frameAncestors, onRpc }: Deps) {
  const handleShare = createShareHandler(shares ?? { read: async () => null });
  const handleAttachments = createAttachmentsHandler(attachments, access);
  const handleFonts = createFontsHandler(fonts, access);
  const handleExport = createExportHandler(rpc, store);
  const handleModels = createModelsHandler(models ?? { read: async () => null });

  async function handleRpc(req: IncomingMessage, res: ServerResponse) {
    // Header propio: un sitio de otro origen no puede mandarlo sin preflight CORS.
    if (req.headers["x-jav-client"] === undefined) return json(res, 403, { ok: false, error: "falta x-jav-client" });
    // Clientes sin navegador (MCP) no mandan Origin; si lo hay, tiene que ser el editor.
    if (req.headers.origin !== undefined && !access.isAllowedOrigin(req.headers.origin)) return json(res, 403, { ok: false, error: "origen no permitido" });
    const body = JSON.parse(await readBody(req)) as { method: string; params?: Record<string, unknown> | null };
    const method = body.method;
    const params = body.params ?? {};
    const handler = Object.hasOwn(rpc, method) ? rpc[method] : undefined;
    if (!handler) return json(res, 404, { ok: false, error: `método desconocido "${method}"` });
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.once("close", cancel);
    try {
      if (method === "getHomePreview" && (req.headers["x-jav-client"] !== "editor" || typeof req.headers.origin !== "string" || !access.isAllowedOrigin(req.headers.origin))) {
        return json(res, 403, { ok: false, error: "Las vistas previas requieren el editor del mismo origen." });
      }
      const input = method === "getHomePreview" ? { ...params, [HOME_PREVIEW_EDITOR]: true, [HOME_PREVIEW_ABORT]: controller.signal }
        : (method === "exportPresentation" || method === "exportMotion") ? { ...params, [PPTX_ABORT]: controller.signal }
        : (method === "runCode" || method === "codeSession") ? { ...params, [CODE_ABORT]: controller.signal }
        : method === "previewDesign" ? { ...params, [PROPOSAL_PREVIEW_ABORT]: controller.signal } : params;
      const result = await handler(input);
      onRpc?.(method, params, result);
      return json(res, 200, { ok: true, result });
    } catch (err) {
      return json(res, 200, { ok: false, error: errorMessage(err) });
    } finally {
      res.removeListener("close", cancel);
    }
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    if (!access.isAllowedHost(req.headers.host)) {
      res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
      res.end("Jav Design solo acepta peticiones a localhost");
      return;
    }
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      securityHeaders(res, req.headers.host!, frameAncestors?.());
      if (isShareRoute(req, url)) return await handleShare(req, res);
      if (url.pathname === "/api/rpc" && req.method === "POST") return await handleRpc(req, res);
      if (isAttachmentRoute(req, url)) return await handleAttachments(req, res, url);
      if (isFontRoute(req, url)) return await handleFonts(req, res, url);
      if (isModelRoute(req, url)) return await handleModels(req, res);
      if (url.pathname === "/api/export" && req.method === "GET") return await handleExport(res, url);
      if (url.pathname === "/api/health") return json(res, 200, await rpc.health({}));
      return await serveStatic(dist, req, res, url.pathname);
    } catch (err) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      json(res, 500, { ok: false, error: errorMessage(err) });
    }
  };
}
