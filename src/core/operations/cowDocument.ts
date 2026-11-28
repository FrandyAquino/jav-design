import { cloneDocumentData } from "../model/clone.ts";
import { groupsNeedNormalize } from "../model/group.ts";
import { masksNeedNormalize } from "../model/mask.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/*
 * Copia en escritura por raíz para `applyOps` (fase 4 del plan de rendimiento, 2026-11-28).
 *
 * El lote trabaja sobre un documento cuyas raíces no tocadas se comparten con `source`: solo se copian en
 * profundidad las raíces que contienen algún id que nombran las ops. Las páginas y sus listas de raíces son
 * copias superficiales: los demás campos de página (`guides`, `background`, `library`…) también se comparten,
 * así que una op que los mute (ops de página) nunca puede entrar en `COW_OPS`. El resto del documento
 * (variables, temas, comentarios, meta…) se clona entero.
 *
 * Solo se acepta un lote cuyas ops se sabe que mutan únicamente dentro de las raíces que nombran
 * (`update`, `delete`, `insert`, `move` con ids literales del documento de entrada). Cualquier otra cosa
 * (alias `@x`, ids creados en el mismo lote, ops de página, duplicar, booleanas…) devuelve `null` y el lote
 * usa el clon completo de siempre. Las pruebas congelan las raíces compartidas (`setFreezeSharedRoots`): una
 * mutación olvidada lanza en vez de corromper el documento confirmado y el historial.
 */

const COW_OPS = new Set(["update", "delete", "insert", "move"]);

export interface CowDocument {
  doc: JavDocument;
  /** Raíces de `source` que siguen compartidas: el lote no debe mutarlas. */
  shared: Set<JavNode>;
  /** Ids del documento de entrada (páginas incluidas), del mismo recorrido que el índice. */
  taken: Set<string>;
}

let freezeShared = false;
let enabled = true;

/** Solo pruebas diferenciales: desactivar copia en escritura y censo para comparar con el algoritmo completo. */
export function setCowDocument(on: boolean): void {
  enabled = on;
}

/** Solo pruebas: congelar en profundidad las raíces compartidas para que una mutación olvidada lance. */
export function setFreezeSharedRoots(on: boolean): void {
  freezeShared = on;
}

type Rec = Record<string, unknown>;

function literalIds(op: Rec): string[] | null {
  const out: string[] = [];
  for (const key of ["id", "parent"] as const) {
    const value = op[key];
    if (value === undefined || value === null || (key === "parent" && value === "root")) continue;
    if (typeof value !== "string" || value.startsWith("@") || value.includes("/@")) return null;
    out.push(value);
  }
  return out;
}

export function cowDocument(source: JavDocument, ops: readonly unknown[]): CowDocument | null {
  if (!enabled) return null;
  const wanted: string[][] = [];
  for (const raw of ops) {
    if (!raw || typeof raw !== "object") return null;
    const op = raw as Rec;
    if (typeof op.op !== "string" || !COW_OPS.has(op.op)) return null;
    if (op.op === "insert" && op.as !== undefined) return null;
    const ids = literalIds(op);
    if (!ids) return null;
    wanted.push(ids);
  }
  // Raíz de cada id pedido: se busca en los ids de cada raíz, guardados por raíz inmutable.
  const roots = source.pages.map((page) => page.children.map(infoOf));
  const rootOf = (id: string): { page: number; root: number } | undefined => {
    for (let p = 0; p < roots.length; p++) {
      const list = roots[p]!;
      for (let r = 0; r < list.length; r++) if (list[r]!.ids.has(id)) return { page: p, root: r };
    }
    return undefined;
  };
  const owned = new Set<string>();
  for (const [i, raw] of ops.entries()) {
    const op = raw as Rec;
    // Borrar una raíz entera solo la quita de la lista de la página (ya copiada): no hace falta copiarla.
    if (op.op !== "delete" || typeof op.id !== "string") continue;
    const at = rootOf(op.id);
    if (at && source.pages[at.page]!.children[at.root]!.id === op.id) wanted[i] = [];
  }
  for (const id of wanted.flat()) {
    const slash = id.indexOf("/");
    const at = rootOf(id) ?? (slash > 0 ? rootOf(id.slice(0, slash)) : undefined);
    // Un id que no está (nuevo en el lote o inexistente) no se puede acotar: clon completo, mismos errores.
    if (!at) return null;
    owned.add(`${at.page}:${at.root}`);
  }
  // Ids duplicados entre raíces (documento dañado): los validadores buscan por id en todo el documento y
  // podrían tocar el duplicado de una raíz compartida. Clon completo, como antes.
  const infos = roots.flat();
  for (const key of owned) {
    const [p, r] = key.split(":").map(Number) as [number, number];
    const mine = roots[p]![r]!;
    for (const other of infos) {
      if (other === mine) continue;
      const [small, big] = other.ids.size < mine.ids.size ? [other.ids, mine.ids] : [mine.ids, other.ids];
      for (const id of small) if (big.has(id)) return null;
    }
  }
  const pages = source.pages;
  // Mismo orden de claves que `cloneDocumentData(source)`: el `.jav` guardado y las huellas JSON no dependen
  // del camino que tomó el lote.
  const doc = {} as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    doc[key] = key === "pages"
      ? pages.map((page) => ({ ...page, children: page.children.slice() }))
      : cloneDocumentData((source as unknown as Rec)[key]);
  }
  const shared = new Set<JavNode>();
  (doc.pages as JavDocument["pages"]).forEach((page, p) => {
    page.children.forEach((root, r) => {
      // Una raíz que los normalizadores de fin de lote cambiarían (un grupo o una máscara que ya venían sin
      // normalizar) también se copia: el resultado es el mismo que con el clon completo.
      if (owned.has(`${p}:${r}`) || roots[p]![r]!.dirty) page.children[r] = cloneDocumentData(root);
      else shared.add(root);
    });
  });
  if (freezeShared) {
    // También las raíces copiadas del documento de entrada: su información queda guardada por identidad.
    for (const page of pages) for (const key of Object.keys(page)) deepFreeze((page as unknown as Rec)[key]);
  }
  const pageIds = new Set(source.pages.map((page) => page.id));
  const taken = new LayeredIds((id) => pageIds.has(id) || roots.some((list) => list.some((info) => info.ids.has(id))));
  return { doc: doc as unknown as JavDocument, shared, taken };
}

interface RootInfo {
  ids: Set<string>;
  /** ¿Cambiarían algo `normalizeGroups` o `normalizeMasks` en esta raíz? */
  dirty: boolean;
}

/**
 * Información de una raíz, guardada por identidad. Vale porque una raíz de un documento confirmado no se muta
 * en sitio (cada lote copia lo que cambia); las pruebas lo hacen cumplir congelándolas.
 */
const rootInfos = new WeakMap<JavNode, RootInfo>();

function infoOf(root: JavNode): RootInfo {
  let info = rootInfos.get(root);
  if (!info) {
    const ids = new Set<string>();
    const visit = (node: JavNode) => {
      ids.add(node.id);
      if (node.children) for (const child of node.children) visit(child);
    };
    visit(root);
    info = { ids, dirty: groupsNeedNormalize([root]) || masksNeedNormalize([root]) };
    rootInfos.set(root, info);
  }
  return info;
}

/**
 * Ids tomados del lote sin copiar los del documento entero: los de entrada se consultan por raíz y aquí solo se
 * guardan altas y bajas. Misma semántica que el `Set` de `collectIds` para `has`/`add`/`delete`.
 */
class LayeredIds extends Set<string> {
  private readonly removed = new Set<string>();
  constructor(private readonly base: (id: string) => boolean) {
    super();
  }
  override has(id: string): boolean {
    return super.has(id) || (!this.removed.has(id) && this.base(id));
  }
  override add(id: string): this {
    this.removed.delete(id);
    return super.add(id);
  }
  override delete(id: string): boolean {
    const had = this.has(id);
    super.delete(id);
    this.removed.add(id);
    return had;
  }
}

function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Rec)[key]);
}

/**
 * Ejecuta un normalizador solo sobre las raíces propias del lote (copiadas, insertadas o movidas). Las
 * compartidas no cambiaron en este lote: lo que tuvieran ya estaba así en el documento de entrada.
 * Las raíces que el normalizador quite de la vista (un grupo raíz vacío) se quitan también de la página.
 */
export function onOwnedRoots(doc: JavDocument, shared: ReadonlySet<JavNode> | null, fn: (doc: JavDocument) => void): void {
  if (!shared) {
    fn(doc);
    return;
  }
  const view = { ...doc, pages: doc.pages.map((page) => ({ ...page, children: page.children.filter((root) => !shared.has(root)) })) };
  const before = view.pages.map((page) => page.children.slice());
  fn(view);
  view.pages.forEach((page, i) => {
    const kept = new Set(page.children);
    for (const root of kept) if (!before[i]!.includes(root)) throw new Error("onOwnedRoots: un normalizador añadió una raíz");
    if (kept.size === before[i]!.length && before[i]!.every((root) => kept.has(root))) return;
    const removed = new Set(before[i]!.filter((root) => !kept.has(root)));
    doc.pages[i]!.children = doc.pages[i]!.children.filter((root) => !removed.has(root));
  });
}

/** Características que activan validadores de fin de lote que, sin ellas, siempre devuelven `null`. */
export type BatchFeature = "code" | "codeConnect" | "responsive" | "data" | "motion" | "prototype";

const featureCache = new WeakMap<JavNode, ReadonlySet<BatchFeature>>();

function featuresIn(root: JavNode): Set<BatchFeature> {
  const out = new Set<BatchFeature>();
  const visit = (n: JavNode) => {
    if (n.code !== undefined) out.add("code");
    if (n.codeConnect !== undefined) out.add("codeConnect");
    if (n.responsive || n.breakpoints !== undefined) out.add("responsive");
    if (n.chart || n.type === "table" || n.table !== undefined) out.add("data");
    if (n.motion) out.add("motion");
    if (n.prototype?.length) out.add("prototype");
    if (n.overrides) {
      for (const patch of Object.values(n.overrides)) {
        // Un parche dañado hace lanzar a los validadores completos: que se ejecuten y lancen igual.
        if (!patch || typeof patch !== "object") {
          out.add("responsive");
          out.add("data");
          continue;
        }
        if (patch.breakpoints) out.add("responsive");
        if ("chart" in patch || "table" in patch) out.add("data");
      }
    }
    if (n.children) for (const child of n.children) visit(child);
  };
  visit(root);
  return out;
}

/**
 * Unión de las características de todas las raíces. Las compartidas (inmutables) se guardan por identidad; las
 * propias del lote se recorren cada vez porque el lote y sus normalizadores aún pueden cambiarlas. Puede dar de
 * más (lo que un normalizador quite después), nunca de menos.
 */
const EVERY_FEATURE: ReadonlySet<BatchFeature> = new Set(["code", "codeConnect", "responsive", "data", "motion", "prototype"]);

export function batchFeatures(doc: JavDocument, shared: ReadonlySet<JavNode> | null): ReadonlySet<BatchFeature> {
  // Con la optimización apagada (pruebas diferenciales) todos los validadores se ejecutan, como antes.
  if (!enabled) return EVERY_FEATURE;
  const all = new Set<BatchFeature>();
  for (const page of doc.pages) {
    for (const root of page.children) {
      let found = shared?.has(root) ? featureCache.get(root) : undefined;
      if (!found) {
        found = featuresIn(root);
        if (shared?.has(root)) featureCache.set(root, found);
      }
      for (const f of found) all.add(f);
    }
  }
  return all;
}

/**
 * Páginas con solo las raíces que el lote pudo tocar, para recorridos que solo miran nodos tocados (`marked`).
 * Las compartidas no contienen ninguno: cada op copia la raíz de lo que nombra.
 */
export function touchedPages(doc: JavDocument, shared: ReadonlySet<JavNode> | null): JavDocument["pages"] {
  if (!shared) return doc.pages;
  return doc.pages.map((page) => ({ ...page, children: page.children.filter((root) => !shared.has(root)) }));
}

/** Páginas del documento de entrada sin las raíces que siguen igual en el resultado (mismo objeto). */
export function changedSourcePages(source: JavDocument, doc: JavDocument, shared: ReadonlySet<JavNode> | null): JavDocument["pages"] {
  if (!shared) return source.pages;
  const kept = new Set<JavNode>();
  for (const page of doc.pages) for (const root of page.children) if (shared.has(root)) kept.add(root);
  return source.pages.map((page) => ({ ...page, children: page.children.filter((root) => !kept.has(root)) }));
}
