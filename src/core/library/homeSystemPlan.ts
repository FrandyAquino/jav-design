import { isVariantSet, labelOf } from "../model/componentVariants.ts";
import { jsonDepthExceeds, MAX_IMPORT_JSON_DEPTH, MAX_IMPORT_NODES, MAX_IMPORT_NODE_DEPTH } from "../model/docImport.ts";
import { MAX_PAGES, copyPageName, pageNameError } from "../model/pages.ts";
import { isNodeIdParam, isSafePageName } from "../model/safe.ts";
import { JavValidationError, validateDocument } from "../model/schema.ts";
import { oneLine } from "../model/text.ts";
import { walk } from "../model/tree.ts";
import type { ComponentPropDef, JavDocument, JavNode, ThemeAxis, Variable } from "../model/types.ts";
import { arcSection } from "./arc/manifest.ts";
import { isOriginalArcUnit } from "./arc/units.ts";
import type { HomeSystemGroup } from "./homeSystem.ts";
import { kitById, KITS, kitSections, missingKits } from "./kits.ts";
import { blankDocument } from "./starter.ts";
import { isLibraryPage, LibraryError, MAX_SYNC_NODES, MAX_SYNC_VARIABLES, prefixIds, unitClosure } from "./shared.ts";
import { validateComponentCopies } from "./sync.ts";
import { sameVariable } from "./variableMerge.ts";

export const MAX_HOME_SYSTEM_GROUPS = MAX_PAGES - 1;
const MAX_MISSING_IDS = 200;
const MAX_EXAMPLES = 3;

interface Unit {
  root: JavNode;
  source: JavDocument;
  inheritedTheme: JavNode["theme"];
  wasLinked: boolean;
}
interface Component {
  unit: Unit;
  defs: readonly ComponentPropDef[];
}
interface Group {
  id: string;
  name: string;
  units: Unit[];
}

interface SystemSource {
  groups: Group[];
  components: Map<string, Component>;
}

export type HomeSystemInventory = ReturnType<typeof inspectHomeSystem>;

/** Normaliza el formato antiguo. Se validan datos, sin reparar ni convertir instancias sin destino. */
export function parseHomeSystem(text: string, name: string): JavDocument {
  if (jsonDepthExceeds(text, MAX_IMPORT_JSON_DEPTH)) throw new LibraryError("El documento está anidado demasiado hondo.");
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw new LibraryError("El archivo no contiene JSON Jav válido."); }
  const doc = validateDocument(raw, "Documento");
  if (doc.version !== 2) throw new LibraryError("No se reconoce la versión del documento.");
  return { ...doc, name: typeof doc.name === "string" ? doc.name : name, variables: doc.variables ?? {} };
}

/** El catálogo aporta componentes; las demostraciones quedan fuera del sistema. */
export function homeKitSource(id: string): { primary: JavDocument; dependencies?: JavDocument } {
  const kit = kitById(id);
  if (!kit) throw new LibraryError("Ese sistema integrado no existe.");
  const primary = { ...blankDocument(kit.name), variables: kit.variables, themes: kit.themes };
  primary.pages[0].children = kitSections(kit).map(section => section.kit);
  const requires = missingKits(primary, id).map(key => KITS[key]);
  if (requires.length === 0) return { primary };
  const dependencies = {
    ...blankDocument("Dependencias"),
    variables: Object.assign({}, ...requires.map(k => k.variables)) as Record<string, Variable>,
    themes: [...new Map(requires.flatMap(k => k.themes.map(axis => [axis.id, axis] as const))).values()],
  };
  dependencies.pages[0].children = requires.flatMap(kitSections).map(section => section.kit);
  return { primary, dependencies };
}

let arcSource: SystemSource | undefined;
function arcSystem(): SystemSource {
  if (!arcSource) {
    arcSource = scanSource(homeKitSource("arc").primary, false);
  }
  return arcSource;
}

function scanSource(source: JavDocument, categories: boolean): SystemSource {
  const groups = new Map<string, Group>();
  const components = new Map<string, Component>();
  const ids = new Set(source.pages.map(page => page.id));
  let count = 0;
  for (const page of source.pages) {
    const linked = isLibraryPage(page);
    const visit = (nodes: JavNode[], depth: number, category: string, groupKey: string, inheritedTheme?: JavNode["theme"], owner?: Unit, set?: JavNode, section?: string) => {
      for (const node of nodes) {
        if (++count > MAX_IMPORT_NODES || depth > MAX_IMPORT_NODE_DEPTH) throw new LibraryError("El documento supera el límite de capas o profundidad.");
        if (!isNodeIdParam(node.id) || ids.has(node.id)) throw new LibraryError("El documento contiene un id de capa inválido o repetido.");
        ids.add(node.id);
        const variantSet = isVariantSet(node);
        const unit = owner ?? (variantSet || node.reusable === true ? { root: node, source, inheritedTheme, wasLinked: linked } : undefined);
        if (unit && !owner && categories && !linked) {
          const segments = node.name?.split("/").map(segment => segment.trim()).filter(Boolean) ?? [];
          const pathCategory = segments.length > 1 ? oneLine(segments[segments.length - 2], 60) : "";
          const byPath = groupKey === page.id && isSafePageName(pathCategory);
          const key = byPath ? `${page.id}/${pathCategory}` : groupKey;
          let group = groups.get(key);
          if (!group) {
            if (groups.size >= MAX_HOME_SYSTEM_GROUPS) throw new LibraryError(`El sistema admite hasta ${MAX_HOME_SYSTEM_GROUPS} categorías.`);
            group = { id: `group-${groups.size + 1}`, name: byPath ? pathCategory : category, units: [] };
            groups.set(key, group);
          }
          group.units.push(unit);
        }
        if (unit && node.reusable === true) components.set(node.id, { unit, defs: (set ?? node).componentProps ?? [] });
        const named = node.name && oneLine(node.name, 60);
        const namedContainer = !unit && named && isSafePageName(named) && (depth > 0 || source.pages.length > 1);
        if (node.children?.length) {
          const theme = node.theme ? { ...inheritedTheme, ...node.theme } : inheritedTheme;
          // Una categoría por sección de Arc evita varios grupos indistinguibles de «Bloques» o «Datos».
          const arc = depth === 0 && !unit ? arcSection(node)?.name : undefined;
          const regroup = !section && namedContainer;
          visit(node.children, depth + 1, arc ?? (regroup ? named : category), arc || regroup ? node.id : groupKey, theme, unit, variantSet ? node : undefined, arc ?? section);
        }
      }
    };
    visit(page.children, 0, page.name, page.id);
  }
  return { groups: [...groups.values()], components };
}

export function inspectHomeSystem(primary: JavDocument, dependencies?: JavDocument) {
  const source = scanSource(primary, true);
  if (!source.groups.length) throw new LibraryError("El documento no contiene componentes publicables.");
  const groups: HomeSystemGroup[] = source.groups.map(g => ({
    id: g.id, name: g.name, count: g.units.length, examples: g.units.slice(0, MAX_EXAMPLES).map(u => labelOf(u.root)),
  }));
  // Los frames independientes sin componentes son ejemplos, nunca categorías seleccionables.
  let examples = 0;
  for (const page of primary.pages) {
    if (isLibraryPage(page)) continue;
    for (const root of page.children) {
      if (root.type !== "frame" || root.reusable || isVariantSet(root)) continue;
      let containsUnit = false;
      walk([root], node => { if (node.reusable || isVariantSet(node)) containsUnit = true; });
      if (!containsUnit) examples++;
    }
  }
  if (examples) groups.push({ id:"examples", name:"Pantallas de ejemplo", disabled:true, count:examples, examples:["No son componentes"] });
  return { name: oneLine(primary.name, 120) || "Sistema importado", source, groups, bundled: dependencies && scanSource(dependencies, false) };
}

function unitGraph(chosen: readonly Unit[], sources: readonly SystemSource[]) {
  const component = (id: string) => {
    for (const source of sources) {
      const entry = source.components.get(id);
      if (entry) return entry;
    }
  };
  const queue = [...chosen];
  const seen = new Set(queue);
  const requiredBy = new Map<Unit, Set<Unit>>();
  const missing = new Set<string>();
  const blocked = new Set<Unit>();
  for (let i = 0; i < queue.length; i++) {
    const unit = queue[i];
    const ref = (id: string | undefined) => {
      if (!id) return;
      if (!isNodeIdParam(id)) throw new LibraryError("Una dependencia tiene un id que supera el tamaño permitido.");
      const dependency = component(id)?.unit;
      if (!dependency) {
        missing.add(id);
        blocked.add(unit);
        return;
      }
      if (!seen.has(dependency)) {
        seen.add(dependency);
        queue.push(dependency);
      }
      if (dependency === unit) return;
      const consumers = requiredBy.get(dependency) ?? new Set();
      consumers.add(unit);
      requiredBy.set(dependency, consumers);
    };
    walk([unit.root], node => {
      if (node.type === "instance") {
        ref(node.ref);
        const defs = node.ref ? component(node.ref)?.defs : undefined;
        for (const def of defs ?? []) {
          const value = node.propValues?.[def.id];
          if (def.type === "swap" && typeof value === "string") ref(value);
        }
      }
      for (const patch of Object.values(node.overrides ?? {})) ref(patch.ref);
      for (const def of node.componentProps ?? []) {
        if (def.type !== "swap") continue;
        ref(def.default);
        def.preferred?.forEach(ref);
      }
      node.slot?.suggested?.forEach(ref);
    });
  }
  // Un grupo queda afectado también si depende de una unidad que pierde su propio componente.
  for (const bad of blocked) for (const consumer of requiredBy.get(bad) ?? []) blocked.add(consumer);
  return { units: queue, missing, blocked };
}

type ImportResolution = Extract<import("./homeSystem.ts").HomeSystemRequest, { action: "import" }>["resolution"];

export function planHomeSystem(inventory: HomeSystemInventory, name: string, selected: readonly string[], resolution: ImportResolution, now: string, supplemental?: JavDocument) {
  const { source, bundled } = inventory;
  const wanted = new Set(selected);
  const groups = source.groups.filter(g => wanted.has(g.id));
  if (!groups.length || groups.length !== wanted.size) throw new LibraryError("Elige categorías de esta preparación.");
  let chosen = groups.flatMap(group => group.units);
  const sources = bundled ? [source, bundled] : [source];
  const base = unitGraph(chosen, sources);
  if (resolution === "file" && supplemental) sources.push(scanSource(supplemental, false));
  if (resolution === "arc" && base.missing.size > 0) sources.push(arcSystem());
  let graph = sources.length === (bundled ? 2 : 1) ? base : unitGraph(chosen, sources);
  if (graph.missing.size > 0) {
    if (resolution === "skip") {
      chosen = chosen.filter(unit => !graph.blocked.has(unit));
      if (!chosen.length) throw new LibraryError("Todas las unidades seleccionadas tienen componentes faltantes.");
      graph = unitGraph(chosen, sources);
    } else {
      const groupId = groups.find(group => group.units.some(unit => graph.blocked.has(unit)))!.id;
      // Comprobar también ids duplicados, variables, fuentes y límites antes de ofrecer Arc.
      const arc = resolution === "arc" ? graph : unitGraph(chosen, [...(bundled ? [source, bundled] : [source]), arcSystem()]);
      let canUseArc = false;
      if (!arc.missing.size) {
        try {
          materializeSystem(name, now, chosen, groups, arc.units);
          canUseArc = true;
        } catch (error) {
          if (!(error instanceof LibraryError || error instanceof JavValidationError)) throw error;
        }
      }
      return { kind: "missing" as const, groupId, canUseArc, missing: [...graph.missing].slice(0, MAX_MISSING_IDS), affected: chosen.filter(unit => graph.blocked.has(unit)).length };
    }
  }

  return materializeSystem(name, now, chosen, groups, graph.units);
}

function materializeSystem(name: string, now: string, chosen: Unit[], groups: Group[], units: Unit[]) {
  const doc = blankDocument(name);
  doc.pages = [];
  doc.variables = {};
  delete doc.themes;
  doc.meta.createdAt = doc.meta.updatedAt = now;
  const survivor = new Set(chosen);
  const dependencies = units.filter(unit => !survivor.has(unit));
  const copied = copyUnits(doc, units);
  const taken = new Set<string>();
  for (const node of copied.values()) walk([node], n => { taken.add(n.id); });
  let pageNumber = 0;
  const addPage = (category: string, units: Unit[]) => {
    if (!units.length) return;
    let id: string;
    do { id = `system-${++pageNumber}`; } while (taken.has(id));
    const baseName = isSafePageName(category) ? category : "Componentes";
    const pageName = pageNameError(baseName, doc) ? copyPageName(doc, baseName) : baseName;
    let x = 0;
    const children = units.map(unit => {
      const node = copied.get(unit)!;
      // Las coordenadas de los componentes anidados eran relativas a otro contenedor.
      node.x = x;
      node.y = 0;
      x += (typeof node.width === "number" ? node.width : 400) + 120;
      return node;
    });
    doc.pages.push({ id, name: pageName, children });
  };
  for (const group of groups) addPage(group.name, group.units.filter(unit => survivor.has(unit)));
  const groupCount = doc.pages.length;
  addPage("Dependencias", dependencies);

  validateDocument(doc);
  validateComponentCopies(doc);
  // Un sistema publicable debe caber también en un consumidor vinculado.
  unitClosure(doc, units.map(unit => unit.root.id), isOriginalArcUnit);
  return { kind: "ready" as const, doc, units: units.length, groups: groupCount, linked: dependencies.length };
}

function copyUnits(doc: JavDocument, units: Unit[]): Map<Unit, JavNode> {
  const ids = new Set<string>();
  const bySource = new Map<JavDocument, Unit[]>();
  let externalNodes = 0;
  for (const unit of units) {
    const from = bySource.get(unit.source) ?? [];
    from.push(unit);
    bySource.set(unit.source, from);
    const builtIn = isOriginalArcUnit(unit.root);
    walk([unit.root], node => {
      if (ids.has(node.id)) throw new LibraryError(`El id «${node.id}» aparece en dos unidades de origen.`);
      ids.add(node.id);
      if (!builtIn && ++externalNodes > MAX_SYNC_NODES) throw new LibraryError(`El sistema admite hasta ${MAX_SYNC_NODES} capas para vincularlo.`);
    });
  }
  const copied = new Map<Unit, JavNode>();
  const themes = new Map<string, ThemeAxis>();
  for (const [source, entries] of bySource) {
    const roots = entries.map(unit => {
      const node = prefixIds(unit.root, "", ids);
      if (unit.inheritedTheme) node.theme = { ...unit.inheritedTheme, ...node.theme };
      walk([node], child => {
        if (child.libraryRef && unit.wasLinked) delete child.locked;
        delete child.libraryRef;
      });
      copied.set(unit, node);
      return node;
    });
    const resources = unitClosure({ ...source, pages: [{ id: "resources", name: "Recursos", children: roots }] }, roots.map(node => node.id), isOriginalArcUnit);
    for (const name of resources.variables) {
      const variable = source.variables[name];
      if (Object.hasOwn(doc.variables, name) && !sameVariable(doc.variables[name], variable)) {
        throw new LibraryError(`Los archivos definen de forma distinta la variable «${oneLine(name, 60)}».`);
      }
      doc.variables[name] = structuredClone(variable);
    }
    for (const axis of source.themes ?? []) {
      if (!resources.axes.includes(axis.id)) continue;
      if (themes.has(axis.id) && JSON.stringify(themes.get(axis.id)) !== JSON.stringify(axis)) {
        throw new LibraryError(`Los archivos definen de forma distinta el eje «${oneLine(axis.name, 60)}».`);
      }
      themes.set(axis.id, axis);
    }
    for (const id of resources.fonts) {
      const font = source.fonts![id];
      doc.fonts ??= {};
      if (doc.fonts[id] && JSON.stringify(doc.fonts[id]) !== JSON.stringify(font)) {
        throw new LibraryError("Los archivos definen de forma distinta una fuente.");
      }
      doc.fonts[id] = { ...font };
    }
  }
  if (Object.keys(doc.variables).length > MAX_SYNC_VARIABLES) throw new LibraryError("El sistema tiene demasiadas variables para vincularlo.");
  if (themes.size) doc.themes = [...themes.values()];
  return copied;
}
