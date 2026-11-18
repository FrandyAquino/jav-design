import { locate, walk } from "../model/tree.ts";
import { isFreeChild } from "../model/layout.ts";
import { isVariantSet } from "../model/componentVariants.ts";
import { responsiveRoot } from "../model/responsive.ts";
import { resolveNumber, resolveValue } from "../render/resolve.ts";
import { defaultSize } from "../render/style.ts";
import type { JavDocument, JavNode, NodeProps, ThemeModes } from "../model/types.ts";
import type { Op } from "../operations/ops.ts";
import { MAX_CREATED_PER_BATCH } from "../operations/limits.ts";
import { countNodes } from "../operations/batchReport.ts";
import { cloneDocumentData } from "../model/clone.ts";

export const DESIGN_FORMATS = {
  post: { name: "Post", width: 1080, height: 1080 },
  story: { name: "Story", width: 1080, height: 1920 },
  banner: { name: "Banner", width: 1200, height: 628 },
} as const;
export interface DesignTarget { name: string; width: number; height: number }
export interface DesignCopy { alias: string; name: string; language?: string }
export interface DesignVariantsPlan { ops: Op[]; copies: DesignCopy[]; warnings: string[] }
const MAX_COPIES = 8;
const round = (n: number) => Math.round(n * 100) / 100;
type CopyPatch = { [K in keyof NodeProps]?: NodeProps[K] | null };

function requireSavedCodeResult(root: JavNode): void {
  if (root.code && !root.children?.length) throw new Error("No hay un resultado de código guardado. Ejecuta y guarda el resultado antes de copiarlo.");
}

/** Only patches data owned by the copied subtree; external component definitions stay untouched. */
function copyProps(node: JavNode, isRoot: boolean, fixed: boolean, warnings: Set<string>): CopyPatch {
  const props: CopyPatch = {};
  if (node.devReady === true) {
    props.devReady = false;
    warnings.add("Las copias modificadas quedan pendientes de revisión para desarrollo; se conservan las anotaciones.");
  }
  if (isRoot && node.codeConnect && !isVariantSet(node)) {
    props.codeConnect = null;
    warnings.add("La raíz copiada deja de ser un componente reutilizable y pierde su conexión al repositorio; el original conserva Code Connect.");
  }
  if (isRoot && node.code) {
    props.code = null;
    warnings.add("Se crea una copia estática del resultado de código guardado, sin código ejecutable; el original conserva su fuente.");
    if (node.code.kind === "react") warnings.add("La vista React guardada sigue siendo una imagen raster; no se convierte en texto editable.");
  }
  if (fixed) {
    if (node.responsive) props.responsive = null;
    if (node.breakpoints) props.breakpoints = null;
    if (node.overrides && Object.values(node.overrides).some(patch => patch.breakpoints || patch.responsive)) {
      const cleaned = cloneDocumentData(node.overrides);
      for (const [key, patch] of Object.entries(cleaned)) {
        delete patch.responsive;
        delete patch.breakpoints;
        if (!Object.keys(patch).length) delete cleaned[key];
      }
      props.overrides = Object.keys(cleaned).length ? cleaned : null;
    }
  }
  return props;
}

function inheritedModes(doc: JavDocument, id: string): ThemeModes {
  const chain: JavNode[] = [];
  let parent = locate(doc, id)?.parent;
  while (parent) { chain.unshift(parent); parent = locate(doc, parent.id)?.parent; }
  return Object.assign({}, ...chain.map((node) => node.theme ?? {}));
}

function sourceFrame(doc: JavDocument, id: string, count: number): JavNode {
  const found = locate(doc, id);
  if (!found || found.node.type !== "frame" || found.node.note || found.node.visible === false) throw new Error("Selecciona un frame visible de diseño.");
  if (!Number.isInteger(count) || count < 1 || count > MAX_COPIES) throw new Error(`Crea entre 1 y ${MAX_COPIES} copias por encargo.`);
  const nodes = countNodes(found.node);
  if (nodes * count > MAX_CREATED_PER_BATCH) throw new Error(`Las copias superarían ${MAX_CREATED_PER_BATCH} nodos. Divide el encargo.`);
  return found.node;
}

function dimensions(node: JavNode): { width: number; height: number } {
  if (typeof node.width !== "number" || typeof node.height !== "number" || node.width <= 0 || node.height <= 0) {
    throw new Error("El frame necesita dimensiones numéricas positivas para preparar formatos.");
  }
  return { width: node.width, height: node.height };
}

function scaledProps(doc: JavDocument, node: JavNode, scale: number, modes: ThemeModes, warnings: Set<string>): Partial<NodeProps> {
  const props: Partial<NodeProps> = {};
  if (node.type !== "instance") for (const axis of ["width", "height"] as const) {
    if (node[axis] !== undefined) continue;
    const size = defaultSize(node, axis);
    if (typeof size === "number") props[axis] = round(size * scale);
  }
  for (const key of ["x", "y", "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight", "gap", "fontSize", "letterSpacing"] as const) {
    const value = node[key];
    const resolved = resolveValue(doc, value, modes);
    if (typeof resolved === "number") {
      props[key] = round(resolved * scale);
      if (typeof value === "string" && value.startsWith("$")) warnings.add("Las medidas ligadas a tokens se resuelven a píxeles en las copias para conservar la escala; el original mantiene sus vínculos.");
    }
  }
  for (const key of ["padding", "radius"] as const) {
    const value = node[key];
    const resolved = resolveValue(doc, value, modes);
    if (typeof resolved === "number") {
      props[key] = round(resolved * scale);
      if (typeof value === "string") warnings.add("Las medidas ligadas a tokens se resuelven a píxeles en las copias para conservar la escala; el original mantiene sus vínculos.");
    }
    else if (Array.isArray(value)) {
      const values = value.map((n) => {
        const number = resolveValue(doc, n, modes);
        if (typeof number !== "number") return n;
        if (typeof n === "string") warnings.add("Las medidas ligadas a tokens se resuelven a píxeles en las copias para conservar la escala; el original mantiene sus vínculos.");
        return round(number * scale);
      });
      if (key === "padding") props.padding = values as NodeProps["padding"];
      else props.radius = values as NodeProps["radius"];
    }
  }
  if (node.pathText) props.pathText = { ...node.pathText, size: round(node.pathText.size * scale), offset: round(node.pathText.offset * scale) };
  if (node.type === "text" && node.fontSize === undefined) props.fontSize = round(16 * scale);
  if (node.type === "instance") warnings.add("Las instancias conservan el componente y sus overrides: revisa el ajuste del contenido interno en cada formato.");
  return props;
}

/** Uniform contain scaling keeps text and image proportions; auto-layout retains flow/fill/hug. */
export function planResizeDesign(doc: JavDocument, id: string, targets: readonly DesignTarget[]): DesignVariantsPlan {
  const root = sourceFrame(doc, id, targets.length);
  requireSavedCodeResult(root);
  const from = dimensions(root);
  const warnings = new Set<string>(["Los formatos son fijos: se eliminan responsive y breakpoints propios de las copias, incluidos sus overrides; los componentes externos no cambian."]);
  const ops: Op[] = [];
  const copies: DesignCopy[] = [];
  let x = (root.x ?? 0) + from.width + 80;
  const rootModes = { ...inheritedModes(doc, id), ...root.theme };
  targets.forEach((target, index) => {
    if (!target || typeof target.name !== "string" || !target.name.trim() || target.name.length > 64 || /[\p{Cc}]/u.test(target.name) ||
        !Number.isFinite(target.width) || !Number.isFinite(target.height) || target.width < 1 || target.height < 1 || target.width > 8192 || target.height > 8192) {
      throw new Error("Formato inválido: nombre de hasta 64 caracteres y dimensiones entre 1 y 8192 px.");
    }
    const scale = Math.min(target.width / from.width, target.height / from.height);
    const extraX = target.width - from.width * scale;
    const extraY = target.height - from.height * scale;
    const offsets = new Map<string, { x: number; y: number }>();
    const overrides: Record<string, CopyPatch> = {};
    const visit = (nodes: JavNode[], parent: JavNode, inherited: ThemeModes) => {
      for (const node of nodes) {
        const modes = { ...inherited, ...node.theme };
        const props: CopyPatch = { ...scaledProps(doc, node, scale, modes, warnings), ...copyProps(node, false, true, warnings) };
        if (parent === root && isFreeChild(node, root)) {
          const offset = {
            x: node.constraintX === "left" ? 0 : node.constraintX === "right" ? extraX : extraX / 2,
            y: node.constraintY === "top" ? 0 : node.constraintY === "bottom" ? extraY : extraY / 2,
          };
          props.x = round((node.x ?? 0) * scale + offset.x);
          props.y = round((node.y ?? 0) * scale + offset.y);
          offsets.set(node.id, offset);
          if (node.constraintX === "stretch" || node.constraintY === "stretch") warnings.add("Las capas stretch conservan proporciones en estos formatos; revisa sus márgenes y ajusta el layout si necesitas que llenen el espacio.");
        }
        if (Object.keys(props).length) overrides[node.id] = props;
        visit(node.children ?? [], node, modes);
      }
    };
    visit(root.children ?? [], root, rootModes);
    const name = `${root.name ?? "Diseño"} · ${target.name.trim()}`.slice(0, 200);
    const alias = `format${index}`;
    const props: Record<string, unknown> = { ...scaledProps(doc, root, scale, rootModes, warnings), ...copyProps(root, true, true, warnings), name, x, y: root.y ?? 0, width: target.width, height: target.height };
    for (const key of ["minWidth", "minHeight", "maxWidth", "maxHeight"] as const) if (root[key] !== undefined) {
      props[key] = null;
      warnings.add("Se quitan los límites de tamaño del frame copiado para respetar las dimensiones del formato; el original no cambia.");
    }
    if (root.motion) {
      const motion = cloneDocumentData(root.motion);
      for (const track of motion.tracks) {
        if (!["x", "y", "width", "height"].includes(track.property)) continue;
        for (const keyframe of track.keyframes) if (typeof keyframe.value === "number") {
          const offset = offsets.get(track.nodeId);
          keyframe.value = round(keyframe.value * scale + (track.property === "x" ? offset?.x ?? 0 : track.property === "y" ? offset?.y ?? 0 : 0));
        }
      }
      props.motion = motion;
    }
    ops.push({ op: "duplicate", id, as: alias, props, overrides });
    copies.push({ alias, name });
    x += target.width + 80;
  });
  return { ops, copies, warnings: [...warnings] };
}

export function planLocalization(doc: JavDocument, id: string, languages: readonly string[]): DesignVariantsPlan {
  const root = sourceFrame(doc, id, languages.length);
  if (root.code?.kind === "react") throw new Error("La vista React guardada es raster y no se puede localizar como texto editable. Traduce su código fuente y vuelve a ejecutarlo.");
  requireSavedCodeResult(root);
  const from = dimensions(root);
  if (languages.some((language) => typeof language !== "string" || !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/.test(language))) {
    throw new Error("Usa códigos de idioma como es, en, fr o pt-BR.");
  }
  if (new Set(languages.map((language) => language.toLowerCase())).size !== languages.length) throw new Error("No se permiten idiomas repetidos.");
  const warnings = new Set<string>(["Se crearon copias editables con el texto original. El agente debe traducir cada copia y revisar jav_get_text_fit después; esta operación no traduce."]);
  const props = copyProps(root, true, false, warnings);
  const overrides: Record<string, CopyPatch> = {};
  walk(root.children ?? [], node => {
    const patch = copyProps(node, false, false, warnings);
    if (Object.keys(patch).length) overrides[node.id] = patch;
  });
  const copies = languages.map((language, index) => ({ alias: `locale${index}`, language, name: `${root.name ?? "Diseño"} · ${language}`.slice(0, 200) }));
  return {
    ops: copies.map((copy, index) => ({ op: "duplicate", id, as: copy.alias, props: { ...props, name: copy.name, x: (root.x ?? 0) + (from.width + 80) * (index + 1), y: root.y ?? 0 }, overrides })),
    copies,
    warnings: [...warnings],
  };
}

export interface TextFitWarning {
  nodeId: string;
  status: "possible-overflow" | "unmeasured";
  measurement: "estimated";
  message: string;
  estimatedLines?: number;
}

/** Conservative heuristic only; no font metrics, browser wrapping or layout measurement is claimed. */
export function textFitWarnings(doc: JavDocument, id: string): TextFitWarning[] {
  const found = locate(doc, id);
  if (!found) throw new Error("El nodo no existe.");
  const warnings: TextFitWarning[] = [];
  let profiles = !!responsiveRoot(doc, id);
  walk([found.node], node => {
    if (node.breakpoints || Object.values(node.overrides ?? {}).some(patch => patch.breakpoints)) profiles = true;
  });
  if (profiles) warnings.push({ nodeId: id, status: "unmeasured", measurement: "estimated", message: "Solo se estima el diseño base: no se certifican los breakpoints de tablet o móvil. Revisa cada perfil en el editor." });
  const visit = (nodes: JavNode[], inherited: ThemeModes) => {
    for (const node of nodes) {
      const modes = { ...inherited, ...node.theme };
      if (node.type === "text" && node.text) {
        if (typeof node.width !== "number" || typeof node.height !== "number" || node.width <= 0 || node.height <= 0) {
          warnings.push({ nodeId: node.id, status: "unmeasured", measurement: "estimated", message: "Sin caja fija: comprueba el texto en el editor; no se ha medido el layout." });
        } else {
          const size = resolveNumber(doc, node.fontSize, 16, modes);
          const lineHeight = resolveNumber(doc, node.lineHeight, 1.4, modes);
          const spacing = resolveNumber(doc, node.letterSpacing, 0, modes);
          const charWidth = Math.max(1, size * 0.6 + spacing);
          const capacity = Math.max(1, Math.floor(node.width / charWidth));
          const estimatedLines = node.text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(Array.from(line).length / capacity)), 0);
          if (estimatedLines * size * lineHeight > node.height || (node.maxLines !== undefined && estimatedLines > node.maxLines)) {
            warnings.push({ nodeId: node.id, status: "possible-overflow", measurement: "estimated", estimatedLines, message: "Posible texto recortado según una estimación; verifica la fuente y los saltos de línea en el editor." });
          }
        }
      }
      visit(node.children ?? [], modes);
    }
  };
  visit([found.node], inheritedModes(doc, id));
  return warnings;
}
