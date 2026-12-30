import type { PointerEvent as ReactPointerEvent } from "react";
import { MAX_OPS_EDITOR } from "../../../core/operations/limits.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { nodeEl, worldEl } from "../../lib/dom.ts";
import { sendOps } from "../../services/net.ts";
import { useResponsive } from "../../state/responsive.ts";
import { useEditor } from "../../state/store.ts";
import { activeRound, reorderTarget, type CanvasCtl } from "./canvasController.ts";
import type { Drag, MoveDrag, Point } from "./canvasDrag.ts";
import { hitPathsAt } from "./deepSelect.ts";
import { commonContainer, dropContainer, leftHome, reparentOps, staysHanging, type Homes, type Size } from "./dropTarget.ts";

type ReorderDrag = Extract<Drag, { kind: "reorder" }>;
type Box = Point & Size;

/** Cambio de contenedor en curso: destino, cajas en el mundo y, en un auto layout, la posición de inserción. */
export interface DropState {
  target: string | null;
  boxes: Map<string, Box>;
  index: number | null;
}

/** Caja sin girar en el mundo: el centro del AABB es el de la caja. */
function worldBox(ctl: CanvasCtl, el: HTMLElement): Box {
  const r = ctl.worldRectOf(el);
  return { x: r.x + r.w / 2 - el.offsetWidth / 2, y: r.y + r.h / 2 - el.offsetHeight / 2, w: el.offsetWidth, h: el.offsetHeight };
}

/** La misma caja como se ve en pantalla (con su giro): comparte centro con la caja sin girar. */
function visualBox(ctl: CanvasCtl, id: string, box: Box): Box {
  const { w, h } = ctl.worldRectOf(nodeEl(id)!);
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Origen del contenido de un contenedor en el mundo (con su scroll descontado); la página es el 0, 0. */
function originOf(ctl: CanvasCtl, id: string | null): Point | null {
  if (!id) return { x: 0, y: 0 };
  const el = nodeEl(id);
  if (!el) return null;
  const r = ctl.worldRectOf(el);
  return { x: r.x - el.scrollLeft, y: r.y - el.scrollTop };
}

/*
 * Leer lo que hay bajo el puntero cuesta, con miles de capas, más que el resto del arrastre: la espera hasta la lectura
 * siguiente crece con lo que tardó la última (apenas se nota en un documento normal).
 */
let probe: { drag: object; at: number; wait: number; x: number; y: number; hits: string[][] } | null = null;
export const probeWait = (cost: number): number => Math.min(120, Math.max(16, cost * 50));
/** Ms hasta poder leer otra vez. */
export const dropProbeDelay = (): number => (probe ? Math.max(0, probe.at + probe.wait - performance.now()) : 0);
/** La última respuesta de `dropStateAt` usó lo que había bajo un punto anterior: falta una lectura exacta. */
export const dropProbeStale = (e: { clientX: number; clientY: number }): boolean => !!probe && (probe.x !== e.clientX || probe.y !== e.clientY);

function hitsNear(drag: object, e: { clientX: number; clientY: number }): string[][] {
  const now = performance.now();
  if (!probe || probe.drag !== drag || now - probe.at >= probe.wait) {
    const hits = hitPathsAt(e.clientX, e.clientY);
    probe = { drag, at: now, wait: probeWait(performance.now() - now), x: e.clientX, y: e.clientY, hits };
  }
  return probe.hits;
}

let trailing: ReturnType<typeof setTimeout> | undefined;
/** Otra lectura cuando se pueda, por si el puntero se queda quieto. La siguiente sustituye a la pendiente. */
export function scheduleDropProbe(read: () => void): void {
  clearTimeout(trailing);
  trailing = setTimeout(read, dropProbeDelay() + 2);
}
export const cancelDropProbe = (): void => clearTimeout(trailing);

/** Fin del gesto (soltar, cancelar o desmontar): ni la muestra ni la lectura pendiente sirven para otro. */
export const resetDropProbe = (): void => { probe = null; cancelDropProbe(); };

/** Qué contenedor recibiría lo arrastrado ahora, o null si se queda en el suyo. */
export function dropStateAt(ctl: CanvasCtl, d: MoveDrag | ReorderDrag, positions: Readonly<Record<string, Point>>, world: Point, e: Pick<ReactPointerEvent, "clientX" | "clientY">): DropState | null {
  const { doc } = useEditor.getState();
  const ids = d.kind === "move" ? d.items.map((it) => it.id) : d.ids;
  // Con la vista responsive no se cambia la estructura; cada capa son dos operaciones del lote.
  if (!doc || useResponsive.getState().preview || ids.length * 2 > MAX_OPS_EDITOR) return null;
  const from = commonContainer(doc, ids);
  if (from === undefined || leftHome(doc, d.homes)) return null;
  if (d.kind === "reorder") {
    // Dentro de su auto layout, arrastrar sigue siendo reordenar aunque pase por encima de otra tarjeta.
    const el = from ? nodeEl(from) : null;
    const r = el ? ctl.worldRectOf(el) : null;
    if (!r || (world.x >= r.x && world.x <= r.x + r.w && world.y >= r.y && world.y <= r.y + r.h)) return null;
  }
  const origin = originOf(ctl, from);
  if (!origin) return null;
  const boxes = new Map<string, Box>();
  for (const id of ids) {
    const el = nodeEl(id);
    if (!el) return null;
    const box = worldBox(ctl, el);
    const at = positions[id];
    boxes.set(id, { ...box, ...(at ? { x: origin.x + at.x, y: origin.y + at.y } : { x: box.x + world.x - d.start.x, y: box.y + world.y - d.start.y }) });
  }
  const all = [...boxes.values()];
  const left = Math.min(...all.map((b) => b.x)), top = Math.min(...all.map((b) => b.y));
  const size = { w: Math.max(...all.map((b) => b.x + b.w)) - left, h: Math.max(...all.map((b) => b.y + b.h)) - top };
  const sizeOf = (id: string) => { const el = nodeEl(id); return el ? { w: el.offsetWidth, h: el.offsetHeight } : null; };
  const target = dropContainer(doc, ids, from, hitsNear(d, e), size, sizeOf);
  if (target === from) return null;
  if (target === null && from && staysHanging(doc, ids, ids.map((id) => visualBox(ctl, id, boxes.get(id)!)), ctl.worldRectOf(nodeEl(from)!))) return null;
  return { target, boxes, index: null };
}

/** Otra persona cambió de contenedor lo que se arrastra: soltar no debe devolverlo ni escribir coordenadas del sitio viejo. */
export function movedAway(doc: JavDocument, d: MoveDrag | ReorderDrag): boolean {
  return leftHome(doc, d.homes);
}

/** Enseña el destino: contorno del frame, línea de inserción en un auto layout y lo arrastrado por encima de todo. */
export function showDrop(ctl: CanvasCtl, drop: DropState | null, world: Point): void {
  const state = useEditor.getState();
  if (state.hover !== (drop?.target ?? null)) state.setHover(drop?.target ?? null);
  if (!drop) { clearGhost(); ctl.setDropLine((l) => (l ? null : l)); return; }
  const layout = drop.target ? locateInEditor(state.doc!, drop.target)?.node.layout ?? "none" : "none";
  if (drop.target && layout !== "none") {
    const at = reorderTarget(ctl, { parent: drop.target, horizontal: layout === "horizontal" }, world);
    drop.index = at.index;
    ctl.setDropLine(at.line);
  } else ctl.setDropLine((l) => (l ? null : l));
  paintGhost(drop.boxes);
}

/** Confirma el cambio en un lote (un ⌘Z). La vista previa sigue hasta que llega el documento: sin parpadeo. */
export function commitDrop(ctl: CanvasCtl, doc: JavDocument, drop: DropState, homes: Homes): boolean {
  const origin = originOf(ctl, drop.target);
  if (!origin) return false;
  const ops = reparentOps(doc, [...drop.boxes.keys()], drop.target, drop.boxes, origin, drop.index, activeRound(), homes);
  if (!ops.length || !sendOps(ops, drop.target ? "Mover a otro frame" : "Sacar del frame")) return false;
  const { docId } = useEditor.getState();
  // La copia deja de ser del gesto en curso: otro arrastre, aunque sea de las mismas capas, pinta la suya.
  landing?.remove();
  const mine = landing = ghost?.el ?? null;
  ghost = null;
  const finish = () => {
    clearTimeout(timer);
    stop();
    mine?.remove();
    if (landing === mine) landing = null;
    // Rechazado o sin respuesta: lo arrastrado vuelve a verse donde estaba, salvo que ya haya otro gesto.
    if (useEditor.getState().doc === doc && !ctl.drag.current) useEditor.getState().setPatches({});
  };
  const timer = setTimeout(finish, 1500);
  const stop = useEditor.subscribe((s) => { if (s.doc !== doc || s.docId !== docId) finish(); });
  return true;
}

/*
 * Lo arrastrado sale de su contenedor antes de soltarlo, pero sigue siendo su hijo: un frame que recorta lo escondería y
 * otro de más arriba lo taparía. Mientras tanto se pinta una copia inerte encima del mundo (misma cámara, sin ids).
 */
let ghost: { el: HTMLElement; key: string } | null = null;
/** Copia ya soltada que espera al documento. */
let landing: HTMLElement | null = null;

export function clearGhost(): void {
  ghost?.el.remove();
  ghost = null;
}

function paintGhost(boxes: ReadonlyMap<string, Box>): void {
  const world = worldEl();
  if (!world) return;
  const key = [...boxes.keys()].join("\u0000");
  if (ghost?.key !== key || !ghost.el.isConnected) {
    clearGhost();
    landing?.remove();
    const el = document.createElement("div");
    el.setAttribute("data-jav-drag-ghost", "");
    el.setAttribute("aria-hidden", "true");
    for (const id of boxes.keys()) {
      const source = nodeEl(id);
      if (!source) continue;
      const copy = source.cloneNode(true) as HTMLElement;
      for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
        n.removeAttribute("data-jav-id");
        n.removeAttribute("id");
      }
      Object.assign(copy.style, { position: "absolute", left: "0", top: "0", margin: "0", willChange: "translate", width: `${source.offsetWidth}px`, height: `${source.offsetHeight}px`, opacity: String(locateInEditor(useEditor.getState().doc!, id)?.node.opacity ?? 1) });
      el.append(copy);
    }
    world.append(el);
    ghost = { el, key };
  }
  [...boxes.values()].forEach((b, i) => {
    const copy = ghost!.el.children[i] as HTMLElement | undefined;
    // Con `translate` (se suma al giro propio) mover la copia no recoloca el mundo.
    if (copy) copy.style.translate = `${b.x}px ${b.y}px`;
  });
}
