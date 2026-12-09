import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { inferWebLayout } from "../../../../src/core/web/webLayout.ts";
import { type ComposedNode, type ComposedTree, composeTree } from "../../../../src/core/web/snapshot/snapshotTree.ts";
import {
  SNAPSHOT_NODE_TYPE,
  SNAPSHOT_STYLES,
  type SnapshotAttrs,
  SnapshotError,
  type SnapshotRect,
  type SnapshotShadowType,
  type SnapshotStyle,
  type SnapshotView,
} from "../../../../src/core/web/snapshot/snapshotTypes.ts";

// Árbol compuesto del extractor v2 (spec 066 · F1-T3) con vistas sintéticas y, al final, con snapshots grabados.

type R = [number, number, number, number];
interface Spec {
  /** Nombre del elemento (`div`, `slot`…); `#text` para texto; `#fragment` para una raíz de sombra. */
  tag: string;
  text?: string;
  attrs?: Record<string, string>;
  style?: Partial<Record<SnapshotStyle, string>>;
  /** Caja del layout; sin ella no hay layout (salvo texto, que usa la de su padre si falta). */
  b?: R;
  offset?: R;
  client?: R;
  paint?: number;
  pseudo?: string;
  shadow?: SnapshotShadowType;
  /** Textos de layouts extra del mismo nodo (contenido de un pseudo). */
  extraText?: string[];
  id?: number;
  kids?: Spec[];
}

const DEFAULTS: Partial<Record<SnapshotStyle, string>> = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  position: "static",
  "z-index": "auto",
  "overflow-x": "visible",
  "overflow-y": "visible",
  transform: "none",
  filter: "none",
  "backdrop-filter": "none",
};

const rect = (r: R | undefined): SnapshotRect | null => (r ? { x: r[0], y: r[1], w: r[2], h: r[3] } : null);

/** Construye un `SnapshotView` como lo dejaría `readSnapshot`: documento → html → body → `body.kids`. */
function view(body: Spec[], opts: { scroll?: { x: number; y: number }; content?: { w: number; h: number }; bodyBox?: R; bodyStyle?: Spec["style"] } = {}): SnapshotView {
  const parent: number[] = [], type: number[] = [], name: string[] = [], value: string[] = [], backend: number[] = [], attrs: SnapshotAttrs[] = [];
  const shadowRootType = new Map<number, SnapshotShadowType>();
  const pseudoType = new Map<number, string>();
  const lNode: number[] = [], lStyles: string[][] = [], lBounds: SnapshotRect[] = [], lText: string[] = [], lPaint: number[] = [];
  const lOffset: (SnapshotRect | null)[] = [], lClient: (SnapshotRect | null)[] = [];
  let nextId = 1000;
  const row = (s: Spec["style"]) => SNAPSHOT_STYLES.map((p) => s?.[p] ?? DEFAULTS[p] ?? "");

  function add(spec: Spec, p: number, inherited: string[] | null, parentBox: R | undefined): void {
    const i = parent.length;
    parent.push(p);
    const isText = spec.tag === "#text";
    const isFrag = spec.tag === "#fragment";
    type.push(isText ? SNAPSHOT_NODE_TYPE.text : isFrag ? SNAPSHOT_NODE_TYPE.fragment : SNAPSHOT_NODE_TYPE.element);
    name.push(spec.pseudo ? `::${spec.pseudo}` : isText ? "#text" : isFrag ? "#document-fragment" : spec.tag.toUpperCase());
    value.push(spec.text ?? "");
    backend.push(spec.id ?? nextId++);
    attrs.push(Object.assign(Object.create(null) as Record<string, string>, spec.attrs ?? {}));
    if (spec.shadow) shadowRootType.set(i, spec.shadow);
    if (spec.pseudo) pseudoType.set(i, spec.pseudo);
    let styles: string[] | null = null;
    const box = spec.b ?? (isText ? parentBox : undefined);
    if (box && !isFrag) {
      styles = isText ? (inherited ?? row(undefined)) : row(spec.style);
      lNode.push(i);
      lStyles.push(styles);
      lBounds.push(rect(box) as SnapshotRect);
      lText.push(isText ? (spec.text ?? "") : "");
      lPaint.push(spec.paint ?? 1);
      lOffset.push(rect(spec.offset ?? (isText ? undefined : box)));
      lClient.push(rect(spec.client));
      for (const t of spec.extraText ?? []) {
        lNode.push(i);
        lStyles.push(styles);
        lBounds.push(rect(box) as SnapshotRect);
        lText.push(t);
        lPaint.push(spec.paint ?? 1);
        lOffset.push(null);
        lClient.push(null);
      }
    }
    for (const k of spec.kids ?? []) add(k, i, styles ?? inherited, box ?? parentBox);
  }

  parent.push(-1);
  type.push(SNAPSHOT_NODE_TYPE.document);
  name.push("#document");
  value.push("");
  backend.push(1);
  attrs.push(Object.create(null) as SnapshotAttrs);
  const content = opts.content ?? { w: 1000, h: 800 };
  add({ tag: "html", b: [0, 0, content.w, content.h], kids: [{ tag: "body", b: opts.bodyBox ?? [0, 0, content.w, content.h], style: opts.bodyStyle, id: 3, kids: body }] }, 0, null, undefined);

  const count = parent.length;
  const firstOfNode = new Int32Array(count).fill(-1);
  for (let l = lNode.length - 1; l >= 0; l--) firstOfNode[lNode[l]] = l;
  return {
    documents: [
      {
        url: "",
        baseUrl: "",
        frameId: "",
        scroll: opts.scroll ?? { x: 0, y: 0 },
        content,
        nodes: {
          count,
          parent: Int32Array.from(parent),
          type: Uint8Array.from(type),
          name,
          value,
          backendId: Int32Array.from(backend),
          attrs,
          shadowRootType,
          textValue: new Map(),
          inputValue: new Map(),
          inputChecked: new Set(),
          optionSelected: new Set(),
          contentDocument: new Map(),
          pseudoType,
          pseudoIdentifier: new Map(),
          clickable: new Set(),
          currentSourceURL: new Map(),
          originURL: new Map(),
        },
        layout: {
          count: lNode.length,
          node: Int32Array.from(lNode),
          firstOfNode,
          styles: lStyles,
          bounds: lBounds,
          text: lText,
          stackingContexts: new Set(),
          paintOrder: Int32Array.from(lPaint),
          offsetRects: lOffset,
          scrollRects: null,
          clientRects: lClient,
        },
        textBoxes: { count: 0, layout: new Int32Array(0), bounds: [], start: new Int32Array(0), length: new Int32Array(0), byLayout: new Map() },
      },
    ],
    stats: { strings: 0, nodes: count, layouts: lNode.length, textBoxes: 0, dropped: 0 },
  };
}

const VP = { viewport: { w: 1000, h: 800 } };

/** Esquema legible: `tag` (con `[texto]` en textos y pseudo) y sus hijos. */
function shape(t: ComposedTree, n: ComposedNode | null = t.root): unknown {
  if (!n) return null;
  const nodes = t.doc.nodes;
  let label = n.tag;
  if (n.kind === "text") label = `#${nodes.value[n.node]}`;
  if (n.kind === "pseudo") label = `::${n.tag}`;
  if (n.kind === "element" && nodes.attrs[n.node].id) label += `#${nodes.attrs[n.node].id}`;
  return n.children.length ? [label, ...n.children.map((c) => shape(t, c))] : label;
}

/** Copia sin `dx`/`dy`: el desplazamiento aplicado sí depende del scroll (lo usa quien lee `textBoxes`). */
function withoutShift(n: ComposedNode | null | undefined): unknown {
  if (!n) return n;
  const { dx: _dx, dy: _dy, children, ...rest } = n;
  return { ...rest, children: children.map(withoutShift) };
}

const T = (text: string, b: R = [0, 0, 50, 10]): Spec => ({ tag: "#text", text, b });

test("raíz: body con la caja de la página, alto medido y corte", () => {
  const t = composeTree(view([{ tag: "p", b: [0, 0, 100, 20], kids: [T("hola")] }], { content: { w: 1000, h: 20_000 } }), VP);
  assert.equal(t.selector, "none");
  assert.deepEqual(t.root?.box, { x: 0, y: 0, w: 1000, h: 16_000 });
  assert.deepEqual(t.page, { w: 1000, h: 16_000, measuredH: 20_000 });
  assert.equal(t.counts.cut.height, true);
  assert.deepEqual(shape(t), ["body", ["p", "#hola"]]);
});

test("Shadow DOM en forma plana (Chrome 158): open y closed entran, user-agent no", () => {
  const t = composeTree(
    view([
      { tag: "x-card", b: [0, 0, 200, 50], kids: [
        { tag: "div", b: [0, 0, 200, 50], shadow: "open", kids: [
          { tag: "slot", shadow: "open", attrs: { name: "t" }, kids: [{ tag: "span", attrs: { slot: "t", id: "ligero" }, b: [0, 0, 50, 10], kids: [T("Norte")] }] },
          { tag: "span", shadow: "open", b: [60, 0, 50, 10], kids: [{ tag: "#text", text: "Activa", shadow: "open", b: [60, 0, 50, 10] }] },
        ] },
      ] },
      { tag: "x-cerrada", b: [0, 60, 200, 20], kids: [{ tag: "em", shadow: "closed", b: [0, 60, 40, 20], kids: [{ tag: "#text", text: "cerrada", shadow: "closed" }] }] },
      // `<details>` abierto: el slot y el div internos son del agente de usuario; su contenido ligero sí se ve.
      { tag: "details", b: [0, 100, 200, 60], kids: [
        { tag: "slot", shadow: "user-agent", kids: [{ tag: "summary", b: [0, 100, 200, 20], kids: [T("Resumen")] }] },
        { tag: "div", shadow: "user-agent", b: [0, 120, 200, 40], kids: [
          { tag: "#text", text: "interno", shadow: "user-agent", b: [0, 120, 50, 10] },
          { tag: "slot", shadow: "user-agent", kids: [{ tag: "p", b: [0, 120, 200, 40], kids: [T("Detalle")] }] },
        ] },
      ] },
      // Internos de un campo: nunca se desciende en la hoja.
      { tag: "input", b: [0, 170, 100, 30], kids: [{ tag: "div", shadow: "user-agent", b: [0, 170, 100, 30], kids: [{ tag: "#text", text: "valor", shadow: "user-agent" }] }] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), [
    "body",
    ["x-card", ["div", ["span#ligero", "#Norte"], ["span", "#Activa"]]],
    ["x-cerrada", ["em", "#cerrada"]],
    ["details", ["summary", "#Resumen"], ["p", "#Detalle"]],
    "input",
  ]);
  const input = (t.root?.children[3]) as ComposedNode;
  assert.equal(input.leaf, "field");
});

test("Shadow DOM con fragmento: slots por nombre, por defecto, reserva y sin asignar", () => {
  const card = (shadow: SnapshotShadowType): Spec => ({ tag: "x-card", b: [0, 0, 300, 100], kids: [
    { tag: "#fragment", shadow, kids: [
      { tag: "header", b: [0, 0, 300, 20], kids: [{ tag: "slot", attrs: { name: "titulo" } }] },
      { tag: "main", b: [0, 20, 300, 40], kids: [{ tag: "slot" }] },
      { tag: "footer", b: [0, 60, 300, 40], kids: [{ tag: "slot", attrs: { name: "pie" }, kids: [{ tag: "i", b: [0, 60, 50, 10], kids: [T("reserva")] }] }] },
    ] },
    { tag: "span", attrs: { slot: "titulo", id: "t" }, b: [0, 0, 80, 20], kids: [T("Título")] },
    { tag: "p", attrs: { id: "cuerpo" }, b: [0, 20, 300, 20], kids: [T("Cuerpo")] },
    T("suelto", [0, 40, 40, 10]),
    { tag: "b", attrs: { slot: "nadie" }, b: [0, 80, 20, 10], kids: [T("perdido")] },
  ] });
  for (const shadow of ["open", "closed"] as const) {
    const t = composeTree(view([card(shadow)]), VP);
    assert.deepEqual(shape(t), ["body", ["x-card", ["header", ["span#t", "#Título"]], ["main", ["p#cuerpo", "#Cuerpo"], "#suelto"], ["footer", ["i", "#reserva"]]]], shadow);
  }
  // Raíz `user-agent`: se ignora y el anfitrión muestra su contenido ligero tal cual.
  const ua = composeTree(view([card("user-agent")]), VP);
  assert.deepEqual(shape(ua), ["body", ["x-card", ["span#t", "#Título"], ["p#cuerpo", "#Cuerpo"], "#suelto", ["b", "#perdido"]]]);
});

test("display: contents, sin layout, visibilidad, opacidad, 0 × 0 y SKIP", () => {
  const t = composeTree(
    view([
      { tag: "div", attrs: { id: "contents" }, kids: [{ tag: "p", b: [0, 0, 10, 10], attrs: { id: "dentro" } }] }, // sin layout = contents
      { tag: "section", b: [0, 0, 10, 10], style: { display: "contents" }, kids: [{ tag: "p", attrs: { id: "dentro2" }, b: [0, 10, 10, 10] }] },
      { tag: "aside", style: { display: "none" }, kids: [{ tag: "p", attrs: { id: "oculto" } }] },
      { tag: "nav", attrs: { id: "invisible" }, b: [0, 20, 100, 10], style: { visibility: "hidden" } },
      { tag: "nav", attrs: { id: "padre-oculto" }, b: [0, 30, 100, 10], style: { visibility: "hidden" }, kids: [{ tag: "a", attrs: { id: "visible" }, b: [0, 30, 10, 10] }] },
      { tag: "nav", attrs: { id: "transparente" }, b: [0, 40, 100, 10], style: { opacity: "0" }, kids: [{ tag: "a", b: [0, 40, 10, 10] }] },
      { tag: "i", attrs: { id: "vacio" }, b: [5, 5, 0, 0] },
      { tag: "i", attrs: { id: "vacio-con-hijo" }, b: [5, 5, 0, 0], kids: [{ tag: "b", attrs: { id: "hijo" }, b: [5, 5, 10, 10] }] },
      { tag: "script", b: [0, 0, 10, 10], kids: [T("alert(1)")] },
      { tag: "style", b: [0, 0, 10, 10] },
      { tag: "template", kids: [{ tag: "p", b: [0, 0, 10, 10] }] },
      { tag: "#text", text: "   ", b: [0, 0, 5, 5] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", "p#dentro", "p#dentro2", ["nav#padre-oculto", "a#visible"], ["i#vacio-con-hijo", "b#hijo"]]);
  assert.equal(t.root?.children[2].hidden, true);
});

test("pseudo-elementos como nodos en su sitio: marcador, antes, hijos, después", () => {
  const t = composeTree(
    view([
      { tag: "li", b: [20, 0, 200, 20], kids: [
        // El snapshot los pone delante de los hijos, y antes de `::marker` si hay `::before`.
        { tag: "x", pseudo: "before", b: [20, 0, 10, 20], extraText: ["★"] },
        { tag: "x", pseudo: "after", b: [150, 0, 30, 20], extraText: [" · VIP"] },
        { tag: "x", pseudo: "marker", b: [0, 0, 15, 20], extraText: ["• "] },
        { tag: "x", pseudo: "first-letter", b: [30, 0, 10, 20] },
        { tag: "x", pseudo: "before", b: [30, 0, 0, 0] }, // vacío y sin texto: fuera
        T("Lucía", [35, 0, 100, 20]),
      ] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", ["li", "::marker", "::before", "#Lucía", "::after"]]);
  assert.equal(t.counts.pseudo, 1);
  const li = t.root?.children[0] as ComposedNode;
  assert.equal(li.children[1].kind, "pseudo");
  assert.equal(li.children[1].tag, "before");
  // Su texto está en el layout siguiente del mismo nodo.
  const l = t.nextLayout[li.children[1].layout];
  assert.equal(t.doc.layout.text[l], "★");
});

test("capa superior: diálogo modal y popover al final de la raíz con su backdrop; objetivos del ayudante", () => {
  const t = composeTree(
    view([
      { tag: "main", b: [0, 0, 1000, 800], paint: 1, kids: [
        { tag: "div", attrs: { id: "pop", popover: "auto" }, b: [700, 50, 200, 80], style: { position: "fixed" }, paint: 12, id: 77 },
        { tag: "p", b: [0, 0, 100, 20], kids: [T("fondo")] },
      ] },
      { tag: "dialog", attrs: { id: "modal", open: "" }, b: [300, 200, 400, 300], style: { position: "fixed" }, paint: 9, id: 55, kids: [{ tag: "h2", b: [320, 220, 200, 30], paint: 9, kids: [T("Título")] }] },
      { tag: "dialog", attrs: { id: "no-modal", open: "" }, b: [0, 600, 100, 50], style: { position: "absolute" }, paint: 3 },
      { tag: "svg", b: [0, 700, 24, 24], id: 91 },
    ]),
    VP,
  );
  // El diálogo no modal es `absolute`: se pinta después del flujo (el svg).
  assert.deepEqual(shape(t), ["body", ["main", ["p", "#fondo"]], "svg", "dialog#no-modal", "backdrop", ["dialog#modal", ["h2", "#Título"]], "backdrop", "div#pop"]);
  const kids = t.root?.children ?? [];
  const backdrop = kids[3];
  assert.equal(backdrop.kind, "backdrop");
  assert.equal(backdrop.node, kids[4].node);
  assert.equal(backdrop.layout, -1);
  assert.deepEqual(backdrop.box, { x: 0, y: 0, w: 1000, h: 800 });
  for (const k of kids.slice(3)) {
    assert.equal(k.abs, true);
    assert.equal(k.layer, "top");
  }
  // Objetivos en orden de documento (el popover está antes que el diálogo). Sin la lista del ayudante, la heurística
  // (`position: fixed`) deja fuera al no modal `absolute`.
  assert.deepEqual(t.targets, { svg: [91], topLayer: [77, 55] });
  assert.deepEqual(t.top, [77, 55]);
});

test("portal fixed: sube a la raíz y su caja no depende del scroll de la página", () => {
  const build = (sy: number) =>
    composeTree(
      view(
        [
          { tag: "header", b: [0, 0, 1000, 60], kids: [T("Cabecera")] },
          { tag: "div", attrs: { id: "toast" }, b: [24, 700 + sy, 280, 40], style: { position: "fixed", "z-index": "50" }, paint: 7, kids: [T("Guardado", [36, 710 + sy, 80, 16])] },
          { tag: "div", attrs: { id: "lienzo" }, b: [0, 100, 500, 500], style: { transform: "matrix(1, 0, 0, 1, 0, 0)" }, paint: 2, kids: [
            // Bajo un `transform`, un fixed es relativo a ese ancestro: se queda en su sitio y en coordenadas de documento.
            { tag: "span", attrs: { id: "atado" }, b: [10, 110, 50, 20], style: { position: "fixed" }, paint: 3 },
          ] },
          { tag: "footer", b: [0, 1500, 1000, 60] },
        ],
        { scroll: { x: 0, y: sy }, content: { w: 1000, h: 1560 } },
      ),
      VP,
    );
  const a = build(0);
  const b = build(500);
  // `lienzo` contiene un posicionado (su fixed atado): se pinta después del flujo, como en CSS.
  assert.deepEqual(shape(a), ["body", ["header", "#Cabecera"], "footer", ["div#lienzo", "span#atado"], ["div#toast", "#Guardado"]]);
  assert.deepEqual(withoutShift(b.root), withoutShift(a.root));
  const atado = b.root?.children[2].children[0] as ComposedNode;
  assert.deepEqual(atado.box, { x: 10, y: 110, w: 50, h: 20 });
  assert.equal(atado.dy, undefined);
  const toast = b.root?.children[3] as ComposedNode;
  assert.deepEqual(toast.box, { x: 24, y: 700, w: 280, h: 40 });
  assert.equal(toast.dy, -500);
  assert.equal(toast.children[0].dy, -500);
  assert.equal(toast.layer, "fixed");
});

test("contenedor con scroll: clip, hijos ya desplazados y los que quedan fuera se descartan", () => {
  const items: Spec[] = [];
  // El contenedor (y 100–300, borde 1) está desplazado 150 px: el primer elemento empieza en −49.
  for (let k = 0; k < 10; k++) items.push({ tag: "li", attrs: { id: `i${k}` }, b: [1, -49 + k * 50, 198, 50] });
  const t = composeTree(view([{ tag: "ul", b: [0, 100, 200, 200], client: [1, 1, 198, 198], style: { "overflow-y": "auto", "overflow-x": "hidden" }, kids: items }]), VP);
  const ul = t.root?.children[0] as ComposedNode;
  assert.equal(ul.clips, true);
  // Caja de relleno 101–299: i0–i2 (hasta y 101) fuera; i3 (101–151)… i6 (251–301) dentro; i7+ fuera.
  assert.deepEqual(ul.children.map((c) => t.doc.nodes.attrs[c.node].id), ["i3", "i4", "i5", "i6"]);
  assert.equal(t.counts.invalid, 6);
  assert.equal(ul.children[0].box.y, 101);
  // `body` con overflow lo pasa al viewport: no recorta.
  const body = composeTree(view([{ tag: "p", b: [0, 900, 10, 10] }], { bodyStyle: { "overflow-y": "hidden" }, bodyBox: [0, 0, 1000, 800] }), VP);
  assert.equal(body.root?.children.length, 1);
  assert.equal(body.root?.clips, undefined);
});

test("recorte: un posicionado que sobresale de un intermedio sin recorte fuera del scroll se conserva", () => {
  const t = composeTree(
    view([
      { tag: "ul", b: [0, 100, 200, 200], client: [0, 0, 200, 200], style: { "overflow-y": "auto" }, paint: 1, kids: [
        // Fila desplazada fuera (y −50…−10) sin recorte: su globo absoluto cae dentro de la caja visible.
        { tag: "li", attrs: { id: "fuera" }, b: [0, 50, 200, 40], kids: [
          T("oculto", [0, 50, 50, 10]),
          { tag: "span", attrs: { id: "globo" }, b: [10, 120, 80, 30], style: { position: "absolute" }, paint: 5, kids: [T("Globo", [10, 120, 40, 16])] },
        ] },
        // Fila fuera que recorta: nada de dentro puede verse.
        { tag: "li", attrs: { id: "recorta" }, b: [0, 0, 200, 40], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, client: [0, 0, 200, 40], kids: [
          { tag: "span", attrs: { id: "atrapado" }, b: [10, 130, 80, 30], style: { position: "absolute" }, paint: 6 },
        ] },
        // Fila fuera sin nada que sobresalga: se poda sin entrar.
        { tag: "li", attrs: { id: "plana" }, b: [0, 320, 200, 40], kids: [{ tag: "b", attrs: { id: "dentro-plana" }, b: [0, 320, 50, 20] }] },
        { tag: "li", attrs: { id: "visible" }, b: [0, 160, 200, 40] },
      ] },
    ]),
    VP,
  );
  const ul = t.root?.children[0] as ComposedNode;
  assert.deepEqual(shape(t), ["body", ["ul", "li#visible", ["span#globo", "#Globo"]]]);
  const globo = ul.children[1] as ComposedNode;
  assert.equal(globo.abs, true, "sin su fila, el globo queda fuera del flujo de la lista");
  assert.deepEqual(globo.box, { x: 10, y: 120, w: 80, h: 30 });
  assert.equal(t.counts.invalid, 4, "fila fuera, su texto, la fila que recorta y la fila plana");
});

test("recorte: un fixed dentro de un intermedio fuera del scroll sigue subiendo a la raíz", () => {
  const t = composeTree(
    view([
      { tag: "div", b: [0, 100, 200, 100], client: [0, 0, 200, 100], style: { "overflow-y": "hidden" }, kids: [
        { tag: "section", b: [0, 400, 200, 50], kids: [{ tag: "div", attrs: { id: "toast" }, b: [500, 700, 100, 40], style: { position: "fixed" }, paint: 9 }] },
      ] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", "div", "div#toast"]);
  assert.equal(t.root?.children[1].layer, "fixed");
});

test("capa superior real (topLayer): un modal absolute sube desde el marco de la raíz y un no modal se recorta", () => {
  const spec = (): Spec[] => [
    { tag: "main", b: [0, 0, 100, 100], client: [0, 0, 100, 100], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, paint: 1, kids: [
      // (a) Diálogo no modal enteramente fuera del recorte de 100 × 100: se poda como cualquier otro.
      { tag: "dialog", attrs: { id: "no-modal", open: "" }, b: [300, 300, 50, 50], style: { position: "absolute" }, paint: 4, id: 44 },
      // (b) Intermedio fuera del recorte y que recorta: no se lleva al modal que tiene dentro.
      { tag: "section", attrs: { id: "fuera" }, b: [500, 500, 40, 40], client: [0, 0, 40, 40], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, kids: [
        T("oculto", [500, 500, 30, 10]),
        { tag: "dialog", attrs: { id: "modal", open: "" }, b: [300, 200, 400, 300], style: { position: "absolute" }, paint: 9, id: 55, kids: [{ tag: "h2", b: [320, 220, 200, 30], paint: 9, kids: [T("Título")] }] },
      ] },
    ] },
  ];
  const heur = composeTree(view(spec()), VP);
  // Sin la lista: ninguno es `fixed`, nada sube y el recorte poda los dos (el modal, con su ancestro).
  assert.deepEqual(heur.top, []);
  assert.deepEqual(shape(heur), ["body", "main"]);
  const t = composeTree(view(spec()), { ...VP, topLayer: new Set([55]) });
  assert.deepEqual(t.top, [55]);
  assert.deepEqual(t.targets.topLayer, [55]);
  assert.deepEqual(shape(t), ["body", "main", "backdrop", ["dialog#modal", ["h2", "#Título"]]]);
  const modal = t.root?.children[2] as ComposedNode;
  assert.equal(modal.layer, "top");
  assert.equal(modal.abs, true);
  assert.deepEqual(modal.box, { x: 300, y: 200, w: 400, h: 300 }, "coordenadas de documento, sin recorte");
  assert.equal(t.root?.children[1].kind, "backdrop");
});

test("capa superior real: un modal absolute dentro de un ancestro girado no hereda su giro; con scroll, sin desplazar", () => {
  const c = Math.cos(Math.PI / 2), s = Math.sin(Math.PI / 2);
  const build = (top: ReadonlySet<number> | undefined) =>
    composeTree(
      view(
        [
          { tag: "article", b: [100, 100, 200, 200], offset: [100, 100, 200, 200], style: { transform: `matrix(${c}, ${s}, ${-s}, ${c}, 0, 0)` }, paint: 2, kids: [
            { tag: "dialog", attrs: { id: "modal", open: "" }, b: [300, 400, 200, 100], offset: [0, 0, 200, 100], style: { position: "absolute" }, paint: 9, id: 55 },
          ] },
        ],
        { scroll: { x: 0, y: 300 }, content: { w: 1000, h: 2000 } },
      ),
      { ...VP, topLayer: top },
    );
  const heur = build(undefined);
  const inPlace = heur.root?.children[0]?.children[0] as ComposedNode;
  assert.ok(Math.abs((inPlace.rot ?? 0) - 90) < 0.1, "la heurística lo deja en su sitio con el giro heredado");
  const t = build(new Set([55]));
  const modal = t.root?.children.at(-1) as ComposedNode;
  assert.equal(t.doc.nodes.attrs[modal.node].id, "modal");
  assert.equal(modal.rot, undefined, "la capa superior no hereda el transform de sus ancestros DOM");
  assert.equal(modal.transformed, undefined);
  assert.deepEqual(modal.box, { x: 300, y: 400, w: 200, h: 100 });
  assert.equal(modal.dy, undefined, "un absolute de la capa superior se queda en coordenadas de documento");
});

test("capa superior real: el tope cuenta solo la capa superior (8 no modales + 1 modal) y una hoja también puede estar en ella", () => {
  const many: Spec[] = [];
  for (let k = 0; k < 8; k++) many.push({ tag: "dialog", attrs: { open: "" }, b: [0, k * 10, 10, 10], style: { position: "absolute" }, paint: 2 + k, id: 900 + k });
  many.push({ tag: "dialog", attrs: { id: "modal", open: "" }, b: [300, 200, 100, 100], style: { position: "absolute" }, paint: 20, id: 55 });
  many.push({ tag: "button", attrs: { id: "pop", popover: "manual" }, b: [10, 500, 80, 30], style: { position: "absolute" }, paint: 21, id: 66 });
  const t = composeTree(view(many), { ...VP, topLayer: new Set([55, 66]) });
  assert.deepEqual(t.targets.topLayer, [55, 66]);
  const tail = (t.root?.children ?? []).slice(-4);
  assert.deepEqual(tail.map((k) => (k.kind === "backdrop" ? "backdrop" : t.doc.nodes.attrs[k.node].id)), ["backdrop", "modal", "backdrop", "pop"]);
  const pop = tail[3]!;
  assert.equal(pop.leaf, "field");
  assert.equal(pop.layer, "top");
  // Los 8 no modales siguen en su sitio, en el flujo.
  assert.equal((t.root?.children ?? []).filter((k) => k.tag === "dialog" && !k.layer).length, 8);
  // Tope: como mucho `maxTopLayerTargets`, en orden de documento.
  const lots: Spec[] = [];
  for (let k = 0; k < 12; k++) lots.push({ tag: "dialog", attrs: { open: "" }, b: [0, k * 10, 10, 10], style: { position: "fixed" }, paint: 2 + k, id: 700 + k });
  assert.deepEqual(composeTree(view(lots), VP).targets.topLayer, [700, 701, 702, 703, 704, 705, 706, 707]);
});

test("capa superior real: un ancestro con opacity 0 no la oculta; en una sombra cerrada manda la heurística", () => {
  const t = composeTree(
    view([
      { tag: "div", attrs: { id: "transparente" }, b: [0, 0, 500, 500], style: { opacity: "0" }, kids: [
        T("no se ve", [0, 0, 60, 10]),
        { tag: "p", b: [0, 20, 100, 20], kids: [T("tampoco", [0, 20, 60, 10])] },
        { tag: "div", b: [0, 50, 100, 100], kids: [{ tag: "dialog", attrs: { id: "modal", open: "" }, b: [100, 100, 200, 100], style: { position: "fixed" }, paint: 9, id: 55, kids: [T("Hola", [110, 110, 40, 16])] }] },
      ] },
      { tag: "x-host", b: [0, 600, 100, 100], kids: [{ tag: "div", shadow: "closed", attrs: { id: "cerrado", popover: "auto" }, b: [10, 610, 50, 50], style: { position: "fixed" }, paint: 12, id: 77 }] },
    ]),
    { ...VP, topLayer: new Set([55]) },
  );
  assert.deepEqual(t.top, [55, 77], "el popover de la sombra cerrada no lo ve el ayudante: heurística");
  assert.deepEqual(shape(t), ["body", "x-host", "backdrop", ["dialog#modal", "#Hola"], "backdrop", "div#cerrado"]);
});

test("rescate con efectos de grupo: el intermedio fuera del recorte con opacity/blur queda como envoltorio group", () => {
  const spec = (style: Spec["style"]): Spec[] => [
    { tag: "ul", b: [0, 100, 200, 200], client: [0, 0, 200, 200], style: { "overflow-y": "auto" }, paint: 1, kids: [
      { tag: "li", attrs: { id: "fuera" }, b: [0, 50, 200, 40], style, kids: [
        T("oculto", [0, 50, 50, 10]),
        { tag: "span", attrs: { id: "globo" }, b: [10, 120, 80, 30], style: { position: "absolute" }, paint: 5, kids: [T("Globo", [10, 120, 40, 16])] },
      ] },
      { tag: "li", attrs: { id: "visible" }, b: [0, 160, 200, 40] },
    ] },
  ];
  const plain = composeTree(view(spec(undefined)), VP);
  assert.deepEqual(shape(plain), ["body", ["ul", "li#visible", ["span#globo", "#Globo"]]], "sin efectos, como siempre");
  for (const style of [{ opacity: "0.5" }, { filter: "blur(4px)" }]) {
    const t = composeTree(view(spec(style)), VP);
    assert.deepEqual(shape(t), ["body", ["ul", "li#visible", ["li#fuera", ["span#globo", "#Globo"]]]]);
    const ul = t.root?.children[0] as ComposedNode;
    const wrap = ul.children[1] as ComposedNode;
    assert.equal(wrap.group, true);
    assert.equal(wrap.abs, true);
    assert.deepEqual(wrap.box, { x: 0, y: 50, w: 200, h: 40 }, "su caja real");
    assert.equal(wrap.children[0].abs, true);
  }
});

test("body en blanco → raíz null (empty en el plan); con fondo o con hijos, raíz; sin documento → contract", () => {
  assert.equal(composeTree(view([]), VP).root, null);
  assert.equal(composeTree(view([{ tag: "i", b: [0, 0, 0, 0] }]), VP).root, null, "un hijo invisible no cuenta");
  const bg = composeTree(view([], { bodyStyle: { "background-color": "rgb(1, 2, 3)" } }), VP);
  assert.ok(bg.root && bg.root.children.length === 0);
  assert.ok(composeTree(view([{ tag: "p", b: [0, 0, 10, 10] }]), VP).root);
  // Una vista hecha a mano sin documento principal (`readSnapshot` nunca la da): error de contrato, no un `doc` falso.
  const noDoc = { documents: [], stats: { strings: 0, nodes: 0, layouts: 0, textBoxes: 0, dropped: 0 } } as SnapshotView;
  assert.throws(() => composeTree(noDoc, VP), (e: unknown) => e instanceof SnapshotError && e.code === "contract");
});

test("orden de pintura: z-index positivo encima del flujo y z-index negativo debajo", () => {
  const t = composeTree(
    view([
      { tag: "div", attrs: { id: "form" }, b: [0, 0, 400, 400], paint: 4, kids: [
        // Envoltorio relativo con un menú absoluto que tapa al campo siguiente: debe pintarse después.
        { tag: "div", attrs: { id: "selector" }, b: [0, 0, 400, 50], style: { position: "relative" }, paint: 10, kids: [
          { tag: "ul", attrs: { id: "menu" }, b: [0, 50, 400, 150], style: { position: "absolute", "z-index": "2" }, paint: 11 },
        ] },
        { tag: "label", attrs: { id: "notas" }, b: [0, 60, 400, 100], paint: 4 },
        { tag: "i", attrs: { id: "fondo" }, b: [0, 0, 400, 400], style: { position: "absolute", "z-index": "-1" }, paint: 5 },
      ] },
      { tag: "div", attrs: { id: "fila" }, b: [0, 500, 400, 40], style: { display: "flex" }, paint: 1, kids: [
        { tag: "span", attrs: { id: "a" }, b: [0, 500, 100, 40], style: { position: "relative", "z-index": "3" }, paint: 20 },
        { tag: "span", attrs: { id: "b" }, b: [100, 500, 100, 40], paint: 1 },
        { tag: "span", attrs: { id: "insignia" }, b: [90, 495, 20, 20], style: { position: "absolute", "z-index": "5" }, paint: 21 },
        { tag: "span", attrs: { id: "c" }, b: [200, 500, 100, 40], paint: 1 },
      ] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", ["div#form", "i#fondo", "label#notas", ["div#selector", "ul#menu"]], ["div#fila", "span#a", "span#b", "span#c", "span#insignia"]]);
  const fila = t.root?.children[1] as ComposedNode;
  assert.equal(fila.children[3].abs, true);
  assert.equal(fila.children[2].abs, undefined);
  assert.deepEqual(fila.children.map((child) => child.box.x), [0, 100, 200, 90]);
  assert.ok(inferWebLayout(fila.box, {
    dir: "row", wrap: false, align: "flex-start", justify: "flex-start", gap: [0, 0], pad: [0, 0, 0, 0],
  }, fila.children.filter(child => !child.abs).map(child => child.box)), "la fila sigue admitiendo auto layout");
});

test("una franja absoluta se pinta entre flujo estático y métricas relativas de un flex", () => {
  const t = composeTree(view([
    { tag: "article", b: [0, 0, 288, 176], style: { display: "flex", position: "relative" }, paint: 2, kids: [
      { tag: "span", attrs: { id: "franja" }, b: [0, 59, 288, 117], style: { position: "absolute" }, paint: 3 },
      { tag: "header", b: [24, 24, 240, 40], paint: 2 },
      { tag: "div", attrs: { id: "metrica" }, b: [24, 98, 240, 54], style: { position: "relative" }, paint: 4 },
    ] },
  ]), VP);
  assert.deepEqual(shape(t), ["body", ["article", "header", "span#franja", "div#metrica"]]);
  assert.equal(t.root?.children[0]?.children[1]?.abs, true);
});

test("geometría en el árbol: giro absoluto en descendientes y texto", () => {
  const c = Math.cos((12 * Math.PI) / 180), s = Math.sin((12 * Math.PI) / 180);
  const W = 220 * c + 122 * s, H = 220 * s + 122 * c;
  const t = composeTree(
    view([
      { tag: "article", b: [363 - W / 2, 236 - H / 2, W, H], offset: [60, 60, 220, 122], style: { transform: `matrix(${c}, ${s}, ${-s}, ${c}, 0, 0)`, position: "absolute" }, paint: 3, kids: [
        { tag: "b", b: [300, 200, 50, 30], offset: [16, 14, 40, 20], kids: [T("Hola", [300, 200, 50, 30])] },
      ] },
      { tag: "article", b: [0, 400, 275, 127], offset: [0, 0, 220, 101], style: { transform: "matrix(1.25, 0, 0, 1.25, 0, 0)" } },
    ]),
    VP,
  );
  // El girado es `absolute`: va después del escalado (en flujo).
  const art = t.root?.children[1] as ComposedNode;
  assert.ok(Math.abs((art.rot ?? 0) - 12) < 0.1);
  assert.ok(Math.abs(art.box.x - 253) < 0.5 && Math.abs(art.box.y - 175) < 0.5);
  assert.equal(art.box.w, 220);
  assert.ok(Math.abs((art.children[0].rot ?? 0) - 12) < 0.1);
  assert.deepEqual([art.children[0].box.w, art.children[0].box.h], [40, 20]);
  assert.ok(Math.abs((art.children[0].children[0].rot ?? 0) - 12) < 0.1);
  const scaled = t.root?.children[0] as ComposedNode;
  assert.equal(scaled.transformed, true);
  assert.equal(scaled.rot, undefined);
  assert.equal(t.counts.transformed, 1);
});

test("cortes: alto de página, maxVisited (sin dejar nodos a medio cerrar) y profundidad", () => {
  const tall = composeTree(view([{ tag: "p", attrs: { id: "arriba" }, b: [0, 0, 10, 10] }, { tag: "p", attrs: { id: "abajo" }, b: [0, 16_000, 10, 10] }], { content: { w: 1000, h: 17_000 } }), VP);
  assert.deepEqual(shape(tall), ["body", "p#arriba"]);
  assert.equal(tall.counts.cut.height, true);

  const many: Spec[] = [];
  for (let k = 0; k < 20; k++) many.push({ tag: "div", b: [0, k * 10, 100, 10], kids: [{ tag: "span", b: [0, k * 10, 10, 10] }] });
  const cut = composeTree(view(many), { ...VP, maxVisited: 11 });
  // body + 5 × (div + span) = 11 visitados.
  assert.equal(cut.counts.visited, 11);
  assert.equal(cut.counts.cut.nodes, true);
  assert.equal(cut.root?.children.length, 5);
  for (const d of cut.root?.children ?? []) assert.equal(d.children.length, 1);

  let deep: Spec = { tag: "b", b: [0, 0, 5, 5] };
  for (let k = 0; k < 60; k++) deep = { tag: "div", b: [0, 0, 10, 10], kids: [deep] };
  const d = composeTree(view([deep]), VP);
  assert.equal(d.counts.cut.depth, true);
  let depth = 0;
  for (let n: ComposedNode | undefined = d.root ?? undefined; n; n = n.children[0]) depth++;
  assert.equal(depth, 48);
});

test("selector por backendNodeId: su subárbol, sus portales y error si falta", () => {
  const v = view([
    { tag: "section", id: 500, attrs: { id: "objetivo" }, b: [100, 100, 300, 200], kids: [
      { tag: "p", b: [110, 110, 100, 20], kids: [T("Dentro")] },
      { tag: "div", attrs: { id: "flota" }, b: [0, 0, 50, 50], style: { position: "fixed" }, paint: 7 },
    ] },
    { tag: "p", attrs: { id: "fuera" }, b: [0, 400, 100, 20] },
  ]);
  const t = composeTree(v, { ...VP, selectorBackendId: 500 });
  assert.equal(t.selector, "ok");
  assert.deepEqual(shape(t), ["section#objetivo", ["p", "#Dentro"], "div#flota"]);
  assert.deepEqual(t.root?.box, { x: 100, y: 100, w: 300, h: 200 });
  const missing = composeTree(v, { ...VP, selectorBackendId: 999 });
  assert.equal(missing.selector, "missing");
  assert.equal(missing.root, null);
});

// ─── Snapshots grabados (Chrome 158, leídos con `readSnapshot`) ──────────────────────────────────────────────

const SNAPSHOTS = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
function recorded(name: string): ComposedTree {
  const raw = JSON.parse(readFileSync(join(SNAPSHOTS, `${name}.json`), "utf8")) as { snapshot: unknown; meta: { viewport: { w: number; h: number } } };
  return composeTree(readSnapshot(raw.snapshot), { viewport: raw.meta.viewport });
}

test("grabado: estado-vivo da el mismo árbol con scroll de 500 px y sin él", () => {
  const scrolled = recorded("estado-vivo");
  const origin = recorded("estado-vivo.origen");
  assert.equal(scrolled.doc.scroll.y, 500);
  assert.equal(origin.doc.scroll.y, 0);
  assert.deepEqual(withoutShift(scrolled.root), withoutShift(origin.root));
  const tail = (scrolled.root?.children ?? []).slice(-5).map((k) => `${k.kind}:${k.tag}:${k.layer}`);
  assert.deepEqual(tail, ["element:div:fixed", "backdrop:backdrop:top", "element:dialog:top", "backdrop:backdrop:top", "element:div:top"]);
});

test("grabado: transform recupera 12° y −30°, escala y sesgo quedan transformed", () => {
  const t = recorded("transform");
  const found: (string | number)[] = [];
  const stack = [t.root as ComposedNode];
  while (stack.length) {
    const n = stack.pop() as ComposedNode;
    if (n.tag === "article") found.push(n.transformed ? "T" : (n.rot ?? 0));
    stack.push(...n.children);
  }
  assert.deepEqual(found.sort(), [-30, 0, 12, "T", "T"].sort());
});

test("rendimiento orientativo: 50 000 nodos sintéticos", () => {
  const rows: Spec[] = [];
  // 10 000 filas × (div + span + texto + b + texto) ≈ 50 000 nodos.
  for (let k = 0; k < 10_000; k++) {
    const y = (k * 20) % 15_000;
    rows.push({ tag: "div", b: [0, y, 800, 20], kids: [{ tag: "span", b: [0, y, 100, 20], kids: [T("Fila", [0, y, 30, 16])] }, { tag: "b", b: [200, y, 60, 20], style: { position: "relative" }, paint: 2, kids: [T("Activa", [200, y, 40, 16])] }] });
  }
  const v = view(rows, { content: { w: 1000, h: 15_000 } });
  assert.ok(v.documents[0].nodes.count >= 50_000);
  const t0 = performance.now();
  const t = composeTree(v, { ...VP, maxVisited: Number.MAX_SAFE_INTEGER });
  const ms = performance.now() - t0;
  console.log(`composeTree: ${v.documents[0].nodes.count} nodos, ${t.counts.nodes} compuestos en ${ms.toFixed(1)} ms`);
  assert.equal(t.counts.visited, 30_001);
  // Tope de v1/D3: 6000 elementos visitados.
  const t1 = performance.now();
  const capped = composeTree(v, VP);
  console.log(`composeTree con maxVisited 6000: ${(performance.now() - t1).toFixed(1)} ms`);
  assert.equal(capped.counts.cut.nodes, true);
});

test("rendimiento orientativo: tabla de 2000 filas en un contenedor con scroll (filas fuera se podan sin entrar)", () => {
  const rows: Spec[] = [];
  for (let k = 0; k < 2000; k++) {
    const y = 100 + k * 30 - 15_000; // 500 filas por encima de la caja visible y el resto por debajo
    const cells: Spec[] = [];
    for (let c = 0; c < 4; c++) cells.push({ tag: "td", b: [c * 200, y, 200, 30], kids: [T(`c${c}`, [c * 200 + 8, y + 7, 40, 16]), { tag: "span", b: [c * 200 + 60, y + 5, 30, 20], style: { position: "relative" }, paint: 3 }] });
    rows.push({ tag: "tr", b: [0, y, 800, 30], kids: cells });
  }
  const v = view([{ tag: "div", b: [0, 100, 800, 600], client: [0, 0, 800, 600], style: { "overflow-y": "auto" }, kids: rows }], { content: { w: 1000, h: 800 } });
  for (let k = 0; k < 10; k++) composeTree(v, { ...VP, maxVisited: Number.MAX_SAFE_INTEGER }); // calentamiento
  const t0 = performance.now();
  let t: ComposedTree | null = null;
  for (let k = 0; k < 20; k++) t = composeTree(v, { ...VP, maxVisited: Number.MAX_SAFE_INTEGER });
  const ms = (performance.now() - t0) / 20;
  console.log(`composeTree tabla 2000 filas con scroll: ${v.documents[0].nodes.count} nodos en ${ms.toFixed(2)} ms`);
  const box = t?.root?.children[0] as ComposedNode;
  assert.equal(box.children.length, 20, "solo las 20 filas visibles");
  assert.equal(t?.counts.invalid, 1980);
});

test("<button> con elementos dentro (icono, interruptor) es contenedor; solo con texto sigue siendo campo", () => {
  const t = composeTree(
    view([
      { tag: "button", b: [0, 0, 120, 30], kids: [
        { tag: "svg", b: [8, 8, 14, 14] },
        { tag: "span", attrs: { id: "pista" }, b: [30, 3, 42, 24], kids: [{ tag: "span", b: [33, 6, 18, 18] }] },
        { tag: "span", b: [80, 8, 40, 14], kids: [T("Imanes", [80, 8, 40, 14])] },
      ] },
      { tag: "button", b: [0, 40, 120, 30], kids: [T("Exportar", [10, 48, 60, 14])] },
      // Interruptor sin icono: la pista pintada basta; tramos sin pintura (`▾`) siguen en una sola etiqueta.
      { tag: "button", b: [0, 80, 120, 30], kids: [
        { tag: "span", attrs: { id: "pista2" }, style: { "background-color": "rgb(80, 70, 230)" }, b: [0, 83, 42, 24], kids: [{ tag: "span", b: [3, 86, 18, 18] }] },
        { tag: "span", b: [50, 88, 40, 14], kids: [T("Rejilla", [50, 88, 40, 14])] },
      ] },
      { tag: "button", b: [0, 120, 120, 30], kids: [
        { tag: "span", style: { "background-color": "rgba(0, 0, 0, 0)" }, b: [4, 128, 60, 14], kids: [T("Elige", [4, 128, 60, 14])] },
        { tag: "span", b: [70, 128, 10, 14], kids: [T("▾", [70, 128, 10, 14])] },
      ] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", ["button", "svg", ["span#pista", "span"], ["span", "#Imanes"]], "button", ["button", ["span#pista2", "span"], ["span", "#Rejilla"]], "button"]);
  const [rich, plain, , inline] = t.root!.children as ComposedNode[];
  assert.equal(inline!.leaf, "field");

  // Icono envuelto en tres spans (botón con fase de etiqueta) y fila con etiqueta y recuento separados: contenedores.
  const deep = composeTree(
    view([
      { tag: "button", b: [0, 0, 40, 40], kids: [{ tag: "span", b: [0, 0, 40, 40], kids: [{ tag: "span", b: [0, 0, 40, 40], kids: [{ tag: "span", b: [0, 0, 40, 40], kids: [{ tag: "svg", b: [11, 11, 17, 17] }] }] }] }] },
      { tag: "button", b: [0, 50, 300, 28], kids: [
        { tag: "span", b: [8, 56, 120, 16], kids: [T("Aa Inter · 14 / 400", [8, 56, 120, 16])] },
        { tag: "span", b: [270, 56, 22, 16], kids: [T("156", [270, 56, 22, 16])] },
      ] },
    ]),
    VP,
  );
  assert.deepEqual(deep.root!.children.map((c) => c.leaf), [undefined, undefined]);
  assert.equal(rich!.leaf, undefined);
  assert.equal(rich!.children[0]!.leaf, "svg");
  assert.equal(plain!.leaf, "field");
});

test("sr-only (caja de 1×1 px que recorta) se poda con su texto; una caja de 1 px sin recorte no", () => {
  const t = composeTree(
    view([
      { tag: "label", b: [10, 10, 1, 1], style: { position: "absolute", "overflow-x": "hidden", "overflow-y": "hidden" }, kids: [T("Buscar documentos", [10, 10, 120, 16])] },
      { tag: "span", attrs: { id: "punto" }, b: [20, 20, 1, 1] },
      { tag: "p", b: [0, 40, 200, 20], kids: [T("Visible", [0, 40, 60, 20])] },
    ]),
    VP,
  );
  assert.deepEqual(shape(t), ["body", "span#punto", ["p", "#Visible"]]);
});

test("proyección del panel principal: un sticky, pie editable, hermano desplazado y recorte interior", () => {
  const snapshot = (scroll: number) => view([
    { tag: "div", id: 10, b: [0, 0, 1000, 800], style: { "background-color": "rgb(20, 30, 40)" }, kids: [
      { tag: "main", id: 11, b: [0, 40, 850, 700], client: [0, 0, 850, 700], style: { "overflow-y": "auto" }, kids: [
        { tag: "header", id: 12, b: [0, 40, 850, 60], style: { position: "sticky" }, kids: [{ tag: "#text", text: "Cabecera" }] },
        { tag: "section", b: [0, 100 - scroll, 850, 700], kids: [{ tag: "#text", text: "Primera sección" }] },
        { tag: "aside", b: [0, 825 - scroll, 300, 40], client: [0, 0, 300, 40], style: { "overflow-y": "hidden" }, kids: [
          { tag: "#text", b: [0, 945 - scroll, 100, 20], text: "Fuera de la máscara" },
        ] },
        { tag: "footer", b: [0, 1920 - scroll, 850, 20], kids: [{ tag: "#text", text: "Pie del panel" }] },
      ] },
      { tag: "footer", b: [0, 740, 1000, 60], kids: [{ tag: "#text", text: "Pie de la página" }] },
    ] },
    { tag: "div", b: [0, 0, 90, 40], style: { position: "fixed" }, kids: [{ tag: "#text", text: "Fijo" }] },
  ]);
  const project = (scroll: number) => composeTree(snapshot(scroll), {
    ...VP,
    pageProjection: { extent: 2000, owner: { id: 11, scroll, growth: 1200 }, sticky: scroll ? [{ id: 12, dx: 0, dy: -scroll }] : [] },
  });
  const top = project(0), middle = project(700);
  assert.deepEqual(withoutShift(middle.root), withoutShift(top.root));
  assert.deepEqual(middle.page, { w: 1000, h: 2000, measuredH: 2000 });
  assert.deepEqual(shape(middle), ["body", ["div", ["footer", "#Pie de la página"], ["main", ["section", "#Primera sección"], "aside", ["footer", "#Pie del panel"], ["header", "#Cabecera"]]], ["div", "#Fijo"]]);
  assert.equal(middle.root!.children[0]!.box.h, 2000, "el fondo de la carcasa crece con el panel");
  assert.equal(middle.root!.children[0]!.children[0]!.box.y, 1940, "el pie en flujo posterior gana la misma altura");
  const visible = composeTree(snapshot(700), VP);
  assert.equal(JSON.stringify(shape(visible)).includes("Pie del panel"), false);
});

test("proyección: rechaza anclas ausentes o que ya no son sticky", () => {
  const snapshot = view([{ tag: "div", id: 10, b: [0, 0, 500, 30] }]);
  for (const id of [10, 11]) {
    assert.throws(() => composeTree(snapshot, {
      ...VP, pageProjection: { extent: 800, sticky: [{ id, dx: 0, dy: -20 }] },
    }), { code: "contract" });
  }
});

test("proyección: no añade contenido después del intervalo confirmado", () => {
  const snapshot = view([
    { tag: "p", b: [0, 40, 150, 20], kids: [T("Fila observada", [0, 40, 140, 20])] },
    { tag: "p", b: [0, 660, 150, 20], kids: [T("Fila sin visitar", [0, 660, 140, 20])] },
  ]);
  const tree = composeTree(snapshot, { ...VP, pageProjection: { extent: 600, sticky: [] } });
  assert.equal(tree.page.h, 600);
  assert.deepEqual(shape(tree), ["body", ["p", "#Fila observada"]]);
  assert.equal(tree.root?.clips, true);
  assert.equal(tree.counts.cut.height, false);
});
