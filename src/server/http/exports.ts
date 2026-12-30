import type { IncomingMessage, ServerResponse } from "node:http";
import { isDocumentId } from "../../core/model/documentName.ts";
import { pageParam, reactIds, type Rpc } from "../api/rpc.ts";
import { downloadFrameHtml } from "../export/downloadHtml.ts";
import { reactPackagePreflight } from "../../core/export/reactPackage.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { reactPackageFor, STALE_PACKAGE, zipPackage } from "../export/reactPackage.ts";
import type { DocStore } from "../storage/documents.ts";
import type { AccessPolicy } from "./access.ts";
import { errorMessage, json } from "./respond.ts";

/** GET /api/export?format=html|react|theme&node=<id>&nodes=<id,id>&page=<ref>: descarga desde el menú Exportar del editor. */
export function createExportHandler(rpc: Rpc, store: DocStore, access: Pick<AccessPolicy, "isAllowedOrigin">) {
  return async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const node = url.searchParams.get("node") || undefined;
    const pageRef = url.searchParams.get("page") || undefined;
    const format = url.searchParams.get("format") ?? "html";
    if (format === "react-package") {
      // Paquete React (U1): `preflight=1` devuelve el resumen JSON con la revisión; la descarga exige esa revisión.
      const docId = url.searchParams.get("docId") ?? "";
      const preflight = url.searchParams.get("preflight") === "1";
      const revision = url.searchParams.get("revision") ?? undefined;
      if (!node || pageRef || url.searchParams.has("nodes") || !isDocumentId(docId) || !isNodeIdParam(node) || (!preflight && !revision) || (revision !== undefined && !/^[\w.:-]{1,64}$/.test(revision))) {
        return json(res, 400, { ok: false, error: "El paquete React necesita docId, una sola capa (node) y, para descargar, la revisión revisada." });
      }
      try {
        const pkg = await reactPackageFor(store, docId, node, preflight ? undefined : revision);
        if (preflight) return json(res, 200, { ok: true, preflight: reactPackagePreflight(pkg) });
        const zip = zipPackage(pkg);
        res.writeHead(200, { "content-type": "application/zip", "content-disposition": `attachment; filename="${pkg.fileName}"`, "cache-control": "no-store", "X-Jav-Revision": pkg.manifest.document.revision });
        return res.end(zip);
      } catch (err) {
        const message = errorMessage(err);
        return json(res, message === STALE_PACKAGE ? 409 : 400, { ok: false, error: message });
      }
    }
    if (format === "site") {
      if (!node || pageRef || url.searchParams.has("nodes") || !url.searchParams.get("docId")) {
        return json(res, 400, { ok: false, error: "El sitio necesita docId y un único frame raíz (node)." });
      }
      try {
        const expectedRevision = url.searchParams.get("revision") ?? undefined;
        const out = await rpc.exportSite({ docId: url.searchParams.get("docId"), id: node, expectedRevision }) as { html: string; revision: string };
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-disposition": 'attachment; filename="index.html"', "cache-control": "no-store", "X-Jav-Revision": out.revision });
        return res.end(out.html);
      } catch (err) {
        return json(res, 400, { ok: false, error: errorMessage(err) });
      }
    }
    const nodes = (url.searchParams.get("nodes") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    // Destino ambiguo: es un error de quien llama (400), no se elige uno en silencio.
    if ([node, nodes.length ? nodes : undefined, pageRef].filter((v) => v !== undefined).length > 1) {
      return json(res, 400, { ok: false, error: 'usa solo uno de "node", "nodes" o "page"' });
    }
    const docId = url.searchParams.get("docId");
    if (docId !== null) {
      const site = req.headers["sec-fetch-site"], origin = req.headers.origin;
      if (req.headers["x-jav-client"] !== "editor" || (site !== undefined && site !== "same-origin") || (origin !== undefined && !access.isAllowedOrigin(origin))) {
        return json(res, 403, { ok: false, error: "Solo el editor puede exportar por docId." });
      }
      if (!isDocumentId(docId)) return json(res, 400, { ok: false, error: "docId no válido" });
    }
    const doc = await store.get(docId ?? undefined);
    const pinned = docId ? { docId } : {};
    const activePage = store.activePage(docId ?? undefined);
    const download = (body: string, type: string, filename: string) => {
      res.writeHead(200, {
        "content-type": `${type}; charset=utf-8`,
        "content-disposition": `attachment; filename="${filename}"`,
        ...(docId ? { "content-length": Buffer.byteLength(body), "cache-control": "no-store" } : {}),
      });
      res.end(body);
    };
    if (format === "html") {
      // Sin nodo: la página pedida (id, nombre o @alias) o, sin ella, la activa.
      let pageName = "";
      if (!node && pageRef) {
        try {
          pageName = pageParam(doc, { page: pageRef }, activePage).name;
        } catch (err) {
          return json(res, 404, { ok: false, error: errorMessage(err) });
        }
      }
      const html = node && url.searchParams.get("fitFrame") === "1"
        ? await downloadFrameHtml(doc, node)
        : ((await rpc.exportHtml({ ...pinned, ...(node ? { id: node } : { page: pageRef }) })) as { html: string }).html;
      const base = pageName && doc.pages.length > 1 ? `${doc.name}-${pageName}` : doc.name;
      return download(html, "text/html", `${base.replace(/[^\w.-]+/g, "-")}.html`);
    }
    // React: un nodo (node), varios en un solo .tsx (nodes=a,b) o, sin ellos, la página pedida (spec 028 · D4).
    let target: Record<string, unknown>;
    if (node) target = { id: node };
    else if (nodes.length) {
      try {
        target = { ids: reactIds(nodes) };
      } catch (err) {
        return json(res, 400, { ok: false, error: errorMessage(err) });
      }
    }
    else if (pageRef) {
      try {
        target = { page: pageParam(doc, { page: pageRef }, activePage).id };
      } catch (err) {
        return json(res, 404, { ok: false, error: errorMessage(err) });
      }
    } else return json(res, 400, { ok: false, error: "selecciona un frame para exportar a React" });
    const out = (await rpc.exportReact({ ...target, ...pinned })) as { name: string; tsx: string; css: string; themeFile: string };
    if (format === "react") return download(out.tsx, "text/plain", `${out.name}.tsx`);
    if (format === "theme") return download(out.css, "text/css", out.themeFile);
    return json(res, 400, { ok: false, error: `formato desconocido "${format}"` });
  };
}
