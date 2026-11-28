import { DOCUMENT_FILE_ID_RE } from "../../core/model/documentName.ts";
import { withRequestDeadline } from "./requestDeadline.ts";

export class DocumentCreationError extends Error {
  constructor(message: string, readonly uncertain: boolean) { super(message); this.name = "DocumentCreationError"; }
}

/** One confirmed request. A lost response is never interpreted as permission to replay creation. */
export async function createDocumentConfirmed(name: string, template: string, owner?: AbortSignal): Promise<{ id: string }> {
  try {
    return await withRequestDeadline(async signal => {
      const response = await fetch("/api/rpc", {
        method: "POST", headers: { "content-type": "application/json", "x-jav-client": "editor" },
        body: JSON.stringify({ method: "createDocument", params: { name, template, agent: "Tú" } }), signal,
      });
      const body = await response.json() as { ok?: unknown; error?: unknown; result?: { id?: unknown } };
      if (body.ok === false) throw new DocumentCreationError(typeof body.error === "string" ? body.error : "No se pudo crear el proyecto.", false);
      const id = body.result?.id;
      if (!response.ok || body.ok !== true || typeof id !== "string" || !DOCUMENT_FILE_ID_RE.test(id)) throw new Error("Respuesta de creación no confirmada");
      return { id };
    }, owner);
  } catch (error) {
    if (error instanceof DocumentCreationError) throw error;
    throw new DocumentCreationError("No se confirmó la creación. Revisa Proyectos antes de volver a crear: el archivo podría haberse guardado.", true);
  }
}
