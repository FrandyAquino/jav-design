import { dataValueMatches } from "../model/dataRead.ts";
import { dataDocumentProblem, dataNodeProblem } from "../model/dataNode.ts";
import { responsiveProblem, responsiveExpected, responsiveEditable } from "../model/responsive.ts";
import { remapMotion } from "../model/motion.ts";
import { remapReceipt, importReceiptPropProblem } from "../model/importReceipt.ts";
import { devRequirementsPropProblem, remapRequirements, requirementsKey } from "../model/devRequirements.ts";
import { overrideTextRunsProblem, textRunsKey, textRunsPropProblem, withRemappedRuns, type TextRun } from "../model/textRuns.ts";
import { effectiveTextRunsProblem } from "../model/textRunsEffective.ts";
import { detachLostComments } from "../model/comments.ts";
import { motionProblem } from "../model/motion.ts";
import { codeLayerExpected, codeLayerProblem } from "../model/codeLayer.ts";
import { prototypeBatchProblem, remapPrototype } from "../model/prototype.ts";
import { slideTransitionProblem } from "../model/slideTransition.ts";
import { OP_NAMES } from "./opNames.ts";
import { MAX_CREATED_IMPORT_LANE, MAX_CREATED_PER_BATCH, MAX_OPS_EDITOR, MAX_OPS_PER_BATCH, MAX_REPEAT } from "./limits.ts";
import { libraryLockProblem } from "../library/shared.ts";
import { BOOLEAN_OPERATIONS, booleanNode, type BooleanOperation } from "./boolean.ts";
import { countNodes, labelOf, type NodeLabel, type OpEntry, type PageLabel } from "./batchReport.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { emptyIconWarning, iconWarning } from "../render/icons.ts";
import { iconSetOf, isIconSet } from "../render/iconSets.ts";
import { expandInstance, findResolved, placedGeometry } from "../render/resolve.ts";
import { groupPropProblem, isGroup, normalizeGroups } from "../model/group.ts";
import { newId } from "../model/id.ts";
import { MAX_PAGES, pageById, pageNameError, copyPageName, resolvePage } from "../model/pages.ts";
import { JavValidationError, NOT_OVERRIDABLE, nodeTypesById, overrideTarget, parseNodeInput, parsePageBackground, parseUpdateProps, reservedKeyMessage, reservedSegment, themeProblem, type NodeInput } from "../model/schema.ts";
import { collectIds, isDescendant, locate, walk } from "../model/tree.ts";
import type { IconSetId, JavDocument, JavNode, JavPage, PropValue } from "../model/types.ts";
import { MAX_BOOLEAN_OPERANDS, normalizeVectors, VectorNormalizeError, vectorPropProblem } from "../model/vector.ts";
import { cropMaskPropProblem, normalizeMasks, withoutMask } from "../model/mask.ts";
import { layoutGridProblem, parsePageGuides } from "../model/canvasGuides.ts";
import { notePropProblem } from "../model/note.ts";
import { speakerNotesPropProblem } from "../model/speakerNotes.ts";
import { webFramePropProblem } from "../model/webFrame.ts";
import { devHandoffKey, devHandoffPropProblem } from '../model/devHandoff.ts';
import { checkCodeConnect } from '../model/codeConnect.ts';
import { checkSlots, clearSlotsOf, flatSlotIndex, parseSlotRef, slotLabel, slotsOf, slotsOfComponent } from "../model/slots.ts";
import { componentCycleMessage, componentCycles } from "../model/componentCycles.ts";
import { checkVariantSets, setOfVariant } from "../model/componentVariants.ts";
import { checkComponentProps, componentUses } from "../model/componentProps.ts";
import { geometryKey } from "../model/transform.ts";
import { interactiveComponentIds } from "../model/interactiveStates.ts";
import { applySetInstance } from "./instanceOps.ts";
import { batchFeatures, changedSourcePages, cowDocument, onOwnedRoots, touchedPages } from "./cowDocument.ts";

/**
 * Operaciones de diseño. Un id que empieza por `@` apunta a un alias creado
 * con `as` en una operación anterior del mismo lote.
 *
 * `page` (id, nombre sin distinguir mayúsculas o `@alias` del lote) elige la página de destino
 * cuando no hay `parent` (o es `"root"`). Con `parent` en otra página es error.
 */
export type Op =
  | { op: "insert"; parent?: string | null; page?: string; index?: number; node: unknown; as?: string }
  | { op: "update"; id: string; props: unknown; expectedText?: string; expectedScope?: { page: string; root: string }; expectedRequirements?: string; expectedTextRuns?: string; expectedPathText?: string; expectedSpeakerNotes?: string; expectedChart?: string; expectedTable?: string; expectedVariantSet?: string; expectedResponsive?: string; expectedCodeLayer?: string; expectedDev?: string; expectedCodeConnect?: string; expectedWeb?: string; expectedParent?: string | null; expectedPage?: string; /** Ninguna instancia usa este componente (quitarle «Reutilizable» las dejaría vacías). */ expectedUnused?: true }
  | { op: "replace"; id: string; node: unknown; as?: string }
  | { op: "delete"; id: string }
  | { op: "move"; id: string; parent?: string | null; page?: string; index?: number; expectedParent?: string | null; expectedPage?: string; expectedGeometry?: string }
  | { op: "duplicate"; id: string; parent?: string | null; page?: string; index?: number; props?: unknown; overrides?: unknown; as?: string }
  | { op: "repeat"; id: string; parent?: string | null; page?: string; index?: number; items: unknown }
  | { op: "addPage"; name: string; index?: number; as?: string }
  | { op: "renamePage"; page: string; name: string }
  | { op: "updatePage"; page: string; props: unknown }
  | { op: "movePage"; page: string; index: number }
  | { op: "duplicatePage"; page: string; name?: string; as?: string }
  | { op: "deletePage"; page: string }
  /**
   * Booleana destructiva (spec 020 · D6): combina `ids` (2–32, admiten `@alias`; manda el orden de apilado),
   * borra los operandos e inserta el `path` resultante en el índice del de arriba. `as` nombra el resultado.
   */
  | { op: "boolean"; operation: BooleanOperation; ids: string[]; name?: string; as?: string }
  /**
   * Configura una instancia (spec 031 · D4): `variant` elige variante por ejes (id o nombre) y traduce overrides
   * y slots; `props` da valores a sus propiedades (`null` vuelve al `default`). Primero la variante.
   */
  | { op: "setInstance"; id: string; variant?: Record<string, string>; props?: Record<string, PropValue | null> };

export interface ApplyOptions {
  /** Página por defecto de los `insert` sin `parent` ni `page`: id o nombre. Sin ella, la primera. */
  page?: string;
  /**
   * Nodos que puede crear el lote (spec 066 · D7). Sin él, `MAX_CREATED_PER_BATCH`. Solo lo pasa el servidor para el
   * carril de importación; un entero fuera de 1…`MAX_CREATED_IMPORT_LANE` es un error, nunca un tope mayor.
   */
  maxCreated?: number;
  /** Lote de la persona desde el editor: hasta `MAX_OPS_EDITOR` ops en vez de `MAX_OPS_PER_BATCH`. */
  editor?: boolean;
  /**
   * Alias → id de lotes anteriores del mismo agente. Solo se miran si este lote no define ese alias en ningún sitio:
   * usar antes de tiempo un alias propio sigue siendo un error, nunca otra capa con el mismo nombre.
   */
  earlier?: Readonly<Record<string, string>>;
}

export interface BatchResult {
  doc: JavDocument;
  bindings: Record<string, string>;
  changed: string[];
  warnings: string[];
  /** Qué hizo cada op, para `describeBatch` (batchReport.ts). */
  entries: OpEntry[];
  /** Ids de páginas creadas, duplicadas, renombradas, movidas o borradas, en orden y sin repetir. */
  pages: string[];
}

export { MAX_CREATED_PER_BATCH, MAX_OPS_PER_BATCH, MAX_REPEAT };

const OVERRIDE_KEY = /^[\p{L}\p{N}_ ./@-]+$/u;

export class JavOpError extends Error {
  constructor(
    public opIndex: number,
    message: string,
  ) {
    super(`op[${opIndex}]: ${message}`);
  }
}

/** Límite global del lote: no lleva prefijo `op[n]`. */
class BatchLimitError extends JavValidationError {}

/** Error de página inexistente (sin prefijo `op[n]`; dentro de un lote lo añade `JavOpError`). */
export function pageNotFoundMessage(ref: unknown): string {
  return `página "${String(ref)}" no existe; usa el id o el nombre que da jav_get_state`;
}

/** Página y contenedor (como `containerRefOf`) de las capas con condición de sitio, en una sola pasada por el documento y solo si alguna la lleva. */
function homeLookup(source: JavDocument, ops: readonly Op[]): (id: string) => { page: string; container: string | null; node: JavNode } | null {
  let homes: Map<string, { page: string; container: string | null; node: JavNode }> | null = null;
  return (id) => {
    if (!homes) {
      homes = new Map();
      const wanted = new Set<unknown>(ops.map((op) => ((op?.op === "move" || op?.op === "update") && (op.expectedParent !== undefined || op.expectedPage !== undefined || (op.op === "move" && op.expectedGeometry !== undefined)) ? op.id : null)));
      const components = new Map<string, JavNode>();
      const found: { node: JavNode; parent: JavNode | null; page: string }[] = [];
      for (const page of source.pages) walk(page.children, (node, parent) => {
        if (node.reusable) components.set(node.id, node);
        if (wanted.has(node.id)) found.push({ node, parent, page: page.id });
      });
      const slots = new Map<string, Set<string>>();
      const containerOf = (node: JavNode, parent: JavNode | null): string | null => {
        if (parent?.type !== "instance" || !parent.ref || typeof node.slotOf !== "string") return parent?.id ?? null;
        let valid = slots.get(parent.ref);
        if (!valid) slots.set(parent.ref, (valid = new Set(slotsOfComponent(components.get(parent.ref)).map((s) => s.id))));
        return valid.has(node.slotOf) ? `${parent.id}/${node.slotOf}` : parent.id;
      };
      for (const { node, parent, page } of found) homes.set(node.id, { page, container: containerOf(node, parent), node });
    }
    return homes.get(id) ?? null;
  };
}

/**
 * Guarda de alcance de los escenarios (U8), en el mismo lote que `expectedText`: la raíz sigue siendo un frame de
 * primer nivel de esa página y el texto es descendiente propio suyo, sin pasar por instancias.
 */
function inTextScope(doc: JavDocument, id: unknown, scope: unknown): boolean {
  if (typeof id !== "string" || !scope || typeof scope !== "object") return false;
  const { page, root } = scope as { page?: unknown; root?: unknown };
  const node = doc.pages.find(p => p.id === page)?.children.find(n => n.id === root);
  if (!node || node.type !== "frame") return false;
  const visit = (nodes: JavNode[] | undefined): boolean => (nodes ?? []).some(n => n.id === id ? n.type === "text" : n.type !== "instance" && visit(n.children));
  return visit(node.children);
}

/** Un texto sin `text` se pinta vacío: ausente y "" son el mismo contenido. Solo vale para nodos de texto. */
function textMatches(node: JavNode | null | undefined, expected: unknown): boolean {
  return node?.type === "text" && dataValueMatches(node.text ?? "", expected);
}

export function applyOps(source: JavDocument, ops: Op[], opts: ApplyOptions = {}): BatchResult {
  const maxCreated = maxCreatedOf(opts.maxCreated);
  if (!Array.isArray(ops) || ops.length === 0) throw new JavValidationError("ops debe ser un arreglo no vacío");
  const maxOps = opts.editor === true ? MAX_OPS_EDITOR : MAX_OPS_PER_BATCH;
  if (ops.length > maxOps) {
    throw new JavValidationError(`máximo ${maxOps} operaciones por lote; divide el trabajo`);
  }
  const homeOf = homeLookup(source, ops);
  const looked = new Map<string, JavNode | undefined>();
  const componentOf = (id: string) => {
    if (!looked.has(id)) looked.set(id, locate(source, id)?.node);
    return looked.get(id);
  };
  ops.forEach((op,index)=>{
    if (op?.op === "update" && op.expectedWeb !== undefined) {
      // También la página: el frame pudo pasar a otra (o dejar de ser raíz) conservando su dirección.
      const page = opts.page === undefined ? source.pages[0] : resolvePage(source, opts.page);
      const node = page?.children.find((n) => n.id === op.id);
      if (!node || !dataValueMatches(node.web, op.expectedWeb)) throw new JavOpError(index, "El frame web cambió mientras la web estaba abierta (otra dirección u otro sitio). Se conserva como está.");
    }
    // La página también: dos capas raíz de páginas distintas tienen el mismo padre (`null`).
    if ((op?.op === "move" || op?.op === "update") && (op.expectedParent !== undefined || op.expectedPage !== undefined || (op.op === "move" && op.expectedGeometry !== undefined))) {
      const found = typeof op.id === "string" ? homeOf(op.id) : null;
      const moved = !found || (op.expectedParent !== undefined && found.container !== op.expectedParent) || (op.expectedPage !== undefined && found.page !== op.expectedPage) ||
        (op.op === "move" && op.expectedGeometry !== undefined && geometryKey(placedGeometry(source, found.node, componentOf)) !== op.expectedGeometry);
      if (moved) throw new JavOpError(index, "Otra persona movió la capa a otro sitio mientras la arrastrabas. Se queda donde la dejó.");
    }
    if (op?.op === "update" && op.expectedUnused && componentUses(source, op.id) > 0) throw new JavOpError(index, "Alguien acaba de usar este componente: sigue siendo reutilizable. Desvincula antes sus instancias.");
    if (op?.op === "update" && op.expectedScope !== undefined && !inTextScope(source, op.id, op.expectedScope)) throw new JavOpError(index, "El texto quedó fuera de su raíz. Revisa el escenario y vuelve a aplicarlo.");
    if (op?.op === "update" && op.expectedText !== undefined && !textMatches(findResolved(source, op.id), op.expectedText)) throw new JavOpError(index, "El texto cambió. Revisa el escenario y vuelve a aplicarlo.");
    if (op?.op === "update" && op.expectedTextRuns !== undefined) {
      const node = typeof op.id === "string" ? findResolved(source, op.id) : null;
      if (node?.type !== "text" || textRunsKey(node.text, node.textRuns) !== op.expectedTextRuns) throw new JavOpError(index, "El texto cambió mientras lo editabas.");
    }
    if (op?.op === "update" && op.expectedPathText !== undefined && !dataValueMatches(findResolved(source, op.id)?.pathText, op.expectedPathText)) throw new JavOpError(index, "El texto del trayecto cambió. Conserva el borrador y vuelve a abrirlo.");
    if (op?.op === "update" && op.expectedSpeakerNotes !== undefined && (findResolved(source, op.id)?.speakerNotes ?? "") !== op.expectedSpeakerNotes) throw new JavOpError(index, "Otra persona cambió estas notas mientras escribías.");
    if (op?.op === "update" && op.expectedChart !== undefined && !dataValueMatches(findResolved(source, op.id)?.chart, op.expectedChart)) throw new JavOpError(index, "Los datos cambiaron. Conserva el borrador y vuelve a abrirlo.");
    if (op?.op === "update" && op.expectedTable !== undefined && !dataValueMatches(findResolved(source, op.id)?.table, op.expectedTable)) throw new JavOpError(index, "La tabla cambió. Conserva el borrador y vuelve a abrirlo.");
    if(op?.op==='update' && op.expectedResponsive!==undefined){const node=typeof op.id==='string'?responsiveEditable(source,op.id):null;if(typeof op.expectedResponsive!=='string'||!node||responsiveExpected(node)!==op.expectedResponsive)throw new JavOpError(index,'La capa cambió mientras editabas responsive. Conserva el borrador y vuelve a abrirlo.');}
    if (op?.op === "update" && op.expectedCodeLayer !== undefined) {
      const node = typeof op.id === "string" ? locate(source, op.id)?.node : undefined;
      if (typeof op.expectedCodeLayer !== "string" || !node || codeLayerExpected(node) !== op.expectedCodeLayer)
        throw new JavOpError(index, "La capa cambió mientras editabas código. Conserva el borrador y vuelve a abrirlo.");
    }
  });
  // Fase 4: un lote acotado comparte las raíces que no toca (copia en escritura); el resto, clon completo.
  const cow = cowDocument(source, ops);
  const doc = cow ? cow.doc : cloneDocumentData(source);
  const shared = cow ? cow.shared : null;
  const start = opts.page === undefined ? doc.pages[0] : resolvePage(doc, opts.page);
  if (!start) throw new JavValidationError(pageNotFoundMessage(opts.page));
  const ctx: Ctx = {
    taken: cow ? cow.taken : collectIds(doc),
    bindings: {},
    changed: new Set(),
    marked: new Map(),
    warnings: [],
    iconChecks: [],
    refs: [],
    entries: [],
    created: 0,
    maxCreated,
    opIndex: 0,
    defaultPage: start.id,
    pages: [],
    ...(opts.earlier ? { earlier: opts.earlier, ops } : {}),
  };
  ops.forEach((op, i) => {
    ctx.opIndex = i;
    try {
      applyOne(doc, op, ctx);
      if (op.op === "delete" || op.op === "replace" || op.op === "deletePage" || op.op === "boolean" || op.op === "move") detachLostComments(doc);
    } catch (err) {
      if (err instanceof JavOpError || err instanceof BatchLimitError) throw err;
      throw new JavOpError(i, err instanceof Error ? err.message : String(err));
    }
  });
  // Las referencias se validan al final: un mismo insert puede traer el componente y sus instancias.
  for (const { ref: id, opIndex } of ctx.refs) {
    const comp = locate(doc, id)?.node;
    if (!comp) throw new JavOpError(opIndex, `componente "${id}" no existe`);
    if (!comp.reusable) throw new JavOpError(opIndex, `"${id}" no es un componente (reusable: true)`);
  }
  // Un componente no puede contenerse a sí mismo (directa o indirectamente): expandirlo no acabaría.
  // Se mira el documento entero porque también lo crean `move`, `update` de `reusable` o `duplicate`.
  const cycle = componentCycles(doc.pages)[0];
  if (cycle) {
    const at = ctx.marked.get(cycle.instanceId) ?? ctx.marked.get(cycle.component) ?? ctx.opIndex;
    throw new JavOpError(at, componentCycleMessage(cycle));
  }
  // Igual que las `ref`: el `theme` de lo tocado se valida contra los ejes del documento al final.
  checkThemes(touchedPages(doc, shared), doc, ctx);
  // Validadores que sin su característica siempre dan `null`: un censo por raíz evita recorrer el documento.
  const features = batchFeatures(doc, shared);
  const dataError = features.has("data") ? dataDocumentProblem(doc) : null;
  if (dataError) throw new JavOpError(ctx.opIndex, dataError);
  const connectionError = features.has("codeConnect") ? checkCodeConnect(doc) : null;
  if (connectionError) throw new JavOpError(ctx.opIndex, connectionError);
  checkOverrideTypes(touchedPages(doc, shared), doc, ctx);
  warnIcons(doc, ctx);
  // Slots (spec 030 · D2): lo tocado da error con su op; lo que el lote causa sin tocarlo, aviso.
  const slots = checkSlots(doc, ctx.marked);
  if (slots.errors.length) throw new JavOpError(slots.errors[0].opIndex, slots.errors[0].message);
  ctx.warnings.push(...slots.warnings);
  // Variantes y propiedades (spec 031 · D3): mismo contrato que los slots.
  for (const check of [checkVariantSets, checkComponentProps]) {
    const result = check(doc, ctx.marked);
    if (result.errors.length) throw new JavOpError(result.errors[0].opIndex, result.errors[0].message);
    ctx.warnings.push(...result.warnings);
  }
  warnRemovedStates(changedSourcePages(source, doc, shared), touchedPages(doc, shared), ctx);
  // Librerías compartidas (spec 032 · D4): las copias de una librería son de solo lectura.
  const lock = libraryLockProblem(source, doc, ctx.marked, ctx.entries);
  if (lock) throw new JavOpError(lock.opIndex, lock.message);
  // Vectores (spec 020 · D5): forma canónica antes de los grupos, que miden su caja con width/height.
  try {
    onOwnedRoots(doc, shared, (view) => normalizeVectors(view, ctx.changed, ctx.warnings));
  } catch (err) {
    if (err instanceof VectorNormalizeError) throw new JavOpError(ctx.marked.get(err.nodeId) ?? ctx.opIndex, err.message);
    throw err;
  }
  // Máscaras (spec 023 · D8): solo el primer hijo de un grupo; fuera de ahí y en overrides se quitan.
  onOwnedRoots(doc, shared, (view) => normalizeMasks(view, ctx.changed, ctx.warnings));
  // Grupos (spec 016 · D1): su caja es la unión de sus hijos; se recalcula y los vacíos se borran.
  onOwnedRoots(doc, shared, (view) => normalizeGroups(view, ctx.changed, ctx.warnings));
  detachLostComments(doc);

  const responsiveError = features.has("responsive") ? responsiveProblem(doc) : null;
  if (responsiveError) throw new JavOpError(ctx.opIndex, responsiveError);
  const motionError = features.has("motion") ? motionProblem(doc, source) : null;
  if (motionError) throw new JavOpError(ctx.opIndex, motionError);
  const codeError = features.has("code") ? codeLayerProblem(doc) : null;
  if (codeError) throw new JavOpError(ctx.opIndex, codeError);
  const prototypeProblem = features.has("prototype") ? prototypeBatchProblem(source, doc) : null;
  if (prototypeProblem) throw new JavOpError(ctx.opIndex, prototypeProblem);
  // U9: el tope de tramos vale también para el texto resuelto (props y overrides remapean); todo o nada.
  const runsProblem = effectiveTextRunsProblem(doc);
  if (runsProblem) throw new JavOpError(ctx.opIndex, runsProblem);
  doc.meta.updatedAt = new Date().toISOString();
  return { doc, bindings: ctx.bindings, changed: [...ctx.changed], warnings: ctx.warnings, entries: ctx.entries, pages: ctx.pages };
}

interface Ctx {
  taken: Set<string>;
  bindings: Record<string, string>;
  changed: Set<string>;
  /** Nodos tocados → última op que los tocó, para validar `theme` al final del lote. */
  marked: Map<string, number>;
  warnings: string[];
  /** Spec 033 · D7: iconos por revisar al final del lote, con la familia del documento resultante. */
  iconChecks: IconCheck[];
  refs: { ref: string; opIndex: number }[];
  entries: OpEntry[];
  /** Nodos creados en el lote, para `maxCreated`. */
  created: number;
  /** Tope de nodos creados del lote: `MAX_CREATED_PER_BATCH` o el del carril de importación. */
  maxCreated: number;
  opIndex: number;
  /** Id de la página por defecto del lote (opts.page o la primera). */
  defaultPage: string;
  /** Páginas tocadas por ops de página, para BatchResult.pages. */
  pages: string[];
  /** Alias de lotes anteriores y las ops de este, para no confundirlos (`ApplyOptions.earlier`). */
  earlier?: Readonly<Record<string, string>>;
  ops?: readonly Op[];
  /** Alias que define el lote, calculados una vez (`definesAlias`). */
  ownAliases?: Set<string>;
}

/** Alias que define este lote en cualquier op o nodo anidado. */
export function aliasesIn(ops: readonly Op[]): Set<string> {
  const found = new Set<string>();
  const stack: unknown[] = [...ops];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object") continue;
    const as = (value as { as?: unknown }).as;
    if (typeof as === "string") found.add(as);
    stack.push(...Object.values(value));
  }
  return found;
}

/** ¿Lo define este lote? `card` reserva también `card.titulo`: `duplicate` y `repeat` crean esos alias de sus hijos. */
function definesAlias(ctx: Ctx, alias: string): boolean {
  return reservesAlias((ctx.ownAliases ??= aliasesIn(ctx.ops ?? [])), alias);
}

/** `own`: alias de un lote (`aliasesIn`). */
export function reservesAlias(own: ReadonlySet<string>, alias: string): boolean {
  if (own.has(alias)) return true;
  for (let dot = alias.indexOf("."); dot >= 0; dot = alias.indexOf(".", dot + 1)) if (own.has(alias.slice(0, dot))) return true;
  return false;
}

function earlierId(ctx: Ctx, alias: string): string | undefined {
  const id = ctx.earlier && Object.hasOwn(ctx.earlier, alias) ? ctx.earlier[alias] : undefined;
  return id && ctx.taken.has(id) && !definesAlias(ctx, alias) ? id : undefined;
}

function mark(ctx: Ctx, id: string) {
  ctx.changed.add(id);
  ctx.marked.set(id, ctx.opIndex);
}

/** Un insert puede marcar 2000 nodos: no buscar dos veces el documento entero por cada uno. */
function warnRemovedStates(sourcePages: JavPage[], docPages: JavPage[], ctx: Ctx) {
  const previous = new Map<string, string[]>();
  for (const page of sourcePages) walk(page.children, n => {
    if (n.variantSet?.states && ctx.marked.has(n.id)) previous.set(n.id, Object.keys(n.variantSet.states));
  });
  if (!previous.size) return;
  const current = new Map<string, JavNode>();
  for (const page of docPages) walk(page.children, n => {
    if (previous.has(n.id)) current.set(n.id, n);
  });
  // El orden de avisos sigue siendo el de las operaciones, no el del árbol.
  for (const id of ctx.marked.keys()) {
    const after = current.get(id)?.variantSet?.states;
    for (const state of previous.get(id) ?? []) if (!Object.hasOwn(after ?? {}, state)) ctx.warnings.push(`«${id}»: estado ${state} eliminado o invalidado por la edición del conjunto`);
  }
}

/** `theme` de los nodos tocados y de sus overrides: ejes y modos que existen en el documento. */
function checkThemes(pages: JavPage[], doc: JavDocument, ctx: Ctx) {
  const check = (theme: Record<string, string> | undefined, opIndex: number) => {
    const problem = theme ? themeProblem(doc.themes, theme) : null;
    if (problem) throw new JavOpError(opIndex, `theme${problem.key ? `.${problem.key}` : ""}: ${problem.message}`);
  };
  for (const page of pages) {
    walk(page.children, (n) => {
      const opIndex = ctx.marked.get(n.id);
      if (opIndex === undefined) return;
      check(n.theme, opIndex);
      for (const sub of Object.values(n.overrides ?? {})) check(sub.theme, opIndex);
    });
  }
}

/**
 * Overrides de las instancias tocadas: cada parche admite solo las claves del tipo de su destino (vectores,
 * spec 020 · D1). El tipo sale del último segmento de la clave (ids únicos en todo el documento); un destino
 * que no existe no se comprueba. El mapa de tipos se construye solo si hace falta.
 */
function checkOverrideTypes(pages: JavPage[], doc: JavDocument, ctx: Ctx) {
  let types: Map<string, string> | null = null;
  for (const page of pages) {
    walk(page.children, (n) => {
      const opIndex = ctx.marked.get(n.id);
      if (opIndex === undefined || n.type !== "instance" || !n.overrides) return;
      for (const [key, patch] of Object.entries(n.overrides)) {
        types ??= nodeTypesById(doc.pages);
        const type = overrideTarget(types, key);
        const problem = type && type !== "group" ? vectorPropProblem(type, withoutMask(patch)) : null;
        if (problem) throw new JavOpError(opIndex, `overrides.${key}: ${problem}`);
        const cropMask = (type ? dataNodeProblem(type, patch) ?? cropMaskPropProblem(type, patch) : null) ?? overrideTextRunsProblem(type ?? undefined, patch);
        if (cropMask) throw new JavOpError(opIndex, `overrides.${key}: ${cropMask}`);
      }
    });
  }
}

/** Rechaza `__proto__`, `constructor` y `prototype` como id, alias o clave (también como segmento). */
function assertSafeKey(key: string) {
  if (reservedSegment(key) !== undefined) throw new Error(reservedKeyMessage(key));
}

function bind(ctx: Ctx, alias: string, id: string) {
  assertSafeKey(alias);
  // Redefinir `card`, de este lote o de uno anterior, olvida los hijos de la copia anterior (`card.titulo`).
  if (Object.hasOwn(ctx.bindings, alias) || (ctx.earlier && Object.hasOwn(ctx.earlier, alias))) for (const key of Object.keys(ctx.bindings)) if (key.startsWith(`${alias}.`)) delete ctx.bindings[key];
  ctx.bindings[alias] = id;
}

function ref(ctx: Ctx, id: string): string {
  if (!id.startsWith("@")) {
    assertSafeKey(id);
    return id;
  }
  const alias = id.slice(1);
  assertSafeKey(alias);
  const bound = Object.hasOwn(ctx.bindings, alias) ? ctx.bindings[alias] : earlierId(ctx, alias);
  if (!bound) throw new Error(`alias "${id}" no definido en este lote`);
  return bound;
}

/** Tope pedido por el llamador: un valor raro no se interpreta (ni se recorta) como otro tope, se rechaza. */
function maxCreatedOf(value: number | undefined): number {
  if (value === undefined) return MAX_CREATED_PER_BATCH;
  if (!Number.isInteger(value) || value < 1 || value > MAX_CREATED_IMPORT_LANE) {
    throw new JavValidationError(`maxCreated debe ser un entero entre 1 y ${MAX_CREATED_IMPORT_LANE}`);
  }
  return value;
}

function countCreated(ctx: Ctx) {
  ctx.created++;
  if (ctx.created > ctx.maxCreated) {
    throw new BatchLimitError(`el lote crea más de ${ctx.maxCreated} nodos; divídelo en varios`);
  }
}

// ---------- Páginas ----------

/** Página creada por el mismo agente en un lote anterior, si sigue ahí. */
function earlierPage(doc: JavDocument, ctx: Ctx, value: string): JavPage | undefined {
  const alias = value.startsWith("@") ? value.slice(1) : null;
  const id = alias !== null && !Object.hasOwn(ctx.bindings, alias) ? earlierId(ctx, alias) : undefined;
  return id ? pageById(doc, id) : undefined;
}

/** Página por referencia del lote: `@alias` (también de un lote anterior), id o nombre. */
function pageRef(doc: JavDocument, ctx: Ctx, value: unknown): JavPage {
  if (typeof value === "string" && value.startsWith("@")) assertSafeKey(value.slice(1));
  const page = typeof value === "string" ? resolvePage(doc, value, ctx.bindings) ?? earlierPage(doc, ctx, value) : undefined;
  if (!page) throw new Error(pageNotFoundMessage(value));
  return page;
}

function defaultPage(doc: JavDocument, ctx: Ctx): JavPage {
  const page = pageById(doc, ctx.defaultPage);
  if (!page) throw new Error(pageNotFoundMessage(ctx.defaultPage));
  return page;
}

function pageLabel(page: JavPage): PageLabel {
  return { id: page.id, name: page.name };
}

function touchPage(ctx: Ctx, id: string) {
  if (!ctx.pages.includes(id)) ctx.pages.push(id);
}

function checkPageName(doc: JavDocument, name: unknown, exceptId?: string): string {
  const error = pageNameError(typeof name === "string" ? name : "", doc, exceptId);
  if (error) throw new Error(error);
  return (name as string).trim();
}

function checkPageLimit(doc: JavDocument) {
  if (doc.pages.length >= MAX_PAGES) throw new Error(`máximo ${MAX_PAGES} páginas por documento`);
}

/** Índice de inserción: fuera de rango o no entero → al final. */
function clampIndex(index: unknown, length: number): number {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index <= length ? index : length;
}

/**
 * Contenedor de destino. Sin `parent` (o `"root"`) es la raíz de `page`, o de `fallback()` si no se da
 * `page`. Con `parent` y `page`, el padre tiene que estar en esa página.
 */
function containerOf(
  doc: JavDocument,
  ctx: Ctx,
  parent: string | null | undefined,
  page: string | undefined,
  fallback: () => JavPage,
): Container {
  const wanted = page === undefined ? undefined : pageRef(doc, ctx, page);
  if (parent === undefined || parent === null || parent === "root") {
    const target = wanted ?? fallback();
    return { list: target.children, node: null, page: target };
  }
  // `inst/slot` (spec 030 · D3): el contenido va en `instance.children` con `slotOf`.
  if (parent.includes("/")) return slotContainer(doc, ctx, parent, wanted);
  const found = locate(doc, ref(ctx, parent));
  if (!found) throw new Error(`padre "${parent}" no existe`);
  if (wanted && found.page.id !== wanted.id) {
    throw new Error(`"${parent}" está en la página «${found.page.name}», no en «${wanted.name}»`);
  }
  if (found.node.type !== "frame" && found.node.type !== "group" && found.node.type !== "instance") {
    throw new Error(`"${parent}" es ${found.node.type}; solo los frames y los grupos contienen hijos`);
  }
  found.node.children ??= [];
  return { list: found.node.children, node: found.node, page: found.page };
}

interface Container {
  list: JavNode[];
  node: JavNode | null;
  page: JavPage;
  /** Slot pedido con `parent: "inst/slot"`: `index` cuenta dentro de él. */
  slot?: string;
}

function slotContainer(doc: JavDocument, ctx: Ctx, parent: string, wanted: JavPage | undefined): Container {
  const parts = parent.split("/");
  if (parts.length > 2) {
    throw new Error("solo se rellenan los slots del componente de la instancia; los de una instancia anidada se rellenan en su componente");
  }
  const [head, slotId] = parts;
  if (!head || !slotId) throw new Error(`padre "${parent}" no existe`);
  assertSafeKey(slotId);
  const found = locate(doc, ref(ctx, head));
  if (!found || found.node.type !== "instance") throw new Error(`padre "${parent}" no existe`);
  if (wanted && found.page.id !== wanted.id) {
    throw new Error(`"${parent}" está en la página «${found.page.name}», no en «${wanted.name}»`);
  }
  const inst = found.node;
  if (!parseSlotRef(doc, `${inst.id}/${slotId}`)) {
    const slots = slotsOf(doc, inst.ref ?? "");
    if (slots.length === 0) {
      const comp = inst.ref ? locate(doc, inst.ref)?.node : undefined;
      throw new Error(`«${comp ? slotLabel(comp) : (inst.ref ?? inst.id)}» no tiene slots: sus instancias no admiten contenido propio`);
    }
    throw new Error(`«${slotLabel(inst)}» no tiene un slot "${slotId}"; usa parent "${inst.id}/${slots[0].id}" (slots: ${slots.map((s) => s.id).join(", ")})`);
  }
  inst.children ??= [];
  return { list: inst.children, node: inst, page: found.page, slot: slotId };
}

/**
 * Pone o quita `slotOf` según el destino (spec 030 · D3). En una instancia: el slot pedido, el `slotOf` que
 * ya traía si es válido o el único slot del componente; con varios y sin elegir, error. Fuera de una
 * instancia `strip` lo borra (move, duplicate, repeat); en insert lo avisa y borra `checkSlots`.
 */
function assignSlot(doc: JavDocument, c: Container, node: JavNode, strip: boolean) {
  if (!c.node || c.node.type !== "instance") {
    if (strip) delete node.slotOf;
    return;
  }
  if (c.slot) {
    node.slotOf = c.slot;
    return;
  }
  const slots = slotsOf(doc, c.node.ref ?? "");
  if (typeof node.slotOf === "string" && slots.some((s) => s.id === node.slotOf)) return;
  if (slots.length === 1) node.slotOf = slots[0].id;
  else if (slots.length > 1) {
    throw new Error(`«${slotLabel(c.node)}» tiene varios slots; usa parent "${c.node.id}/${slots[0].id}" (slots: ${slots.map((s) => s.id).join(", ")})`);
  }
}

/** Índice plano para insertar en `c`: dentro del slot si se pidió `inst/slot`; si no, el de siempre. */
function containerIndex(c: Container, index: number | undefined): number | undefined {
  return c.slot ? flatSlotIndex(c.list, c.slot, index) : index;
}

/**
 * Las copias de una instancia (duplicate, repeat) no se llevan el contenido huérfano (spec 030 · D2): no se ve
 * y, como capa nueva tocada, haría fallar el lote. Igual que al desvincular.
 */
function dropOrphanCopies(doc: JavDocument, copy: JavNode) {
  walk([copy], (n) => {
    if (n.type !== "instance" || !n.children?.length) return;
    const valid = new Set(slotsOf(doc, n.ref ?? "").map((s) => s.id));
    n.children = n.children.filter((c) => typeof c.slotOf === "string" && valid.has(c.slotOf));
    if (n.children.length === 0) delete n.children;
  });
}

/** Estructura del componente o de la capa (`NOT_OVERRIDABLE`): nunca se escribe en un override (`instancia/hijo`); `null` (quitarla) sí. */
function assertOverridable(props: Record<string, unknown>, where: string) {
  for (const key of NOT_OVERRIDABLE) {
    if (Object.hasOwn(props, key) && props[key] !== null) throw new Error(`${where}: "${key}" no se cambia dentro de una instancia; hazlo en el componente principal`);
  }
}

// ---------- Avisos de iconos ----------

/**
 * Un icono por revisar (spec 033 · D7). `target` es el id del nodo o `instancia/capa` del override; `name` falta
 * cuando el parche solo cambia `iconSet` (el nombre sale del nodo resultante).
 */
interface IconCheck {
  opIndex: number;
  name?: string;
  set?: IconSetId;
  target: string;
}

/** Encola los iconos de un parche de props (y de sus `overrides`) aplicado a `target`. */
function checkPatchIcons(ctx: Ctx, patch: Record<string, unknown> | undefined, target: string) {
  if (!patch) return;
  queueIcon(ctx, patch, target);
  const overrides = patch.overrides;
  if (overrides && typeof overrides === "object") {
    for (const [key, sub] of Object.entries(overrides as Record<string, Record<string, unknown> | null>)) {
      if (sub && typeof sub === "object") queueIcon(ctx, sub, `${target}/${key}`);
    }
  }
}

function queueIcon(ctx: Ctx, patch: Record<string, unknown>, target: string) {
  const hasIcon = Object.hasOwn(patch, "icon") && patch.icon !== null;
  const hasSet = Object.hasOwn(patch, "iconSet");
  if (!hasIcon && !hasSet) return;
  ctx.iconChecks.push({
    opIndex: ctx.opIndex,
    name: hasIcon ? (patch.icon as string) : undefined,
    // `iconSet: null` quita la clave: vuelve a Lucide.
    set: hasSet ? (isIconSet(patch.iconSet) ? patch.iconSet : "lucide") : undefined,
    target,
  });
}

/** Encola los iconos de un nodo recién creado y de su subárbol. */
function checkNodeIcons(ctx: Ctx, node: JavNode) {
  walk([node], (n) => {
    checkPatchIcons(ctx, n as unknown as Record<string, unknown>, n.id);
  });
}

/**
 * Familia efectiva: la del parche; si no trae, la del nodo resultante (en un override, la capa de la instancia
 * expandida, que ya combina override y componente). Un aviso por familia y nombre en el lote.
 */
function warnIcons(doc: JavDocument, ctx: Ctx) {
  const warned = new Set<string>();
  // En un pegado grande, buscar cada icono por separado vuelve cuadrático el recorrido.
  const direct = new Map<string, JavNode>();
  if (ctx.iconChecks.length > MAX_OPS_PER_BATCH) {
    const ids = new Set(ctx.iconChecks.map(check => check.target));
    for (const page of doc.pages) walk(page.children, node => {
      if (node.type !== "instance" && ids.has(node.id)) direct.set(node.id, node);
    });
  }
  for (const check of ctx.iconChecks) {
    const node = direct.get(check.target) ?? findResolved(doc, check.target);
    if (!node) continue;
    const set = check.set ?? iconSetOf(node ?? {});
    const name = check.name ?? node?.icon;
    // `$variable`: se resuelve al renderizar; no se puede comprobar aquí.
    if (typeof name !== "string" || name.startsWith("$")) continue;
    const key = `${set}\n${name}`;
    if (warned.has(key)) continue;
    const text = name.trim() ? iconWarning(name, set) : emptyIconWarning(set);
    if (!text) continue;
    warned.add(key);
    ctx.warnings.push(`op[${check.opIndex}] · ${text}`);
  }
}

// ---------- Creación y clonación ----------

function materialize(doc: JavDocument, ctx: Ctx, input: NodeInput): JavNode {
  countCreated(ctx);
  const { as, children, id: wanted, ...props } = input;
  let id: string;
  if (wanted) {
    if (ctx.taken.has(wanted)) throw new Error(`el id "${wanted}" ya existe`);
    ctx.taken.add(wanted);
    id = wanted;
  } else {
    id = newId(ctx.taken);
  }
  if (as) bind(ctx, as, id);
  const node: JavNode = { id, ...props };
  if (node.type === "instance") {
    node.ref = ref(ctx, node.ref!);
    ctx.refs.push({ ref: node.ref, opIndex: ctx.opIndex });
  }
  if (children) node.children = children.map((c) => materialize(doc, ctx, c));
  else if (node.type === "frame" || node.type === "group") node.children = [];
  mark(ctx, id);
  return node;
}

function insertAt(list: JavNode[], node: JavNode, index: number | undefined) {
  const at = index === undefined || index < 0 || index > list.length ? list.length : index;
  list.splice(at, 0, node);
}

/** Copia profunda con ids nuevos; `map` recibe id original → id de la copia. */
function cloneWithNewIds(node: JavNode, ctx: Ctx, map: Map<string, string>): JavNode {
  const copy = cloneDocumentData(node);
  const renew = (n: JavNode) => {
    countCreated(ctx);
    const fresh = newId(ctx.taken);
    map.set(n.id, fresh);
    n.id = fresh;
    for (const c of n.children ?? []) renew(c);
  };
  renew(copy);
  // U10: las capas afectadas del recibo apuntan a las copias; las que no están en la copia dejan de enlazarse.
  walk([copy], (n) => {
    if (n.importReceipt) n.importReceipt = remapReceipt(n.importReceipt, map);
    if (n.devRequirements) n.devRequirements = remapRequirements(n.devRequirements, map);
  });
  return copy;
}

function applyProps(target: object, props: Record<string, unknown>) {
  const record = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(props)) {
    // `prototype` is a validated declarative property, never an id/path segment.
    if (k !== "prototype") assertSafeKey(k);
    if (v === null) delete record[k];
    else record[k] = v;
  }
}

/**
 * Aplica `patch` al override de `child` dentro de una instancia. Lee y crea la entrada como propiedad
 * propia (nunca la heredada de Object.prototype) y borra lo que quede vacío.
 */
function patchOverride(inst: JavNode, child: string, patch: Record<string, unknown>) {
  assertSafeKey(child);
  const overrides = (inst.overrides ??= {});
  let current = Object.hasOwn(overrides, child) ? overrides[child] : undefined;
  if (!current || typeof current !== "object") {
    current = {};
    Object.defineProperty(overrides, child, { value: current, enumerable: true, writable: true, configurable: true });
  }
  applyProps(current, patch);
  if (Object.keys(current).length === 0) delete overrides[child];
  if (Object.keys(overrides).length === 0) delete inst.overrides;
}

function countSubtree(node: JavNode): number {
  let n = 1;
  for (const c of node.children ?? []) n += countSubtree(c);
  return n;
}

// ---------- Overrides de duplicate / repeat ----------

/** Destino de una clave de overrides dentro del original: un descendiente o `instancia/hijo`. */
type OverrideTarget = { kind: "node"; id: string } | { kind: "instance"; inst: string; child: string };

function resolveOverrideKey(ctx: Ctx, original: JavNode, key: string): OverrideTarget {
  const rootError = () => new Error("overrides cambia descendientes; para la raíz usa props");
  const notFound = () =>
    new Error(`${JSON.stringify(key)} no es un descendiente de ${JSON.stringify(original.id)}; usa el id, el nombre o un @alias de un hijo`);
  if (key.length < 1 || key.length > 80 || !OVERRIDE_KEY.test(key)) {
    throw new Error(`clave de overrides ${JSON.stringify(key)} inválida: usa el id, el nombre o un @alias de un hijo (1 a 80 caracteres)`);
  }
  assertSafeKey(key);
  // 1 · @alias del lote
  if (key.startsWith("@")) {
    const id = ref(ctx, key);
    if (id === original.id) throw rootError();
    if (isDescendant(original, id)) return { kind: "node", id };
    throw notFound();
  }
  // 2 · id de un descendiente
  if (key === original.id) throw rootError();
  if (isDescendant(original, key)) return { kind: "node", id: key };
  // 3 · name único dentro del original
  const named: JavNode[] = [];
  walk(original.children ?? [], (n) => {
    if (n.name === key) named.push(n);
  });
  if (named.length === 1) return { kind: "node", id: named[0].id };
  if (named.length > 1) {
    throw new Error(`${JSON.stringify(key)} aparece ${named.length} veces dentro de ${JSON.stringify(original.id)}; usa el id del hijo`);
  }
  // 4 · `instancia/hijo` sobre una instancia descendiente
  const slash = key.indexOf("/");
  if (slash > 0) {
    const head = key.slice(0, slash);
    const child = key.slice(slash + 1);
    const instId = head.startsWith("@") ? ref(ctx, head) : head;
    if (instId === original.id) throw rootError();
    let inst: JavNode | undefined;
    walk(original.children ?? [], (n) => {
      if (n.id === instId || (!head.startsWith("@") && n.name === head)) inst ??= n;
    });
    if (inst?.type === "instance" && child) return { kind: "instance", inst: inst.id, child };
  }
  if (original.name === key) throw rootError();
  throw notFound();
}

interface CopySpec {
  as?: string;
  props?: unknown;
  overrides?: unknown;
}

/**
 * Clona `original`, aplica props a la raíz y overrides a sus descendientes y registra los alias
 * `as` y `as.clave`. `where` prefija los errores de validación (p. ej. `items[1].`).
 */
function makeCopy(doc: JavDocument, ctx: Ctx, original: JavNode, spec: CopySpec, where: string): { copy: JavNode; keys: string[] } {
  const props = spec.props === undefined ? undefined : parseUpdateProps(spec.props, `${where}props`);
  if (spec.overrides !== undefined && (spec.overrides === null || typeof spec.overrides !== "object" || Array.isArray(spec.overrides))) {
    throw new Error(`${where}overrides debe ser un objeto { clave: { props } }`);
  }
  const overrides = (spec.overrides ?? {}) as Record<string, unknown>;
  // Validar y resolver antes de clonar: los errores no consumen ids ni cuentan nodos.
  const patches = Object.entries(overrides).map(([key, raw]) => {
    const target = resolveOverrideKey(ctx, original, key);
    const patch = parseUpdateProps(raw, `${where}overrides.${key}`);
    if (target.kind === "instance" && "overrides" in patch) {
      throw new Error(`${where}overrides.${key}: un hijo de instancia no admite overrides anidados`);
    }
    if (target.kind === "instance") assertOverridable(patch, `${where}overrides.${key}`);
    return { key, target, patch };
  });

  const map = new Map<string, string>();
  const copy = cloneWithNewIds(original, ctx, map);
  // La copia deja de ser componente (salvo `props.reusable: true`): sus huecos pasan a capas normales (#22).
  if (copy.reusable && props?.reusable !== true) clearSlotsOf([copy], new Set([copy.id]));
  delete copy.reusable;
  if (props) {
    assertGroupProps(copy, props, `${where}props`);
    checkPatchIcons(ctx, props, copy.id);
    applyProps(copy, props);
  }
  if (spec.as) bind(ctx, spec.as, copy.id);
  for (const { key, target, patch } of patches) {
    let bound: string;
    if (target.kind === "node") {
      const copyId = map.get(target.id)!;
      const node = findIn(copy, copyId)!;
      assertGroupProps(node, patch, `${where}overrides.${key}`);
      applyProps(node, patch);
      bound = copyId;
    } else {
      const instId = map.get(target.inst)!;
      const inst = findIn(copy, instId)!;
      assertOverrideGroupProps(doc, inst, target.child, patch, `${where}overrides.${key}`);
      patchOverride(inst, target.child, patch);
      bound = `${instId}/${target.child}`;
    }
    checkPatchIcons(ctx, patch, bound);
    if (spec.as) {
      // Sin `bind`: un hijo `a` no debe olvidar a su hermano `a.b`; la copia ya limpió los anteriores.
      const child = `${spec.as}.${key.startsWith("@") ? key.slice(1) : key}`;
      assertSafeKey(child);
      ctx.bindings[child] = bound;
    }
  }
  remapPrototype([copy], map);
  remapMotion([copy], map);
  dropOrphanCopies(doc, copy);
  walk([copy], (n) => {
    mark(ctx, n.id);
  });
  return { copy, keys: patches.map((p) => p.key) };
}

/**
 * Un grupo (spec 016 · D1) o un vector (spec 020 · D1) rechaza las props que su tipo no admite (y los demás
 * tipos, las de vector); `null` las limpia y se acepta, salvo `paths: null` en un path (se quedaría sin forma).
 */
function assertGroupProps(node: JavNode, props: Record<string, unknown>, where: string) {
  const cropMask = dataNodeProblem(node.type, props) ?? cropMaskPropProblem(node.type, props) ?? layoutGridProblem(node.type, props) ?? notePropProblem(node.type, props) ?? speakerNotesPropProblem(node.type, props) ?? webFramePropProblem(node.type, props) ?? devHandoffPropProblem(node.type, props) ?? devRequirementsPropProblem(node.type, props) ?? slideTransitionProblem(node.type, props) ?? importReceiptPropProblem(node.type, props);
  if (cropMask) throw new Error(`${where}: ${cropMask}`);
  const problem = isGroup(node) ? groupPropProblem(props) : vectorPropProblem(node.type, withoutMask(props));
  if (problem) throw new Error(`${where}: ${problem}`);
  if (node.type === "path" && props.paths === null) throw new Error(`${where}: un path necesita "paths"`);
}

/**
 * Un override `instancia/hijo` cuyo destino (resuelto en el componente, también en instancias anidadas) es un
 * grupo admite solo lo que admite un grupo. Si el destino no existe o el componente no se resuelve, no se comprueba.
 */
function assertOverrideGroupProps(doc: JavDocument, inst: JavNode, child: string, props: Record<string, unknown>, where: string) {
  if (groupPropProblem(props) === null) return;
  const expanded = expandInstance(doc, inst);
  const target = expanded && findIn(expanded, `${inst.id}/${child}`);
  if (target) assertGroupProps(target, props, where);
}

function findIn(root: JavNode, id: string): JavNode | undefined {
  let hit: JavNode | undefined;
  walk([root], (n) => {
    if (n.id === id) hit = n;
    return hit ? false : undefined;
  });
  return hit;
}

const REPEAT_ITEM_KEYS = new Set(["as", "props", "overrides"]);

function parseRepeatItems(raw: unknown): CopySpec[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_REPEAT) {
    throw new Error(`repeat necesita "items" con entre 1 y ${MAX_REPEAT} copias`);
  }
  return raw.map((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`items[${i}] debe ser un objeto { as?, props?, overrides? }`);
    }
    const extra = Object.keys(item).filter((k) => !REPEAT_ITEM_KEYS.has(k));
    if (extra.length) throw new Error(`items[${i}]: claves no permitidas ${extra.map((k) => JSON.stringify(k)).join(", ")}; usa as, props u overrides`);
    const spec = item as CopySpec;
    if (spec.as !== undefined && (typeof spec.as !== "string" || !spec.as)) throw new Error(`items[${i}].as debe ser un texto`);
    return spec;
  });
}

// ---------- Ops ----------

function label(doc: JavDocument, node: JavNode | null): NodeLabel | null {
  return node ? labelOf(node, doc) : null;
}

function applyOne(doc: JavDocument, op: Op, ctx: Ctx) {
  const index = ctx.opIndex;
  switch (op.op) {
    case "insert": {
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      const container = containerOf(doc, ctx, op.parent, op.page, () => defaultPage(doc, ctx));
      const { list, node: parent, page } = container;
      const node = materialize(doc, ctx, input);
      checkNodeIcons(ctx, node);
      assignSlot(doc, container, node, false);
      insertAt(list, node, containerIndex(container, op.index));
      ctx.entries.push({ index, op: "insert", parent: label(doc, parent), page: pageLabel(page), created: [node.id], nodes: countNodes(node) });
      return;
    }
    case "update": {
      const id = ref(ctx, op.id);
      if (op.expectedDev !== undefined && devHandoffKey(locate(doc, id)?.node) !== op.expectedDev) throw new Error('Las anotaciones dev cambiaron mientras editabas. Vuelve a abrir el borrador.');
      if (op.expectedRequirements !== undefined && requirementsKey(locate(doc, id)?.node) !== op.expectedRequirements) throw new Error('Los requisitos cambiaron mientras editabas. Vuelve a abrir el borrador.');
      if (op.expectedCodeConnect !== undefined && JSON.stringify(locate(doc, id)?.node.codeConnect ?? null) !== op.expectedCodeConnect) throw new Error('El mapeo Code Connect cambió mientras editabas. Vuelve a abrir el borrador.');
      if (op.expectedVariantSet !== undefined && (typeof op.expectedVariantSet !== "string" || JSON.stringify(locate(doc, id)?.node.variantSet ?? null) !== op.expectedVariantSet)) {
        throw new Error("Los estados cambiaron mientras editabas. Cancela el borrador y vuelve a abrirlo.");
      }
      const parsed = parseUpdateProps(op.props);
      checkPatchIcons(ctx, parsed, id);
      const keys = Object.keys(parsed);
      const found = locate(doc, id);
      if (found) {
        const props = found.node.type === "text" ? withRemappedRuns(found.node, parsed) : parsed;
        assertGroupProps(found.node, props, "props");
        applyProps(found.node, props);
        const runsProblem = textRunsPropProblem(found.node.type, found.node);
        if (runsProblem) throw new Error(`props: ${runsProblem}`);
        mark(ctx, id);
        ctx.entries.push({ index, op: "update", target: labelOf(found.node, doc), page: pageLabel(found.page), keys });
        return;
      }
      // `instancia/hijo` → override dentro de la instancia.
      const slash = id.indexOf("/");
      if (slash > 0) {
        const located = locate(doc, id.slice(0, slash));
        const inst = located?.node;
        if (located && inst?.type === "instance") {
          const key = id.slice(slash + 1);
          const existing = inst.overrides && Object.hasOwn(inst.overrides, key) ? inst.overrides[key] : undefined;
          const props = existing ? withRemappedRuns(existing as { text?: string; textRuns?: TextRun[] }, parsed) : parsed;
          assertOverridable(props, "props");
          assertOverrideGroupProps(doc, inst, key, props, "props");
          patchOverride(inst, key, props);
          mark(ctx, inst.id);
          ctx.entries.push({ index, op: "update", target: labelOf(inst, doc), page: pageLabel(located.page), keys, child: key });
          return;
        }
      }
      throw new Error(`nodo "${op.id}" no existe`);
    }
    case "replace": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const previous = labelOf(found.node, doc);
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      // Los ids del subárbol anterior quedan libres para el nuevo.
      walk([found.node], (n) => {
        ctx.taken.delete(n.id);
      });
      input.id ??= id;
      // Sustituir contenido de un slot (spec 030): el nuevo sigue en el mismo slot si no dice otro.
      if (found.parent?.type === "instance" && input.slotOf === undefined && found.node.slotOf !== undefined) input.slotOf = found.node.slotOf;
      const node = materialize(doc, ctx, input);
      checkNodeIcons(ctx, node);
      found.siblings[found.index] = node;
      ctx.entries.push({ index, op: "replace", target: previous, parent: label(doc, found.parent), page: pageLabel(found.page), created: [node.id], nodes: countNodes(node) });
      return;
    }
    case "delete": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      if (found.node.reusable) ctx.warnings.push(`se borró el componente "${found.node.name ?? id}"; sus instancias quedan vacías`);
      const target = labelOf(found.node, doc);
      const removed = countSubtree(found.node);
      found.siblings.splice(found.index, 1);
      mark(ctx, found.parent?.id ?? id);
      ctx.entries.push({ index, op: "delete", target, parent: label(doc, found.parent), page: pageLabel(found.page), removed });
      return;
    }
    case "move": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      // `inst/slot` (y `@alias/slot`): containerOf resuelve el alias; aquí basta con la instancia.
      const slash = op.parent ? op.parent.indexOf("/") : -1;
      const parentId = op.parent ? (slash >= 0 ? op.parent : ref(ctx, op.parent)) : null;
      const hostId = op.parent && slash >= 0 ? ref(ctx, op.parent.slice(0, slash)) : parentId;
      if (hostId && (hostId === id || isDescendant(found.node, hostId))) {
        throw new Error("no se puede mover un nodo dentro de sí mismo");
      }
      // Sin parent ni page se queda en la raíz de su página actual.
      const container = containerOf(doc, ctx, parentId, op.page, () => found.page);
      const { list, node: parent, page } = container;
      found.siblings.splice(found.index, 1);
      assignSlot(doc, container, found.node, true);
      insertAt(list, found.node, containerIndex(container, op.index));
      mark(ctx, id);
      ctx.entries.push({ index, op: "move", target: labelOf(found.node, doc), parent: label(doc, parent), page: pageLabel(page) });
      return;
    }
    case "duplicate": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const { copy, keys } = makeCopy(doc, ctx, found.node, { as: op.as, props: op.props ?? undefined, overrides: op.overrides }, "");
      let parent: JavNode | null;
      let page: JavPage;
      if (op.parent === undefined && op.page === undefined) {
        insertAt(found.siblings, copy, op.index ?? found.index + 1);
        parent = found.parent;
        page = found.page;
      } else {
        const container = containerOf(doc, ctx, op.parent, op.page, () => found.page);
        assignSlot(doc, container, copy, true);
        insertAt(container.list, copy, containerIndex(container, op.index));
        parent = container.node;
        page = container.page;
      }
      ctx.entries.push({ index, op: "duplicate", target: labelOf(found.node, doc), parent: label(doc, parent), page: pageLabel(page), created: [copy.id], nodes: countNodes(copy), ...(keys.length ? { keys } : {}) });
      return;
    }
    case "repeat": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const items = parseRepeatItems(op.items);
      // Se clona desde una instantánea: si el destino está dentro del original, las copias ya
      // insertadas no deben aparecer en las siguientes (quedarían anidadas). Igual que duplicate.
      const snapshot = cloneDocumentData(found.node);
      // Contenedor y posición inicial; las copias quedan consecutivas en el orden de items.
      let list: JavNode[];
      let parent: JavNode | null;
      let page: JavPage;
      let at: number;
      let target: Container | null = null;
      if (op.parent === undefined && op.page === undefined) {
        list = found.siblings;
        parent = found.parent;
        page = found.page;
        at = op.index ?? found.index + 1;
      } else {
        const container = containerOf(doc, ctx, op.parent, op.page, () => found.page);
        target = container;
        list = container.list;
        parent = container.node;
        page = container.page;
        at = container.slot ? flatSlotIndex(list, container.slot, op.index) : (op.index ?? list.length);
      }
      if (at < 0 || at > list.length) at = list.length;
      const created: string[] = [];
      const allKeys: string[] = [];
      let nodes = 0;
      items.forEach((item, i) => {
        const { copy, keys } = makeCopy(doc, ctx, snapshot, item, `items[${i}].`);
        if (target) assignSlot(doc, target, copy, true);
        list.splice(at + i, 0, copy);
        created.push(copy.id);
        nodes += countNodes(copy);
        for (const k of keys) if (!allKeys.includes(k)) allKeys.push(k);
      });
      ctx.entries.push({ index, op: "repeat", target: labelOf(found.node, doc), parent: label(doc, parent), page: pageLabel(page), created, nodes, ...(allKeys.length ? { keys: allKeys } : {}) });
      return;
    }
    case "addPage": {
      checkPageLimit(doc);
      const name = checkPageName(doc, op.name);
      const page: JavPage = { id: newId(ctx.taken), name, children: [] };
      if (op.as) bind(ctx, op.as, page.id);
      doc.pages.splice(clampIndex(op.index, doc.pages.length), 0, page);
      touchPage(ctx, page.id);
      ctx.entries.push({ index, op: "addPage", page: pageLabel(page) });
      return;
    }
    case "renamePage": {
      const page = pageRef(doc, ctx, op.page);
      const before = pageLabel(page);
      page.name = checkPageName(doc, op.name, page.id);
      touchPage(ctx, page.id);
      ctx.entries.push({ index, op: "renamePage", page: before, name: page.name });
      return;
    }
    case "updatePage": {
      const page = pageRef(doc, ctx, op.page);
      const props = op.props;
      if (!props || typeof props !== "object" || Array.isArray(props)) throw new Error('updatePage necesita "props", p. ej. {"background":"#F4F3EF"}');
      const keys = Object.keys(props);
      const unknown = keys.filter((k) => k !== "background" && k !== "guides");
      if (unknown.length) throw new Error(`updatePage: prop desconocida "${unknown[0]}"; solo admite background y guides (para el nombre usa renamePage)`);
      const { background: raw, guides } = props as { background?: unknown; guides?: unknown };
      if (raw === undefined && guides === undefined) throw new Error('updatePage necesita props.background (un color, $variable o null para quitarlo) o props.guides (lista o null)');
      // Se valida todo antes de escribir: una prop inválida no deja la otra a medias.
      const background = raw === undefined || raw === null ? raw : parsePageBackground(raw, "props.background");
      const nextGuides = guides === undefined || guides === null ? guides : parsePageGuides(guides, "props.guides");
      if (background === null) delete page.background;
      else if (background !== undefined) page.background = background;
      // Lista vacía = sin guías (forma canónica: la clave no se guarda).
      if (nextGuides === null || (nextGuides && nextGuides.length === 0)) delete page.guides;
      else if (nextGuides) page.guides = nextGuides;
      touchPage(ctx, page.id);
      ctx.entries.push({ index, op: "updatePage", page: pageLabel(page), keys });
      return;
    }
    case "movePage": {
      const page = pageRef(doc, ctx, op.page);
      if (typeof op.index !== "number" || !Number.isInteger(op.index)) throw new Error('movePage necesita "index" (entero, 0 = la primera)');
      doc.pages.splice(doc.pages.indexOf(page), 1);
      const at = clampIndex(op.index, doc.pages.length);
      doc.pages.splice(at, 0, page);
      touchPage(ctx, page.id);
      ctx.entries.push({ index, op: "movePage", page: pageLabel(page), position: at });
      return;
    }
    case "duplicatePage": {
      const page = pageRef(doc, ctx, op.page);
      checkPageLimit(doc);
      const name = op.name === undefined ? copyPageName(doc, page.name) : checkPageName(doc, op.name);
      const id = newId(ctx.taken);
      const map = new Map<string, string>();
      const children = page.children.map((c) => cloneWithNewIds(c, ctx, map));
      remapPrototype(children, map);
  remapMotion(children, map);
      // Las copias de componentes pasan a frames normales; las instancias siguen apuntando a los originales.
      const demoted = new Set<string>();
      const keep = new Set([...interactiveComponentIds(page.children)].map(id => map.get(id)));
      walk(children, (n) => {
        if (n.reusable && !keep.has(n.id)) demoted.add(n.id);
        mark(ctx, n.id);
      });
      // Un slot solo existe dentro de su componente: se limpia mientras aún se sabe quién es el dueño.
      clearSlotsOf(children, demoted);
      walk(children, (n) => {
        if (demoted.has(n.id)) delete n.reusable;
      });
      if (demoted.size > 0) {
        ctx.warnings.push(`op[${index}] · los componentes de «${page.name}» se copiaron como frames normales; las instancias siguen apuntando a los originales`);
      }
      const copy: JavPage = {
        id,
        name,
        ...(page.background !== undefined ? { background: page.background } : {}),
        ...(page.guides?.length ? { guides: page.guides.map((g) => ({ ...g })) } : {}),
        children,
      };
      if (op.as) bind(ctx, op.as, id);
      doc.pages.splice(doc.pages.indexOf(page) + 1, 0, copy);
      touchPage(ctx, id);
      ctx.entries.push({ index, op: "duplicatePage", page: pageLabel(page), copy: pageLabel(copy), nodes: map.size });
      return;
    }
    case "deletePage": {
      const page = pageRef(doc, ctx, op.page);
      if (doc.pages.length <= 1) throw new Error("un documento necesita al menos una página");
      const own = new Set<string>();
      let removed = 0;
      walk(page.children, (n) => {
        removed++;
        if (n.reusable) own.add(n.id);
      });
      doc.pages.splice(doc.pages.indexOf(page), 1);
      const used = new Set<string>();
      for (const other of doc.pages) {
        walk(other.children, (n) => {
          if (n.type === "instance" && n.ref && own.has(n.ref)) used.add(n.ref);
        });
      }
      if (used.size > 0) {
        const k = used.size === 1 ? "1 componente usado" : `${used.size} componentes usados`;
        ctx.warnings.push(`op[${index}] · se borró la página «${page.name}» con ${k} en otras páginas; sus instancias quedan vacías`);
      }
      touchPage(ctx, page.id);
      ctx.entries.push({ index, op: "deletePage", page: pageLabel(page), removed });
      return;
    }
    case "boolean": {
      applyBoolean(doc, op, ctx);
      return;
    }
    case "setInstance": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const before = new Map((found.node.children ?? []).map((c) => [c.id, c.slotOf]));
      const { keys } = applySetInstance(doc, found.node, { variant: op.variant, props: op.props }, ctx.warnings);
      mark(ctx, id);
      // El contenido con otro `slotOf` cambió, pero no se marca: un huérfano tocado sería error de checkSlots.
      for (const c of found.node.children ?? []) if (before.get(c.id) !== c.slotOf) ctx.changed.add(c.id);
      // Una instancia sin nombre se nombra por su conjunto («Botón»), no por la variante elegida.
      const target = labelOf(found.node, doc);
      const set = !found.node.name && found.node.ref ? setOfVariant(doc, found.node.ref) : null;
      if (set?.name) target.name = set.name;
      ctx.entries.push({ index, op: "setInstance", target, page: pageLabel(found.page), keys });
      return;
    }
    default:
      throw new Error(
        `operación desconocida "${(op as { op: string }).op}"; usa una de: ${OP_NAMES.join(", ")}`,
      );
  }
}

// ---------- Booleanas (spec 020 · D6) ----------

const BOOLEAN_USAGE = `boolean necesita "operation" (${BOOLEAN_OPERATIONS.join(", ")}) e "ids" con entre 2 y ${MAX_BOOLEAN_OPERANDS} capas`;

/**
 * Calcula el resultado sobre el documento tal como va el lote, lo valida con el esquema, borra los operandos
 * e inserta el `path` en el índice del de arriba: todo en esta op (un solo ⌘Z). Los errores de
 * `booleanNode` llegan sin prefijo; `applyOps` les pone el `op[n]`.
 */
function applyBoolean(doc: JavDocument, op: Extract<Op, { op: "boolean" }>, ctx: Ctx) {
  if (!BOOLEAN_OPERATIONS.includes(op.operation)) throw new Error(BOOLEAN_USAGE);
  if (!Array.isArray(op.ids) || !op.ids.every((id) => typeof id === "string")) throw new Error(BOOLEAN_USAGE);
  if (op.name !== undefined && typeof op.name !== "string") throw new Error("boolean: name debe ser un texto");
  const ids = [...new Set(op.ids.map((id) => ref(ctx, id)))];
  const result = booleanNode(doc, ids, op.operation, { name: op.name });
  const input = parseNodeInput(result.node, "boolean");
  if (op.as) input.as = op.as;

  const operands = ids.map((id) => locate(doc, id)!);
  const parent = operands[0]!.parent;
  const page = operands[0]!.page;
  // Contenido de un slot (spec 030 · D3): el resultado va al slot del operando de arriba.
  if (parent?.type === "instance") {
    const top = operands.reduce((a, b) => (b.index > a.index ? b : a));
    if (top.node.slotOf !== undefined) input.slotOf = top.node.slotOf;
  }
  const targets = operands.map((o) => labelOf(o.node, doc));
  for (const o of operands) {
    if (o.node.reusable) ctx.warnings.push(`se borró el componente "${o.node.name ?? o.node.id}"; sus instancias quedan vacías`);
  }
  // De mayor a menor índice: cada `splice` deja intactos los índices de los que faltan.
  for (const o of [...operands].sort((a, b) => b.index - a.index)) {
    o.siblings.splice(o.index, 1);
    if (!parent) mark(ctx, o.node.id);
  }
  if (parent) mark(ctx, parent.id);
  const list = parent ? (parent.children ??= []) : page.children;
  const node = materialize(doc, ctx, input);
  insertAt(list, node, result.index);
  ctx.entries.push({
    index: ctx.opIndex,
    op: "boolean",
    operation: op.operation,
    targets,
    parent: label(doc, parent),
    page: pageLabel(page),
    created: [node.id],
    nodes: 1,
  });
}
