import type { IncomingMessage, ServerResponse } from "node:http";
import type { ShareStore } from "../share/store.ts";
import { createShareHandler, isShareRoute } from "./share.ts";
import { READ_PRESENCE, observeRead, type BeginRead } from "../api/readPresence.ts";
import { BATCH_RESULT_GUARD } from "../api/batchGuard.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { EDITOR_SIGNATURE, EXTERNAL_SIGNATURE, isPersonSignature, signatureOf } from "../../core/agents/signature.ts";
import type { Rpc } from "../api/rpc.ts";
import { HOME_PREVIEW_ABORT, HOME_PREVIEW_EDITOR } from "../api/homePreview.ts";
import { HOME_SEARCH_ABORT, HOME_SUMMARY_EDITOR } from "../api/homeSummary.ts";
import { PPTX_ABORT } from "../api/pptxRpc.ts";
import { CODE_ABORT } from "../api/codeRpc.ts";
import { PROPOSAL_PREVIEW_ABORT } from "../api/proposalPreview.ts";
import type { AttachmentStore } from "../storage/attachments.ts";
import type { DocStore } from "../storage/documents.ts";
import type { GoogleFontCache } from "../storage/fontCache.ts";
import type { AccessPolicy } from "./access.ts";
import { createAttachmentsHandler, isAttachmentRoute } from "./attachments.ts";
import { createExportHandler } from "./exports.ts";
import { createDocumentDownloadHandler, DOCUMENT_DOWNLOAD_PATH } from "./documentDownload.ts";
import { DESIGN_ABORT, DESIGN_CLI, DESIGN_CONSUMER } from "../api/designContext.ts";
import { DELIVERY_CALL, DELIVERY_TURN_HEADER, isDeliveryMethod } from "../api/deliveryCall.ts";
import { createFontsHandler, isFontRoute } from "./fonts.ts";
import { createModelsHandler, isModelRoute, type ModelStore } from "./models.ts";
import { errorMessage, json, readBody } from "./respond.ts";
import { securityHeaders, serveStatic } from "./static.ts";

interface Deps {
  sendObservation?: import("../agents/sendObservation.ts").SendObservation;
  mcpRegistration?: Pick<import("../mcpRegistration.ts").McpRegistration, "authorize">;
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
  onRead?: BeginRead;
  /** Fijar la sesión al entrar, antes de esperar el resultado o el candado. */
  observeRpc?: (method: string, params: Record<string, unknown>, trace?: string) => {
    batch?: (doc: JavDocument) => void;
    finished: (result: unknown) => void;
    read?: BeginRead;
  };
  onRpc?: (method: string, params: Record<string, unknown>, result: unknown) => void;
}

/** Rutas HTTP: /api/rpc (MCP y scripts), /api/attachments, /api/fonts, /api/models, /api/export, /api/document, /api/health y el editor estático. */
export function createHttpHandler({ access, rpc, store, attachments, fonts, models, shares, dist, frameAncestors, observeRpc, onRead, onRpc, mcpRegistration, sendObservation }: Deps) {
  const handleShare = createShareHandler(shares ?? { read: async () => null });
  const handleAttachments = createAttachmentsHandler(attachments, access);
  const handleFonts = createFontsHandler(fonts, access);
  const handleExport = createExportHandler(rpc, store, access);
  const handleDocumentDownload = createDocumentDownloadHandler(store, access);
  const handleModels = createModelsHandler(models ?? { read: async () => null });

  async function handleRpc(req: IncomingMessage, res: ServerResponse) {
    // Header propio: un sitio de otro origen no puede mandarlo sin preflight CORS.
    if (req.headers["x-jav-client"] === undefined) return json(res, 403, { ok: false, error: "falta x-jav-client" });
    // Clientes sin navegador (MCP) no mandan Origin; si lo hay, tiene que ser el editor.
    if (req.headers.origin !== undefined && !access.isAllowedOrigin(req.headers.origin)) return json(res, 403, { ok: false, error: "origen no permitido" });
    const body = JSON.parse(await readBody(req)) as { method: string; params?: Record<string, unknown> | null };
    const method = body.method;
    let params = body.params ?? {};
    const handler = Object.hasOwn(rpc, method) ? rpc[method] : undefined;
    if (!handler) return json(res, 404, { ok: false, error: `método desconocido "${method}"` });
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.once("close", cancel);
    let read: ReturnType<typeof observeRead>;
    try {
      const signed = req.headers["x-jav-client"] === "mcp-managed" || req.headers["x-jav-proof"] !== undefined;
      if (signed && !mcpRegistration) throw Error("Esta instancia no admite conexiones administradas.");
      const managed = signed ? await mcpRegistration!.authorize(req.headers,method,params) : undefined;
      if (managed) params = managed.params;
      // Las personas solo firman desde el WebSocket del editor: por aquí ese nombre sería el de un agente disfrazado.
      if (typeof params.agent === "string" && params.agent !== EDITOR_SIGNATURE && isPersonSignature(params.agent)) params = { ...params, agent: EXTERNAL_SIGNATURE };
      const homeIndexMethod = method === "getHomeSummary" || method === "getHomeSearchIndex";
      if ((method === "getHomePreview" || homeIndexMethod) && (req.headers["x-jav-client"] !== "editor" || typeof req.headers.origin !== "string" || !access.isAllowedOrigin(req.headers.origin))) {
        return json(res, 403, { ok: false, error: "Inicio requiere el editor del mismo origen." });
      }
      if (homeIndexMethod && (typeof params !== "object" || Array.isArray(params) || (method === "getHomeSearchIndex" && body.params === null))) {
        return json(res, 200, { ok: false, error: method === "getHomeSummary" ? "El resumen de Inicio no acepta argumentos." : "La búsqueda de Inicio no acepta argumentos." });
      }
      const turn = req.headers[DELIVERY_TURN_HEADER];
      const deliveryToken = !signed && req.headers["x-jav-client"] === "mcp" && req.headers.origin === undefined &&
        typeof turn === "string" && turn.length === 36 ? turn : undefined;
      const input = method === "getHomePreview" ? { ...params, [HOME_PREVIEW_EDITOR]: true, [HOME_PREVIEW_ABORT]: controller.signal }
        : homeIndexMethod ? { ...params, [HOME_SUMMARY_EDITOR]: true, [HOME_SEARCH_ABORT]: controller.signal }
        : method === "getDesignContext" ? { ...params, [DESIGN_ABORT]: controller.signal, [DESIGN_CLI]: managed?.localCli === true, ...(managed && { [DESIGN_CONSUMER]: managed.route }) }
        : (method === "exportPresentation" || method === "exportMotion") ? { ...params, [PPTX_ABORT]: controller.signal }
        : (method === "runCode" || method === "codeSession") ? { ...params, [CODE_ABORT]: controller.signal }
        : method === "previewDesign" ? { ...params, [PROPOSAL_PREVIEW_ABORT]: controller.signal }
        : isDeliveryMethod(method) ? { ...params, [DELIVERY_CALL]: { token: deliveryToken, signal: controller.signal } } : params;
      const teamRef = req.headers["x-jav-team-read"];
      const ref = req.headers["x-jav-batch-trace"];
      const observer = observeRpc?.(method, params, typeof ref === "string" ? ref : undefined);
      read = observeRead(method, params, controller.signal, observer?.read ?? onRead, typeof teamRef === "string" ? teamRef : undefined);
      const observe = method === "batch" && observer?.batch
        ? (_prev: JavDocument, next: JavDocument) => {
          try { observer.batch?.(next); } catch { /* El diagnóstico nunca condiciona la escritura. */ }
        } : undefined;
      const observed = read ? { ...input, [READ_PRESENCE]: read.context }
        : observe ? { ...input, [BATCH_RESULT_GUARD]: observe } : input;
      const result = await (!managed && params.chat === true && sendObservation
        ? sendObservation.run(req.headers, controller.signal, signatureOf(params), () => handler(observed))
        : handler(observed));
      if (managed) {
        await managed.complete(result);
        res.setHeader("x-jav-receipt", managed.receipt);
      }
      read?.end("done", result);
      observer?.finished(result);
      onRpc?.(method, params, result);
      return json(res, 200, { ok: true, result });
    } catch (err) {
      read?.end("error");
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
      if (url.pathname === "/api/mcp-diagnostic" && req.method === "POST") {
        sendObservation?.lifecycle(req.headers, req.headers["x-jav-diagnostic-stage"]);
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === "/api/rpc" && req.method === "POST") return await handleRpc(req, res);
      if (isAttachmentRoute(req, url)) return await handleAttachments(req, res, url);
      if (isFontRoute(req, url)) return await handleFonts(req, res, url);
      if (isModelRoute(req, url)) return await handleModels(req, res);
      if (url.pathname === "/api/export" && req.method === "GET") return await handleExport(req, res, url);
      if (url.pathname === DOCUMENT_DOWNLOAD_PATH && req.method === "GET") return await handleDocumentDownload(req, res, url);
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
