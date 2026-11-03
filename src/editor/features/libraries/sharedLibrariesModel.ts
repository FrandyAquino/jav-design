import { isLibraryPage, MAX_LINKS } from "../../../core/library/shared.ts";
import type { LinkState, LinkStatus } from "../../../core/library/sync.ts";
import { walk } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage, LibraryLink } from "../../../core/model/types.ts";
import { clipLabel, componentsText, updatedToast, usingToast, type LibrariesReply, type LibraryEntry } from "../../state/libraries.ts";

/**
 * Spec 032 · D7, D12, Experiencia: filas, orden y textos de la sección «Librerías compartidas». Puro: el
 * componente (`SharedLibraries.tsx`) solo pinta lo que sale de aquí y el estado (`state/libraries.ts`) lo usa
 * para los avisos.
 */

// ── Copy exacto ───────────────────────────────────────────────────────────────────────────────────────

export const SECTION_TITLE = "Librerías compartidas";
export const BLOCK_SELF = "Este documento";
export const BLOCK_LINKED = "En este documento";
export const BLOCK_AVAILABLE = "Disponibles";
export const PUBLISH_LABEL = "Publicar como librería";
export const PUBLISH_NOTE = "Publica sus componentes para usarlos en otros documentos.";
export const SELF_NOTE = "Este documento es una librería: sus componentes se usan desde otros documentos.";
export const UNSHARE_LABEL = "Dejar de compartir";
export const UNSHARE_CONFIRM = "¿Dejar de compartir?";
export const INSERT_LABEL = "Insertar";
export const UPDATE_LABEL = "Actualizar";
export const UPDATING_LABEL = "Actualizando…";
export const RECONNECT_LABEL = "Reconectar…";
export const REMOVE_LABEL = "Quitar";
export const REMOVE_CONFIRM = "¿Quitar?";
export const OPEN_SOURCE_LABEL = "Abrir librería de origen";
export const UP_TO_DATE = "Al día";
export const BROKEN_TEXT = "Faltan sus componentes";
export const EMPTY_FOLDER = "No hay librerías en la carpeta. Publica un documento para usar sus componentes en otros.";
export const LIST_ERROR = "No se pudo leer la carpeta de documentos.";
export const RETRY_LABEL = "Reintentar";

export const OFFLINE_REASON = "Sin conexión con Jav";
export const ALREADY_HERE_REASON = "Ya está en este documento";
export const MAX_LINKS_REASON = `Máximo ${MAX_LINKS} librerías por documento`;
export const OWN_LIBRARY_REASON = "Un documento no puede usar su propia librería";
export const NO_OTHER_LIBRARIES = "No hay otras librerías en la carpeta";

export { clipLabel, componentsText, updatedToast, usingToast };

/** «Librería publicada · 12 componentes». */
export const publishedText = (n: number): string => `Librería publicada · ${componentsText(n)}`;
/** «Hay cambios · 1 componente». */
export const changesText = (n: number): string => `Hay cambios · ${componentsText(n)}`;
/** «Se muestran 200 de 340» (solo si hay más de las listadas). */
export const unitsNote = (shown: number, total: number): string | null => (total > shown ? `Se muestran ${shown} de ${total}` : null);

/** Texto del estado de un vínculo (tabla de D7). `duplicates`: documentos con esa librería (ambiguo). */
export function statusText(status: Pick<LinkStatus, "state" | "name" | "outdated" | "removed">, duplicates = 2): string {
  const name = clipLabel(status.name);
  switch (status.state) {
    case "ok":
    case "outdated":
    case "moved": {
      const n = changeCount(status);
      return n > 0 ? changesText(n) : UP_TO_DATE;
    }
    case "ambiguous":
      return `Hay ${Math.max(2, duplicates)} documentos con esta librería: elige cuál`;
    case "missing":
      return `No se encuentra «${name}»`;
    case "unpublished":
      return `«${name}» dejó de compartirse`;
    case "broken":
      return BROKEN_TEXT;
  }
}

/** Componentes con cambios: los de hash distinto más los que ya no están en el origen. */
export const changeCount = (status: Pick<LinkStatus, "outdated" | "removed">): number => status.outdated.length + status.removed.length;

// ── Filas «En este documento» ────────────────────────────────────────────────────────────────────────

export type RowTone = "ok" | "changes" | "danger" | "muted";
export type RowAction = "update" | "reconnect" | "remove";
/** Estado de la fila: el de D7, con `moved` resuelto en `ok`/`outdated`. `pending`: aún sin respuesta del servidor. */
export type RowState = Exclude<LinkState, "moved"> | "pending";

export interface LinkRow {
  id: string;
  name: string;
  /** Documento del origen según el último estado (ya reconectado si se movió). */
  docId: string;
  state: RowState;
  tone: RowTone;
  /** Vacío mientras `pending`. */
  text: string;
  /** Acción principal en la fila (botón `h-7`): solo «Actualizar». */
  primary: "update" | null;
  /** Acciones de texto bajo la fila. */
  secondary: RowAction[];
  changes: number;
  /** Copias en su página oculta y cuántas instancias las usan (para «Quitar»). */
  components: number;
  instances: number;
}

const ORDER: Record<RowState, number> = { outdated: 0, missing: 1, ambiguous: 1, unpublished: 1, broken: 1, pending: 2, ok: 3 };

/** `moved` es `ok` u `outdated` según los hashes (D7: «como `ok`/`outdated`»). */
export function rowState(status: LinkStatus | undefined): RowState {
  if (!status) return "pending";
  if (status.state === "moved" || status.state === "ok" || status.state === "outdated") return changeCount(status) > 0 || status.state === "outdated" ? "outdated" : "ok";
  return status.state;
}

/** Copias de un vínculo (raíces de su página) e instancias de páginas normales que las usan. */
export function linkUsage(doc: JavDocument, link: Pick<LibraryLink, "page" | "id">): { components: number; instances: number } {
  const page = doc.pages.find((p) => p.id === link.page && p.library === link.id);
  if (!page) return { components: 0, instances: 0 };
  const ids = new Set<string>();
  walk(page.children, (n) => {
    if (n.reusable) ids.add(n.id);
  });
  let instances = 0;
  for (const p of doc.pages) {
    if (isLibraryPage(p)) continue;
    walk(p.children, (n) => {
      if (n.type === "instance" && n.ref && ids.has(n.ref)) instances++;
    });
  }
  return { components: page.children.filter((n) => n.reusable).length, instances };
}

/**
 * Una fila por vínculo del documento (fuente de verdad: `doc.libraries`), con el estado del servidor si lo hay.
 * Orden: con cambios, luego con problema (no se encuentra, ambiguo, dejó de compartirse, roto), luego al día;
 * dentro de cada grupo, el orden del documento.
 */
export function linkRows(doc: JavDocument, statuses: readonly LinkStatus[], available: readonly LibraryEntry[] = []): LinkRow[] {
  const links = Array.isArray(doc.libraries) ? doc.libraries : [];
  const rows = links.map((link, i): LinkRow & { i: number } => {
    const status = statuses.find((s) => s.id === link.id);
    const state = rowState(status);
    const usage = linkUsage(doc, link);
    const name = status?.name || link.name;
    const changes = status ? changeCount(status) : 0;
    const base = { id: link.id, name, docId: status?.docId || link.docId, state, changes, ...usage, i };
    const dupes = available.filter((a) => a.id === link.id).length;
    switch (state) {
      case "pending":
        return { ...base, tone: "muted", text: "", primary: null, secondary: [] };
      case "ok":
        return { ...base, tone: "ok", text: UP_TO_DATE, primary: null, secondary: [] };
      case "outdated":
        return { ...base, tone: "changes", text: changesText(Math.max(1, changes)), primary: "update", secondary: [] };
      case "broken":
        return { ...base, tone: "muted", text: BROKEN_TEXT, primary: "update", secondary: [] };
      case "ambiguous":
        return { ...base, tone: "danger", text: statusText({ state, name, outdated: [], removed: [] }, dupes), primary: null, secondary: ["reconnect"] };
      case "missing":
      case "unpublished":
        return { ...base, tone: "danger", text: statusText({ state, name, outdated: [], removed: [] }), primary: null, secondary: ["reconnect", "remove"] };
    }
  });
  return rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.i - b.i).map(({ i: _, ...row }) => row);
}

/** ¿Algún vínculo con cambios? (punto `bg-accent` en la cabecera de la sección). */
export const hasChanges = (rows: readonly Pick<LinkRow, "state">[]): boolean => rows.some((r) => r.state === "outdated");

/** «¿Quitar?» o, si hay instancias que usan sus copias, dónde quedan (Experiencia 5). */
export function removeConfirmText(library: string, usage: { components: number; instances: number }): string {
  if (usage.instances === 0) return REMOVE_CONFIRM;
  return `${REMOVE_CONFIRM} Sus ${componentsText(usage.components)} quedan en «Componentes de «${clipLabel(library)}»»`;
}

// ── «Este documento» y «Disponibles» ─────────────────────────────────────────────────────────────────

export interface SelfBlock {
  published: boolean;
  /** Unidades publicables del documento (D1). */
  units: number;
  note: string;
  status: string | null;
}

export function selfBlock(doc: JavDocument, units: number): SelfBlock {
  const published = !!doc.library;
  return published
    ? { published, units, note: SELF_NOTE, status: publishedText(units) }
    : { published, units, note: PUBLISH_NOTE, status: null };
}

export interface AvailableRow {
  id: string;
  docId: string;
  name: string;
  /** «12 componentes». */
  meta: string;
  units: number;
  /** Con otra fila del mismo id (un `.jav` copiado): se enseña también su documento. */
  duplicate: boolean;
  /** Motivo por el que «Insertar» no está disponible, o null. */
  blocker: string | null;
}

/**
 * Otros documentos publicados de la carpeta que este documento aún no usa. No sale él mismo; una copia de su
 * archivo (mismo id de librería) sale con «Insertar» bloqueado.
 */
export function availableRows(doc: JavDocument, docId: string, available: readonly LibraryEntry[], connected: boolean): AvailableRow[] {
  const linked = new Set((doc.libraries ?? []).map((l) => l.id));
  const full = linked.size >= MAX_LINKS;
  return available
    .filter((a) => a.docId !== docId && !linked.has(a.id))
    .map((a) => ({
      id: a.id,
      docId: a.docId,
      name: a.name,
      meta: componentsText(a.units),
      units: a.units,
      duplicate: a.duplicate,
      blocker: !connected ? OFFLINE_REASON : doc.library?.id === a.id ? OWN_LIBRARY_REASON : full ? MAX_LINKS_REASON : null,
    }));
}

/** ¿Nota vacía de «Disponibles»? Solo si la carpeta no tiene ninguna otra librería (ni vinculada). */
export function folderEmpty(doc: JavDocument, docId: string, reply: Pick<LibrariesReply, "available"> | null): boolean {
  if (!reply) return false;
  return !reply.available.some((a) => a.docId !== docId) && !(doc.libraries ?? []).length;
}

export interface ReconnectOption {
  docId: string;
  name: string;
  /** El documento (para distinguir dos copias con el mismo nombre). */
  hint: string;
  disabled: string | null;
}

/** Opciones de «Reconectar…»: documentos publicados de la carpeta salvo este; los que ya usa otro vínculo, bloqueados. */
export function reconnectOptions(doc: JavDocument, docId: string, linkId: string, available: readonly LibraryEntry[]): ReconnectOption[] {
  const others = new Set((doc.libraries ?? []).filter((l) => l.id !== linkId).map((l) => l.id));
  return available
    .filter((a) => a.docId !== docId)
    .map((a) => ({
      docId: a.docId,
      name: a.name,
      hint: a.docId,
      disabled: others.has(a.id) ? ALREADY_HERE_REASON : doc.library?.id === a.id ? OWN_LIBRARY_REASON : null,
    }));
}

/** Motivo común a todas las acciones de la sección. */
export const actionBlocker = (connected: boolean): string | null => (connected ? null : OFFLINE_REASON);

// ── Copias e inserción ───────────────────────────────────────────────────────────────────────────────

/** Lo que se inserta para una unidad: un componente, o la primera variante de un conjunto (D1, spec 031). */
export function insertTarget(node: JavNode): { ref: string; name: string } | null {
  if (node.reusable) return { ref: node.id, name: node.name ?? node.id };
  const first = node.children?.find((c) => c.reusable);
  return first ? { ref: first.id, name: node.name ?? first.name ?? first.id } : null;
}

// ── Páginas ocultas (D12 · Páginas) ──────────────────────────────────────────────────────────────────

/** Páginas que enseña el panel Páginas: todas menos las de librería (no se ven ni se cuentan). */
export function visiblePages(doc: JavDocument): JavPage[] {
  return doc.pages.some(isLibraryPage) ? doc.pages.filter((p) => !isLibraryPage(p)) : doc.pages;
}

/**
 * Índice real de `movePage` para dejar `pageId` en la posición visible `visibleIndex` (las páginas ocultas no
 * cuentan). null si no se mueve o no es válido.
 */
export function pageMoveIndex(doc: JavDocument, pageId: string, visibleIndex: number): number | null {
  const shown = visiblePages(doc);
  const from = shown.findIndex((p) => p.id === pageId);
  if (from < 0 || visibleIndex < 0 || visibleIndex >= shown.length || visibleIndex === from) return null;
  const real = doc.pages.indexOf(shown[visibleIndex]!);
  return real < 0 ? null : real;
}
