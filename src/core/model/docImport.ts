/**
 * Sprint 7 · R7: contrato de importar un documento `.jav` como texto (puro: sin Node, DOM ni red).
 *
 * Dos caminos comparten estos topes:
 * - Persona (editor por WS, CLI): `DocStore.importDocument` de siempre, que repara valores inválidos y avisa.
 * - Agentes (MCP `jav_import_document`): `checkAgentImport`, **estricto**. Nada se repara ni se quita en silencio:
 *   un documento que no valida, que pasa un tope o que trae recursos que un agente no puede meter se rechaza
 *   entero, antes de crear nada. Lo único que se transforma (y se informa en `changes`) es lo que la política de
 *   siempre cambia al importar: migrar el formato v1 a páginas, completar `meta`, quitar la identidad de librería
 *   (spec 032 · S5) y el nombre pedido.
 *
 * Recursos prohibidos para agentes: fuentes propias (`doc.fonts`: solo las sube la persona desde el editor, ver
 * AGENTS.md › Fuentes) y, en sandbox sin `remoteImages` (`noRemote`), cualquier URL remota en `src`, `value` o
 * `values` (el editor la cargaría: canal de salida de datos). Las imágenes `data:` sí entran (validadas por
 * `isSafeSrc` y acotadas por el tope de bytes); `attachment:` no es válido dentro de un documento.
 */
import { migrateDocument } from "./pages.ts";
import { JavValidationError, validateDocument } from "./schema.ts";
import type { JavDocument, JavNode } from "./types.ts";

/** Tope general de un `.jav` como texto (bytes UTF-8): el del WS del editor (`MAX_IMPORT_CHARS`, 24 MiB). */
export const MAX_IMPORT_CONTENT_BYTES = 24 * 1024 * 1024;
/**
 * Tope para agentes (bytes UTF-8). `POST /api/rpc` corta el cuerpo a 20 MB y `JSON.stringify` de un texto JSON
 * puede casi duplicarlo (cada `"` y cada `\` se escapan): 8 MiB × 2 + sobre del RPC < 20 MB.
 */
export const MAX_AGENT_IMPORT_BYTES = 8 * 1024 * 1024;
/** Anidamiento máximo de `[`/`{` en el texto (se mide antes de `JSON.parse`; un nodo de nivel N está a ~4 + 2N). */
export const MAX_IMPORT_JSON_DEPTH = 160;
/** Niveles de nodos (raíz de página = 0). Mismo tope que pegar entre documentos (`pastePlan`). */
export const MAX_IMPORT_NODE_DEPTH = 64;
/** Nodos en todo el documento (todas las páginas). */
export const MAX_IMPORT_NODES = 50_000;
/** Nombre del documento importado: una línea, ≤ 120 caracteres (como `DocStore`). */
export const MAX_IMPORT_NAME = 120;

export class ImportDocumentError extends Error {}

const REMOTE = /^\s*(?:[a-z][\w+.-]*:)?\/\//i;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** Bytes UTF-8 de un texto sin crear un búfer (los pares sustitutos cuentan 4; un sustituto suelto, 3). */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** Profundidad máxima de `[`/`{` fuera de cadenas, parando en cuanto pasa `max` (lineal y sin recursión). */
export function jsonDepthExceeds(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // \ escapa el siguiente
      else if (c === 0x22) inString = false;
      continue;
    }
    if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      if (++depth > max) return true;
    } else if (c === 0x5d || c === 0x7d) depth--;
  }
  return false;
}

/** Nombre pedido para el documento: una línea, sin control, ≤ 120. `undefined` = el del propio documento. */
export function importNameProblem(name: unknown): string | null {
  if (name === undefined) return null;
  if (typeof name !== "string" || !name.trim()) return "name debe ser un texto no vacío";
  if (name.length > MAX_IMPORT_NAME) return `name es demasiado largo (máx. ${MAX_IMPORT_NAME} caracteres)`;
  if (CONTROL.test(name)) return "name no puede llevar saltos de línea ni caracteres de control";
  return null;
}

/** Primera URL remota en `src`, `value` o `values` (variables por modo) de cualquier parte del documento. */
export function findRemoteResource(value: unknown, key = "", depth = 0): string | null {
  if (depth > MAX_IMPORT_JSON_DEPTH) return null;
  if (typeof value === "string") return (key === "src" || key === "value" || key === "values") && REMOTE.test(value) ? value : null;
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = findRemoteResource(v, key, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      // Los valores de `values` van por id de modo: se miran como si fueran `values`.
      const hit = findRemoteResource(v, key === "values" ? "values" : k, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);

export interface AgentImportOptions {
  /** Agente en sandbox sin `remoteImages`: ninguna URL remota. */
  noRemote: boolean;
  /** Nombre del documento nuevo; sin él, el del propio `.jav`. */
  name?: string;
  /** Por defecto `MAX_AGENT_IMPORT_BYTES`. */
  maxBytes?: number;
}

export interface AgentImportPlan {
  /** Documento validado, listo para `DocStore.importDocument` (no hay nada que reparar). */
  doc: JavDocument;
  name: string;
  pages: number;
  nodes: number;
  /** Transformaciones aplicadas, en español (nada más cambia). */
  changes: string[];
}

/**
 * Valida un `.jav` que importa un agente. Lanza `ImportDocumentError` (mensaje en español) sin efectos; si vuelve,
 * `doc` es exactamente lo que se guardará salvo lo que dice `changes`.
 */
export function checkAgentImport(content: unknown, options: AgentImportOptions): AgentImportPlan {
  if (typeof content !== "string" || !content.trim()) throw new ImportDocumentError("content debe ser el texto JSON de un documento .jav");
  const maxBytes = options.maxBytes ?? MAX_AGENT_IMPORT_BYTES;
  // Antes de nada: el texto en caracteres ya es un mínimo de bytes.
  const bytes = content.length > maxBytes ? content.length : utf8Bytes(content);
  if (bytes > maxBytes) throw new ImportDocumentError(`el documento es demasiado grande (${mb(bytes)} de máx. ${mb(maxBytes)})`);
  const nameProblem = importNameProblem(options.name);
  if (nameProblem) throw new ImportDocumentError(nameProblem);
  if (jsonDepthExceeds(content, MAX_IMPORT_JSON_DEPTH)) {
    throw new ImportDocumentError(`el documento está anidado demasiado hondo (máx. ${MAX_IMPORT_JSON_DEPTH} niveles de JSON)`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new ImportDocumentError("el texto no es un documento Jav (JSON inválido)");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ImportDocumentError("el texto no es un documento Jav (se esperaba un objeto)");
  const obj = raw as Record<string, unknown>;
  const changes: string[] = [];

  // Recursos que un agente no puede meter: se rechaza, nunca se quita en silencio.
  if (obj.fonts !== undefined && !(obj.fonts && typeof obj.fonts === "object" && !Array.isArray(obj.fonts) && Object.keys(obj.fonts).length === 0)) {
    throw new ImportDocumentError(
      "el documento trae fuentes propias (fonts): los agentes no pueden subir fuentes; impórtalo desde el editor (Documentos › Importar…) o quita fonts y usa familias de Google Fonts",
    );
  }
  if (obj.fonts !== undefined) delete obj.fonts; // `{}`: nada que perder
  if (options.noRemote) {
    const hit = findRemoteResource(obj);
    if (hit) {
      throw new ImportDocumentError(
        `el documento usa un recurso remoto (${clip(hit)}): sin el permiso de imágenes remotas no se puede importar; usa imágenes data:image en base64`,
      );
    }
  }

  const legacy = !Array.isArray(obj.pages) && Array.isArray(obj.children);
  migrateDocument(obj);
  if (legacy) changes.push("Formato v1 migrado a páginas (una página «Página 1» con las capas de la raíz).");

  let doc: JavDocument;
  try {
    doc = validateDocument(obj, "documento");
  } catch (err) {
    const message = err instanceof JavValidationError || err instanceof Error ? err.message : String(err);
    throw new ImportDocumentError(`el documento no es válido y no se importa (nada se repara): ${clip(message, 300)}`);
  }

  // Árbol: nodos, niveles e ids únicos en todo el documento.
  let nodes = 0;
  const ids = new Set<string>();
  const visit = (list: JavNode[], depth: number) => {
    for (const n of list) {
      if (++nodes > MAX_IMPORT_NODES) throw new ImportDocumentError(`el documento tiene demasiadas capas (máx. ${MAX_IMPORT_NODES.toLocaleString("es-ES")})`);
      if (depth > MAX_IMPORT_NODE_DEPTH) throw new ImportDocumentError(`el documento anida capas demasiado hondo (máx. ${MAX_IMPORT_NODE_DEPTH} niveles)`);
      if (ids.has(n.id)) throw new ImportDocumentError(`el id de capa "${clip(n.id, 40)}" se repite; los ids deben ser únicos en todo el documento`);
      ids.add(n.id);
      if (n.children) visit(n.children, depth + 1);
    }
  };
  for (const page of doc.pages) visit(page.children, 0);

  if (doc.library !== undefined) {
    delete doc.library;
    changes.push("Se quitó la identidad de librería publicada (library): un documento importado no es librería; publícalo de nuevo si hace falta.");
  }
  const own = typeof doc.name === "string" && doc.name.trim() ? doc.name.trim().slice(0, MAX_IMPORT_NAME) : "";
  const name = options.name !== undefined ? options.name.trim() : own || "Importado";
  if (name !== doc.name) {
    if (options.name !== undefined) changes.push(`Nombre del documento: «${clip(name)}».`);
    else changes.push(`Nombre del documento: «${clip(name)}» (el original faltaba o era demasiado largo).`);
  }
  doc.name = name;
  const meta = doc.meta as Partial<JavDocument["meta"]> | undefined;
  if (!meta || typeof meta.createdAt !== "string" || typeof meta.updatedAt !== "string") changes.push("Se completaron las fechas del documento (meta).");

  return { doc, name, pages: doc.pages.length, nodes, changes };
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;
}
