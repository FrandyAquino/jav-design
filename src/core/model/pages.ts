import { locate, walk } from "./tree.ts";
import type { JavDocument, JavNode, JavPage } from "./types.ts";

/** Páginas por documento como máximo (y al menos una). */
export const MAX_PAGES = 50;
/** Longitud máxima del nombre de una página, tras recortar. */
export const PAGE_NAME_MAX = 60;

/** Nombre de la página única que crea la migración y base de `nextPageName`. */
const PAGE_PREFIX = "Página";
const CONTROL_OR_FORBIDDEN = /[\u0000-\u001f\u007f\u2028\u2029<>{}`\\]/;

/** Clave para comparar nombres: recortado y sin distinguir mayúsculas. */
const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

/**
 * Convierte en el sitio un documento v1 (`children` en la raíz) en v2 con una sola página «Página 1».
 * El id es `page-1`, o el primer `page-N` que no use ningún nodo. Idempotente: un v2 (o algo que no es
 * un documento) no se toca. Conserva el orden de las claves, con `pages` donde estaba `children`.
 */
export function migrateDocument(raw: unknown): void {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const doc = raw as Record<string, unknown>;
  if (Array.isArray(doc.pages) || !Array.isArray(doc.children)) return;
  const children = doc.children as JavNode[];
  const taken = new Set<string>();
  walk(children, (n) => {
    if (n && typeof n === "object" && typeof n.id === "string") taken.add(n.id);
  });
  let n = 1;
  while (taken.has(`page-${n}`)) n++;
  const page: JavPage = { id: `page-${n}`, name: `${PAGE_PREFIX} 1`, children };
  const entries = Object.entries(doc);
  for (const [key] of entries) delete doc[key];
  for (const [key, value] of entries) {
    if (key === "children") doc.pages = [page];
    else doc[key] = key === "version" ? 2 : value;
  }
  doc.version = 2;
}

export function pageById(doc: JavDocument, id: string): JavPage | undefined {
  return doc.pages.find((p) => p.id === id);
}

/** Página por referencia: `@alias` del lote, luego id exacto y por último nombre sin distinguir mayúsculas. */
export function resolvePage(doc: JavDocument, ref: string, bindings?: Record<string, string>): JavPage | undefined {
  if (typeof ref !== "string" || !ref) return undefined;
  if (ref.startsWith("@")) {
    const alias = ref.slice(1);
    const id = bindings && Object.hasOwn(bindings, alias) ? bindings[alias] : undefined;
    return id === undefined ? undefined : pageById(doc, id);
  }
  const key = nameKey(ref);
  return pageById(doc, ref) ?? doc.pages.find((p) => nameKey(p.name) === key);
}

/** Página que contiene un nodo. Admite ids dentro de instancias (`instancia/hijo`): cuenta la instancia. */
export function pageOf(doc: JavDocument, nodeId: string): JavPage | undefined {
  const base = nodeId.split("/")[0];
  return base ? locate(doc, base)?.page : undefined;
}

/** Hijos raíz de todas las páginas, en orden (array nuevo). */
export function allRoots(doc: JavDocument): JavNode[] {
  return doc.pages.flatMap((p) => p.children);
}

/** Error de un nombre de página nuevo o renombrado (mensajes de A2 sin «op[n]: »), o `null` si vale. */
export function pageNameError(name: string, doc: JavDocument, exceptId?: string): string | null {
  const v = typeof name === "string" ? name.trim() : "";
  if (!v) return "el nombre de la página no puede estar vacío";
  if (v.length > PAGE_NAME_MAX) return `el nombre de la página admite como máximo ${PAGE_NAME_MAX} caracteres`;
  if (v.startsWith("@") || v === "*") return "el nombre de la página no puede empezar por @ ni ser *";
  if (CONTROL_OR_FORBIDDEN.test(v)) return "el nombre de la página no admite saltos de línea ni los caracteres < > { } ` \\";
  const key = nameKey(v);
  if (doc.pages.some((p) => p.id !== exceptId && nameKey(p.name) === key)) return `ya existe una página «${v}»; usa otro nombre`;
  return null;
}

const nameTaken = (doc: JavDocument, name: string) => {
  const key = nameKey(name);
  return doc.pages.some((p) => nameKey(p.name) === key);
};

/** «Página N» con el menor N libre. */
export function nextPageName(doc: JavDocument): string {
  let n = 1;
  while (nameTaken(doc, `${PAGE_PREFIX} ${n}`)) n++;
  return `${PAGE_PREFIX} ${n}`;
}

/** Nombre para duplicar: «X (copia)», luego «X (copia 2)»… Recorta la base para no pasar de 60 caracteres. */
export function copyPageName(doc: JavDocument, base: string): string {
  const clean = base.trim();
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " (copia)" : ` (copia ${n})`;
    const name = clean.slice(0, PAGE_NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!nameTaken(doc, name)) return name;
  }
}
