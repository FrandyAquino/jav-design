// Copia en vivo de estilos y atributos de tema del editor a la ventana del público (spec 036 · D1.2, S1). Diferido:
// lo carga `audienceWindow.ts` justo después de abrir la ventana. Nunca `innerHTML`: solo `importNode` de nodos del editor.

/**
 * Nodos del `<head>` del editor que la ventana necesita: hojas enlazadas y `<style>` (incluidas las fuentes del
 * documento `jav-doc-fonts` y las de Google `data-jav-font`). Devuelve los originales, en orden; no los clona.
 */
export function mirrorHeadNodes(head: HTMLHeadElement): Node[] {
  const out: Node[] = [];
  for (const el of Array.from(head.children)) {
    if (isMirrored(el)) out.push(el);
  }
  return out;
}

function isMirrored(el: Element): boolean {
  const name = el.localName;
  if (name === "style") return true;
  if (name !== "link") return false;
  const rel = (el.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
  return rel.includes("stylesheet");
}

/** Firma de un nodo copiado: si cambia (atributos o reglas), su copia se sustituye. */
function signature(el: Element): string {
  const attrs = Array.from(el.attributes, (a) => `${a.name}=${a.value}`).sort().join("\u0000");
  return el.localName === "style" ? `${attrs}\u0001${el.textContent ?? ""}` : attrs;
}

/** Solo tema y movimiento: `class` y `data-*`. El resto de atributos de la ventana se respeta. */
const mirroredAttr = (name: string) => name === "class" || name.startsWith("data-");

export function mirrorAttributes(from: Element, to: Element): void {
  for (const a of Array.from(to.attributes)) {
    if (mirroredAttr(a.name) && !from.hasAttribute(a.name)) to.removeAttribute(a.name);
  }
  for (const a of Array.from(from.attributes)) {
    if (mirroredAttr(a.name) && to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value);
  }
}

export interface Copy {
  clone: Element;
  sig: string;
}

/** Mantiene en `target` una copia ordenada de lo que `mirrorHeadNodes(source)` dice; `copies` se reutiliza entre llamadas. */
export function syncHead(source: HTMLHeadElement, target: HTMLHeadElement, copies: Map<Node, Copy>): void {
  const doc = target.ownerDocument;
  const wanted = mirrorHeadNodes(source) as Element[];
  const keep = new Set<Node>(wanted);
  for (const [src, copy] of copies) {
    if (keep.has(src)) continue;
    copy.clone.remove();
    copies.delete(src);
  }
  let prev: Element | null = null;
  for (const src of wanted) {
    const sig = signature(src);
    let copy = copies.get(src);
    if (!copy || copy.sig !== sig) {
      const clone = doc.importNode(src, true);
      // La ventana es `about:blank`: con la URL absoluta no depende de qué base herede.
      if (clone.localName === "link") {
        const href = (src as HTMLLinkElement).href;
        if (href) clone.setAttribute("href", href);
      }
      if (copy) copy.clone.remove();
      copy = { clone, sig };
      copies.set(src, copy);
    }
    const { clone } = copy;
    // Mover una hoja ya conectada la volvería a evaluar: solo se coloca si no está donde toca.
    const first = prev ? null : firstCopyIn(target, copies);
    const inPlace = clone.parentNode === target && (prev ? clone.previousSibling === prev : first === clone);
    if (!inPlace) target.insertBefore(clone, prev ? prev.nextSibling : first);
    prev = clone;
  }
}

function firstCopyIn(target: HTMLHeadElement, copies: Map<Node, Copy>): Element | null {
  const clones = new Set<Element>();
  for (const c of copies.values()) clones.add(c.clone);
  return Array.from(target.children).find((el) => clones.has(el)) ?? null;
}

/** Copia ahora y sigue los cambios de `<head>`, `<html>` y `<body>` del editor. Devuelve cómo parar. */
export function mirrorInto(src: Document, doc: Document, Observer: typeof MutationObserver): () => void {
  const copies = new Map<Node, Copy>();
  const sync = () => {
    syncHead(src.head, doc.head, copies);
    mirrorAttributes(src.documentElement, doc.documentElement);
    mirrorAttributes(src.body, doc.body);
  };
  sync();
  const observer = new Observer(sync);
  observer.observe(src.head, { childList: true, subtree: true, characterData: true, attributes: true });
  observer.observe(src.documentElement, { attributes: true });
  observer.observe(src.body, { attributes: true });
  return () => observer.disconnect();
}
