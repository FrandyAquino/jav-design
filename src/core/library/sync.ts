import { foldText } from "../model/text.ts";
import { isOriginalArcUnit } from "./arc/units.ts";
import { clipName, LibraryError, libraryPages, libraryUnits, LINK_PREFIX, linkOf, MAX_LINK_VARIABLES, MAX_LINKS, MAX_USE_UNITS, findUnit, prefixIds, unitClosure, unitHasher, type UnitClosure } from "./shared.ts";
import { mergeVariables, renameVariableRefs, type VariableConflict } from "./variableMerge.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { checkComponentProps } from "../model/componentProps.ts";
import { componentCycleMessage, componentCycles } from "../model/componentCycles.ts";
import { checkVariantSets, isVariantSet } from "../model/componentVariants.ts";
import { PAGE_NAME_MAX } from "../model/pages.ts";
import { fontsProblem, JavValidationError } from "../model/schema.ts";
import { checkSlots } from "../model/slots.ts";
import { applyVariablesPatch } from "../model/themes.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { DocumentFont, JavDocument, JavNode, JavPage, LibraryInfo, LibraryLink, VariableConflictMode } from "../model/types.ts";

/**
 * Spec 032 · D5–D8: acciones de librería como transformaciones puras. Cada `plan*` devuelve un documento nuevo
 * (clonado) listo para un único `store.commit`; nada aquí lee disco ni otro documento que el `source` dado.
 */

export interface LibrarySource { docId: string; doc: JavDocument; registryBase?: string }
export type LinkState = "ok" | "outdated" | "moved" | "ambiguous" | "missing" | "unpublished" | "broken";
export interface LinkStatus { id: string; name: string; docId: string; state: LinkState; outdated: { id: string; name: string }[]; removed: { id: string; name: string }[]; units: number }
export interface SyncPlan {
  /** Documento nuevo (clonado), listo para commit. */
  doc: JavDocument;
  /** Ids para la actividad. */
  changed: string[];
  added: { original: string; id: string; name: string }[];
  updated: string[];
  kept: string[];
  removed: string[];
  conflicts: VariableConflict[];
  warnings: string[];
  /** Texto del lote (Experiencia). */
  summary: string;
}

const OWN_LIBRARY = "Un documento no puede usar su propia librería";
const COPY_GAP = 120;

const nameOf = (n: Pick<JavNode, "id" | "name">) => clipName(typeof n.name === "string" && n.name.trim() ? n.name : n.id);
const pageKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

/** Nombre de página libre: `base`, luego `base 2`, `base 3`… recortado a 60 y válido como nombre de página. */
function freePageName(doc: JavDocument, base: string): string {
  const clean = base.replace(/[<>{}`\\]/g, "").trim();
  const taken = new Set(doc.pages.map((p) => pageKey(p.name)));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : ` ${n}`;
    const name = clean.slice(0, PAGE_NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!taken.has(pageKey(name))) return name;
  }
}

/** Raíces de unidades de un documento (componentes sueltos y conjuntos, también las copias de sus librerías). */
function unitRoots(doc: JavDocument): Map<string, JavNode> {
  const out = new Map<string, JavNode>();
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (!n.reusable && !isVariantSet(n)) return;
      if (!out.has(n.id)) out.set(n.id, n);
      return false;
    });
  }
  return out;
}

const kindOf = (n: JavNode): "component" | "set" => (isVariantSet(n) ? "set" : "component");

/** Primera variante de un conjunto (la que inserta una instancia nueva); el propio id si es un componente. */
function insertableId(node: JavNode): string {
  if (!isVariantSet(node)) return node.id;
  return (node.children ?? []).find((c) => c.reusable)?.id ?? node.id;
}

/** Ids de componente (también variantes) que guarda una página de librería. */
function componentIdsIn(page: JavPage): Set<string> {
  const ids = new Set<string>();
  walk(page.children, (n) => {
    if (n.reusable) ids.add(n.id);
  });
  return ids;
}

/** ¿Algo fuera de `page` apunta a sus componentes (ref, intercambio, sugeridos)? */
function usedOutside(doc: JavDocument, page: JavPage): boolean {
  const ids = componentIdsIn(page);
  if (ids.size === 0) return false;
  let used = false;
  for (const p of doc.pages) {
    if (p === page || used) continue;
    walk(p.children, (n) => {
      if (used) return false;
      if (n.type === "instance" && typeof n.ref === "string" && ids.has(n.ref)) used = true;
      for (const v of Object.values(n.propValues ?? {})) if (typeof v === "string" && ids.has(v)) used = true;
      for (const def of n.componentProps ?? []) {
        if (def.type === "swap" && (ids.has(def.default) || (def.preferred ?? []).some((id) => ids.has(id)))) used = true;
      }
      for (const patch of Object.values(n.overrides ?? {})) if (typeof patch.ref === "string" && ids.has(patch.ref)) used = true;
    });
  }
  return used;
}

function requireLink(doc: JavDocument, libraryId: string): LibraryLink {
  const link = typeof libraryId === "string" ? linkOf(doc, libraryId) : null;
  if (!link) throw new LibraryError("Este documento no usa esa librería");
  return link;
}

function requireInfo(source: LibrarySource): LibraryInfo {
  const info = source.doc.library;
  if (!info) throw new LibraryError(`«${clipName(source.doc.name)}» dejó de compartirse`);
  return info;
}

const pageFor = (doc: JavDocument, link: LibraryLink) => doc.pages.find((p) => p.id === link.page && p.library === link.id) ?? null;

interface SyncInput {
  doc: JavDocument;
  link: LibraryLink;
  source: LibrarySource;
  /** Unidades del origen que deben estar copiadas (las pedidas y las ya copiadas que siguen existiendo). */
  wanted: string[];
  mode: VariableConflictMode;
  /** Id de página si hay que crearla y `link.page` ya lo usa otra cosa. */
  pageId?: string;
  now: string;
}
interface SyncOutput {
  doc: JavDocument;
  closure: UnitClosure;
  added: string[];
  updated: string[];
  conflicts: VariableConflict[];
  warnings: string[];
}

/**
 * Núcleo de usar/actualizar/reconectar: trae a la página de librería las raíces del cierre de `wanted` que
 * faltan o cuyo hash cambió (mismos ids: mismo prefijo), con variables, ejes y fuentes. `doc` ya es una copia.
 */
function syncCopies(input: SyncInput): SyncOutput {
  const { link, source, now } = input;
  let doc = input.doc;
  const info = requireInfo(source);
  const warnings: string[] = [];
  const libName = clipName(info.name);

  // 1 · Página oculta (se recrea si falta: estado `broken`).
  let page = pageFor(doc, link);
  if (!page) {
    const taken = collectIds(doc);
    let id = link.page;
    if (taken.has(id)) id = input.pageId && !taken.has(input.pageId) ? input.pageId : `${link.prefix}page`;
    if (taken.has(id)) throw new LibraryError(`el id "${clipName(id)}" ya existe en este documento; renómbralo para actualizar «${libName}»`);
    page = { id, name: freePageName(doc, `Librería · ${info.name}`), library: link.id, children: [] };
    doc.pages.push(page);
    link.page = id;
  }

  // 2 · Cierre de lo que debe estar.
  const closure = unitClosure(source.doc, input.wanted, isOriginalArcUnit);
  const before = new Set<string>();
  walk(page.children, (n) => {
    before.add(n.id);
  });
  const copies = new Map<string, number>();
  page.children.forEach((n, i) => {
    if (n.libraryRef && typeof n.libraryRef.id === "string") copies.set(n.libraryRef.id, i);
  });
  let right = 0;
  for (const n of page.children) right = Math.max(right, (n.x ?? 0) + (typeof n.width === "number" ? n.width : 400));

  // 3 · Variables (para renombrar las referencias de lo copiado).
  const axes = new Set(closure.axes);
  const merge = mergeVariables(doc, { variables: source.doc.variables, themes: (source.doc.themes ?? []).filter((a) => axes.has(a.id)) }, closure.variables, input.mode, link);
  warnings.push(...merge.warnings);
  const dropped = new Set(merge.droppedAxes);
  const axisName = (id: string) => source.doc.themes?.find((a) => a.id === id)?.name ?? id;

  const added: string[] = [];
  const updated: string[] = [];
  const hashOf = unitHasher(source.doc);
  for (const root of closure.roots) {
    const hash = hashOf(root.id);
    const at = copies.get(root.id);
    const old = at === undefined ? null : page.children[at];
    if (old && old.libraryRef?.hash === hash) continue;
    let copy = prefixIds(root, link.prefix, closure.ids);
    copy = renameVariableRefs(copy, merge.renamed);
    if (dropped.size) {
      walk([copy], (n) => {
        for (const target of [n, ...Object.values(n.overrides ?? {})]) {
          if (!target.theme) continue;
          for (const axis of Object.keys(target.theme)) {
            if (!dropped.has(axis)) continue;
            delete target.theme[axis];
            warnings.push(`«${nameOf(n)}»: el eje «${clipName(axisName(axis))}» no cabe en este documento; se usa su modo predeterminado`);
          }
          if (Object.keys(target.theme).length === 0) delete target.theme;
        }
      });
    }
    copy.locked = true;
    copy.libraryRef = { lib: link.id, id: root.id, hash };
    if (old && at !== undefined) {
      copy.x = old.x;
      copy.y = old.y;
      page.children[at] = copy;
      updated.push(copy.id);
    } else {
      copy.x = page.children.length ? right + COPY_GAP : 0;
      copy.y = 0;
      right = copy.x + (typeof copy.width === "number" ? copy.width : 400);
      page.children.push(copy);
      copies.set(root.id, page.children.length - 1);
      added.push(copy.id);
    }
  }

  // 4 · Ids: nunca pisar un nodo del consumidor (S6).
  const seen = new Set<string>([page.id]);
  for (const p of doc.pages) {
    if (p === page) continue;
    seen.add(p.id);
    walk(p.children, (n) => {
      seen.add(n.id);
    });
  }
  walk(page.children, (n) => {
    if (seen.has(n.id)) throw new LibraryError(`el id "${clipName(n.id)}" ya existe en este documento; renómbralo para actualizar «${libName}»`);
    seen.add(n.id);
  });

  // 5 · Fuentes del origen que usa el cierre y faltan aquí (S7: dentro de fontsProblem).
  const sourceFonts = source.doc.fonts ?? {};
  for (const id of closure.fonts) {
    if (!Object.hasOwn(sourceFonts, id) || (doc.fonts && Object.hasOwn(doc.fonts, id))) continue;
    const font: DocumentFont = cloneDocumentData(sourceFonts[id]);
    const next = { ...(doc.fonts ?? {}), [id]: font };
    if (fontsProblem(next)) warnings.push(`La fuente «${clipName(font.family)}» no cabe en este documento: se usa Inter`);
    else doc.fonts = next;
  }

  // 6 · Vínculo.
  link.name = info.name;
  link.docId = source.docId;
  link.syncedAt = now;
  const owned = merge.owned.slice(0, MAX_LINK_VARIABLES);
  if (owned.length) link.owned = owned;
  else delete link.owned;
  const renamed = [...merge.renamed].slice(0, MAX_LINK_VARIABLES);
  if (renamed.length) link.renamed = Object.fromEntries(renamed);
  else delete link.renamed;

  // 7 · Variables y ejes, con las reglas de siempre.
  if (Object.keys(merge.variables).length || Object.keys(merge.themes).length) {
    try {
      const result = applyVariablesPatch(doc, { variables: merge.variables, themes: merge.themes });
      doc = result.doc;
      warnings.push(...result.warnings);
    } catch (err) {
      if (err instanceof JavValidationError) throw new LibraryError(err.message);
      throw err;
    }
  }
  validateSynced(doc);
  return { doc, closure, added, updated, conflicts: merge.conflicts, warnings };
}

/** Libera el vínculo de `doc.libraries` por id (en la copia). */
function linkIn(doc: JavDocument, libraryId: string): LibraryLink {
  const link = doc.libraries?.find((l) => l.id === libraryId);
  if (!link) throw new LibraryError("Este documento no usa esa librería");
  return link;
}

const copyRoots = (page: JavPage | null) => (page ? page.children.filter((n) => n.libraryRef) : []);

export function planPublish(doc: JavDocument, info: LibraryInfo | null): JavDocument {
  const next = cloneDocumentData(doc);
  if (info) next.library = { id: info.id, name: info.name, publishedAt: info.publishedAt };
  else delete next.library;
  return next;
}

/** Lanza LibraryError (propia librería, tope de vínculos, unidad desconocida, topes de D3). */
export function planUse(
  consumer: JavDocument,
  source: LibrarySource,
  units: readonly string[] | "all",
  opts: { prefix: string; pageId: string; mode?: VariableConflictMode; now: string },
): SyncPlan {
  const info = requireInfo(source);
  if (consumer.library?.id === info.id) throw new LibraryError(OWN_LIBRARY);
  const libName = clipName(info.name);
  if (units !== "all" && (!Array.isArray(units) || units.length === 0)) throw new LibraryError(`Elige al menos un componente de «${libName}»`);
  if (units !== "all" && units.length > MAX_USE_UNITS) throw new LibraryError(`Como mucho ${MAX_USE_UNITS} componentes a la vez`);
  const picked = units === "all" ? libraryUnits(source.doc) : units.map((u) => {
    const unit = typeof u === "string" ? findUnit(source.doc, u) : null;
    if (!unit) throw new LibraryError(`«${clipName(String(u))}» no está en «${libName}»`);
    return unit;
  });
  if (!picked.length) throw new LibraryError(`«${libName}» no tiene componentes publicables`);

  const doc = cloneDocumentData(consumer);
  let link = doc.libraries?.find((l) => l.id === info.id) ?? null;
  if (!link) {
    if ((doc.libraries?.length ?? 0) >= MAX_LINKS) throw new LibraryError(`Máximo ${MAX_LINKS} librerías por documento`);
    if (!LINK_PREFIX.test(opts.prefix)) throw new LibraryError("prefijo de librería inválido");
    const taken = collectIds(doc);
    for (const id of taken) if (id.startsWith(opts.prefix)) throw new LibraryError("prefijo de librería en uso");
    if ((doc.libraries ?? []).some((l) => l.prefix === opts.prefix)) throw new LibraryError("prefijo de librería en uso");
    link = { id: info.id, docId: source.docId, name: info.name, prefix: opts.prefix, page: opts.pageId, variables: opts.mode ?? "keep", syncedAt: opts.now };
    doc.libraries = [...(doc.libraries ?? []), link];
  } else if (opts.mode) {
    link.variables = opts.mode;
  }

  // Lo que ya está copiado y sigue en el origen se mantiene en el cierre (no se borra nada al usar).
  const roots = unitRoots(source.doc);
  const page = pageFor(doc, link);
  const wanted = [...new Set([...picked.map((u) => u.id), ...copyRoots(page).map((n) => n.libraryRef!.id).filter((id) => roots.has(id))])];
  const out = syncCopies({ doc, link, source, wanted, mode: link.variables, pageId: opts.pageId, now: opts.now });

  const added = picked.map((u) => {
    const node = roots.get(u.id)!;
    return { original: u.id, id: link.prefix + insertableId(node), name: u.name };
  });
  const summary = picked.length === 1 ? `Usar «${clipName(picked[0].name)}» de «${libName}»` : `Usar ${picked.length} componentes de «${libName}»`;
  return {
    doc: out.doc,
    changed: [...out.added, ...out.updated],
    added,
    updated: out.updated,
    kept: [],
    removed: [],
    conflicts: out.conflicts,
    warnings: out.warnings,
    summary,
  };
}

/** Actualiza (o recrea) las copias de `libraryId` con `source`; las unidades que ya no existen se conservan con aviso. */
export function planUpdate(consumer: JavDocument, source: LibrarySource, libraryId: string, opts: { now: string }): SyncPlan {
  requireLink(consumer, libraryId);
  const info = requireInfo(source);
  if (info.id !== libraryId) throw new LibraryError(`«${clipName(source.doc.name)}» no es la librería «${clipName(requireLink(consumer, libraryId).name)}»`);
  if (consumer.library?.id === info.id) throw new LibraryError(OWN_LIBRARY);
  const doc = cloneDocumentData(consumer);
  const link = linkIn(doc, libraryId);
  return refresh(doc, link, source, opts.now, `Actualizar «${clipName(info.name)}»`);
}

/** Actualiza el documento ya clonado con su vínculo `link` (también tras reconectar). */
function refresh(doc: JavDocument, link: LibraryLink, source: LibrarySource, now: string, summary: string): SyncPlan {
  const info = requireInfo(source);
  const roots = unitRoots(source.doc);
  const existing = copyRoots(pageFor(doc, link));
  const kept: string[] = [];
  const warnings: string[] = [];
  const wanted: string[] = [];
  for (const copy of existing) {
    const original = copy.libraryRef!.id;
    if (roots.has(original)) wanted.push(original);
    else {
      kept.push(copy.id);
      warnings.push(`«${nameOf(copy)}» ya no está en «${clipName(info.name)}»: se conserva la última versión`);
    }
  }
  // Página que falta (broken): se recrean las unidades cuyas copias aún usan las instancias del documento.
  if (existing.length === 0) {
    const used = new Set<string>();
    for (const page of doc.pages) {
      walk(page.children, (n) => {
        if (typeof n.ref === "string" && n.ref.startsWith(link.prefix)) used.add(n.ref.slice(link.prefix.length));
      });
    }
    for (const [id, root] of roots) {
      let hit = false;
      walk([root], (n) => {
        if (n.reusable && used.has(n.id)) hit = true;
      });
      if (hit) wanted.push(id);
    }
  }
  const out = wanted.length || existing.length === 0 ? syncCopies({ doc, link, source, wanted, mode: link.variables, now }) : null;
  let result = doc;
  if (out) result = out.doc;
  else {
    link.name = info.name;
    link.docId = source.docId;
    link.syncedAt = now;
  }
  return {
    doc: result,
    changed: out ? [...out.added, ...out.updated] : [],
    added: [],
    updated: out?.updated ?? [],
    kept,
    removed: [],
    conflicts: out?.conflicts ?? [],
    warnings: [...warnings, ...(out?.warnings ?? [])],
    summary,
  };
}

/** Raíces del consumidor que apuntan a `from` pasan a `to` (instancias, intercambios, sugeridos). */
function retarget(doc: JavDocument, skip: JavPage, map: ReadonlyMap<string, string>) {
  if (map.size === 0) return;
  const to = (v: string) => map.get(v) ?? v;
  for (const page of doc.pages) {
    if (page === skip) continue;
    walk(page.children, (n) => {
      if (typeof n.ref === "string") n.ref = to(n.ref);
      if (n.propValues) for (const k of Object.keys(n.propValues)) if (typeof n.propValues[k] === "string") n.propValues[k] = to(n.propValues[k] as string);
      for (const def of n.componentProps ?? []) {
        if (def.type !== "swap") continue;
        def.default = to(def.default);
        if (def.preferred) def.preferred = def.preferred.map(to);
      }
      for (const patch of Object.values(n.overrides ?? {})) if (typeof patch.ref === "string") patch.ref = to(patch.ref);
      if (n.slot?.suggested) n.slot.suggested = n.slot.suggested.map(to);
    });
  }
}


/** Reconectar a mano: empareja copias por id original y, si no, por nombre + tipo; después actualiza. */
export function planRelink(consumer: JavDocument, libraryId: string, source: LibrarySource, opts: { now: string }): SyncPlan {
  const old = requireLink(consumer, libraryId);
  const info = requireInfo(source);
  if (consumer.library?.id === info.id) throw new LibraryError(OWN_LIBRARY);
  if (info.id !== libraryId && linkOf(consumer, info.id)) throw new LibraryError(`Este documento ya usa «${clipName(info.name)}»`);

  const doc = cloneDocumentData(consumer);
  const link = linkIn(doc, libraryId);
  const page = pageFor(doc, link);
  const units = libraryUnits(source.doc);
  const roots = unitRoots(source.doc);
  const ids = new Map<string, string>();
  const warnings: string[] = [];
  for (const copy of copyRoots(page)) {
    const ref = copy.libraryRef!;
    let original: string | null = roots.has(ref.id) && kindOf(roots.get(ref.id)!) === kindOf(copy) ? ref.id : null;
    if (!original) {
      const name = foldText(typeof copy.name === "string" ? copy.name : "");
      const hits = name ? units.filter((u) => u.kind === kindOf(copy) && foldText(u.name) === name) : [];
      if (hits.length === 1) original = hits[0].id;
    }
    if (!original) {
      ref.lib = info.id;
      warnings.push(`«${nameOf(copy)}» no está en «${clipName(info.name)}»: se conserva la última versión`);
      continue;
    }
    if (original !== ref.id) {
      // Las instancias del consumidor siguen a la copia nueva (y sus variantes, por nombre o la primera).
      const target = roots.get(original)!;
      ids.set(copy.id, link.prefix + original);
      if (isVariantSet(copy) && isVariantSet(target)) {
        const fresh = (target.children ?? []).filter((c) => c.reusable);
        for (const v of (copy.children ?? []).filter((c) => c.reusable)) {
          const match = fresh.find((c) => foldText(c.name ?? "") === foldText(v.name ?? "")) ?? fresh[0];
          if (match) ids.set(v.id, link.prefix + match.id);
        }
      }
    }
    // Hash vacío: la copia se vuelve a traer entera del origen nuevo.
    copy.libraryRef = { lib: info.id, id: original, hash: "0000000000000000" };
  }
  if (page) {
    // Las copias emparejadas por nombre se sustituyen: se quitan aquí y `syncCopies` las trae con su id nuevo.
    page.children = page.children.filter((n) => !ids.has(n.id));
    page.library = info.id;
    retarget(doc, page, ids);
  }
  link.id = info.id;
  const wanted = [...new Set(copyRoots(page).map((n) => n.libraryRef!.id).filter((id) => roots.has(id)))];
  for (const [, id] of ids) {
    const original = id.slice(link.prefix.length);
    if (roots.has(original) && !wanted.includes(original)) wanted.push(original);
  }
  const plan = wanted.length || !page ? syncCopies({ doc, link, source, wanted, mode: link.variables, now: opts.now }) : null;
  if (!plan) {
    link.name = info.name;
    link.docId = source.docId;
    link.syncedAt = opts.now;
  }
  return {
    doc: plan?.doc ?? doc,
    changed: plan ? [...plan.added, ...plan.updated] : [],
    added: [],
    updated: plan ? [...plan.updated, ...plan.added] : [],
    kept: copyRoots(pageFor(plan?.doc ?? doc, link)).filter((n) => !roots.has(n.libraryRef!.id)).map((n) => n.id),
    removed: [],
    conflicts: plan?.conflicts ?? [],
    warnings: [...warnings, ...(plan?.warnings ?? [])],
    summary: `Reconectar «${clipName(old.name)}»`,
  };
}

/** Quitar: sin instancias que usen las copias, borra la página y el vínculo; con instancias, la página pasa a normal. */
export function planUnlink(consumer: JavDocument, libraryId: string): SyncPlan {
  const old = requireLink(consumer, libraryId);
  const doc = cloneDocumentData(consumer);
  const page = pageFor(doc, old);
  const removed: string[] = [];
  const changed: string[] = [];
  if (page) {
    const roots = copyRoots(page).map((n) => n.id);
    if (!usedOutside(doc, page) && doc.pages.length > 1) {
      doc.pages = doc.pages.filter((p) => p !== page);
      removed.push(...roots);
    } else {
      delete page.library;
      page.name = freePageName({ ...doc, pages: doc.pages.filter((p) => p !== page) }, `Componentes de «${clipName(old.name)}»`);
      for (const n of page.children) {
        delete n.libraryRef;
        delete n.locked;
        changed.push(n.id);
      }
    }
  }
  doc.libraries = (doc.libraries ?? []).filter((l) => l.id !== libraryId);
  if (doc.libraries.length === 0) delete doc.libraries;
  return { doc, changed, added: [], updated: [], kept: changed, removed, conflicts: [], warnings: [], summary: `Quitar «${clipName(old.name)}»` };
}

/** `found`: documentos de la carpeta con ese id de librería (los resuelve el servidor). */
export function libraryStatus(
  consumer: JavDocument,
  libraryId: string,
  found: { kind: "one"; source: LibrarySource } | { kind: "many" | "none" | "unpublished" },
): LinkStatus {
  const link = requireLink(consumer, libraryId);
  const page = pageFor(consumer, link);
  const copies = copyRoots(page);
  const base: LinkStatus = { id: link.id, name: link.name, docId: link.docId, state: "ok", outdated: [], removed: [], units: copies.length };
  if (found.kind === "many") return { ...base, state: "ambiguous" };
  if (found.kind === "none") return { ...base, state: "missing" };
  if (found.kind !== "one") return { ...base, state: "unpublished" };
  const { source } = found;
  const info = source.doc.library;
  if (!info || info.id !== link.id) return { ...base, state: "unpublished" };
  const status: LinkStatus = { ...base, name: info.name, docId: source.docId };
  if (!page) return { ...status, state: "broken" };
  const roots = unitRoots(source.doc);
  const hashOf = unitHasher(source.doc);
  for (const copy of copies) {
    const original = copy.libraryRef!.id;
    const entry = { id: copy.id, name: nameOf(copy) };
    if (!roots.has(original)) status.removed.push(entry);
    else if (hashOf(original) !== copy.libraryRef!.hash) status.outdated.push(entry);
  }
  if (source.docId !== link.docId) status.state = "moved";
  else status.state = status.outdated.length || status.removed.length ? "outdated" : "ok";
  return status;
}

/** Refs, ciclos, slots, conjuntos y propiedades de lo copiado; lanza LibraryError. */
export function validateSynced(doc: JavDocument): void {
  const pages = libraryPages(doc);
  if (pages.length === 0) return;
  validateComponentCopies(doc, pages, false);
}

/** Comprueba también las definiciones visibles cuando se publica un documento generado. */
export function validateComponentCopies(doc: JavDocument, pages: JavPage[] = doc.pages, strict = true): void {
  const cycle = componentCycles(doc.pages)[0];
  if (cycle) throw new LibraryError(componentCycleMessage(cycle));
  const touched = new Map<string, number>();
  const copied = new Set<string>();
  const included = new Set(pages);
  for (const page of pages) {
    walk(page.children, (n) => {
      if (strict && touched.has(n.id)) throw new LibraryError(`Se repite el id «${clipName(n.id)}».`);
      touched.set(n.id, 0);
      if (n.reusable) copied.add(n.id);
    });
  }
  const nodes = new Map<string, JavNode>();
  for (const page of doc.pages) walk(page.children, n => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
  });
  const checkRef = (ref: string) => {
    const comp = nodes.get(ref);
    if (!comp) throw new LibraryError(`componente "${clipName(ref)}" no existe`);
    if (!comp.reusable) throw new LibraryError(`"${clipName(ref)}" no es un componente (reusable: true)`);
  };
  // Refs de lo copiado y de las instancias que lo usan.
  for (const page of doc.pages) {
    const inLibrary = included.has(page);
    walk(page.children, (n) => {
      if (strict && inLibrary) {
        for (const patch of Object.values(n.overrides ?? {})) if (patch.ref) checkRef(patch.ref);
      }
      if (n.type !== "instance" || typeof n.ref !== "string") return;
      if (!inLibrary && !copied.has(n.ref)) return;
      checkRef(n.ref);
      if (!inLibrary) touched.set(n.id, 0);
    });
  }
  const slots = checkSlots(doc, touched);
  if (slots.errors.length) throw new LibraryError(slots.errors[0].message);
  for (const check of [checkVariantSets, checkComponentProps]) {
    const result = check(doc, touched);
    if (result.errors.length) throw new LibraryError(result.errors[0].message);
  }
}
