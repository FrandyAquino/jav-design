/**
 * Orquestador del extractor v2 (spec 066 · D2–D5, § Fase 1; F1-T8). Puro: sin Node ni DOM. Corre en el worker
 * (`server/web/snapshotWorker.ts`), nunca en el hilo principal.
 *
 * Dos fases, porque en medio el servidor llama al ayudante del mundo aislado:
 *
 * 1. `planDecode(rawOrView, opts) → PlannedDecode { plan, state }`: lee el snapshot (si llega crudo, con
 *    `readSnapshot`), compone el árbol (`composeTree`) y devuelve los objetivos del ayudante (`plan`: SVG en línea y
 *    capa superior por `backendNodeId`). Lanza `SnapshotError` `empty` si no hay nada visible o el selector no
 *    está en el snapshot (la reserva v1 da entonces el mensaje de siempre), además de lo que lance el lector.
 * 2. `finishDecode(planned, helperJson | null) → string`: une árbol + geometría + estilos + texto + campos + la
 *    respuesta del ayudante en un `WebTree v2` con la **forma exacta de v1** (`server/web/extract.ts`):
 *    `{ v: 2, viewport, page, root, images, svgs, counts, faces }`. Devuelve el JSON (≤ `WEB_LIMITS.maxJsonChars`,
 *    si no `SnapshotError` `tooBig`). `finishDecode` es repetible: no muta `state`.
 *
 * `state` contiene la vista y el árbol compuesto (mapas, `Int32Array`, referencias cruzadas): **no es
 * serializable** ni hace falta: vive en el worker entre los mensajes `decode` y `helper` y muere con él.
 *
 * Sin ayudante (`null`, o una respuesta inservible): los SVG salen como **marcadores** (una caja `tag: "svg"` sin
 * pintura, para no romper la inferencia de auto layout de su contenedor), los `::backdrop` no salen y `faces`
 * queda vacío. Con ayudante, un SVG que no volvió también queda como marcador.
 *
 * Capa superior: `planDecode` compone con la heurística (`position: fixed`). Si el ayudante enumeró la capa superior
 * real (`topKnown`) y no coincide con la del plan, `finishDecode` vuelve a componer el árbol con ella
 * (`composeTree · topLayer`): así un modal `absolute` sube con su `backdrop` desde el marco de la raíz (sin el giro ni
 * el recorte de sus ancestros DOM, aunque uno de ellos se pode) y un `<dialog open>` no modal se recorta como
 * cualquier otro elemento. El estado del plan no se toca (`finishDecode` sigue siendo repetible). Los SVG dentro de
 * candidatos a capa superior (`<dialog open>`, `[popover]`) van al plan aunque el primer árbol los pode, así que un
 * modal recuperado conserva sus iconos; un desplegable dentro de él sí sale enmascarado (no estaba en el plan). Sin
 * raíz pero con candidatos sin subir, `planDecode` no declara `empty`: lo decide `finishDecode` tras el ayudante.
 *
 * Topes de v1 (`WEB_LIMITS`): `maxNodes` (en orden previo, los tramos cuentan como en v1), `maxText` y
 * `maxTotalText` (con «…»), `maxRuns`, `maxSvgs`, `maxImages`; `maxVisited`, `maxDepth` y `maxPageHeight` los
 * aplica `composeTree`. Además, los `data:` de imágenes y el XML de los SVG comparten un presupuesto
 * (`ASSET_CHARS`) para que el JSON quepa en 4 MB: lo que no cabe queda como imagen no disponible o marcador.
 *
 * Aplanado (spec 066 · D7, F3-T5): con `simplify` (por defecto), `finishDecode` aplica `simplifyWebTree` **antes** del
 * corte por profundidad y por nodos, que es el único sitio donde se aplana (ni `webImportOp` ni v1 lo hacen). Para que
 * el corte vea el árbol ya aplanado, `composeTree` recorre hasta `PRE_DEPTH_FACTOR × maxDepth` niveles y el
 * decodificador admite `PRE_NODES_FACTOR × maxNodes` nodos; tras aplanar, `cutDecoded` aplica `maxDepth` y `maxNodes` en
 * preorden (como `parseWebTree`, los tramos de un texto cuentan como nodos y, si no caben, el texto queda con un solo
 * estilo) y, si cortó algo, compacta `images` y `svgs` a lo que sigue en el árbol. Sin cortes, el resultado es
 * exactamente el aplanado del de `simplify: false`. Topes del carril (`limits: WEB_LIMITS_LANE`): `maxNodes`,
 * `maxVisited` y `maxJsonChars` del carril; solo cuando el llamador los pide.
 *
 * Texto como en v1: un elemento cuyos hijos son todos «en línea» (texto, elementos `display: inline` sin hojas,
 * pseudo-elementos en línea sin pintura) es **un** bloque de texto (`textBlockOf`, tramos de `textBoxes`); si el
 * elemento pinta algo, sale una caja con el texto dentro. La etiqueta semántica pertenece al elemento completo,
 * no al texto interior suelto. Los índices excluidos (C2: dentro de campos, sombras `user-agent`) nunca dan nodos de texto. Las cajas de
 * los textos de fijos y capa superior se desplazan con su `dx`/`dy`; las de un texto girado pasan al sistema de su
 * caja sin girar (D3).
 */
import { readSnapshot } from "./snapshotRead.ts";
import { cssPosition } from "./snapshotPaint.ts";
import { type HelperData, readHelper } from "./snapshotDecodeHelper.ts";
import { lineTopShift, placeText } from "./snapshotDecodeText.ts";
import { createWebImageList, webCanvasLayoutOf, webConcealment, webFieldLookOf, webFitOf, webFlexOf, webFontOf, webGeneratedImage, webImageOf, webPageBgOf, webSizeLimitsOf, webStyleOf, type WebImageList } from "./snapshotStyle.ts";
import { domChildrenOf, isTextExcluded, selectNeedsHelper, textBlockOf, textLeavesOf, webFieldOf } from "./snapshotText.ts";
import type { PageProjection } from "./pageProjection.ts";
import { type ComposeCrop, type ComposedNode, type ComposedTree, type ComposeOptions, composeTree } from "./snapshotTree.ts";
import { SNAPSHOT_LIMITS, SNAPSHOT_NODE_TYPE, SnapshotError, type SnapshotHelperPlan, type SnapshotView, snapshotStyle } from "./snapshotTypes.ts";
import { STATIC_SEMANTICS } from "../../model/types.ts";
import { simplifyWebTree } from "../webSimplify.ts";
import { WEB_LIMITS, WEB_LIMITS_LANE, WEB_MAX_COORD, webImageAlt, webRunsText, type WebCounts, type WebNode, type WebPlaceholderTag, type WebStyle, type WebTreeLimits } from "../webTree.ts";

// ─── API ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Opciones de `decode` (D4); compatibles con `SnapshotDecodeOptions` del worker. */
export interface DecodeOptions {
  readonly viewport: { readonly w: number; readonly h: number };
  /** `backendNodeId` del elemento del selector; sin él, la página entera desde `body`. */
  readonly selectorBackendId?: number;
  /** Corte por alto (px); `WEB_LIMITS.maxPageHeight` por defecto. Con `crop`, medido desde `crop.y`. */
  readonly maxPageHeight?: number;
  /**
   * Región en coordenadas de documento (captura en vivo, F2-T4): raíz del tamaño del recorte con `clipsContent`,
   * posiciones relativas a su esquina (el scroll previo no cambia el resultado) y lo que queda entero fuera, descartado
   * sin contar en los topes (`composeTree`, «Región»).
   */
  readonly crop?: ComposeCrop;
  readonly pageProjection?: PageProjection;
  /**
   * Aplanar envoltorios sin efecto (`simplifyWebTree`) antes de los cortes por profundidad y nodos (F3-T5). Por defecto
   * `true`; `false` solo lo pasan los bancos que miden con y sin aplanado (F3-T8).
   */
  readonly simplify?: boolean;
  /** Topes del árbol: `WEB_LIMITS` por defecto; `WEB_LIMITS_LANE` solo para el carril de importación (F3-T6). */
  readonly limits?: WebTreeLimits;
  /**
   * Píxeles físicos por px CSS de la geometría del snapshot crudo (`isDeviceScale`; por defecto 1). Solo se usa al
   * leer un snapshot crudo; una `SnapshotView` ya leída se toma tal cual.
   */
  readonly deviceScale?: number;
}

/** Con aplanado, niveles del árbol compuesto que se recorren antes del corte real por `maxDepth` (× `maxDepth`). */
export const PRE_DEPTH_FACTOR = 4;
/** Con aplanado, nodos que admite el decodificador antes del corte real por `maxNodes` (× `maxNodes`). */
export const PRE_NODES_FACTOR = 2;

/** Topes efectivos de unas opciones (solo `WEB_LIMITS_LANE` por identidad activa el carril). */
const limitsOf = (opts: DecodeOptions): WebTreeLimits => (opts.limits === WEB_LIMITS_LANE ? WEB_LIMITS_LANE : WEB_LIMITS);
const simplifies = (opts: DecodeOptions): boolean => opts.simplify !== false;

/** Estado entre las dos fases. Opaco para quien llama; no serializable (se queda en el worker). */
export interface DecodeState {
  readonly view: SnapshotView;
  readonly tree: ComposedTree;
  readonly opts: DecodeOptions;
}

export interface PlannedDecode {
  /** Objetivos del ayudante (D4 `plan`): ≤ `maxSvgTargets` SVG y ≤ `maxTopLayerTargets` de la capa superior. */
  readonly plan: SnapshotHelperPlan;
  readonly state: DecodeState;
}

/** Presupuesto de caracteres (ya en JSON) para `data:` de imágenes y XML de SVG juntos. */
export const ASSET_CHARS = 2_000_000;

/** ¿Es ya una vista validada? (Una respuesta cruda de CDP nunca trae `Int32Array`.) */
function isView(v: unknown): v is SnapshotView {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const docs = (v as { documents?: unknown }).documents;
  if (!Array.isArray(docs) || docs.length === 0) return false;
  const first = docs[0] as { nodes?: { parent?: unknown } } | null;
  return !!first && typeof first === "object" && first.nodes?.parent instanceof Int32Array;
}

/**
 * Fase 1: snapshot (crudo de CDP ya parseado, dato hostil, o `SnapshotView` validada) → plan del ayudante.
 * Lanza `SnapshotError` (`contract`/`tooBig` del lector, `empty` si no hay raíz).
 */
export function planDecode(input: unknown, opts: DecodeOptions): PlannedDecode {
  // Una vista ya validada viene en px CSS (el worker la lee con `deviceScale`); el crudo se lee aquí con la suya.
  const view = isView(input) ? input : readSnapshot(input, SNAPSHOT_LIMITS, opts.deviceScale ?? 1);
  const tree = composeTree(view, composeOptions(opts));
  if (tree.selector === "missing") throw new SnapshotError("empty", "decodificar: el selector no está en el snapshot");
  // Sin raíz, pero con un candidato a capa superior sin subir (modal `absolute` bajo un ancestro con `opacity: 0`): aún
  // no es `empty`, lo decide `finishDecode` cuando el ayudante enumere la capa superior real.
  if (!tree.root && !tree.maybeTop) throw new SnapshotError("empty", "decodificar: nada visible");
  return { plan: { ...tree.targets, select: selectTargets(tree) }, state: { view, tree, opts } };
}

/**
 * Desplegables del árbol cuya etiqueta tiene que leer el ayudante (`selectNeedsHelper`, C2), en orden previo y como
 * mucho `maxSelectTargets`; los demás salen enmascarados.
 */
function selectTargets(tree: ComposedTree): number[] {
  const out: number[] = [];
  const stack: ComposedNode[] = tree.root ? [tree.root] : [];
  while (stack.length > 0 && out.length < SNAPSHOT_LIMITS.maxSelectTargets) {
    const n = stack.pop() as ComposedNode;
    if (n.leaf === "field" && selectNeedsHelper(tree.doc, n.node)) {
      const id = tree.doc.nodes.backendId[n.node]!;
      if (id > 0 && !out.includes(id)) out.push(id);
    }
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return out;
}

/**
 * Fase 2: une el árbol con la respuesta del ayudante (`null` = sin ayudante) y devuelve el JSON del `WebTree v2`.
 * Lanza `SnapshotError` `empty` (nada que importar) o `tooBig` (> 4 MB aun sin fuentes).
 */
export function finishDecode(planned: PlannedDecode, helperJson: string | null): string {
  const { view, opts } = planned.state;
  let tree = planned.state.tree;
  const helper = readHelper(helperJson, planned.plan);
  if (helper?.topKnown && !sameIds(tree.top, helper.top)) {
    // Lineal, como el primero; solo cuando la heurística no acertó.
    tree = composeTree(view, composeOptions(opts, helper.top));
    if (!tree.root) throw new SnapshotError("empty", "decodificar: nada visible");
  }
  const limits = limitsOf(opts);
  const out = new Decoder(tree, helper, simplifies(opts) ? limits.maxNodes * PRE_NODES_FACTOR : limits.maxNodes).run(opts);
  if (simplifies(opts)) {
    out.root = simplifyWebTree(out).tree.root;
    cutDecoded(out, limits);
  }
  const maxChars = limits === WEB_LIMITS_LANE ? limits.maxJsonChars : SNAPSHOT_LIMITS.maxTreeChars;
  let json = JSON.stringify(out);
  if (json.length > maxChars && out.faces.length > 0) {
    // Las fuentes son lo único prescindible sin perder capas.
    out.faces = [];
    json = JSON.stringify(out);
  }
  if (json.length > maxChars) throw new SnapshotError("tooBig", `decodificar: el árbol pasa de ${limits === WEB_LIMITS_LANE ? 16 : 4} MB`);
  return json;
}

/** Opciones de `composeTree` a partir de las de `decode` (las mismas en el primer pase y al recomponer). */
function composeOptions(opts: DecodeOptions, topLayer?: ReadonlySet<number>): ComposeOptions {
  const limits = limitsOf(opts);
  return {
    viewport: opts.viewport,
    selectorBackendId: opts.selectorBackendId,
    maxPageHeight: opts.maxPageHeight ?? WEB_LIMITS.maxPageHeight,
    // Sin carril, los de siempre (`SNAPSHOT_LIMITS.maxVisited` y `WEB_LIMITS.maxDepth` por defecto en `composeTree`).
    ...(limits === WEB_LIMITS_LANE ? { maxVisited: limits.maxVisited } : {}),
    ...(simplifies(opts) ? { maxDepth: limits.maxDepth * PRE_DEPTH_FACTOR } : {}),
    ...(opts.crop ? { crop: opts.crop } : {}),
    ...(opts.pageProjection ? { pageProjection: opts.pageProjection } : {}),
    ...(topLayer ? { topLayer } : {}),
  };
}

function sameIds(a: readonly number[], b: ReadonlySet<number>): boolean {
  return a.length === b.size && a.every((id) => b.has(id));
}

// ─── Conversión ───────────────────────────────────────────────────────────────────────────────────────────────

/** Salida con la forma de v1 (`extract.ts`) y `v: 2`. */
interface DecodedTree {
  v: 2;
  viewport: { w: number; h: number };
  page: { w: number; h: number; measuredH: number; bg: string };
  root: WebNode;
  images: string[];
  svgs: string[];
  counts: Omit<WebCounts, "invalid">;
  faces: { css: string; base: string }[];
}

const r2 = (n: number) => Math.round(Math.max(-WEB_MAX_COORD, Math.min(WEB_MAX_COORD, n)) * 100) / 100 || 0;
// No se incorpora el contenido que la máscara o el recorte no representable podrían ocultar.
const CONTAINER_SEMANTICS: ReadonlySet<string> = new Set(STATIC_SEMANTICS.filter((tag) => !/^h[1-6]$/.test(tag) && tag !== "p"));
const concealed = (s: WebStyle): boolean => s.issues?.some((issue) => issue === "mask" || issue === "filtered") === true;

const PLACEHOLDER_TAG: Readonly<Record<string, WebPlaceholderTag>> = { iframe: "iframe", frame: "iframe", video: "video", canvas: "canvas", embed: "embed", object: "object" };
const isBr = (doc: ComposedTree["doc"], i: number) => doc.nodes.type[i] === SNAPSHOT_NODE_TYPE.element && doc.nodes.name[i] === "BR";

class Decoder {
  private readonly doc: ComposedTree["doc"];
  private readonly images: WebImageList;
  private readonly svgs: string[] = [];
  private readonly counts: DecodedTree["counts"];
  private nodes = 0;
  private textLeft: number = WEB_LIMITS.maxTotalText;
  private assetLeft = ASSET_CHARS;
  /** Nodo del snapshot → su nodo compuesto (para los hijos del árbol compuesto en `textLeavesOf`). */
  private readonly byNode = new Map<number, ComposedNode>();
  private readonly inline = new Map<ComposedNode, boolean>();
  private readonly painted = new Map<ComposedNode, boolean>();

  constructor(
    private readonly tree: ComposedTree,
    private readonly helper: HelperData | null,
    /** Nodos que admite (`maxNodes`, o más si después se aplana y se corta). */
    private readonly maxNodes: number = WEB_LIMITS.maxNodes,
  ) {
    this.doc = tree.doc;
    const c = tree.counts;
    this.counts = { pseudo: c.pseudo, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: c.cut.nodes, depth: c.cut.depth, height: c.cut.height, text: false } };
    this.images = this.budgetedImages(createWebImageList(WEB_LIMITS.maxImages, true));
    const stack: ComposedNode[] = tree.root ? [tree.root] : [];
    while (stack.length > 0) {
      const n = stack.pop() as ComposedNode;
      if (n.kind !== "backdrop" && !this.byNode.has(n.node)) this.byNode.set(n.node, n);
      for (const k of n.children) stack.push(k);
    }
  }

  run(opts: DecodeOptions): DecodedTree {
    const root = this.tree.root;
    if (!root) throw new SnapshotError("empty", "decodificar: nada visible");
    let top = this.rootNode(root, opts.selectorBackendId === undefined);
    if (!top) throw new SnapshotError("empty", "decodificar: nada que importar");
    if (!root.privacyEmpty && top.k === "box" && top.children.length === 0 && Object.keys(top.style).length === 0) throw new SnapshotError("empty", "decodificar: nada que importar");
    const page = this.tree.page;
    if (opts.selectorBackendId === undefined && top.k !== "box") top = { k: "box", tag: "body", box: { x: 0, y: 0, w: page.w, h: page.h }, style: {}, children: [top] };
    // Región: lo que la corta queda recortado por la raíz (del tamaño del recorte).
    if (opts.crop && !root.privacyEmpty && top.k === "box") top.style = { ...top.style, clipsContent: true };
    const canvasLayout = opts.pageProjection ? webCanvasLayoutOf(this.doc) : undefined;
    const canvas = root.privacyEmpty || canvasLayout !== undefined && webConcealment(this.doc, canvasLayout) ? -1 : canvasLayout;
    const canvasImage = canvas === undefined ? "" : snapshotStyle(this.doc.layout, canvas, "background-image");
    if (canvas !== undefined && canvas !== root.layout && canvasImage && canvasImage !== "none" && this.take(1)) {
      const { style, gradient } = webStyleOf(this.doc, canvas, { images: this.images, box: top.box });
      if (gradient) this.counts.gradients++;
      const { backgrounds, issues } = style;
      if (backgrounds?.length || issues?.length) {
        top = { k: "box", tag: "body", box: top.box, style: { backgrounds, issues }, children: [top] };
      } else {
        this.nodes--;
      }
    }
    return {
      v: 2,
      viewport: { w: r2(opts.viewport.w), h: r2(opts.viewport.h) },
      page: { w: page.w, h: page.h, measuredH: page.measuredH, bg: webPageBgOf(this.doc, canvas) },
      root: top,
      images: this.images.urls.slice(),
      svgs: this.svgs,
      counts: this.counts,
      faces: this.helper ? this.helper.faces.map((f) => ({ css: f.css, base: f.base })) : [],
    };
  }

  // ── Presupuestos ──

  private take(n: number): boolean {
    if (this.nodes + n > this.maxNodes) {
      this.counts.cut.nodes = true;
      return false;
    }
    this.nodes += n;
    return true;
  }

  /** Como `clipText` de v1: tope por texto y total, con «…». */
  private clipText(t: string): string {
    if (t.length > WEB_LIMITS.maxText) {
      t = t.slice(0, WEB_LIMITS.maxText - 1) + "…";
      this.counts.cut.text = true;
    }
    if (t.length > this.textLeft) {
      t = this.textLeft > 1 ? t.slice(0, this.textLeft - 1) + "…" : "";
      this.counts.cut.text = true;
    }
    this.textLeft -= t.length;
    return t;
  }

  /** La lista de imágenes con el presupuesto de `data:` (una URL ya admitida no vuelve a cobrar). */
  private budgetedImages(inner: WebImageList): WebImageList {
    const known = new Set<string>();
    return {
      urls: inner.urls,
      add: (url: string): number => {
        if (typeof url !== "string") return -1;
        if (!known.has(url) && /^data:/i.test(url)) {
          const cost = JSON.stringify(url).length;
          if (cost > this.assetLeft) return -1;
          const idx = inner.add(url);
          if (idx >= 0 && !known.has(url)) {
            known.add(url);
            this.assetLeft -= cost;
          }
          return idx;
        }
        const idx = inner.add(url);
        if (idx >= 0) known.add(url);
        return idx;
      },
    };
  }

  // ── Clasificación ──

  private style(n: ComposedNode): { style: WebStyle; painted: boolean } {
    if (n.concealed) return { style: { issues: [n.concealed] }, painted: true };
    if (n.layout < 0) return { style: n.clips ? { clipsContent: true } : {}, painted: false };
    const s = webStyleOf(this.doc, n.layout, { images: this.images, box: n.box });
    if (s.gradient) this.counts.gradients++;
    if (n.clips) s.style.clipsContent = true;
    if (n.insetClip) s.style.insetClip = n.insetClip;
    if (n.clipLoss) (s.style.issues ??= []).push("clip");
    if (n.filterLoss && !s.style.issues?.includes("filter")) (s.style.issues ??= []).push("filter");
    if (n.expanded) delete s.style.clipsContent;
    if (n.transformed) s.style.transformed = true;
    if (n === this.tree.root && s.style.backdropBlur) (s.style.issues ??= []).push("backdrop");
    return { style: s.style, painted: s.painted || !!n.insetClip || !!n.clipLoss || !!n.filterLoss };
  }

  /** ¿Pinta algo propio? Sin cobrar imágenes ni contadores (solo para clasificar). */
  private paints(n: ComposedNode): boolean {
    let p = this.painted.get(n);
    if (p === undefined) {
      p = !!(n.concealed || n.insetClip || n.clipLoss || n.filterLoss) || n.layout >= 0 && webStyleOf(this.doc, n.layout, { box: n.box }).painted;
      this.painted.set(n, p);
    }
    return p;
  }

  private display(n: ComposedNode): string {
    return n.layout >= 0 ? snapshotStyle(this.doc.layout, n.layout, "display") : "";
  }

  /** Hijo que va dentro de un bloque de texto de su padre (v1 `inlineOnly`, más pseudo en línea sin pintura). */
  private inlineChild(k: ComposedNode): boolean {
    if (k.kind === "text") return !k.abs && !isTextExcluded(this.doc, k.node);
    if (k.kind === "backdrop" || k.leaf || k.abs || k.layer || k.group) return false;
    if (this.display(k) !== "inline") return false;
    if (this.paints(k) || k.kind === "pseudo" && !!webGeneratedImage(this.doc, k.layout)) return false;
    return k.kind === "pseudo" || this.inlineOnly(k);
  }

  private inlineOnly(n: ComposedNode): boolean {
    let v = this.inline.get(n);
    if (v === undefined) {
      v = n.children.every((k) => this.inlineChild(k));
      this.inline.set(n, v);
    }
    return v;
  }

  /** Hijos del árbol compuesto para `textLeavesOf`, con los `<br>` del DOM en su sitio (el árbol no los conserva). */
  private readonly composedChildren = (i: number): readonly number[] => {
    const c = this.byNode.get(i);
    if (!c) return [];
    const kids: number[] = [];
    for (const k of c.children) if (k.kind !== "backdrop") kids.push(k.node);
    const dom = domChildrenOf(this.doc, i);
    if (!dom.some((d) => isBr(this.doc, d))) return kids;
    const domSet = new Set(dom);
    // Forma con fragmento (hijos que no son del DOM del anfitrión): orden compuesto, sin `<br>`.
    if (!kids.every((k) => domSet.has(k))) return kids;
    const set = new Set(kids);
    return dom.filter((d) => set.has(d) || isBr(this.doc, d));
  };

  // ── Nodos ──

  private rootNode(root: ComposedNode, page: boolean): WebNode | null {
    // Un título sin pintura conserva la caja elegida aunque su texto solo ocupe parte del ancho.
    if (!page && (root.kind !== "element" || root.leaf || root.group)) return this.node(root);
    if (root.kind !== "element" || root.leaf) return this.node(root);
    if (!this.take(1)) return null;
    const { style } = root.hidden ? { style: root.insetClip ? { insetClip: root.insetClip } : {} } : this.style(root);
    const children = concealed(style) ? [] : this.childrenOf(root);
    const node: WebNode = { k: "box", tag: root.tag, box: root.box, style, children };
    const flex = root.hidden ? undefined : this.flex(root);
    if (flex) node.flex = flex;
    if (root.rot) node.rot = root.rot;
    if (root.flipX) node.flipX = true;
    return this.flowHint(root, node);
  }

  /** Hijos de una caja: texto en línea como un solo bloque o cada hijo por su cuenta. */
  private childrenOf(n: ComposedNode): WebNode[] {
    if (!n.hidden && n.children.length > 0 && this.inlineOnly(n)) {
      const text = this.textNode(n, "span");
      if (text) return [text];
    }
    return this.eachChild(n);
  }

  private eachChild(n: ComposedNode): WebNode[] {
    const out: WebNode[] = [];
    for (const k of n.children) {
      const child = this.node(k);
      if (child) out.push(child);
    }
    return out;
  }

  private flex(n: ComposedNode) {
    return n.layout >= 0 && !n.expanded ? webFlexOf(this.doc, n.layout) : undefined;
  }

  private mark<T extends WebNode>(n: ComposedNode, node: T): T {
    if (n.abs) node.abs = true;
    if (n.rot) node.rot = n.rot;
    if (n.flipX) node.flipX = true;
    if (n.transformed) this.counts.transformed++;
    return this.flowHint(n, node);
  }

  private flowHint<T extends WebNode>(n: ComposedNode, node: T): T {
    if (n.layout >= 0) {
      const grow = Number(snapshotStyle(this.doc.layout, n.layout, "flex-grow"));
      const basis = snapshotStyle(this.doc.layout, n.layout, "flex-basis");
      if (grow > 0 || basis.endsWith("%") && parseFloat(basis) !== 0) {
        const shrink = snapshotStyle(this.doc.layout, n.layout, "flex-shrink");
        const relativeLimits = (["min-width", "max-width", "min-height", "max-height"] as const).some((prop) => /%|calc\(/.test(snapshotStyle(this.doc.layout, n.layout, prop)));
        node.flowSize = grow === 1 && shrink === "1" && !relativeLimits && /^(?:0px|0%)$/.test(basis) ? "fill" : "fixed";
      }
      const limits = node.k === "text" ? undefined : webSizeLimitsOf(this.doc, n.layout);
      if (limits) node.sizeLimits = limits;
    }
    return node;
  }

  private node(n: ComposedNode): WebNode | null {
    if (n.kind === "backdrop") return this.backdrop(n);
    if (n.kind === "text") {
      const text = isTextExcluded(this.doc, n.node) ? null : this.textNode(n, "span");
      // Texto de un intermedio descartado por el recorte: fuera del flujo de su nuevo padre.
      if (text && n.abs) text.abs = true;
      return text;
    }
    if (n.leaf) return this.leaf(n);
    if (n.group) return this.group(n);
    if (n.hidden) {
      if (!this.take(1)) return null;
      const children = this.childrenOf(n);
      if (children.length === 0) {
        this.nodes--;
        return null;
      }
      return this.mark(n, { k: "box", tag: n.tag, box: n.box, style: n.insetClip ? { insetClip: n.insetClip } : {}, children });
    }
    // Pseudo-elemento: su propio texto (en los layouts del mismo nodo) o una caja con pintura.
    const textOnly = n.kind === "pseudo" ? n.children.length === 0 : n.children.length > 0 && this.inlineOnly(n);
    if (!this.take(1)) return null;
    const { style, painted } = this.style(n);
    if (concealed(style)) return this.mark(n, { k: "box", tag: n.tag, box: n.box, style, children: [] });
    if (n.kind === "pseudo") {
      const generated = webGeneratedImage(this.doc, n.layout);
      if (generated) return this.mark(n, { k: "image", tag: n.tag, box: n.box, style, image: this.images.add(generated), fit: webFitOf(this.doc, n.layout), alt: "" });
    }
    if (textOnly) {
      const text = this.textNode(n, n.tag);
      if (text) {
        if (!painted && !CONTAINER_SEMANTICS.has(n.tag) && !webSizeLimitsOf(this.doc, n.layout)) {
          this.nodes--;
          // `placeText` decide si el giro del tramo se puede reconstruir.
          if (n.abs) text.abs = true;
          return this.flowHint(n, text);
        }
        // La caja pintada representa al elemento; su texto interior es una capa sin otro landmark.
        text.tag = "span";
        return this.mark(n, { k: "box", tag: n.tag, box: n.box, style, children: [text] });
      }
    }
    // Sin texto visible: un pseudo no tiene más; un elemento en línea, sus hijos uno a uno (spans con pintura).
    const children = textOnly ? (n.kind === "pseudo" ? [] : this.eachChild(n)) : this.childrenOf(n);
    if ((n.box.w <= 0 || n.box.h <= 0) && children.length === 0) {
      this.nodes--;
      return null;
    }
    if (!painted && children.length === 0 && !style.clipsContent) {
      const content = n.kind === "pseudo" ? snapshotStyle(this.doc.layout, n.layout, "content") : "";
      if (content.includes("counter(") || content.includes("counters(") || n.tag === "marker" && content === "normal") {
        (style.issues ??= []).push("pseudo");
      } else {
        this.nodes--;
        return null;
      }
    }
    const box: WebNode = { k: "box", tag: n.tag, box: n.box, style, children };
    const flex = this.flex(n);
    if (flex) box.flex = flex;
    return this.mark(n, box);
  }

  /** Envoltorio de grupo (`snapshotTree`): solo opacidad y desenfoque, sin pintura propia ni auto layout. */
  private group(n: ComposedNode): WebNode | null {
    if (!this.take(1)) return null;
    const children = this.eachChild(n);
    if (children.length === 0) {
      this.nodes--;
      return null;
    }
    const s = n.layout >= 0 ? webStyleOf(this.doc, n.layout, { box: n.box }).style : {};
    const style: WebStyle = {};
    if (s.opacity !== undefined) style.opacity = s.opacity;
    if (s.blur !== undefined) style.blur = s.blur;
    if (s.issues?.includes("filter")) style.issues = ["filter"];
    return this.mark(n, { k: "box", tag: n.tag, box: n.box, style, children });
  }

  private backdrop(n: ComposedNode): WebNode | null {
    const color = this.helper?.backdrop.get(this.doc.nodes.backendId[n.node]!);
    if (!color || !this.take(1)) return null;
    return { k: "box", tag: "backdrop", box: n.box, style: { bg: color }, children: [], abs: true };
  }

  private leaf(n: ComposedNode): WebNode | null {
    const doc = this.doc;
    if (n.leaf === "image") {
      if (!this.take(1)) return null;
      if (!doc.nodes.currentSourceURL.get(n.node)) this.counts.lazy++;
      const { style } = this.style(n);
      if (concealed(style)) return this.mark(n, { k: "box", tag: n.tag, box: n.box, style, children: [] });
      const image = webImageOf(doc, n.node, this.images);
      const rawPosition = snapshotStyle(doc.layout, n.layout, "object-position");
      const position = cssPosition(rawPosition);
      const rawFit = snapshotStyle(doc.layout, n.layout, "object-fit");
      if ((rawPosition && !position) || rawFit === "none" || rawFit === "scale-down") (style.issues ??= []).push("image");
      const alt = webImageAlt(doc.nodes.attrs[n.node]?.alt);
      return this.mark(n, { k: "image", tag: n.tag, box: n.box, style, image, fit: webFitOf(doc, n.layout), ...(position ? { position } : {}), ...(alt === undefined ? {} : { alt }) });
    }
    if (n.leaf === "placeholder") {
      if (!this.take(1)) return null;
      this.counts.placeholders++;
      return this.mark(n, { k: "placeholder", tag: PLACEHOLDER_TAG[n.tag] ?? "iframe", box: n.box });
    }
    if (n.leaf === "svg") return this.svg(n);
    // Desplegable: la etiqueta que el ayudante leyó de este select por identidad; sin ella, máscara (C2).
    const label = this.helper?.select.get(doc.nodes.backendId[n.node]!);
    const f = webFieldOf(doc, n.node, label ? { selectLabel: label } : {});
    if (!f || !this.take(1)) return null;
    let text: string;
    if (f.secret) {
      // La máscara o el placeholder nunca se recortan a medias: un «…» haría que el validador lo volviera a tapar.
      text = f.text.length <= this.textLeft ? f.text : "";
      this.textLeft -= text.length;
    } else text = this.clipText(f.text);
    const field: WebNode = { k: "field", tag: f.tag, box: n.box, style: this.style(n).style, text, font: webFontOf(doc, n.layout), placeholder: f.placeholder };
    const look = webFieldLookOf(doc, n.layout);
    if (f.control) {
      // Con `appearance: none` la casilla la pinta la página (fondo, borde, radio): queda como un campo sin texto.
      if (look.native) {
        field.control = f.control;
        if (f.checked) field.checked = true;
        if (look.accent) field.accent = look.accent;
      }
    } else if (f.tag !== "button") {
      field.pad = look.pad;
      if (f.tag === "select" && look.native) field.arrow = true;
    }
    if (f.secret) field.secret = true;
    return this.mark(n, field);
  }

  private svg(n: ComposedNode): WebNode | null {
    if (!this.take(1)) return null;
    const got = this.helper?.svg.get(this.doc.nodes.backendId[n.node]!);
    const cost = got ? JSON.stringify(got.xml).length : 0;
    if (!got || this.svgs.length >= WEB_LIMITS.maxSvgs || cost > this.assetLeft) {
      this.counts.partialSvgs = (this.counts.partialSvgs ?? 0) + 1;
      return this.mark(n, { k: "box", tag: "svg", box: n.box, style: { issues: ["svg"] }, children: [] });
    }
    this.assetLeft -= cost;
    this.svgs.push(got.xml);
    if (got.partial) this.counts.partialSvgs = (this.counts.partialSvgs ?? 0) + 1;
    let box = n.box;
    // Con giro, el tamaño CSS del ayudante es más fiable que el despejado del AABB (un SVG no trae `offsetRects`).
    if (n === this.tree.root && n.tag !== "svg" && got.origin && got.size) {
      // En geometría SVG el snapshot puede incluir tinta del trazo que excede la caja elegida por el inspector.
      box = { ...got.origin, ...got.size };
    } else if (n.rot && got.size) {
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      box = { x: r2(cx - got.size.w / 2), y: r2(cy - got.size.h / 2), w: r2(got.size.w), h: r2(got.size.h) };
    }
    return this.mark(n, { k: "svg", box, svg: this.svgs.length - 1, ...(got.partial ? { partialSvg: true } : {}) });
  }

  // ── Texto ──

  /** Bloque de texto de `n` (sus hojas en el árbol compuesto) como nodo `text`; `null` si no hay nada visible. */
  private textNode(n: ComposedNode, tag: string): Extract<WebNode, { k: "text" }> | null {
    const doc = this.doc;
    const leaves = textLeavesOf(doc, n.node, this.composedChildren);
    if (leaves.length === 0) return null;
    const font = n.layout >= 0 ? webFontOf(doc, n.layout) : undefined;
    const block = textBlockOf(doc, leaves, { font, maxRuns: WEB_LIMITS.maxRuns, maxText: WEB_LIMITS.maxText });
    if (!block) return null;
    const placed = placeText(block, n);
    let runs = placed.runs;
    let mixed = block.mixed;
    if (runs && !this.take(1 + runs.length)) {
      // Sin sitio para los tramos: un solo estilo, como v1.
      runs = undefined;
      mixed = true;
    }
    if (!runs && !this.take(1)) return null;
    if (mixed) this.counts.mixed++;
    if (placed.transformed) this.counts.transformed++;
    let node: Extract<WebNode, { k: "text" }>;
    if (runs) {
      for (const r of runs) r.text = this.clipText(r.text);
      node = { k: "text", tag, box: placed.box, text: webRunsText(runs, block.text), font: block.font, mixed: false, runs };
    } else {
      // Sin giro: el redondeo del medio interlineado de Jav no puede dejar la letra 1 px por debajo de la página.
      const up = placed.rot || placed.flipX ? 0 : lineTopShift(placed.box.h, block.font.lineHeight);
      const box = up > 0 ? { ...placed.box, y: Math.round((placed.box.y - up) * 100) / 100 } : placed.box;
      node = { k: "text", tag, box, text: this.clipText(block.text), font: block.font, mixed };
    }
    if (placed.rot) node.rot = placed.rot;
    if (placed.flipX) node.flipX = true;
    return node;
  }
}

// ─── Corte tras el aplanado ───────────────────────────────────────────────────────────────────────────────────

type BoxNode = Extract<WebNode, { k: "box" }>;
type TextNode = Extract<WebNode, { k: "text" }>;

/** Lo que cobra un nodo del tope (como `take` del decodificador: un texto con tramos, 1 + tramos). */
const weightOf = (n: WebNode): number => (n.k === "text" && n.runs ? 1 + n.runs.length : 1);

/**
 * `maxDepth` y `maxNodes` sobre el árbol ya aplanado, en preorden (como `parseWebTree`: la raíz es el nivel 1). Un
 * subárbol más hondo que `maxDepth` se descarta (`cut.depth`); al llegar a `maxNodes` se para (`cut.nodes`), salvo un
 * texto con tramos que aún cabe con un solo estilo. Si no hay nada que cortar, no copia el árbol. En los dos casos
 * compacta `images` y `svgs` (el decodificador registra URL de cajas que luego descarta). Pila explícita.
 */
function cutDecoded(out: DecodedTree, limits: WebTreeLimits): void {
  // Medida primero: lo normal es que quepa y no haga falta copiar nada.
  let total = 0, deep = false;
  const probe: [WebNode, number][] = [[out.root, 1]];
  while (probe.length > 0) {
    const [n, depth] = probe.pop()!;
    total += weightOf(n);
    if (depth > limits.maxDepth) deep = true;
    if (n.k === "box") for (const k of n.children) probe.push([k, depth + 1]);
  }
  if (total <= limits.maxNodes && !deep) return compactAssets(out);

  const root = out.root.k === "box" ? { ...out.root, children: [] as WebNode[] } : out.root;
  let nodes = weightOf(root);
  const stack: { src: readonly WebNode[]; i: number; into: WebNode[]; depth: number }[] = [];
  if (out.root.k === "box" && root.k === "box") stack.push({ src: out.root.children, i: 0, into: root.children, depth: 2 });
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.i >= frame.src.length) {
      stack.pop();
      continue;
    }
    let child = frame.src[frame.i++]!;
    if (frame.depth > limits.maxDepth) {
      out.counts.cut.depth = true;
      continue;
    }
    let w = weightOf(child);
    if (nodes + w > limits.maxNodes && child.k === "text" && child.runs && nodes + 1 <= limits.maxNodes) {
      // Sin sitio para los tramos: un solo estilo, como el decodificador.
      const { runs: _runs, ...single } = child;
      child = { ...(single as TextNode), mixed: true };
      out.counts.mixed++;
      w = 1;
    }
    if (nodes + w > limits.maxNodes) {
      out.counts.cut.nodes = true;
      break;
    }
    nodes += w;
    if (child.k === "box") {
      const copy: BoxNode = { ...child, children: [] };
      frame.into.push(copy);
      if (child.children.length > 0) stack.push({ src: child.children, i: 0, into: copy.children, depth: frame.depth + 1 });
    } else frame.into.push(child);
  }
  out.root = root;
  compactAssets(out);
}

/** Tras aplanar (y cortar): `images` y `svgs` solo con lo que el árbol sigue usando (índices renumerados en orden). */
function compactAssets(out: DecodedTree): void {
  const images = new Map<number, number>(), svgs = new Map<number, number>();
  const keepImage = (i: number): number => {
    if (i < 0 || i >= out.images.length) return i;
    let j = images.get(i);
    if (j === undefined) images.set(i, (j = images.size));
    return j;
  };
  const restyle = (style: WebStyle): WebStyle => {
    if (style.bgImage !== undefined) style = { ...style, bgImage: keepImage(style.bgImage) };
    if (style.backgrounds) style = { ...style, backgrounds: style.backgrounds.map((p) => p.type === "image" ? { ...p, image: keepImage(p.image) } : p) };
    return style;
  };
  const stack: WebNode[] = [out.root];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.k === "box") {
      n.style = restyle(n.style);
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
    } else if (n.k === "image") {
      n.style = restyle(n.style);
      n.image = keepImage(n.image);
    } else if (n.k === "field") n.style = restyle(n.style);
    else if (n.k === "svg") {
      let j = svgs.get(n.svg);
      if (j === undefined) svgs.set(n.svg, (j = svgs.size));
      n.svg = j;
    }
  }
  out.images = [...images.keys()].map((i) => out.images[i]!);
  out.svgs = [...svgs.keys()].map((i) => out.svgs[i]!);
}
