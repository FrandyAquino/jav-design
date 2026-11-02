/**
 * Conversión de un mensaje de Figma a Jav (spec 026 · D5, D6, D7, D8b, D9b presupuesto, D10, T3). Puro.
 *
 * - `figToDocument`: un `JavDocument` nuevo (páginas de Figma → páginas de Jav) con ids propios. En dos
 *   fases: primero se convierte todo y cada `INSTANCE` deja un hueco; después se decide cada instancia
 *   (`instance` fiel o `frame` separado), cuando ya se conocen los ids y tipos de todos los descendientes de
 *   los componentes (las claves de los overrides salen de ahí).
 * - `figToPasteNode`: un único `NodeInput` sin ids (los pone el editor) para **un** `insert`; todas las
 *   instancias separadas y las imágenes como marcadores.
 * - Topes (`FIG_CONVERT_LIMITS`): 200 000 `nodeChanges`, 20 000 nodos al abrir (lo que pasa se omite con
 *   aviso), 2000 al pegar (error: no se corta un pegado), profundidad 64, 500 000 puntos de trazado, 16 M
 *   caracteres de imágenes por uso.
 * - Todo lo que sale pasa `validateDocument`/`parseNodeInput` sin `repairDocument`: cada clave se escribe solo
 *   en los tipos que la admiten (grupos con `GROUP_KEYS`, vectores con sus claves, tamaños numéricos en
 *   vectores) y los nombres van en una línea (≤ 60). Ningún texto del archivo se usa como HTML ni instrucción.
 */
import { normalizeGroups } from "../model/group.ts";
import { isMaskType } from "../model/mask.ts";
import { compactFill } from "../model/paints.ts";
import type { NodeInput } from "../model/schema.ts";
import { applyAffine } from "../model/svgGeometry.ts";
import type { JavDocument, JavNode, JavPage, Layout, NodeProps, Paint, SubPath } from "../model/types.ts";
import { MAX_POINT_COUNT, MIN_INNER_RADIUS, MIN_POINT_COUNT, pathPointTotal } from "../model/vector.ts";
import { FigImportError } from "./figArchive.ts";
import {
  detachedFrameSource, effectiveNode, enterInstance, faithfulInstance, figName, symbolOf,
  type DetachScope, type FaithfulHost, MAX_INSTANCE_DEPTH,
} from "./figComponents.ts";
import { type BlobPaths, geometryParts, TOO_COMPLEX, toPathGeometry, type FigGeometryPart } from "./figGeometry.ts";
import {
  EMPTY_INSTANCE_FILL, figColor, figPaintProps, figStrokeShape, figStrokes, type FigImages, type PaintContext,
} from "./figPaints.ts";
import { figTextProps } from "./figText.ts";
import { figAabb, figPlacement, isRigid, linearAffine, parentMatrix } from "./figTransform.ts";
import { buildFigTree, childrenOf, subtreeSize, type FigTree } from "./figTree.ts";
import { Warnings, arr, field, formatCount, hashHex, str, type FigMessage, type FigNode, type WarningKey } from "./figTypes.ts";

export const FIG_CONVERT_LIMITS = {
  maxNodeChanges: 200_000,
  maxNodes: 20_000,
  maxPasteNodes: 2000,
  maxDepth: 64,
  maxPages: 50,
  maxPoints: 500_000,
  imageBudgetChars: 16_000_000,
  maxWarnings: 20,
  maxDocChars: 24 * 1024 * 1024,
} as const;

/** Motivos de error de la conversión (en minúscula, «Copy exacto»). */
export const FIG_CONVERT_ERRORS = {
  tooManyLayers: "tiene más de 200 000 capas",
  noPages: "no tiene páginas que importar",
  nothingToPaste: "no hay capas que pegar",
  tooManyPasteLayers: "tiene más de 2000 capas; copia menos a la vez o importa el archivo .fig",
} as const;

export const MASK_GROUP_NAME = "Grupo de máscara";
export const PASTE_GROUP_NAME = "Pegado de Figma";

export interface FigDocumentResult {
  doc: JavDocument;
  warnings: string[];
  stats: { pages: number; nodes: number; images: number; placeholders: number };
}

// ---------------------------------------------------------------------------
// Imágenes usadas

function countImagePaints(paints: unknown, uses: Map<string, number>) {
  for (const p of arr(paints) ?? []) {
    if (str(field(p, "type"), 64) !== "IMAGE") continue;
    const hash = hashHex(field(field(p, "image"), "hash"));
    if (hash) uses.set(hash, (uses.get(hash) ?? 0) + 1);
  }
}

/** Hash (40 hex) → número de usos en rellenos (nodos y overrides). El editor prepara solo estas (D9b). */
export function figImageUses(message: FigMessage): Map<string, number> {
  const uses = new Map<string, number>();
  for (const n of message.nodeChanges) {
    if (n.phase === "REMOVED") continue;
    countImagePaints(n.fillPaints, uses);
    for (const o of n.symbolData?.symbolOverrides ?? []) countImagePaints(o.fillPaints, uses);
    for (const o of n.derivedSymbolData ?? []) countImagePaints(o.fillPaints, uses);
  }
  return uses;
}

// ---------------------------------------------------------------------------
// Conversión

type Mode = "doc" | "paste";
type Out = NodeInput & { id?: string };
/** Props sueltas (las pinturas son `Fill`/listas: el tipo heredado de `NodeProps.fill` es más estrecho). */
type Props = Record<string, unknown>;

interface Env {
  scope: DetachScope | null;
  /** Auto layout del padre (si lo tiene). */
  parentLayout?: "horizontal" | "vertical";
  /** Ejes en los que el padre con auto layout es `hug`: ahí un hijo `fill` no tendría tamaño. */
  parentHug?: { width: boolean; height: boolean };
  /** El padre es un `group` de Jav (para las máscaras). */
  parentGroup: boolean;
  depth: number;
}

interface Item {
  fig: FigNode;
  node: Out;
  mask: boolean;
  luma: boolean;
}

interface Deferred {
  fig: FigNode;
  n: FigNode;
  env: Env;
  node: Out;
}

const NO_IMAGES: FigImages = { get: () => null };
const round2 = (v: number) => Math.round(v * 100) / 100 || 0;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sizeOf = (n: FigNode) => ({ w: Math.max(0, n.size?.x ?? 0), h: Math.max(0, n.size?.y ?? 0) });

const CONSTRAINT_X: Record<string, NodeProps["constraintX"]> = { MAX: "right", CENTER: "center", STRETCH: "stretch", SCALE: "scale" };
const CONSTRAINT_Y: Record<string, NodeProps["constraintY"]> = { MAX: "bottom", CENTER: "center", STRETCH: "stretch", SCALE: "scale" };
const JUSTIFY: Record<string, NodeProps["justify"]> = { CENTER: "center", MAX: "end", SPACE_BETWEEN: "between", SPACE_EVENLY: "around" };
const ALIGN: Record<string, NodeProps["align"]> = { CENTER: "center", MAX: "end", BASELINE: "baseline" };
const FRAME_TYPES = new Set(["FRAME", "SECTION", "COMPONENT_SET", "SYMBOL"]);
/** Tipos que admiten `width`/`height` `fill` o `hug` (los vectores necesitan números; los grupos no tienen). */
const FLEX_SIZED = new Set(["frame", "rect", "ellipse", "text", "image", "instance", "icon"]);

class Converter implements FaithfulHost {
  readonly warnings = new Warnings();
  nodes = 0;
  private points = 0;
  private idCounter = 0;
  private readonly primaryIds = new Map<string, string>();
  private readonly convertedNodes = new Map<string, Out>();
  private readonly deferred: Deferred[] = [];
  private readonly deferredByKey = new Map<string, Deferred>();
  private readonly instanceState = new Map<string, "resolving" | { symbolKey: string } | null>();
  private readonly subtreeSizes = new Map<string, number>();
  /** Componentes cuyo contenido se está copiando ahora (instancias separadas, de fuera a dentro). */
  private readonly detaching = new Set<string>();
  /** Geometrías ya leídas, por índice de blob (un blob se comparte entre nodos y copias de instancias). */
  private readonly blobPaths: BlobPaths = new Map();
  /** Instancias decidiéndose ahora mismo, una dentro de otra (`resolveInstance` → `isRealInstance`). */
  private resolving = 0;
  private readonly budget: { chars: number };

  constructor(
    readonly tree: FigTree,
    private readonly blobs: readonly Uint8Array[],
    private readonly mode: Mode,
    private readonly images: FigImages,
  ) {
    this.budget = { chars: FIG_CONVERT_LIMITS.imageBudgetChars };
  }

  readonly warn = (key: WarningKey, detail?: string): void => {
    // Al pegar no hay imágenes: el aviso es el del portapapeles (D10).
    this.warnings.add(this.mode === "paste" && key === "imageMissing" ? "pasteImages" : key, detail);
  };

  paintCtx(w: number, h: number): PaintContext {
    return { w, h, images: this.images, budget: this.budget, warn: this.warn };
  }

  // -- ids y cuentas ------------------------------------------------------

  private freshId(): string {
    return `n${(++this.idCounter).toString(36)}`;
  }

  /** Id del nodo: al pegar, ninguno; dentro de una instancia separada, nuevo; si no, el de su clave. */
  private idFor(fig: FigNode, env: Env): string | undefined {
    if (this.mode === "paste") return undefined;
    if (env.scope) return this.freshId();
    let id = this.primaryIds.get(fig.key);
    if (!id) this.primaryIds.set(fig.key, (id = this.freshId()));
    return id;
  }

  private extraId(): string | undefined {
    return this.mode === "paste" ? undefined : this.freshId();
  }

  /**
   * Tamaño del subárbol de Figma (para los avisos de lo omitido), memorizado por clave: las copias de una
   * instancia separada repiten claves y, sin memoria, cada fallo volvería a recorrer el mismo subárbol.
   */
  private sizeOf(fig: FigNode): number {
    let n = this.subtreeSizes.get(fig.key);
    if (n === undefined) this.subtreeSizes.set(fig.key, (n = subtreeSize(this.tree, fig, FIG_CONVERT_LIMITS.maxNodeChanges)));
    return n;
  }

  private get maxNodes(): number {
    return this.mode === "paste" ? FIG_CONVERT_LIMITS.maxPasteNodes : FIG_CONVERT_LIMITS.maxNodes;
  }

  /** Reserva `k` nodos. Al abrir, si no caben, cuenta el subárbol omitido; al pegar, error. */
  private take(fig: FigNode | null, k = 1): boolean {
    if (this.nodes + k > this.maxNodes) {
      if (this.mode === "paste") throw new FigImportError(FIG_CONVERT_ERRORS.tooManyPasteLayers);
      this.warnings.add("nodesCapped", undefined, fig ? this.sizeOf(fig) : k);
      return false;
    }
    this.nodes += k;
    return true;
  }

  // -- FaithfulHost -------------------------------------------------------

  converted(key: string): { id: string; type: string; reusable?: boolean } | undefined {
    const node = this.convertedNodes.get(key);
    if (!node?.id) return undefined;
    return { id: node.id, type: this.deferredByKey.has(key) ? "instance" : node.type, reusable: node.reusable };
  }

  isRealInstance(key: string): { symbolKey: string } | null {
    const d = this.deferredByKey.get(key);
    return d ? this.resolveInstance(d) : null;
  }

  // -- Props comunes ------------------------------------------------------

  private common(n: FigNode, env: Env, javType: string): Props {
    const out: Props = {};
    const name = figName(n.name ?? "");
    if (name) out.name = name;
    if (n.visible === false) out.visible = false;
    if (n.locked === true) out.locked = true;
    if (n.opacity !== undefined && n.opacity < 1) out.opacity = round2(clamp(n.opacity, 0, 1));
    const cx = CONSTRAINT_X[n.horizontalConstraint ?? ""], cy = CONSTRAINT_Y[n.verticalConstraint ?? ""];
    if (cx) out.constraintX = cx;
    if (cy) out.constraintY = cy;
    if (javType !== "group") {
      for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
        const v = n[k];
        if (v !== undefined && v >= 0) out[k] = round2(Math.min(v, 100_000));
      }
    }
    if (env.parentLayout && n.stackPositioning === "ABSOLUTE") out.absolute = true;
    return out;
  }

  /** x/y/rotation/flipX de la caja `(0, 0, w, h)`; con escala o sesgo, enderezada con aviso. */
  private place(n: FigNode, w: number, h: number): Props {
    const p = figPlacement(parentMatrix(n), w, h);
    if (!p.rigid) this.warn("transform");
    const out: Props = { x: p.x, y: p.y };
    if (p.rotation !== undefined) out.rotation = p.rotation;
    if (p.flipX) out.flipX = true;
    return out;
  }

  /**
   * `fill` en el eje principal (crecer) y en el secundario (estirar) dentro de un auto layout.
   * En Jav un `fill` dentro de un padre `hug` en ese eje colapsa a 0: ahí se fija el tamaño de Figma.
   */
  private flowSizing(node: Out, n: FigNode, env: Env) {
    if (!env.parentLayout || node.absolute || !FLEX_SIZED.has(node.type)) return;
    const primary = env.parentLayout === "horizontal" ? "width" : "height";
    const counter = primary === "width" ? "height" : "width";
    const size = sizeOf(n);
    const sizing = (axis: "width" | "height") => {
      node[axis] = env.parentHug?.[axis] ? round2(axis === "width" ? size.w : size.h) : "fill";
    };
    if ((n.stackChildPrimaryGrow ?? 0) > 0) sizing(primary);
    if (n.stackChildAlignSelf === "STRETCH") sizing(counter);
  }

  private radius(n: FigNode, single: boolean): Props {
    const r = (v: number | undefined) => round2(Math.max(0, v ?? 0));
    if (n.rectangleCornerRadiiIndependent && !single) {
      const list = [n.rectangleTopLeftCornerRadius, n.rectangleTopRightCornerRadius, n.rectangleBottomRightCornerRadius, n.rectangleBottomLeftCornerRadius].map(r);
      if (list.every((v) => v === list[0])) return list[0]! > 0 ? { radius: list[0] } : {};
      return { radius: list as [number, number, number, number] };
    }
    const v = r(n.cornerRadius);
    return v > 0 ? { radius: v } : {};
  }

  // -- Árbol --------------------------------------------------------------

  /** Convierte una lista de hermanos (de abajo arriba) y aplica las máscaras. */
  convertChildren(list: readonly FigNode[], env: Env): Out[] {
    return this.applyMasks(this.convertItems(list, env), env);
  }

  private convertItems(list: readonly FigNode[], env: Env): Item[] {
    const items: Item[] = [];
    for (const fig of list) {
      const n = effectiveNode(fig, env.scope);
      const node = this.convert(fig, n, env);
      if (node) items.push({ fig, node, mask: n.mask === true, luma: n.maskType === "LUMINANCE" });
    }
    return items;
  }

  private convert(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (env.depth > FIG_CONVERT_LIMITS.maxDepth) {
      this.warnings.add("tooDeep", undefined, this.sizeOf(fig));
      return null;
    }
    let node: Out | null;
    switch (n.type) {
      case "SLICE":
        return null;
      case "FRAME":
      case "SECTION":
      case "COMPONENT_SET":
      case "SYMBOL":
        node = this.frame(fig, n, env, childrenOf(this.tree, fig), env.scope);
        break;
      case "GROUP":
        node = this.group(fig, n, env);
        break;
      case "RECTANGLE":
      case "ROUNDED_RECTANGLE":
        node = this.rect(fig, n, env);
        break;
      case "ELLIPSE":
        node = this.ellipse(fig, n, env);
        break;
      case "LINE":
        node = this.line(fig, n, env);
        break;
      case "STAR":
      case "REGULAR_POLYGON":
        node = this.polygon(fig, n, env);
        break;
      case "VECTOR":
        node = this.vector(fig, n, env, false);
        break;
      case "BOOLEAN_OPERATION":
        node = this.vector(fig, n, env, true);
        break;
      case "TEXT":
        node = this.text(fig, n, env);
        break;
      case "INSTANCE":
        node = this.instance(fig, n, env);
        break;
      default:
        this.warnings.add("unsupportedType", n.type);
        return null;
    }
    if (node && this.mode === "doc" && !env.scope) this.convertedNodes.set(fig.key, node);
    return node;
  }

  private frame(fig: FigNode, n: FigNode, env: Env, kids: readonly FigNode[], childScope: DetachScope | null, into?: Out): Out | null {
    if (!into && !this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const node: Out = into ?? ({ type: "frame" } as Out);
    if (!into) {
      if (this.mode === "doc") node.id = this.idFor(fig, env);
      Object.assign(node, this.common(n, env, "frame"), this.place(n, w, h));
    }
    node.type = "frame";
    // Un hueco de instancia puede traer ya `fill` del auto layout del padre: se conserva.
    if (node.width !== "fill") node.width = round2(w);
    if (node.height !== "fill") node.height = round2(h);
    if (n.type === "SYMBOL" && this.mode === "doc" && !env.scope) node.reusable = true;
    if (n.type !== "SECTION" && n.frameMaskDisabled !== true) node.clip = true;
    Object.assign(node, this.radius(n, false), figPaintProps(n, this.paintCtx(w, h)));
    const layout = this.autoLayout(n, node);
    // `autoLayout` pudo pasar ancho/alto a `hug` (TS no lo ve tras las asignaciones de arriba).
    const sized: { width?: unknown; height?: unknown } = node;
    const parentHug = layout ? { width: sized.width === "hug", height: sized.height === "hug" } : undefined;
    const children = this.convertChildren(kids, { scope: childScope, parentLayout: layout, parentHug, parentGroup: false, depth: env.depth + 1 });
    if (children.length > 0) node.children = children;
    this.flowSizing(node, n, env);
    return node;
  }

  /** Auto layout (D8b) sobre `node`; devuelve el eje para los hijos. */
  private autoLayout(n: FigNode, node: Out): "horizontal" | "vertical" | undefined {
    const mode = n.stackMode;
    if (mode === "GRID") {
      this.warn("gridLayout");
      return undefined;
    }
    if (mode !== "HORIZONTAL" && mode !== "VERTICAL") return undefined;
    const layout: Layout = mode === "HORIZONTAL" ? "horizontal" : "vertical";
    node.layout = layout;
    const gap = n.stackSpacing ?? 0;
    if (gap !== 0) node.gap = round2(gap);
    const p = (v: number | undefined) => round2(Math.max(0, v ?? 0));
    const left = p(n.stackHorizontalPadding ?? n.stackPadding), top = p(n.stackVerticalPadding ?? n.stackPadding);
    const right = n.stackPaddingRight !== undefined ? p(n.stackPaddingRight) : left;
    const bottom = n.stackPaddingBottom !== undefined ? p(n.stackPaddingBottom) : top;
    if (top === right && right === bottom && bottom === left) {
      if (top > 0) node.padding = top;
    } else if (top === bottom && left === right) node.padding = [top, right];
    else node.padding = [top, right, bottom, left];
    const justify = JUSTIFY[n.stackPrimaryAlignItems ?? ""];
    if (justify) node.justify = justify;
    const align = ALIGN[n.stackCounterAlignItems ?? ""];
    if (align) node.align = align;
    const primary = layout === "horizontal" ? "width" : "height";
    const counter = primary === "width" ? "height" : "width";
    if (n.stackPrimarySizing?.startsWith("RESIZE_TO_FIT")) node[primary] = "hug";
    if (n.stackCounterSizing?.startsWith("RESIZE_TO_FIT")) node[counter] = "hug";
    if (n.stackWrap === "WRAP") {
      node.wrap = true;
      if (n.stackCounterSpacing !== undefined && n.stackCounterSpacing !== gap) this.warn("wrapGap");
    }
    return layout;
  }

  private group(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (!this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const node: Out = { type: "group" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    Object.assign(node, this.common(n, env, "group"), this.place(n, w, h));
    const blend = figPaintProps({ blendMode: n.blendMode, raw: n.raw }, this.paintCtx(w, h)).blendMode;
    if (blend) node.blendMode = blend;
    const children = this.convertChildren(childrenOf(this.tree, fig), { scope: env.scope, parentGroup: true, depth: env.depth + 1 });
    if (children.length === 0) {
      this.nodes--;
      return null;
    }
    node.children = children;
    return node;
  }

  private rect(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (!this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const node: Out = { type: "rect" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    Object.assign(node, this.common(n, env, "rect"), this.place(n, w, h), { width: round2(w), height: round2(h) });
    const radius = this.radius(n, false);
    const paints = figPaintProps(n, this.paintCtx(w, h)) as Props;
    const fill = paints.fill;
    const only = Array.isArray(fill) && fill.length === 1 ? (fill[0] as Paint) : null;
    const plainImage = only && typeof only === "object" && only.type === "image" && Object.keys(only).every((k) => k === "type" || k === "src" || k === "fit");
    const extras = Object.keys(paints).some((k) => k !== "fill");
    if (plainImage && !extras && !Array.isArray(radius.radius)) {
      node.type = "image";
      node.src = (only as { src: string }).src;
      const fit = (only as { fit?: NodeProps["fit"] }).fit;
      if (fit) node.fit = fit;
      Object.assign(node, radius);
    } else Object.assign(node, radius, paints);
    this.flowSizing(node, n, env);
    return node;
  }

  private ellipse(fig: FigNode, n: FigNode, env: Env): Out | null {
    const arc = n.arcData;
    const full =
      !arc ||
      (Math.abs(arc.startingAngle ?? 0) < 1e-6 && Math.abs((arc.endingAngle ?? 2 * Math.PI) - 2 * Math.PI) < 1e-6 && (arc.innerRadius ?? 0) <= 1e-6);
    if (!full) {
      const path = this.vector(fig, n, env, false, true);
      if (path) return path;
    }
    if (!this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const node: Out = { type: "ellipse" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    Object.assign(node, this.common(n, env, "ellipse"), this.place(n, w, h), { width: round2(w), height: round2(h) });
    Object.assign(node, figPaintProps(n, this.paintCtx(w, h)));
    this.flowSizing(node, n, env);
    return node;
  }

  private polygon(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (!this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const star = n.type === "STAR";
    const node: Out = { type: star ? "star" : "polygon" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    Object.assign(node, this.common(n, env, node.type), this.place(n, w, h));
    node.width = Math.max(0.01, round2(w));
    node.height = Math.max(0.01, round2(h));
    const count = n.count !== undefined ? Math.round(n.count) : star ? 5 : 3;
    const points = clamp(count, MIN_POINT_COUNT, MAX_POINT_COUNT);
    if (points !== (star ? 5 : 3)) node.pointCount = points;
    if (star && n.starInnerScale !== undefined) node.innerRadius = round2(clamp(n.starInnerScale, MIN_INNER_RADIUS, 1)) || MIN_INNER_RADIUS;
    Object.assign(node, this.radius(n, true), figPaintProps(n, this.paintCtx(w, h)), figStrokeShape(n));
    return node;
  }

  private line(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (!this.take(fig)) return null;
    const w = Math.max(0.01, round2(n.size?.x ?? 0));
    const node: Out = { type: "path" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    const p = figPlacement(parentMatrix(n), w, 1, 0, -0.5);
    if (!p.rigid) this.warn("transform");
    Object.assign(node, this.common(n, env, "path"), { x: p.x, y: p.y });
    if (p.rotation !== undefined) node.rotation = p.rotation;
    if (p.flipX) node.flipX = true;
    node.width = w;
    node.height = 1;
    node.paths = [{ points: [{ x: 0, y: 0.5 }, { x: w, y: 0.5 }] }];
    node.viewBox = [0, 0, w, 1];
    const { fill: _fill, ...paints } = figPaintProps(n, this.paintCtx(w, 1));
    Object.assign(node, paints, figStrokeShape(n));
    return node;
  }

  /**
   * `VECTOR`, `BOOLEAN_OPERATION` y elipses en arco: la geometría calculada (`fillGeometry`; sin ella,
   * `strokeGeometry` rellena con el color del borde). Varias reglas de relleno → `group` de `path`. Con escala
   * o sesgo en la matriz, la parte lineal se hornea en los puntos.
   */
  private vector(fig: FigNode, n: FigNode, env: Env, boolean: boolean, quiet = false): Out | null {
    let read: ReturnType<typeof geometryParts> = null;
    let fromStroke = false;
    if ((n.fillGeometry?.length ?? 0) > 0) read = geometryParts(n, this.blobs, "fill", this.blobPaths);
    else if ((n.strokeGeometry?.length ?? 0) > 0) {
      read = geometryParts(n, this.blobs, "stroke", this.blobPaths);
      fromStroke = Array.isArray(read);
    }
    if (read === TOO_COMPLEX) {
      this.warn("pathTooComplex");
      return null;
    }
    if (!read) {
      // Figma no precalcula geometría de vectores sin relleno ni borde visibles: son invisibles, no ilegibles.
      if (!quiet && hasVisiblePaint(n)) this.warn("unreadable");
      return null;
    }
    let parts: FigGeometryPart[] = read;

    const m = parentMatrix(n);
    const rigid = isRigid(m);
    if (!rigid) parts = parts.map((p) => ({ ...p, paths: applyAffine(p.paths, linearAffine(m)) }));
    const total = parts.reduce((s, p) => s + pathPointTotal(p.paths), 0);
    if (this.points + total > FIG_CONVERT_LIMITS.maxPoints) {
      this.warn("pathTooComplex");
      return null;
    }

    const rules = new Set(parts.map((p) => p.fillRule));
    const groups: { paths: SubPath[]; rule: FigGeometryPart["fillRule"] }[] =
      rules.size === 1 ? [{ paths: parts.flatMap((p) => p.paths), rule: parts[0]!.fillRule }] : parts.map((p) => ({ paths: p.paths, rule: p.fillRule }));
    const geos = [];
    for (const g of groups) {
      const geo = toPathGeometry(g.paths, g.rule, this.warn);
      if (!geo) return null;
      geos.push(geo);
    }
    const multi = geos.length > 1;
    if (!this.take(fig, geos.length + (multi ? 1 : 0))) return null;
    this.points += total;
    if (boolean) this.warn("booleanFlattened");

    const { w, h } = sizeOf(n);
    const ctx = this.paintCtx(w, h);
    let paints: Props;
    if (fromStroke) {
      const { fill: _f, stroke: _s, ...rest } = figPaintProps({ ...n, strokePaints: undefined }, ctx) as Props;
      const fills: Paint[] = figStrokes(n, ctx).map((s) => ({ type: "solid", color: s.color, ...(s.visible === false ? { visible: false } : {}) }));
      const fill = compactFill(fills);
      paints = { ...rest, ...(fill !== null ? { fill } : {}) };
    } else paints = { ...(figPaintProps(n, ctx) as Props), ...figStrokeShape(n) };

    const common = this.common(n, env, multi ? "group" : "path");
    const paths: Out[] = geos.map((geo) => {
      const b = geo.bounds;
      const node: Out = { type: "path" } as Out;
      if (this.mode === "doc") node.id = multi ? this.freshId() : this.idFor(fig, env);
      if (!multi) Object.assign(node, common);
      if (rigid) {
        const p = figPlacement(m, b.w, b.h, b.x, b.y);
        node.x = p.x;
        node.y = p.y;
        if (p.rotation !== undefined) node.rotation = p.rotation;
        if (p.flipX) node.flipX = true;
      } else {
        node.x = round2(m.m02 + b.x);
        node.y = round2(m.m12 + b.y);
      }
      node.width = b.w;
      node.height = b.h;
      node.paths = geo.paths;
      if (geo.fillRule === "evenodd") node.fillRule = "evenodd";
      node.viewBox = geo.viewBox;
      Object.assign(node, paints);
      return node;
    });
    if (!multi) return paths[0]!;
    const groupId = this.mode === "doc" ? this.idFor(fig, env) : undefined;
    return makeGroup(paths, { ...(groupId ? { id: groupId } : {}), ...common });
  }

  private text(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (!this.take(fig)) return null;
    const { w, h } = sizeOf(n);
    const node: Out = { type: "text" } as Out;
    if (this.mode === "doc") node.id = this.idFor(fig, env);
    Object.assign(node, this.common(n, env, "text"), this.place(n, w, h), figTextProps(n, this.warn));
    const { fill: _f, stroke: _s, ...fx } = figPaintProps({ effects: n.effects, blendMode: n.blendMode, raw: n.raw }, this.paintCtx(w, h)) as Props;
    Object.assign(node, fx);
    this.flowSizing(node, n, env);
    return node;
  }

  // -- Instancias ---------------------------------------------------------

  private instance(fig: FigNode, n: FigNode, env: Env): Out | null {
    if (this.mode === "doc" && !env.scope) {
      // Hueco: se decide al final (fase 2), cuando se conocen todos los componentes.
      if (!this.take(fig)) return null;
      const { w, h } = sizeOf(n);
      const node: Out = { type: "frame", id: this.idFor(fig, env) } as Out;
      Object.assign(node, this.common(n, env, "instance"), this.place(n, w, h));
      this.flowSizing(node, n, env);
      const d: Deferred = { fig, n, env, node };
      this.deferred.push(d);
      this.deferredByKey.set(fig.key, d);
      return node;
    }
    // Dentro de una instancia separada (o al pegar) no se avisa otra vez: el aviso es de la de fuera.
    return this.detach(fig, n, env, undefined, false);
  }

  /** Instancia separada: `frame` con el contenido del componente y los overrides aplicados (D7). */
  private detach(fig: FigNode, n: FigNode, env: Env, into: Out | undefined, warnDetached: boolean): Out | null {
    const depth = (env.scope?.depth ?? 0) + 1;
    const sym = depth <= MAX_INSTANCE_DEPTH ? symbolOf(this.tree, n) : null;
    // Un componente que reaparece dentro de su propia copia separada es un ciclo: hueco vacío, no otra copia.
    if (!sym || this.detaching.has(sym.key)) return this.emptyInstance(fig, n, env, into);
    if (warnDetached) this.warn("instanceDetached");
    const src = detachedFrameSource(sym, n);
    const scope = enterInstance(env.scope, fig, n);
    this.detaching.add(sym.key);
    try {
      return this.frame(fig, src, env, childrenOf(this.tree, sym), scope, into);
    } finally {
      this.detaching.delete(sym.key);
    }
  }

  private emptyInstance(fig: FigNode, n: FigNode, env: Env, into: Out | undefined): Out | null {
    if (!into && !this.take(fig)) return null;
    this.warn("instanceEmpty");
    const { w, h } = sizeOf(n);
    const node: Out = into ?? ({ type: "frame" } as Out);
    if (!into) {
      if (this.mode === "doc") node.id = this.idFor(fig, env);
      Object.assign(node, this.common(n, env, "frame"), this.place(n, w, h));
      this.flowSizing(node, n, env);
    }
    node.type = "frame";
    if (node.width === undefined) node.width = round2(w);
    if (node.height === undefined) node.height = round2(h);
    node.fill = EMPTY_INSTANCE_FILL;
    return node;
  }

  private resolveInstance(d: Deferred): { symbolKey: string } | null {
    const state = this.instanceState.get(d.fig.key);
    if (state === "resolving") return null;
    if (state !== undefined) return state;
    // La cascada (overrides que atraviesan instancias anidadas) va como mucho MAX_INSTANCE_DEPTH niveles: más
    // hondo, quien pregunta la trata como no real y se separa; esta se decide después, desde fuera.
    if (this.resolving >= MAX_INSTANCE_DEPTH) return null;
    this.instanceState.set(d.fig.key, "resolving");
    this.resolving++;
    let res: ReturnType<typeof faithfulInstance>;
    try {
      res = faithfulInstance(this, d.n, this.warn);
    } finally {
      this.resolving--;
    }
    if (res) {
      d.node.type = "instance";
      d.node.ref = res.ref;
      if (res.overrides) d.node.overrides = res.overrides;
      this.instanceState.set(d.fig.key, { symbolKey: res.symbolKey });
      return { symbolKey: res.symbolKey };
    }
    this.instanceState.set(d.fig.key, null);
    // Separada en el sitio del hueco (mismo id y props comunes); su contenido es nuevo.
    this.detach(d.fig, d.n, d.env, d.node, true);
    return null;
  }

  /** Fase 2: decide todas las instancias (las anidadas se resuelven en cascada desde las de fuera). */
  resolveDeferred(): void {
    for (const d of this.deferred) this.resolveInstance(d);
  }

  // -- Máscaras -----------------------------------------------------------

  /**
   * En Figma una máscara recorta a los hermanos de **encima** (hasta la siguiente máscara). En Jav es el primer
   * hijo de un `group`: si ya lo es, se marca tal cual; si no, máscara y hermanos se envuelven en un grupo nuevo.
   */
  private applyMasks(items: Item[], env: Env): Out[] {
    if (!items.some((it) => it.mask)) return items.map((it) => it.node);
    const out: Out[] = [];
    for (let i = 0; i < items.length; ) {
      const it = items[i]!;
      if (!it.mask) {
        out.push(it.node);
        i++;
        continue;
      }
      const mask = this.asMask(it, env);
      if (!mask) {
        it.node.visible = false;
        this.warn("maskFailed");
        out.push(it.node);
        i++;
        continue;
      }
      if (it.luma) this.warn("lumaMask");
      let j = i + 1;
      while (j < items.length && !items[j]!.mask) j++;
      const above = items.slice(i + 1, j).map((x) => x.node);
      if (env.parentGroup && out.length === 0 && j === items.length) out.push(mask, ...above);
      else if (this.take(null)) {
        const id = this.extraId();
        out.push(makeGroup([mask, ...above], { ...(id ? { id } : {}), name: MASK_GROUP_NAME, ...(env.parentLayout ? { absolute: true } : {}) }));
      } else out.push(mask, ...above);
      i = j;
    }
    return out;
  }

  /** El nodo como máscara: tal cual si su tipo lo admite; si no, su `fillGeometry` como `path`. */
  private asMask(it: Item, env: Env): Out | null {
    if (isMaskType(it.node.type)) {
      it.node.mask = true;
      return it.node;
    }
    const n = effectiveNode(it.fig, env.scope);
    if ((n.fillGeometry?.length ?? 0) === 0) return null;
    const before = this.nodes;
    const path = this.vector(it.fig, n, { ...env, scope: env.scope ?? { prefix: [], layers: [], depth: 0 } }, false, true);
    if (!path || path.type !== "path") {
      this.nodes = before;
      return null;
    }
    // El nodo original deja de existir: su cuenta se sustituye por la del trazado.
    this.nodes -= countNodes(it.node);
    if (this.mode === "doc" && it.node.id) path.id = it.node.id;
    const { children: _c, ...rest } = it.node;
    for (const k of ["name", "visible", "locked", "absolute", "constraintX", "constraintY"] as const) if (rest[k] !== undefined) (path as Props)[k] = rest[k];
    path.mask = true;
    if (this.mode === "doc" && !env.scope) this.convertedNodes.set(it.fig.key, path);
    return path;
  }
}

function countNodes(node: Out): number {
  let n = 1;
  for (const c of node.children ?? []) n += countNodes(c);
  return n;
}

/**
 * Grupo nuevo (sin transformación) con `children` en coordenadas del padre: queda normalizado (hijos relativos
 * y su esquina en el mínimo de los visibles), como lo dejaría `normalizeGroups`.
 */
function makeGroup(children: Out[], props: Props): Out {
  let dx = Infinity, dy = Infinity;
  for (const c of children) {
    if (c.visible === false) continue;
    dx = Math.min(dx, c.x ?? 0);
    dy = Math.min(dy, c.y ?? 0);
  }
  if (dx === Infinity) dx = dy = 0;
  for (const c of children) {
    c.x = round2((c.x ?? 0) - dx);
    c.y = round2((c.y ?? 0) - dy);
  }
  return { type: "group", ...props, x: round2(dx), y: round2(dy), children } as Out;
}

// ---------------------------------------------------------------------------
// Documento

const PAGE_FORBIDDEN = /[<>{}`\\]/g;
const pageKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

/** Nombre de página válido (`isSafePageName`) y único sin distinguir mayúsculas. */
function pageName(raw: string | undefined, index: number, taken: Set<string>): string {
  let base = figName((raw ?? "").replace(PAGE_FORBIDDEN, " ")).replace(/^@+/, "").trim();
  if (!base || base === "*") base = `Página ${index + 1}`;
  let name = base;
  for (let n = 2; taken.has(pageKey(name)); n++) name = `${base.slice(0, 60 - String(n).length - 1).trimEnd()} ${n}`;
  taken.add(pageKey(name));
  return name;
}

function pageBackground(page: FigNode): string | undefined {
  const c = page.backgroundColor;
  if (!c || c.a < 0.999) return undefined;
  return figColor({ r: c.r, g: c.g, b: c.b, a: 1 }) ?? undefined;
}

function countImages(nodes: readonly JavNode[]): number {
  let n = 0;
  const visit = (node: JavNode) => {
    if (node.type === "image" && typeof node.src === "string") n++;
    const fill = node.fill as unknown;
    if (Array.isArray(fill)) for (const p of fill) if (p && typeof p === "object" && (p as Paint).type === "image") n++;
    node.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return n;
}

/**
 * `FigMessage` → documento Jav nuevo. Lanza `FigImportError` («tiene más de 200 000 capas», «no tiene páginas
 * que importar»). `now` = fecha ISO para `meta`. Ids propios (`n…` para nodos, `pg…` para páginas).
 */
export function figToDocument(message: FigMessage, opts: { name: string; images: FigImages; now: string }): FigDocumentResult {
  if (message.nodeChangeCount > FIG_CONVERT_LIMITS.maxNodeChanges) throw new FigImportError(FIG_CONVERT_ERRORS.tooManyLayers);
  const tree = buildFigTree(message);
  if (tree.pages.length === 0) throw new FigImportError(FIG_CONVERT_ERRORS.noPages);
  const conv = new Converter(tree, message.blobs, "doc", opts.images);
  if (message.unreadable > 0) conv.warnings.add("unreadable", undefined, message.unreadable);
  if (tree.orphans > 0) conv.warnings.add("orphans", undefined, tree.orphans);
  const figPages = tree.pages.slice(0, FIG_CONVERT_LIMITS.maxPages);
  if (tree.pages.length > figPages.length) conv.warnings.add("pagesCapped", formatCount(tree.pages.length));

  const converted = figPages.map((page) => conv.convertChildren(childrenOf(tree, page), { scope: null, parentGroup: false, depth: 1 }));
  conv.resolveDeferred();

  const taken = new Set<string>();
  const pages: JavPage[] = figPages.map((page, i) => {
    const out: JavPage = { id: `pg${i + 1}`, name: pageName(page.name, i, taken), children: converted[i] as JavNode[] };
    const bg = pageBackground(page);
    if (bg) out.background = bg;
    return out;
  });
  if (pages.every((p) => p.children.length === 0)) throw new FigImportError(FIG_CONVERT_ERRORS.noPages);

  const doc: JavDocument = {
    format: "jav",
    version: 2,
    name: figName(opts.name, 120) || "Figma",
    variables: {},
    pages,
    meta: { createdWith: "Jav Design", createdAt: opts.now, updatedAt: opts.now },
  };
  // Grupos de Figma (con giro) a la forma canónica de Jav; los creados aquí ya lo están.
  normalizeGroups(doc, new Set(), []);
  const w = conv.warnings;
  return {
    doc,
    warnings: w.list(FIG_CONVERT_LIMITS.maxWarnings),
    stats: {
      pages: pages.length,
      nodes: conv.nodes,
      images: countImages(pages.flatMap((p) => p.children)),
      placeholders: w.count("imageMissing") + w.count("imageBudget"),
    },
  };
}

// ---------------------------------------------------------------------------
// Pegar

/**
 * Capas copiadas en Figma → **un** `NodeInput` sin ids, con su esquina en `(x, y)`. Una raíz → esa capa;
 * varias → un `group` «Pegado de Figma». Todas las instancias se separan y las imágenes son marcadores.
 * Lanza `FigImportError` («no hay capas que pegar», «tiene más de 2000 capas…»).
 */
export function figToPasteNode(message: FigMessage, opts: { x: number; y: number }): { node: NodeInput; warnings: string[]; nodes: number } {
  if (message.nodeChangeCount > FIG_CONVERT_LIMITS.maxNodeChanges) throw new FigImportError(FIG_CONVERT_ERRORS.tooManyPasteLayers);
  const tree = buildFigTree(message);
  const roots = tree.pages.flatMap((p) => childrenOf(tree, p));
  if (roots.length === 0) throw new FigImportError(FIG_CONVERT_ERRORS.nothingToPaste);
  const conv = new Converter(tree, message.blobs, "paste", NO_IMAGES);
  if (message.unreadable > 0) conv.warnings.add("unreadable", undefined, message.unreadable);
  const env: Env = { scope: null, parentGroup: false, depth: 1 };
  const nodes = conv.convertChildren(roots, env);
  if (nodes.length === 0) throw new FigImportError(FIG_CONVERT_ERRORS.nothingToPaste);

  // Caja de lo pegado (en el espacio de la página de Figma), de las raíces con contenido.
  let x0 = Infinity, y0 = Infinity;
  for (const r of roots) {
    const b = figAabb(parentMatrix(r), Math.max(0, r.size?.x ?? 0), Math.max(0, r.size?.y ?? 0));
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
  }
  if (!Number.isFinite(x0)) x0 = y0 = 0;
  const dx = opts.x - x0, dy = opts.y - y0;
  for (const n of nodes) {
    n.x = round2((n.x ?? 0) + dx);
    n.y = round2((n.y ?? 0) + dy);
  }
  let node: Out;
  if (nodes.length === 1) node = nodes[0]!;
  else {
    if (conv.nodes + 1 > FIG_CONVERT_LIMITS.maxPasteNodes) throw new FigImportError(FIG_CONVERT_ERRORS.tooManyPasteLayers);
    conv.nodes++;
    node = makeGroup(nodes, { name: PASTE_GROUP_NAME });
  }
  return { node, warnings: conv.warnings.list(FIG_CONVERT_LIMITS.maxWarnings), nodes: conv.nodes };
}

/** ¿Tiene algún relleno o borde visible? Un vector sin ninguno no se ve en Figma. */
function hasVisiblePaint(n: FigNode): boolean {
  for (const list of [n.fillPaints, n.strokePaints]) {
    for (const p of list ?? []) if (field(p, "visible") !== false) return true;
  }
  return false;
}
