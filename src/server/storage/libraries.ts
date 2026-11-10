import { DOCUMENT_FILE_ID_RE } from "../../core/model/documentName.ts";
import { LIBRARY_ID, libraryUnits } from "../../core/library/shared.ts";
import type { LibrarySource } from "../../core/library/sync.ts";
import { MAX_DOCUMENT_FILE_BYTES, type DocStore } from "./documents.ts";

/**
 * Índice de librerías compartidas de la carpeta (spec 032 · D7, S1–S6, S9). Solo mira documentos que ya
 * lista `DocStore` (ids de la carpeta con `DOCUMENT_FILE_ID_RE`): nunca construye una ruta desde un nombre, un vínculo o
 * un parámetro. Un archivo que no es regular (enlace simbólico, carpeta, FIFO) o pasa del tope no se lista
 * ni se lee como librería (`fileInfo` con `lstat` antes de leer; lectura con `O_NOFOLLOW`).
 */

/** Tope por archivo de librería: el mismo que `importDocument`. Se mira antes de leer. */
export const MAX_LIBRARY_FILE_BYTES = MAX_DOCUMENT_FILE_BYTES;

export interface LibraryEntry {
  /** `LibraryInfo.id`. */
  id: string;
  docId: string;
  name: string;
  /** Unidades publicables (componentes sueltos y conjuntos de variantes). */
  units: number;
  updatedAt: string;
  /** Otro documento de la carpeta tiene el mismo id de librería (copia del archivo): nunca se elige solo. */
  duplicate: boolean;
}

export type LibraryFound = { kind: "one"; source: LibrarySource } | { kind: "many" | "none" | "unpublished" };


export class LibraryIndex {
  /** Recuento de unidades por documento (clave: `updatedAt` + tamaño en disco), para no releer en cada `list`. */
  private units = new Map<string, { key: string; units: number }>();

  constructor(private store: DocStore) {}

  /** Librerías de la carpeta: solo archivos regulares (lstat, sin enlaces), ≤ tope, `library` válido. */
  async list(): Promise<LibraryEntry[]> {
    const docs = await this.store.list();
    const present = new Set(docs.map((d) => d.id));
    for (const id of this.units.keys()) if (!present.has(id)) this.units.delete(id);
    const out: LibraryEntry[] = [];
    for (const info of docs) {
      const lib = info.library;
      if (!lib || !LIBRARY_ID.test(lib.id)) continue;
      const file = await this.store.fileInfo(info.id);
      if (!file?.regular || file.size > MAX_LIBRARY_FILE_BYTES) {
        this.units.delete(info.id);
        continue;
      }
      const key = `${info.updatedAt}:${file.size}`;
      let units = this.units.get(info.id)?.key === key ? this.units.get(info.id)!.units : null;
      if (units === null) {
        const doc = await this.store.readRegular(info.id, MAX_LIBRARY_FILE_BYTES).catch(() => null);
        if (!doc?.library || doc.library.id !== lib.id) continue;
        units = libraryUnits(doc).length;
        this.units.set(info.id, { key, units });
      }
      out.push({ id: lib.id, docId: info.id, name: lib.name, units, updatedAt: info.updatedAt, duplicate: false });
    }
    const count = new Map<string, number>();
    for (const e of out) count.set(e.id, (count.get(e.id) ?? 0) + 1);
    for (const e of out) e.duplicate = (count.get(e.id) ?? 0) > 1;
    return out;
  }

  /**
   * Origen de una librería ya listada (por su `docId`, nunca una ruta): el documento validado, o `null` si su
   * archivo dejó de ser regular, pasa del tope o ya no es esa librería.
   */
  async source(entry: Pick<LibraryEntry, "id" | "docId">): Promise<LibrarySource | null> {
    if (!DOCUMENT_FILE_ID_RE.test(entry.docId) || !LIBRARY_ID.test(entry.id)) return null;
    const doc = await this.store.readRegular(entry.docId, MAX_LIBRARY_FILE_BYTES, true).catch(() => null);
    if (!doc?.library || doc.library.id !== entry.id) return null;
    return { docId: entry.docId, doc };
  }

  /**
   * Para un vínculo: `docId` si sigue siendo esa librería y es la única con ese id; si no, búsqueda por id
   * (uno → `one`, el nuevo `docId` en `source`; varios → `many`, nunca se elige; ninguno → `unpublished` si
   * el `docId` guardado sigue en la carpeta, `none` si no). S5: con dos candidatos no se reconecta nunca.
   * `entries`: resultado de `list()` ya pedido (varios vínculos del mismo documento → una sola lectura).
   */
  async find(link: { id: string; docId: string }, entries?: LibraryEntry[]): Promise<LibraryFound> {
    if (typeof link?.id !== "string" || !LIBRARY_ID.test(link.id)) return { kind: "none" };
    entries ??= await this.list();
    const matches = entries.filter((e) => e.id === link.id);
    if (matches.length > 1) return { kind: "many" };
    if (matches.length === 1) {
      const source = await this.source(matches[0]);
      return source ? { kind: "one", source } : { kind: "none" };
    }
    const hint = typeof link.docId === "string" && DOCUMENT_FILE_ID_RE.test(link.docId) ? link.docId : null;
    if (hint && (await this.store.list()).some((d) => d.id === hint)) return { kind: "unpublished" };
    return { kind: "none" };
  }
}
