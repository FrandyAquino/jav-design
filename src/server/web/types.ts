// Contrato del importador de webs (spec 025 · Técnico › Servidor). T3 lo implementa (`importer.ts`) y T4 lo
// consume (`api/webRpc.ts`, con un importador falso en pruebas): cambiarlo rompe a los dos.
import { type WebImportStep } from "../../core/editorProtocol.ts";
import type { DocumentFont } from "../../core/model/types.ts";
import type { WebDevice } from "../../core/web/devices.ts";
import type { WebTree } from "../../core/web/webTree.ts";


export interface WebCaptureRequest {
  url: string;
  device: WebDevice;
  width?: number;
  selector?: string;
}

export interface CapturedImage {
  bytes: Uint8Array;
  contentType: string;
}

/** Bytes ya reconocidos por `sniffFont`. */
export interface CapturedFont extends Pick<DocumentFont, "family" | "weight" | "weightRange" | "style"> {
  bytes: Uint8Array;
}

export interface WebCapture {
  /** JSON crudo de la extracción (≤ 4 MB); lo valida `parseWebTree`. */
  tree: string;
  /**
   * El mismo árbol ya validado por `parseWebTree` en el importador (ausente si no pasó: quien lo use vuelve a
   * validar `tree` para dar el error). Solo vale si `isValidatedWebTree` lo reconoce.
   */
  parsed?: WebTree;
  /** Por índice de `tree.images`, solo lo que la página cargó (o `data:` decodificado). */
  images: Map<number, CapturedImage>;
  origin: string;
  blocked: number;
  /** Fuentes propias de la página (no las de Google), ≤ 16 caras y ≤ 24 MB; ausente = ninguna. */
  fonts?: CapturedFont[];
}

export interface WebImporter {
  busy(): boolean;
  capture(req: WebCaptureRequest, hooks: { onStep?: (s: WebImportStep) => void; signal?: AbortSignal }): Promise<WebCapture>;
  dispose(): Promise<void>;
}

export type WebImportCode =
  | "chromeMissing" | "busy" | "url" | "dns" | "refused" | "tls" | "status" | "notHtml" | "tooBig" | "redirect"
  | "navTimeout" | "timeout" | "selectorInvalid" | "selectorMissing" | "selectorEmpty" | "empty" | "tooComplex"
  | "crashed" | "canceled";

export class WebImportError extends Error {
  readonly code: WebImportCode;
  /** `message` es el motivo de § Experiencia (sin «No se pudo importar la web: »), nunca texto de la página. */
  constructor(code: WebImportCode, message: string) {
    super(message);
    this.name = "WebImportError";
    this.code = code;
  }
}

export const WEB_IMPORT_TIMEOUT_MS = 45_000;
