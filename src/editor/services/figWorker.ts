import { DecompressError } from "../../core/compress/inflate.ts";
import { FIG_ERRORS, FigImportError, readFigFile } from "../../core/figma/figArchive.ts";
import { FIG_PASTE_ERRORS, readFigmaClipboard } from "../../core/figma/figClipboard.ts";
import { FIG_CONVERT_LIMITS, figImageUses, figToDocument, figToPasteNode } from "../../core/figma/figConvert.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { browserRecompress, prepareFigImages, type Recompress } from "./figImages.ts";
import { penReasonOf, runPenPasteJob, type PenPasteJob } from "./penPaste.ts";

/**
 * Worker de Figma (spec 026 · D1) y del pegado de Pen (spec 064 · D7, `kind: "pen-paste"`): convierte dato hostil fuera del hilo de React, sin acceso al store, al
 * socket ni al DOM. Uno por trabajo; el cliente (`figClient.ts`) lo mata a los 60 s. No importa `state/` ni
 * `net.ts`, y no hace `fetch`: todo sale de los bytes recibidos.
 *
 * La lógica es `runFigJob` (pura salvo por la recompresión de imágenes), así se prueba en Node; el enganche
 * con `self.onmessage` solo se hace dentro de un worker.
 */

export type FigWorkerRequest =
  | { id: number; kind: "file"; bytes: ArrayBuffer; fileName: string }
  | { id: number; kind: "paste"; html: string; at: { x: number; y: number } }
  | ({ id: number; kind: "pen-paste" } & PenPasteJob);

export interface FigFileStats {
  pages: number;
  nodes: number;
  images: number;
  placeholders: number;
}

export type FigWorkerResponse =
  | { id: number; ok: true; kind: "file"; json: string; name: string; warnings: string[]; stats: FigFileStats }
  | { id: number; ok: true; kind: "paste"; node: NodeInput; warnings: string[]; nodes: number }
  | { id: number; ok: true; kind: "pen-paste"; node: NodeInput; warnings: string[]; imageUrls: string[] }
  | { id: number; ok: false; error: string };

/** Motivo del documento convertido que no cabe en un `doc:import`. */
export const REASON_DOC_TOO_BIG = "el documento convertido es demasiado grande (más de 24 MB)";
/** Motivo del pegado cuyo `insert` no cabe en un mensaje del socket (que cierra a 25 MB). */
export const REASON_PASTE_TOO_BIG = "lo copiado es demasiado grande para pegarlo (más de 24 MB); copia menos capas o importa el archivo .fig";
const NAME_MAX = 120;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** Nombre del documento: el de `meta.json` o el del archivo sin extensión; una línea, ≤ 120; vacío → «Figma». */
export function figDocName(fileName: string, metaName?: string): string {
  const clean = (s: string) => {
    const line = s.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
    return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX - 1)}…` : line;
  };
  return clean(metaName ?? "") || clean(fileName.replace(/\.[^./\\]+$/, "")) || "Figma";
}

/**
 * ¿El `insert` de este nodo pasa de `max` (24 MB) serializado? Se mide la op tal cual viaja (los ids nuevos
 * que pone el editor apenas cambian el tamaño; el margen hasta los 25 MB del socket los cubre).
 */
export function pasteTooBig(node: NodeInput, max: number = FIG_CONVERT_LIMITS.maxDocChars): boolean {
  const json = JSON.stringify({ op: "insert", parent: null, node });
  return json.length > max || new TextEncoder().encode(json).byteLength > max;
}

/** Solo el motivo de los errores conocidos; cualquier otra excepción es «datos ilegibles» (sin detalles internos). */
function reasonOf(err: unknown, fallback: string): string {
  if (err instanceof FigImportError || err instanceof DecompressError) return err.message || fallback;
  return fallback;
}

export async function runFigJob(req: FigWorkerRequest, recompress: Recompress = browserRecompress): Promise<FigWorkerResponse> {
  const id = req.id;
  if (req.kind === "pen-paste") {
    try {
      const res = runPenPasteJob(req);
      return { id, ok: true, kind: "pen-paste", node: res.node, warnings: res.warnings, imageUrls: res.imageUrls };
    } catch (err) {
      return { id, ok: false, error: penReasonOf(err) };
    }
  }
  if (req.kind === "file") {
    try {
      const archive = readFigFile(new Uint8Array(req.bytes));
      const images = await prepareFigImages(archive.images, figImageUses(archive.message), recompress);
      const name = figDocName(req.fileName, archive.fileName);
      const res = figToDocument(archive.message, { name, images, now: new Date().toISOString() });
      const json = JSON.stringify(res.doc);
      // Primero en caracteres (barato); después en bytes UTF-8, que es lo que viaja.
      if (json.length > FIG_CONVERT_LIMITS.maxDocChars || new TextEncoder().encode(json).byteLength > FIG_CONVERT_LIMITS.maxDocChars) {
        return { id, ok: false, error: REASON_DOC_TOO_BIG };
      }
      return { id, ok: true, kind: "file", json, name: res.doc.name, warnings: res.warnings, stats: res.stats };
    } catch (err) {
      return { id, ok: false, error: reasonOf(err, FIG_ERRORS.data) };
    }
  }
  try {
    const clip = readFigmaClipboard(req.html);
    if (!clip) return { id, ok: false, error: FIG_PASTE_ERRORS.unreadable };
    const res = figToPasteNode(clip.message, req.at);
    if (pasteTooBig(res.node)) return { id, ok: false, error: REASON_PASTE_TOO_BIG };
    return { id, ok: true, kind: "paste", node: res.node, warnings: res.warnings, nodes: res.nodes };
  } catch (err) {
    return { id, ok: false, error: reasonOf(err, FIG_PASTE_ERRORS.unreadable) };
  }
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<FigWorkerRequest>) => void) | null;
  postMessage(msg: FigWorkerResponse): void;
}

if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== "undefined") {
  const scope = globalThis as unknown as WorkerScope;
  scope.onmessage = (e) => {
    void runFigJob(e.data).then((res) => scope.postMessage(res));
  };
}
