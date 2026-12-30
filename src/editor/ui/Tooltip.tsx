import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isMac, keepSuppressed, placeTooltip, suppressedAfterBlur, tipDescribes, tipKey, tipSource, tipText, tipWorthShowing, type TipAttrs, type TipSide } from "./tooltipModel.ts";

/**
 * Capa global de tooltips del chrome. Se monta una vez (App) y escucha por delegación: no hace falta envolver nada.
 * La capa solo LEE atributos; nunca escribe `title` ni `aria-label` (los gestiona React).
 *
 *   - `data-tip="Texto"`: el tooltip. En el chrome del editor no se usa `title` (saldría el nativo duplicado).
 *     Condicional: `data-tip={motivo ?? undefined}`. Motivo de algo no disponible: `aria-disabled` + `data-tip`.
 *   - Respaldo: el `aria-label` de un botón de solo icono sin data-tip.
 *   - Si topa con un `title` (componentes no migrados, p. ej. AgentPresence), no hace nada: queda el nativo.
 *
 * El nombre accesible nunca depende del tooltip: botones de solo icono llevan su `aria-label`. El texto del tooltip
 * se enlaza como `aria-describedby` en el elemento enfocado solo si añade algo a su nombre y a su texto visible.
 *
 * Atajo: `aria-keyshortcuts` (formato ARIA: "Shift+Meta+Z") se muestra como chip («⇧⌘Z» en Mac, «Ctrl+Mayús+Z»
 * fuera). `data-tip-key="↵"` para atajos que solo valen en contexto (Enter en un campo) y no deben anunciarse
 * como atajo del botón. `data-tip-off` en un elemento o ancestro lo excluye. `data-tip-side="bottom"` cambia el
 * lado preferido (arriba por defecto; si no cabe, el contrario). `data-tip-side="right"` lo saca a la derecha,
 * centrado en vertical (opciones de menú cuyo tooltip taparía a sus vecinas); si no cabe, vuelve a arriba/abajo.
 *
 * Comportamiento: 400 ms de hover; si había uno visible hace < 300 ms, el siguiente sale al instante y sin
 * animación (warm-up). Con foco de teclado (Tab o flechas) sale sin esperar; si el foco lo pone un diálogo al abrirse, no. Clic, cualquier tecla, scroll,
 * rueda o abrir un Popover lo ocultan; el mismo elemento no vuelve a mostrarlo hasta que el puntero o el foco lo
 * dejan. Esc lo cierra pero no consume la tecla: un tooltip no es una capa y Esc sigue haciendo lo suyo. Si cambia
 * `data-tip` mientras se ve, el texto se actualiza. Nunca sale sobre el contenido del lienzo (`[data-jav-id]`), ni
 * al enfocar campos de texto (estás escribiendo), ni al recorrer un menú con flechas (salvo opción no disponible o
 * texto truncado), ni si el texto visible ya dice lo mismo (salvo que esté truncado o haya atajo que mostrar).
 * Los botones con `disabled` nativo sí reciben pointerover en Chromium: su motivo se ve al pasar el ratón.
 */

const DELAY = 400;
/** Teclas con las que la persona recorre controles. */
/** Margen para que el foco llegue tras la tecla (algunos componentes lo mueven en el siguiente cuadro). */
const STEP_MS = 100;
const STEPS: ReadonlySet<string> = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

const sideOf = (attr: string | null): Side => (attr === "bottom" || attr === "right" ? attr : "top");
const WARM = 300;

/** Lado del tooltip: arriba/abajo (`placeTooltip`) o a la derecha, solo si se pide con `data-tip-side="right"`. */
type Side = TipSide | "right";
type Tip = { el: HTMLElement; text: string; kbd: string; animate: boolean; prefer: Side };

const GAP = 8;
const MARGIN = 8;

/** A la derecha del elemento y centrado en vertical, o null si no cabe en el viewport. */
function placeRight(anchor: DOMRect, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  const x = anchor.right + GAP;
  if (x + size.width > viewport.width - MARGIN) return null;
  const rawY = anchor.top + anchor.height / 2 - size.height / 2;
  const y = Math.min(Math.max(rawY, MARGIN), Math.max(MARGIN, viewport.height - MARGIN - size.height));
  return { x: Math.round(x), y: Math.round(y), side: "right" as const };
}

let hideImpl: ((suppress?: HTMLElement | null) => void) | null = null;

/** Oculta el tooltip visible (lo usa Popover al abrir). Con `suppress`, ese elemento no lo vuelve a mostrar hasta que el puntero o el foco salgan de él. */
export function hideTooltip(suppress?: HTMLElement | null) {
  hideImpl?.(suppress);
}

const INTERACTIVE = 'button, a[href], [role="button"], [role="tab"], [role^="menuitem"], [role="radio"], [role="switch"], [role="checkbox"]';
const FOCUSABLE = `${INTERACTIVE}, input, select, textarea, [tabindex]`;
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="color"]), textarea, select, [contenteditable=""], [contenteditable="true"]';

const visibleText = (el: HTMLElement) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value || el.placeholder : el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.text ?? "") : (el.textContent ?? "");

const attrsOf = (el: HTMLElement): TipAttrs => ({
  tip: el.getAttribute("data-tip"),
  title: el.getAttribute("title"),
  ariaLabel: el.getAttribute("aria-label"),
  interactive: el.matches(INTERACTIVE),
  visible: visibleText(el),
  off: el.hasAttribute("data-tip-off"),
  canvas: el.hasAttribute("data-jav-id"),
});

/** ¿Algún texto del elemento está cortado con puntos suspensivos o clamp? Entonces el tooltip con el texto completo sí aporta. */
function truncated(el: HTMLElement) {
  const nodes = [el, ...el.querySelectorAll<HTMLElement>("*")].slice(0, 40);
  return nodes.some((n) => (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) && getComputedStyle(n).overflow !== "visible");
}

/** Sube desde el nodo hasta el primer elemento con tooltip propio. null si no hay, cae en el lienzo, en data-tip-off o en un `title` nativo. */
function findTarget(node: EventTarget | null): HTMLElement | null {
  let el = node instanceof Element ? (node as HTMLElement) : node instanceof Node ? node.parentElement : null;
  for (; el && el !== document.body; el = el.parentElement) {
    const source = tipSource(attrsOf(el));
    if (source === "stop") return null;
    if (source) return el;
  }
  return null;
}

/**
 * Dónde se enlaza aria-describedby: en el elemento enfocado si está dentro del destino (ColorInput: el input
 * oculto dentro de su etiqueta), si no en el propio destino si es interactivo. En texto suelto, en ninguno.
 */
function describeTarget(el: HTMLElement): HTMLElement | null {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && el.contains(active)) return active;
  return el.matches(FOCUSABLE) ? el : null;
}

export function TooltipLayer() {
  const id = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mac = isMac();
    let armed: HTMLElement | null = null;
    let via: "hover" | "focus" | null = null;
    let suppressed: HTMLElement | null = null;
    let shown: HTMLElement | null = null;
    let described: HTMLElement | null = null; // elemento al que la capa añadió su id en aria-describedby
    let lastHide = 0;
    let stepTimer: ReturnType<typeof setTimeout> | undefined;
    let stepped = false; // el foco lo mueve la persona (Tab, flechas), no un diálogo que se abre
    let timer = 0;
    let attrObserver: MutationObserver | null = null;
    let treeObserver: MutationObserver | null = null;

    const unlink = () => {
      if (!described) return;
      const ids = (described.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((x) => x && x !== id);
      if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
      else described.removeAttribute("aria-describedby");
      described = null;
    };

    const link = (el: HTMLElement, text: string) => {
      const target = describeTarget(el);
      if (target === described) return;
      unlink();
      if (!target || !tipDescribes(text, target.getAttribute("aria-label") ?? "", visibleText(target))) return;
      const prev = target.getAttribute("aria-describedby");
      target.setAttribute("aria-describedby", prev ? `${prev} ${id}` : id);
      described = target;
    };

    const hide = () => {
      clearTimeout(timer);
      if (shown) lastHide = Date.now();
      unlink();
      shown = null;
      treeObserver?.disconnect();
      setTip(null);
    };

    const disarm = () => {
      hide();
      attrObserver?.disconnect();
      armed = null;
      via = null;
    };

    const show = () => {
      const el = armed;
      if (!el || !el.isConnected || el === suppressed || el.getAttribute("aria-expanded") === "true") return;
      const a = attrsOf(el);
      const text = tipText(a);
      const kbd = tipKey(el.getAttribute("data-tip-key"), el.getAttribute("aria-keyshortcuts"), mac);
      if (!tipWorthShowing(text, kbd, a.visible ?? "", truncated(el))) {
        if (shown === el) hide(); // cambió el texto y ya no aporta
        return;
      }
      const warm = !!shown || Date.now() - lastHide < WARM;
      const again = shown === el;
      shown = el;
      if (!again) {
        unlink();
        treeObserver?.disconnect();
        treeObserver = new MutationObserver(() => shown && !shown.isConnected && disarm());
        treeObserver.observe(document.body, { childList: true, subtree: true });
      }
      link(el, text);
      // Al actualizar el texto de uno visible no se repite la entrada.
      setTip({ el, text, kbd, animate: !again && !warm, prefer: sideOf(el.getAttribute("data-tip-side")) });
    };

    const arm = (el: HTMLElement, how: "hover" | "focus") => {
      if (el === armed) {
        via = how;
        return;
      }
      const warm = !!shown || Date.now() - lastHide < WARM;
      disarm();
      suppressed = keepSuppressed(suppressed, el);
      armed = el;
      via = how;
      attrObserver = new MutationObserver((records) => {
        if (armed !== el) return;
        if (records.some((r) => r.attributeName === "aria-expanded") && el.getAttribute("aria-expanded") === "true") return hide();
        if (shown === el) show(); // data-tip, aria-label o atajo cambiaron mientras se ve: texto nuevo
      });
      attrObserver.observe(el, { attributes: true, attributeFilter: ["data-tip", "data-tip-key", "aria-label", "aria-keyshortcuts", "aria-expanded"] });
      clearTimeout(timer);
      if (how === "focus" || warm) show();
      else timer = window.setTimeout(show, DELAY);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = findTarget(e.target);
      if (el === armed) return;
      if (!el || e.buttons) {
        // El foco de teclado manda sobre el puntero que pasa por otro sitio.
        if (via === "hover") disarm();
        if (!el) suppressed = keepSuppressed(suppressed, null);
        return;
      }
      arm(el, "hover");
    };
    const onOut = (e: PointerEvent) => {
      if (!e.relatedTarget && via === "hover") disarm(); // el puntero salió de la ventana
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      if (!(t instanceof HTMLElement)) return;
      // Una pulsación, un foco: el siguiente ya no es suyo.
      const byKey = stepped;
      stepped = false;
      if (t.matches(TYPING)) {
        // Escribir es dejar el elemento: al volver con Mayús+Tab el tooltip sale otra vez.
        suppressed = keepSuppressed(suppressed, null, true);
        if (via === "focus") disarm();
        return;
      }
      const el = findTarget(t);
      // Solo cuenta si el destino es el enfocado o una etiqueta que lo envuelve (ColorInput).
      const target = el && (el === t || (el.contains(t) && !el.matches(INTERACTIVE))) ? el : null;
      if (!target) suppressed = keepSuppressed(suppressed, null);
      if (!t.matches(":focus-visible") || !byKey) return;
      // Dentro de un menú, recorrer con flechas no llena de tooltips: solo el motivo de una opción no disponible o un texto cortado.
      const quietMenu = t.closest('[role="menu"]') && t.getAttribute("aria-disabled") !== "true" && !truncated(t);
      if (!target || quietMenu) {
        if (via === "focus") disarm();
        return;
      }
      arm(target, "focus");
    };
    const onFocusOut = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      const owner = armed && armed.contains(t) ? armed : t;
      suppressed = suppressedAfterBlur(suppressed, owner);
      if (via === "focus" && owner === armed) disarm();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Shift") {
        stepped = STEPS.has(e.key);
        // La marca vale para el foco que mueve esta pulsación: un foco posterior lo pone la aplicación, no la persona.
        clearTimeout(stepTimer);
        if (stepped) stepTimer = setTimeout(() => { stepped = false; }, STEP_MS);
      }
      if (["Shift", "Meta", "Control", "Alt", "CapsLock"].includes(e.key)) return;
      // Cualquier tecla oculta; Esc incluido, sin consumirla (no es una capa).
      if (armed) suppressed = armed;
      hide();
    };
    const onDown = () => {
      stepped = false;
      if (armed) suppressed = armed;
      hide();
    };
    const onAway = () => hide();

    hideImpl = (suppress) => {
      if (suppress) suppressed = suppress;
      else if (armed) suppressed = armed;
      hide();
    };

    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("pointerout", onOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("wheel", onAway, { capture: true, passive: true });
    window.addEventListener("scroll", onAway, true);
    window.addEventListener("resize", onAway);
    window.addEventListener("blur", onAway);
    return () => {
      clearTimeout(stepTimer);
      disarm();
      hideImpl = null;
      document.removeEventListener("pointerover", onOver, true);
      document.removeEventListener("pointerout", onOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("wheel", onAway, true);
      window.removeEventListener("scroll", onAway, true);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("blur", onAway);
    };
  }, [id]);

  const [side, setSide] = useState<Side>("top");
  useLayoutEffect(() => {
    const node = box.current;
    if (!tip || !node) return;
    const r = tip.el.getBoundingClientRect();
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const p = (tip.prefer === "right" ? placeRight(r, size, viewport) : null) ?? placeTooltip(r, size, viewport, tip.prefer === "bottom" ? "bottom" : "top");
    node.style.transform = `translate(${p.x}px, ${p.y}px)`;
    node.style.visibility = "visible";
    setSide(p.side);
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    // Posición en el contenedor exterior (transform) y animación en el interior: así no se pisan.
    <div ref={box} className="pointer-events-none fixed top-0 left-0 z-[100]" style={{ visibility: "hidden" }}>
      <div
        id={id}
        role="tooltip"
        key={`${tip.text}-${side}`}
        className={`jav-tooltip flex max-w-[240px] items-center gap-2 px-2 py-1 text-[12px] leading-4 text-fg ${
          tip.animate ? (side === "right" ? "origin-left animate-fade-in" : side === "top" ? "origin-bottom animate-pop-in" : "origin-top animate-pop-in-down") : ""
        } motion-reduce:animate-none`}
      >
        <span className="min-w-0 break-words">{tip.text}</span>
        {tip.kbd && (
          <kbd className="shrink-0 self-start rounded border border-muted/30 px-1 font-sans text-[11px] leading-[14px] text-muted-hi tabular-nums">{tip.kbd}</kbd>
        )}
      </div>
    </div>,
    document.body,
  );
}
