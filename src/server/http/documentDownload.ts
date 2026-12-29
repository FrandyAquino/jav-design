import type { IncomingMessage, ServerResponse } from "node:http";
import { isDocumentId } from "../../core/model/documentName.ts";
import type { DocStore } from "../storage/documents.ts";
import type { AccessPolicy } from "./access.ts";
import { json } from "./respond.ts";

export const DOCUMENT_DOWNLOAD_PATH = "/api/document";

/** Nombre de archivo seguro en ASCII (respaldo de `filename`) y el original codificado para `filename*`. */
export function downloadFileName(name: string, id: string): { ascii: string; encoded: string } {
  // Por puntos de código (un emoji no se parte) y sin sustitutos sueltos: `encodeURIComponent` lanzaría.
  const safe = [...name.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069"\\/:*?<>|]+/g, " ").replace(/\s+/g, " ").trim()];
  const clean = safe.slice(0, 120).join("").trim() || id;
  const ascii = clean.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.() -]+/g, "-").replace(/-+/g, "-").trim() || id;
  return { ascii: `${ascii}.jav`, encoded: encodeURIComponent(`${clean}.jav`) };
}

/**
 * GET /api/document?docId=<id>: el `.jav` completo (estado vigente en memoria) para pasarlo a otra persona. JSON
 * compacto, no el sangrado del disco: la mitad de tiempo en el hilo del servidor y ~35 % menos bytes (cabe más en el
 * tope de Importar archivo .jav); se importa igual. Solo el editor: `fetch` con `x-jav-client` (un sitio ajeno no puede mandarlo sin
 * preflight CORS), Origin exacto si llega y `Sec-Fetch-Site` del mismo origen. El id se valida antes de tocar el disco.
 */
export function createDocumentDownloadHandler(store: Pick<DocStore, "getVersioned">, access: Pick<AccessPolicy, "isAllowedOrigin">) {
  return async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const site = req.headers["sec-fetch-site"];
    const origin = req.headers.origin;
    if (req.headers["x-jav-client"] !== "editor" || (site !== undefined && site !== "same-origin") || (origin !== undefined && !access.isAllowedOrigin(origin))) {
      return json(res, 403, { ok: false, error: "Solo el editor puede descargar documentos." });
    }
    const id = url.searchParams.get("docId");
    if (!isDocumentId(id)) return json(res, 400, { ok: false, error: "docId no válido" });
    let doc;
    try {
      ({ doc } = await store.getVersioned(id));
    } catch {
      return json(res, 404, { ok: false, error: "El documento no existe o ya no está disponible." });
    }
    const body = Buffer.from(JSON.stringify(doc));
    const { ascii, encoded } = downloadFileName(doc.name, id);
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      "content-length": body.byteLength,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  };
}
