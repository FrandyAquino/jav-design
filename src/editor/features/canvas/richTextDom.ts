import { segmentCss, textSegments, type TextRun } from "../../../core/model/textRuns.ts";

/**
 * DOM del texto en edición (U9). El editor es `contenteditable="plaintext-only"` y React no reconcilia sus hijos:
 * se construyen aquí a partir de texto + tramos y la selección se lee y restaura en índices UTF-16 sobre los nodos
 * de texto (`Range.toString`), los mismos índices que guarda `textRuns`. Los enlaces son `span` inertes.
 */

/** Texto actual del editor: concatenación de sus nodos de texto (no `innerText`, que aplica `text-transform`). */
export function editorText(el: HTMLElement): string {
  return el.textContent ?? "";
}

/** Pinta texto y tramos dentro de `el`. Un salto final lleva un `<br>` para que el navegador muestre la línea. */
export function paintRuns(el: HTMLElement, text: string, runs: readonly TextRun[] | undefined): void {
  const doc = el.ownerDocument;
  // Un solo contenedor en línea (como `RunsText`): con alineación vertical el editor es `flex`.
  const frag = doc.createElement("span");
  frag.dataset.javRuns = "";
  for (const seg of textSegments(text, runs)) {
    if (seg.bold === undefined && seg.italic === undefined && seg.href === undefined) {
      frag.append(seg.text);
      continue;
    }
    const span = doc.createElement("span");
    Object.assign(span.style, segmentCss(seg));
    if (seg.href) span.dataset.javRunHref = seg.href;
    span.textContent = seg.text;
    frag.append(span);
  }
  if (text.endsWith("\n")) frag.append(doc.createElement("br"));
  el.replaceChildren(frag);
}

/** Índice UTF-16 de un punto del DOM dentro de `el`. */
function offsetOf(el: HTMLElement, node: Node, offset: number): number {
  const range = el.ownerDocument.createRange();
  range.setStart(el, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** Selección actual como `[inicio, fin]` (ordenados) o null si no está dentro del editor. */
export function readSelection(el: HTMLElement): [number, number] | null {
  const sel = el.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return null;
  if (!el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return null;
  const a = offsetOf(el, sel.anchorNode, sel.anchorOffset);
  const f = offsetOf(el, sel.focusNode, sel.focusOffset);
  return a <= f ? [a, f] : [f, a];
}

/** Punto del DOM para un índice UTF-16 (el final si se pasa). */
function pointAt(el: HTMLElement, index: number): [Node, number] {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = index;
  let last: Text | null = null;
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (left <= n.data.length) return [n, left];
    left -= n.data.length;
    last = n;
  }
  return last ? [last, last.data.length] : [el, 0];
}

/** Restaura la selección por índices. */
export function writeSelection(el: HTMLElement, start: number, end: number): void {
  const sel = el.ownerDocument.getSelection();
  if (!sel) return;
  const range = el.ownerDocument.createRange();
  const [sn, so] = pointAt(el, start);
  const [en, eo] = pointAt(el, end);
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.removeAllRanges();
  sel.addRange(range);
}
