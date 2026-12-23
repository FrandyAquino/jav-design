import { flushSync } from "react-dom";
import type { JavNode } from "../../../core/model/types.ts";

type Reveal = (open: boolean) => void;
const previews = new WeakMap<Element, Reveal>();
const current = new Map<Reveal, readonly JavNode[]>();
let count = 0;

/** Un lote abierto puede seguir bajo otro que aún esté compacto. Conservar sus hojas hasta medir la pila. */
export function registerPreview(el: Element, reveal: Reveal) {
  previews.set(el, reveal);
  count++;
  return () => { previews.delete(el); count--; };
}

export function openedPreview(reveal: Reveal, nodes: JavNode[]) {
  current.set(reveal, nodes);
  return () => { current.delete(reveal); };
}

export function releasePreviews() {
  for (const close of current.keys()) close(false);
}

function revealAt(stack: Element[]) {
  if (!count) return false;
  const next = stack.flatMap(el => previews.get(el) ?? []);
  if (!next.length) return false;
  const under = new Set(stack.map(el => el.getAttribute("data-jav-id")));
  // Solo al entrar en una representación compacta. Nunca en el lazo de pan o zoom.
  flushSync(() => {
    for (const [close, nodes] of current) if (!nodes.some(n => under.has(n.id))) close(false);
    for (const open of next) open(true);
  });
  return true;
}

export function preciseStack(x: number, y: number): Element[] {
  const stack = document.elementsFromPoint(x, y);
  return revealAt(stack) ? document.elementsFromPoint(x, y) : stack;
}

/** Un evento de puntero ya distribuido conserva su target anterior al montaje. */
export function preciseTarget(target: Element, x: number, y: number) {
  return previews.has(target) ? (preciseStack(x, y)[0] ?? target) : target;
}

/** ⌘+recuadro mide todos los hermanos en el mismo evento que cruza el umbral. */
export function revealMarqueeScope(el: Element | null) {
  if (!count || !el) return;
  const active = [...el.querySelectorAll(":scope > [data-jav-overview], :scope > svg[data-jav-overview] > path")]
    .flatMap(child => previews.get(child) ?? []);
  if (active.length) flushSync(() => { for (const open of active) open(true); });
}
