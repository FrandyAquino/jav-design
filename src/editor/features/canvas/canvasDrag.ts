import type { Camera, Tool } from "../../state/store.ts";
import type { TransformDrag as HandleDrag } from "./groupDrag.ts";
import type { SnapTargets, WorldRect } from "./snap.ts";
import type { Mods, RotateDrag } from "./transformDrag.ts";

/** Arrastres del lienzo (estado del gesto en curso, en una ref del Canvas; nunca en el store). */

export type Point = { x: number; y: number };

export type TransformDrag = HandleDrag & { snap: SnapTargets | null; moved: boolean };

export type MoveDrag = {
  kind: "move";
  clickTarget?: string;
  start: Point;
  items: { id: string; x: number; y: number }[];
  moved: boolean;
  box: WorldRect | null;
  snap: SnapTargets | null;
  /** Hermanos visibles y no bloqueados: el espaciado inteligente (Sprint 6 · C) mide contra ellos. */
  peers: WorldRect[];
  /**
   * Ids cuyos imanes (`snap`/`peers`) aún no se han calculado. Recorrer los hermanos (todas las raíces de la página
   * al mover una raíz) costaba ~0,8 ms a 10k y ~4 ms a 50k dentro del clic de seleccionar (F6); se calculan al
   * empezar a mover de verdad, porque un clic sin arrastre no los usa. Toman el documento y el DOM del primer
   * movimiento, no los del clic: si otro actor movió una hermana entre medias, se imanta a donde está ahora
   * (`box` e `items` siguen siendo los del clic). Durante el arrastre no cambian, como antes.
   */
  snapPending?: string[];
};

export type Drag = (
  | { kind: "pan"; start: Point; camera: Camera; link?: string | null }
  | MoveDrag
  | TransformDrag
  | RotateDrag
  | { kind: "create"; tool: Tool; start: Point; current: Point; parent: string | null; origin: Point; flow: boolean }
  // `scope`: contenedor del recuadro con ⌘ (null = página). `pending`: ⌘ pulsado sobre una capa, aún sin moverse 3 px (D5).
  | { kind: "marquee"; start: Point; base: string[]; scope: string | null; prev: string[]; pending: { client: Point; picked: string; shift: boolean } | null }
  | { kind: "reorder"; id: string; parent: string; horizontal: boolean; start: Point; moved: boolean; index: number | null; clickTarget?: string }
  // Herramienta Zoom (Sprint 6 · D): puntos en px del viewport. Nunca toca el documento.
  | { kind: "zoom"; start: Point; current: Point }
) & { previewToken?: number };

export const isTransformDrag = (d: Drag | null): d is TransformDrag => !!d && (d.kind === "resize" || d.kind === "group-resize" || d.kind === "scale");

export const modsOf = (e: { shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): Mods => ({ shift: e.shiftKey, alt: e.altKey, noSnap: e.metaKey || e.ctrlKey });
