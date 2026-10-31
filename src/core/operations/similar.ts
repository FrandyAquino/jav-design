/**
 * Seleccionar similares (spec 016 · D8): puro, sin DOM. Dadas unas capas semilla devuelve los ids de la página
 * que coinciden con alguna según el criterio de su tipo.
 */
import { paintsOf, strokesOf } from "../model/paints.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/** JSON con claves ordenadas: dos pinturas iguales comparan igual aunque las claves vengan en otro orden. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const src = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(src).sort().map((k) => [k, src[k]]));
    }
    return v;
  });
}

/** Clave de coincidencia de una capa: dos capas son similares si tienen la misma clave. */
function similarKey(n: JavNode): string {
  switch (n.type) {
    case "instance":
      return `instance:${n.ref ?? ""}`;
    case "text":
      return `text:${stable([n.fontFamily ?? "Inter", n.fontSize ?? 16, n.fontWeight ?? 400])}`;
    case "icon":
      return `icon:${n.icon ?? ""}`;
    case "image":
      return `image:${n.src ?? ""}`;
    case "group":
      return `group:${n.name ?? ""}`;
    default:
      // Un frame componente solo coincide consigo mismo.
      if (n.reusable) return `component:${n.id}`;
      return `${n.type}:${stable([paintsOf(n.fill), strokesOf(n.stroke), n.radius ?? null])}`;
  }
}

/**
 * Ids de las capas de la página `pageId` (cualquier profundidad, fuera de instancias) que coinciden con alguna
 * semilla, en orden de documento y con las semillas incluidas. Se excluyen las ocultas o bloqueadas y las que
 * están dentro de algo oculto o bloqueado. Las semillas que no están en la página o son internas de instancia
 * (`a/b`) se ignoran.
 */
export function similarIds(doc: JavDocument, pageId: string, seeds: string[]): string[] {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return [];
  const seedIds = new Set<string>();
  const keys = new Set<string>();
  for (const id of seeds) {
    if (id.includes("/")) continue;
    const hit = locate(doc, id);
    if (!hit || hit.page.id !== pageId || hit.parent?.type === "instance") continue;
    seedIds.add(id);
    keys.add(similarKey(hit.node));
  }
  if (keys.size === 0) return [];
  const out: string[] = [];
  const visit = (nodes: JavNode[]): void => {
    for (const n of nodes) {
      if (n.visible === false || n.locked) {
        if (seedIds.has(n.id)) out.push(n.id);
        continue;
      }
      if (seedIds.has(n.id) || keys.has(similarKey(n))) out.push(n.id);
      // Las instancias no se abren: sus hijos son internos (ids `a/b`).
      if (n.type !== "instance" && n.children) visit(n.children);
    }
  };
  visit(page.children);
  return out;
}
