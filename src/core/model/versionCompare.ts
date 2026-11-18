import type { JavDocument, JavNode, JavPage } from "./types.ts";

/** Cada lectura viaja por separado y deja margen para el sobre del WebSocket. */
export const VERSION_SNAPSHOT_MAX_BYTES = 12 * 1024 * 1024;
export const VERSION_SNAPSHOT_TOO_LARGE = "Esta versión supera los 12 MiB disponibles para comparar.";
export interface VersionSnapshot { doc: JavDocument; revision: string; name: string }
export interface VersionChange {
  id: string;
  name: string;
  kind: "added" | "removed" | "changed";
  fields: string[];
}
export interface VersionComparison { nodes: VersionChange[]; pages: VersionChange[]; document: string[] }

/** Igualdad de datos JSON independiente del orden de sus claves; los arrays sí conservan el orden. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(k => Object.hasOwn(right, k) && equal(left[k], right[k]));
}

function fields(a: object, b: object, omitted: readonly string[]): string[] {
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(k => !omitted.includes(k) && !equal(left[k], right[k]));
}

interface Positioned<T> { value: T; parent: string; index: number }
function nodes(doc: JavDocument): Map<string, Positioned<JavNode>> {
  const out = new Map<string, Positioned<JavNode>>();
  const visit = (list: JavNode[], parent: string) => list.forEach((value, index) => {
    out.set(value.id, { value, parent, index });
    if (value.children) visit(value.children, value.id);
  });
  doc.pages.forEach(page => visit(page.children, `page:${page.id}`));
  return out;
}

function changes<T extends JavNode | JavPage>(before: Map<string, Positioned<T>>, after: Map<string, Positioned<T>>): VersionChange[] {
  const out: VersionChange[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(id), right = after.get(id);
    const name = (right ?? left)!.value.name ?? id;
    if (!left || !right) out.push({ id, name, kind: left ? "removed" : "added", fields: [] });
    else {
      const changed = fields(left.value, right.value, ["id", "children"]);
      if (left.parent !== right.parent || left.index !== right.index) changed.push("position");
      if (changed.length) out.push({ id, name, kind: "changed", fields: changed });
    }
  }
  return out;
}

/** Cada nodo se compara una vez: modificar un hijo no marca todos sus ancestros. */
export function compareVersions(before: JavDocument, after: JavDocument): VersionComparison {
  const pages = (doc: JavDocument) => new Map(doc.pages.map((value, index) => [value.id, { value, index, parent: "" }]));
  return { nodes: changes(nodes(before), nodes(after)), pages: changes(pages(before), pages(after)), document: fields(before, after, ["pages"]) };
}

export interface ComparedLine { text: string; changed: boolean }
/** Resalta el intervalo entre prefijo/sufijo comunes; lineal incluso para documentos grandes. */
export function compareLines(before: string, after: string): { before: ComparedLine[]; after: ComparedLine[] } {
  const a = before.split("\n"), b = after.split("\n");
  let start = 0, end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const mark = (lines: string[]) => lines.map((text, index) => ({ text, changed: index >= start && index < lines.length - end }));
  return { before: mark(a), after: mark(b) };
}
