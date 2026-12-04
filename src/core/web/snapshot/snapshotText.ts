/**
 * Texto del snapshot → bloques de texto con tramos y campos vivos del `WebTree v2` (spec 066 · F1-T4). Puro.
 *
 * - **Tramos**: `textBoxes` ya trae el texto medido por el motor, un fragmento por línea y estilo, en coordenadas de
 *   documento (sin compensar scroll). Un bloque es la lista ordenada de sus hojas de contenido (nodos de texto,
 *   pseudo-elementos `::marker`/`::before`/`::after` y `<br>`); se agrupan los fragmentos seguidos de la misma línea
 *   y del mismo layout (o del mismo estilo y pegados) en un tramo. Con un solo estilo no hay tramos; con más de
 *   `maxRuns`, un solo estilo y `mixed` (el aviso de siempre).
 * - **Campos vivos**: `inputValue` (lo escrito, nunca el atributo `value`), `textValue` (`<textarea>`),
 *   `inputChecked` → `control`/`checked`, `<select>` → texto de la opción con `optionSelected`.
 * - **Contraseñas (C2)**: `input[type=password]` y cualquier campo con `-webkit-text-security` distinto de `none`
 *   dan `secret: true` y el texto `WEB_SECRET_MASK` (o su placeholder si está vacío). El valor solo se mira para
 *   saber si está vacío: nunca se copia. La decisión es por **tipo y estilo**, nunca por contenido. Además, el
 *   subárbol de cualquier `<input>`/`<textarea>`/`<select>` y todo árbol de sombra `user-agent` quedan **excluidos**
 *   del texto (`isTextExcluded`): ahí Chrome expone el valor de un campo con `-webkit-text-security` como
 *   `nodeValue`. Un texto normal con `-webkit-text-security` se pinta con la máscara fija `WEB_SECRET_MASK` por
 *   fragmento (ni contenido ni longitud).
 *
 * Contrato de cajas (para F1-T3/F1-T8): las cajas de los tramos y del bloque son las de `textBoxes` **tal cual**
 * (documento, alineadas a los ejes). Si el bloque está girado (`rot` de `snapshotGeometry`), quien une la salida
 * pasa esas cajas al sistema de la `box` sin girar del texto antes de emitirlas (D3: «los `runs` de un texto
 * girado van en el sistema de su `box`»).
 *
 * Contrato de espacios: el texto de cada tramo va **sin** espacios en los bordes y su caja se encoge lo que medía
 * ese espacio (estimado en 0,25 em + interletraje), para que el hueco entre tramos lo refleje: `webImport` pone un
 * espacio cuando el hueco medido es ≥ 0,15 em.
 */
import { WEB_LIMITS, WEB_MAX_COORD, WEB_SECRET_MASK, type WebBox, type WebControl, type WebFieldTag, type WebFont, type WebRun } from "../webTree.ts";
import { styledLayoutOf, webFontKey, webFontOf } from "./snapshotStyle.ts";
import { SNAPSHOT_KEPT_PSEUDO, SNAPSHOT_NODE_TYPE, type SnapshotDocument, type SnapshotRect, snapshotStyle } from "./snapshotTypes.ts";

// ─── Índices por documento (una pasada, cacheados por vista inmutable) ────────────────────────────────────────

const r2 = (n: number) => Math.round(Math.max(-WEB_MAX_COORD, Math.min(WEB_MAX_COORD, n)) * 100) / 100;

/** Layout → siguiente layout del mismo nodo (`-1` = último). Un nodo puede tener varios (pseudo con texto, inline partido). */
const nextLayoutCache = new WeakMap<object, Int32Array>();
function nextLayouts(doc: SnapshotDocument): Int32Array {
  let next = nextLayoutCache.get(doc.layout);
  if (next) return next;
  const { count, node } = doc.layout;
  next = new Int32Array(count).fill(-1);
  const last = new Int32Array(doc.nodes.count).fill(-1);
  for (let j = 0; j < count; j++) {
    const n = node[j]!;
    if (last[n]! >= 0) next[last[n]!] = j;
    last[n] = j;
  }
  nextLayoutCache.set(doc.layout, next);
  return next;
}

/** Layouts de `node` en el orden del snapshot. */
export function layoutsOfNode(doc: SnapshotDocument, node: number): number[] {
  const out: number[] = [];
  if (node < 0 || node >= doc.nodes.count) return out;
  const next = nextLayouts(doc);
  for (let j = doc.layout.firstOfNode[node]!; j >= 0; j = next[j]!) out.push(j);
  return out;
}

/** Hijos DOM de cada nodo (CSR: `list[start[i] … start[i + 1])`), en orden de documento. */
interface Children {
  start: Int32Array;
  list: Int32Array;
}
const childrenCache = new WeakMap<object, Children>();
function domChildren(doc: SnapshotDocument): Children {
  let c = childrenCache.get(doc.nodes);
  if (c) return c;
  const { count, parent } = doc.nodes;
  const start = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) if (parent[i]! >= 0) start[parent[i]! + 1]!++;
  for (let i = 0; i < count; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, count);
  const list = new Int32Array(Math.max(0, count - 1));
  for (let i = 0; i < count; i++) if (parent[i]! >= 0) list[fill[parent[i]!]!++] = i;
  c = { start, list };
  childrenCache.set(doc.nodes, c);
  return c;
}

/** Hijos DOM de `node` (incluidas raíces de sombra y pseudo-elementos, como los da el snapshot). */
export function domChildrenOf(doc: SnapshotDocument, node: number): readonly number[] {
  if (node < 0 || node >= doc.nodes.count) return [];
  const { start, list } = domChildren(doc);
  return Array.from(list.subarray(start[node]!, start[node + 1]!));
}

const tagOf = (doc: SnapshotDocument, node: number) => (doc.nodes.type[node] === SNAPSHOT_NODE_TYPE.element ? doc.nodes.name[node]!.toLowerCase() : "");

/** Controles cuyo texto sale de sus datos vivos y nunca de sus descendientes. */
const VALUE_FIELDS = new Set(["input", "textarea", "select"]);

/**
 * Nodos cuyo texto **nunca** se lee (C2): todo el subárbol de un `<input>`/`<textarea>`/`<select>` (su valor sale
 * de `inputValue`/`textValue`/`optionSelected`) y todo árbol de sombra `user-agent` (Chrome pone ahí el valor de un
 * campo con `-webkit-text-security` como `nodeValue`). Una pasada en orden previo (`parent[i] < i`).
 */
const excludedCache = new WeakMap<object, Uint8Array>();
function excluded(doc: SnapshotDocument): Uint8Array {
  let ex = excludedCache.get(doc.nodes);
  if (ex) return ex;
  const { count, parent } = doc.nodes;
  ex = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const p = parent[i]!;
    if (doc.nodes.shadowRootType.get(i) === "user-agent") ex[i] = 1;
    else if (p >= 0 && (ex[p] === 1 || VALUE_FIELDS.has(tagOf(doc, p)))) ex[i] = 1;
  }
  excludedCache.set(doc.nodes, ex);
  return ex;
}

/**
 * ¿El texto de `node` está prohibido? (Subárbol de un campo de valor o de una sombra `user-agent`.) F1-T3/F1-T8
 * no deben emitir nodos de texto para estos índices; `textBlockOf` y `textLeavesOf` ya los saltan.
 */
export function isTextExcluded(doc: SnapshotDocument, node: number): boolean {
  return node >= 0 && node < doc.nodes.count && excluded(doc)[node] === 1;
}

// ─── Hojas de un bloque ───────────────────────────────────────────────────────────────────────────────────────

const KEPT_PSEUDO: readonly string[] = SNAPSHOT_KEPT_PSEUDO;
const SKIP_TAGS = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "base"]);
/** Nodos recorridos como mucho al buscar las hojas de un bloque (dato hostil: acota el trabajo). */
const MAX_LEAF_VISITS = 20_000;

/** Pseudo-elemento conservado (`before`/`after`/`marker`) o `""`. */
export function keptPseudoOf(doc: SnapshotDocument, node: number): string {
  const p = doc.nodes.pseudoType.get(node);
  return p && KEPT_PSEUDO.includes(p) ? p : "";
}

/** ¿Es una hoja de contenido de texto? (texto, pseudo conservado o `<br>`.) */
function isLeaf(doc: SnapshotDocument, node: number): boolean {
  const t = doc.nodes.type[node];
  return t === SNAPSHOT_NODE_TYPE.text || t === SNAPSHOT_NODE_TYPE.cdata || keptPseudoOf(doc, node) !== "" || tagOf(doc, node) === "br";
}

/** Orden de pintura de los hijos de un elemento: `::marker`, `::before`, el contenido y `::after`. */
function paintOrder(doc: SnapshotDocument, kids: readonly number[]): number[] {
  const first: number[] = [], mid: number[] = [], last: number[] = [];
  for (const k of kids) {
    const p = doc.nodes.pseudoType.get(k);
    if (p === "marker") first.unshift(k);
    else if (p === "before") first.push(k);
    else if (p === "after") last.push(k);
    else if (p) continue; // otros pseudo (backdrop, first-letter…) no son contenido
    else mid.push(k);
  }
  return first.concat(mid, last);
}

/**
 * Hojas de texto de `root` en orden de lectura (`::marker`, `::before`, contenido, `::after` en cada elemento).
 * `children` da los hijos del árbol **compuesto** (F1-T3: sombras y slots resueltos); por defecto, los hijos DOM
 * del snapshot (sin entrar en sombras `user-agent`). Salta lo excluido (C2) y las etiquetas que nunca se importan.
 * Recorrido iterativo y acotado.
 */
export function textLeavesOf(doc: SnapshotDocument, root: number, children: (node: number) => readonly number[] = (n) => domChildrenOf(doc, n)): number[] {
  const out: number[] = [];
  if (root < 0 || root >= doc.nodes.count) return out;
  const stack: number[] = [root];
  let visits = 0;
  while (stack.length > 0 && visits++ < MAX_LEAF_VISITS) {
    const n = stack.pop()!;
    if (n < 0 || n >= doc.nodes.count || isTextExcluded(doc, n)) continue;
    if (isLeaf(doc, n)) {
      out.push(n);
      continue;
    }
    if (SKIP_TAGS.has(tagOf(doc, n)) || VALUE_FIELDS.has(tagOf(doc, n))) continue;
    const kids = paintOrder(doc, children(n));
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

// ─── Bloque de texto ──────────────────────────────────────────────────────────────────────────────────────────

export interface WebTextBlock {
  /** Unión de las cajas de los fragmentos visibles (documento, sin girar: ver contrato de cajas). */
  box: WebBox;
  /** Texto del bloque: espacios colapsados según `white-space`, `<br>` y saltos preservados como `\n`. */
  text: string;
  /** Sin tramos: la fuente de todos los fragmentos. Con tramos o `mixed`: la del bloque (`opts.font`) o la dominante. */
  font: WebFont;
  /** Estilos mezclados que no caben en `maxRuns` tramos (se importa con un solo estilo; cuenta en `counts.mixed`). */
  mixed: boolean;
  /** Un tramo por línea y estilo, solo si hay más de un estilo y caben. */
  runs?: WebRun[];
}

export interface WebTextBlockOptions {
  /** Fuente del elemento que contiene el bloque (`webFontOf` de su layout); se usa si hay estilos mezclados. */
  font?: WebFont;
  /** Tope de tramos (`WEB_LIMITS.maxRuns` por defecto). */
  maxRuns?: number;
  /** Caracteres por texto (`WEB_LIMITS.maxText` por defecto; se corta con «…»). */
  maxText?: number;
}

/** Fragmento medido de un layout de texto. */
interface Piece {
  br: false;
  layout: number;
  start: number;
  end: number;
  box: SnapshotRect;
  font: WebFont;
  key: string;
  ws: string;
  masked: boolean;
  /** Texto normalizado (máscara y espacios según `white-space`). */
  text: string;
  blank: boolean;
}
type Item = Piece | { br: true };

/** Fragmentos como mucho por bloque (acota el trabajo con dato hostil). */
const MAX_PIECES = 20_000;
/** Anchura estimada de un espacio, en em (el hueco que `webImport` interpreta como espacio es ≥ 0,15 em). */
const SPACE_EM = 0.25;

const keepsNewlines = (ws: string) => ws === "pre" || ws === "pre-wrap" || ws === "break-spaces" || ws === "pre-line";
const keepsSpaces = (ws: string) => ws === "pre" || ws === "pre-wrap" || ws === "break-spaces";

function normalize(raw: string, ws: string): string {
  const t = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  if (keepsSpaces(ws)) return t.replace(/\t/g, " ");
  if (ws === "pre-line") return t.replace(/[ \t\f]+/g, " ");
  return t.replace(/[ \t\n\f]+/g, " ");
}

/** ¿`-webkit-text-security` pinta el texto con símbolos? (`""` = no vino: no.) */
const securedStyle = (v: string) => v !== "" && v !== "none";

function piecesOf(doc: SnapshotDocument, leaves: readonly number[]): Item[] {
  const items: Item[] = [];
  const fonts = new Map<number, { font: WebFont; key: string; ws: string; masked: boolean }>();
  const { layout, textBoxes } = doc;
  for (const leaf of leaves) {
    if (items.length >= MAX_PIECES) break;
    // Solo hojas de contenido: nunca el layout de un elemento (p. ej. un `<input>`) aunque traiga texto.
    if (leaf < 0 || leaf >= doc.nodes.count || isTextExcluded(doc, leaf) || !isLeaf(doc, leaf)) continue;
    if (tagOf(doc, leaf) === "br") {
      items.push({ br: true });
      continue;
    }
    for (const j of layoutsOfNode(doc, leaf)) {
      const text = layout.text[j]!;
      const boxes = text ? textBoxes.byLayout.get(j) : undefined;
      if (!boxes) continue;
      const styled = styledLayoutOf(doc, j);
      let f = fonts.get(styled);
      if (!f) {
        const font = webFontOf(doc, j);
        const ws = styled >= 0 ? snapshotStyle(layout, styled, "white-space") : "";
        const masked = styled >= 0 && securedStyle(snapshotStyle(layout, styled, "-webkit-text-security"));
        f = { font, key: webFontKey(font), ws, masked };
        fonts.set(styled, f);
      }
      for (const k of boxes) {
        if (items.length >= MAX_PIECES) break;
        const start = textBoxes.start[k]!;
        const end = start + textBoxes.length[k]!;
        let raw = text.slice(start, end);
        // Un texto con `-webkit-text-security` se ve con símbolos: ni su contenido ni su longitud salen (C2). Máscara
        // fija, la de los campos; los espacios de los bordes se conservan para unirlo con lo de al lado.
        if (f.masked && /\S/u.test(raw)) raw = raw.replace(/^(\s*)[\s\S]*?(\s*)$/u, `$1${WEB_SECRET_MASK}$2`);
        const norm = normalize(raw, f.ws);
        items.push({ br: false, layout: j, start, end, box: textBoxes.bounds[k]!, font: f.font, key: f.key, ws: f.ws, masked: f.masked, text: norm, blank: norm.trim().length === 0 });
      }
    }
  }
  return items;
}

/** Separador entre dos fragmentos seguidos según lo que el motor no pintó entre ellos. */
function joiner(doc: SnapshotDocument, a: Piece, b: Piece): string {
  const ta = doc.layout.text[a.layout]!;
  let gap: string;
  if (a.layout === b.layout) gap = ta.slice(a.end, Math.max(a.end, b.start));
  else gap = ta.slice(a.end) + doc.layout.text[b.layout]!.slice(0, b.start);
  if (keepsNewlines(a.ws) && gap.includes("\n")) return "\n";
  if (/\s/.test(gap)) return " ";
  // Entre hojas distintas sin espacio en el texto (`::before` con margen, `inline-block`): si en la misma línea hay
  // un hueco que se ve como un espacio (≥ 0,15 em, el criterio de `webImport`), lo es.
  if (a.layout !== b.layout && sameLine(a.box, b.box) && b.box.x - (a.box.x + a.box.w) >= a.font.size * 0.15) return " ";
  return "";
}

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(0, max - 1)) + "…" : text;
}

/** Texto final del bloque: sin espacios dobles ni alrededor de saltos cuando `white-space` colapsa. */
function finish(text: string, ws: string, max: number): string {
  let t = text;
  if (!keepsSpaces(ws)) t = t.replace(/ {2,}/g, " ").replace(/ ?\n ?/g, "\n").trim();
  else t = t.replace(/\n+$/, "");
  return cut(t, max);
}

const sameLine = (a: SnapshotRect, b: SnapshotRect) => Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < Math.max(1, Math.min(a.h, b.h) / 2);

function union(boxes: readonly SnapshotRect[]): WebBox {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const q of boxes) {
    l = Math.min(l, q.x);
    t = Math.min(t, q.y);
    r = Math.max(r, q.x + q.w);
    b = Math.max(b, q.y + q.h);
  }
  return { x: r2(l), y: r2(t), w: r2(Math.max(0, r - l)), h: r2(Math.max(0, b - t)) };
}

interface Group {
  pieces: Piece[];
  text: string;
}

/** Tramo de un grupo: texto sin espacios en los bordes y caja encogida lo que medían esos espacios. */
function runOf(g: Group, max: number): WebRun | null {
  const text = g.text;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const font = g.pieces[0]!.font;
  const box = union(g.pieces.map((p) => p.box));
  const lead = text.length - text.trimStart().length;
  const trail = text.length - text.trimEnd().length;
  const space = Math.max(0, font.size * SPACE_EM + font.letterSpacing);
  const shrink = (lead + trail) * space;
  if (shrink > 0 && box.w - shrink > 0) {
    box.x = r2(box.x + lead * space);
    box.w = r2(box.w - shrink);
  }
  return { text: cut(trimmed, max), font, box };
}

/**
 * Bloque de texto a partir de sus hojas en orden de lectura (`textLeavesOf` o el árbol compuesto de F1-T3).
 * `null` si no hay ningún fragmento visible. Ignora hojas excluidas (C2) e índices fuera de rango.
 */
export function textBlockOf(doc: SnapshotDocument, leaves: readonly number[], opts: WebTextBlockOptions = {}): WebTextBlock | null {
  const maxRuns = opts.maxRuns ?? WEB_LIMITS.maxRuns;
  const maxText = opts.maxText ?? WEB_LIMITS.maxText;
  const items = piecesOf(doc, leaves);
  const visible = items.filter((x): x is Piece => !x.br && !x.blank);
  if (visible.length === 0) return null;
  const ws = visible[0]!.ws;

  // Texto del bloque.
  let text = "";
  let prev: Piece | null = null;
  for (const it of items) {
    if (it.br) {
      text += "\n";
      prev = null;
      continue;
    }
    if (prev) text += joiner(doc, prev, it);
    text += it.text;
    prev = it;
  }
  text = finish(text, ws, maxText);
  const box = union(visible.map((p) => p.box));

  const keys = new Set(visible.map((p) => p.key));
  if (keys.size === 1) return { box, text, font: visible[0]!.font, mixed: false };

  // Tramos: fragmentos seguidos de la misma línea y del mismo layout (o del mismo estilo y pegados).
  const groups: Group[] = [];
  let cur: Group | null = null;
  let last: Piece | null = null;
  let pending = false;
  for (const it of items) {
    if (it.br) {
      cur = null;
      last = null;
      pending = false;
      continue;
    }
    if (it.blank) {
      pending = pending || it.text.length > 0;
      continue;
    }
    const tail: Piece | null = last;
    const joins =
      cur !== null &&
      tail !== null &&
      sameLine(tail.box, it.box) &&
      (it.layout === tail.layout || (it.key === tail.key && Math.abs(it.box.x - (tail.box.x + tail.box.w)) <= 1));
    if (joins && cur && tail) {
      const sep = joiner(doc, tail, it);
      cur.text += sep || (pending ? " " : "");
      cur.text += it.text;
      cur.pieces.push(it);
    } else {
      cur = { pieces: [it], text: it.text };
      groups.push(cur);
    }
    last = it;
    pending = false;
  }

  const runs: WebRun[] = [];
  for (const g of groups) {
    const run = runOf(g, maxText);
    if (run) runs.push(run);
  }
  if (runs.length > 0 && runs.length <= maxRuns) return { box, text, font: opts.font ?? dominant(visible), mixed: false, runs };
  return { box, text, font: opts.font ?? dominant(visible), mixed: true };
}

/** Fuente con más caracteres visibles. */
function dominant(pieces: readonly Piece[]): WebFont {
  const weight = new Map<string, { font: WebFont; n: number }>();
  let best: { font: WebFont; n: number } | null = null;
  for (const p of pieces) {
    const e = weight.get(p.key) ?? { font: p.font, n: 0 };
    e.n += p.text.trim().length;
    weight.set(p.key, e);
    if (!best || e.n > best.n) best = e;
  }
  return best!.font;
}

// ─── Campos vivos ─────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que `snapshotText` aporta a un nodo `field` (F1-T8 añade `box`, `style` y `font`). */
export interface WebFieldText {
  tag: WebFieldTag;
  text: string;
  placeholder: boolean;
  control?: WebControl;
  checked?: boolean;
  secret?: true;
}

const FIELD_TAGS: readonly string[] = ["input", "textarea", "select", "button"];
/** `input` sin texto visible propio (como v1). */
const NO_TEXT_INPUTS = new Set(["range", "color", "file", "image"]);
const BUTTON_INPUTS = new Set(["submit", "button", "reset"]);

/** `type` de un `<input>` en minúsculas (`"text"` si falta). */
const inputType = (doc: SnapshotDocument, node: number) => (doc.nodes.attrs[node]?.type ?? "text").trim().toLowerCase() || "text";

/**
 * ¿Es un campo secreto? (C2) `input[type=password]` o un `<input>`/`<textarea>` con `-webkit-text-security`
 * distinto de `none` en cualquiera de sus layouts. Solo por tipo y estilo: el contenido no cuenta nunca.
 */
export function isSecretField(doc: SnapshotDocument, node: number): boolean {
  const tag = tagOf(doc, node);
  if (tag !== "input" && tag !== "textarea") return false;
  if (tag === "input" && inputType(doc, node) === "password") return true;
  return layoutsOfNode(doc, node).some((j) => securedStyle(snapshotStyle(doc.layout, j, "-webkit-text-security")));
}

/** Texto de una opción: sus nodos de texto (las opciones de un `<select>` no tienen layout), colapsado. */
function optionText(doc: SnapshotDocument, option: number): string {
  let out = "";
  const stack = [option];
  let visits = 0;
  while (stack.length > 0 && visits++ < MAX_LEAF_VISITS && out.length <= WEB_LIMITS.maxText) {
    const n = stack.pop()!;
    if (doc.nodes.shadowRootType.get(n) === "user-agent") continue;
    if (doc.nodes.type[n] === SNAPSHOT_NODE_TYPE.text) out += doc.nodes.value[n]!;
    const kids = domChildrenOf(doc, n);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

/**
 * Opción elegida de un `<select>` (la primera con `optionSelected`; si ninguna, la primera). Mismo alcance que
 * `select.options`: hijas del select o de un `<optgroup>` hijo directo. Una opción en un optgroup anidado (solo por
 * script) ni se pinta ni la ve el ayudante, así que tampoco cuenta aquí (C2).
 */
function selectedOption(doc: SnapshotDocument, select: number): number {
  let first = -1;
  const stack = [...domChildrenOf(doc, select)].reverse();
  let visits = 0;
  while (stack.length > 0 && visits++ < MAX_LEAF_VISITS) {
    const n = stack.pop()!;
    if (doc.nodes.shadowRootType.get(n) === "user-agent") continue;
    const tag = tagOf(doc, n);
    if (tag === "option") {
      if (doc.nodes.optionSelected.has(n)) return n;
      if (first < 0) first = n;
    } else if (tag === "optgroup" && doc.nodes.parent[n] === select) {
      const kids = domChildrenOf(doc, n);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
  }
  return first;
}

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();

/** Etiqueta de un desplegable que leyó el ayudante para ese `<select>` (por su `backendNodeId`), ya saneada. */
export interface WebSelectLabel {
  /** Texto de la opción elegida en una línea; con `secret`, solo importa si está vacío. */
  readonly text: string;
  /** La opción elegida (o el select) pinta con `-webkit-text-security`: sale la máscara. */
  readonly secret: boolean;
}

/** Opciones de `webFieldOf`. */
export interface WebFieldOptions {
  /**
   * Lo que leyó el ayudante para **este** `<select>` (selección, estilo efectivo y texto en la misma llamada). Solo se
   * usa si el snapshot no decide (`selectNeedsHelper`); sin el dato (`undefined`), se enmascara (C2).
   */
  selectLabel?: WebSelectLabel;
}

const securedLayouts = (doc: SnapshotDocument, n: number) => layoutsOfNode(doc, n).some((j) => securedStyle(snapshotStyle(doc.layout, j, "-webkit-text-security")));

/**
 * ¿Decide el snapshot si la opción elegida pinta con `-webkit-text-security`? Solo si la opción tiene layout con el
 * estilo (lista `size > 1` o `multiple`). En un desplegable las opciones no tienen layout: decide el ayudante.
 */
function optionStyled(doc: SnapshotDocument, option: number): boolean {
  return layoutsOfNode(doc, option).some((j) => snapshotStyle(doc.layout, j, "-webkit-text-security") !== "");
}

/**
 * ¿Necesita este `<select>` la etiqueta del ayudante? (C2) Sí si tiene opción elegida, el select no está protegido
 * por su propio layout y el snapshot no trae el estilo de esa opción (`optionStyled`). El plan los pide por identidad.
 */
export function selectNeedsHelper(doc: SnapshotDocument, node: number): boolean {
  if (tagOf(doc, node) !== "select" || securedLayouts(doc, node)) return false;
  const option = selectedOption(doc, node);
  return option >= 0 && !optionStyled(doc, option);
}

/** Con layout (lista): ¿la opción elegida o alguno de sus `<optgroup>` pinta con símbolos? (Estilo efectivo.) */
function optionSecured(doc: SnapshotDocument, select: number, option: number): boolean {
  for (let n = option; n > select; n = doc.nodes.parent[n]!) if (securedLayouts(doc, n)) return true;
  return false;
}

/**
 * Texto y estado de un campo (`input`, `textarea`, `select`, `button`) con sus valores **vivos**. `null` si `node`
 * no es un campo o no se ve (`input[type=hidden]`).
 *
 * - `input` de texto: `inputValue` (lo escrito; sin valor, el `placeholder` con `placeholder: true`). Nunca el
 *   atributo `value`, que es el valor inicial de la página.
 * - `checkbox`/`radio`: `control` y `checked` (`inputChecked`), sin texto.
 * - `submit`/`button`/`reset`: su etiqueta (`inputValue`, el atributo `value` o la de serie).
 * - `textarea`: `textValue` con sus saltos de línea.
 * - `select`: texto de la opción elegida.
 * - `button`: su contenido (tramos medidos, sin estilos).
 * - Secreto (C2): «••••••••» con valor, el placeholder sin él, y `secret: true`.
 */
export function webFieldOf(doc: SnapshotDocument, node: number, opts: WebFieldOptions = {}): WebFieldText | null {
  if (node < 0 || node >= doc.nodes.count) return null;
  const tag = tagOf(doc, node);
  if (!FIELD_TAGS.includes(tag)) return null;
  const attrs = doc.nodes.attrs[node]!;
  const placeholderText = () => cut(oneLine(attrs.placeholder ?? ""), WEB_LIMITS.maxText);

  if (tag === "input" || tag === "textarea") {
    const type = tag === "input" ? inputType(doc, node) : "";
    if (type === "hidden") return null;
    if (type === "checkbox" || type === "radio") {
      return { tag, text: "", placeholder: false, control: type, checked: doc.nodes.inputChecked.has(node) };
    }
    if (isSecretField(doc, node)) {
      // Solo se mira si hay valor; el valor no se copia ni se mide.
      const live = tag === "input" ? doc.nodes.inputValue.get(node) : doc.nodes.textValue.get(node);
      return live ? { tag, text: WEB_SECRET_MASK, placeholder: false, secret: true } : { tag, text: placeholderText(), placeholder: true, secret: true };
    }
    if (NO_TEXT_INPUTS.has(type)) return { tag: "input", text: "", placeholder: false };
    if (BUTTON_INPUTS.has(type)) {
      const label = doc.nodes.inputValue.get(node) || attrs.value || (type === "reset" ? "Reset" : type === "submit" ? "Enviar" : "");
      return { tag: "input", text: cut(oneLine(label), WEB_LIMITS.maxText), placeholder: false };
    }
    const value = tag === "input" ? oneLine(doc.nodes.inputValue.get(node) ?? "") : normalize(doc.nodes.textValue.get(node) ?? "", "pre-wrap").replace(/\n+$/, "");
    return value.trim().length > 0 ? { tag, text: cut(value, WEB_LIMITS.maxText), placeholder: false } : { tag, text: placeholderText(), placeholder: true };
  }

  if (tag === "select") {
    // Con `-webkit-text-security` efectivo en el select o en la opción elegida (suyo o de su `<optgroup>`) se ve con
    // símbolos: sale la máscara fija y `secret` (C2); del texto solo cuenta si hay algo.
    const option = selectedOption(doc, node);
    const masked = (shown: boolean): WebFieldText => ({ tag, text: shown ? WEB_SECRET_MASK : "", placeholder: false, secret: true });
    const snapshotShown = () => option >= 0 && /\S/u.test(optionText(doc, option));
    if (securedLayouts(doc, node)) return masked(snapshotShown());
    if (option < 0) return { tag, text: "", placeholder: false };
    if (optionStyled(doc, option)) {
      // Lista con layout: selección, estilo y texto salen del mismo snapshot.
      if (optionSecured(doc, node, option)) return masked(snapshotShown());
      return { tag, text: cut(oneLine(optionText(doc, option)), WEB_LIMITS.maxText), placeholder: false };
    }
    // Desplegable: manda la etiqueta que el ayudante leyó de ESTE select en una sola llamada. Sin ella, máscara; el
    // texto del snapshot nunca se usa aquí (la selección pudo cambiar entre las dos lecturas).
    const label = opts.selectLabel;
    if (!label) return masked(snapshotShown());
    if (label.secret) return masked(/\S/u.test(label.text));
    return { tag, text: cut(oneLine(label.text), WEB_LIMITS.maxText), placeholder: false };
  }

  // <button>: su contenido medido (incluidos sus pseudo-elementos), como un solo texto.
  const block = textBlockOf(doc, textLeavesOf(doc, node));
  return { tag: "button", text: block ? oneLine(block.text) : "", placeholder: false };
}
