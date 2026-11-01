import type { IncomingMessage, ServerResponse } from "node:http";
import { ATTACHMENT_EXT, cleanAttachmentName, isAttachmentSource, MAX_ATTACHMENT_BYTES, type ChatAttachment } from "../../core/agents/chat.ts";
import { ATTACHMENT_ERRORS, ATTACHMENT_MIME, AttachmentError, type AttachmentStore } from "../storage/attachments.ts";
import type { AccessPolicy } from "./access.ts";
import { json, notFound, rawPath, readBinary, TooLarge } from "./respond.ts";

// ── Adjuntos del chat: POST /api/attachments (subida) y GET /api/attachments/<id>.<ext> ──

/** Solo imágenes; el tipo real lo decide `sniffImage` (magic bytes), nunca la cabecera. Exigirla además fuerza preflight CORS. */
const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** Ruta exacta servible: 32 hex minúsculos + extensión del enum. Se compara con la ruta cruda, sin decodificar. */
const ATTACHMENT_PATH = /^\/api\/attachments\/([a-f0-9]{32})\.(png|jpg|webp|gif)$/;
const EXT_TYPE = Object.fromEntries(Object.entries(ATTACHMENT_EXT).map(([type, ext]) => [ext, type])) as Record<string, ChatAttachment["type"]>;

export const isAttachmentRoute = (req: IncomingMessage, url: URL) =>
  url.pathname.startsWith("/api/attachments") || rawPath(req).startsWith("/api/attachments");

export function createAttachmentsHandler(attachments: AttachmentStore, access: AccessPolicy) {
  async function upload(req: IncomingMessage, res: ServerResponse, url: URL) {
    res.setHeader("cache-control", "no-store");
    // Solo el editor: Origin presente y exacto (un agente o un script sin navegador no sube archivos) + cabecera propia.
    if (req.headers["x-jav-client"] !== "editor") return json(res, 403, { ok: false, error: "falta x-jav-client" });
    if (!access.isAllowedOrigin(req.headers.origin)) return json(res, 403, { ok: false, error: "origen no permitido" });
    const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!UPLOAD_TYPES.has(contentType)) return json(res, 415, { ok: false, error: ATTACHMENT_ERRORS.type });
    let bytes: Buffer;
    try {
      bytes = await readBinary(req, MAX_ATTACHMENT_BYTES);
    } catch (err) {
      if (!(err instanceof TooLarge)) throw err;
      res.setHeader("connection", "close");
      // Cuerpo enorme: no se drena; se cierra la conexión tras responder.
      if (err.cut) res.once("finish", () => req.destroy());
      return json(res, 413, { ok: false, error: ATTACHMENT_ERRORS.size });
    }
    let stored;
    try {
      stored = await attachments.save(bytes);
    } catch (err) {
      if (!(err instanceof AttachmentError)) throw err;
      const status = err.message === ATTACHMENT_ERRORS.size ? 413 : err.message === ATTACHMENT_ERRORS.quota ? 507 : 400;
      return json(res, status, { ok: false, error: err.message });
    }
    // Lista blanca (`upload`, `capture`, `selection`): cualquier otro valor cuenta como subida normal.
    const source = url.searchParams.get("source");
    const attachment: ChatAttachment = {
      id: stored.id,
      type: stored.type,
      width: stored.width,
      height: stored.height,
      bytes: stored.bytes,
      name: cleanAttachmentName((url.searchParams.get("name") ?? "").slice(0, 200), stored.type),
      source: isAttachmentSource(source) ? source : "upload",
    };
    // Nunca la ruta en disco.
    return json(res, 200, { ok: true, attachment });
  }

  async function serve(req: IncomingMessage, res: ServerResponse) {
    const match = ATTACHMENT_PATH.exec(rawPath(req));
    if (!match) return notFound(res);
    const [, id, ext] = match;
    const info = await attachments.info(id);
    // La extensión tiene que ser la del tipo detectado (un PNG no se sirve como .gif).
    if (!info || EXT_TYPE[ext] !== info.type) return notFound(res);
    const body = req.method === "HEAD" ? null : await attachments.read(id);
    if (req.method === "GET" && !body) return notFound(res);
    res.writeHead(200, {
      "content-type": ATTACHMENT_MIME[info.type],
      "content-length": String(info.bytes),
      "cache-control": "private, max-age=31536000, immutable",
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
      // Una imagen abierta sola no carga nada ni ejecuta nada.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    res.end(body ?? undefined);
  }

  return async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (req.method === "POST" && rawPath(req) === "/api/attachments") return upload(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return notFound(res);
    return serve(req, res);
  };
}
