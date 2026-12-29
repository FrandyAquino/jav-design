import type { JavDocument } from "../../core/model/types.ts";

interface CatalogEntry { id: string; name: string; updatedAt: string }

/**
 * El catálogo de proyectos solo viaja cuando cambia (issue #25), así que la entrada del activo se queda con el
 * `updatedAt` de cuando se listó. El documento recibido es la fuente de verdad de su propia entrada: Inicio ordena,
 * fecha y cachea miniaturas por ese valor. Devuelve la misma lista si no hay nada que corregir.
 */
export function withActiveEntry<T extends CatalogEntry>(documents: T[], id: string, doc: JavDocument): T[] {
  const index = documents.findIndex(entry => entry.id === id);
  if (index < 0) return documents;
  const entry = documents[index]!;
  const updatedAt = doc.meta?.updatedAt ?? entry.updatedAt;
  if (entry.name === doc.name && entry.updatedAt === updatedAt) return documents;
  const next = documents.slice();
  next[index] = { ...entry, name: doc.name, updatedAt };
  return next;
}
