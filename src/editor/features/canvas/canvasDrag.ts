import type { DropState } from "./dropPreview.ts";
import type { Homes } from "./dropTarget.ts";
import type { PanSample } from "./panInertia.ts";
import type { Camera, Tool } from "../../state/store.ts";
import type { TransformDrag as HandleDrag } from "./groupDrag.ts";
import type { SnapTargets, WorldRect } from "./snap.ts";
import type { Mods, RotateDrag } from "./transformDrag.ts";
import type { DrawTarget } from "./penModel.ts";
import type { SnapHold } from "./pointerModel.ts";

/** Arrastres del lienzo (estado del gesto en curso, en una ref del Canvas; nunca en el store). */

export type Point = { x: number; y: number };

export type TransformDrag = HandleDrag & { snap: SnapTargets | null; moved: boolean };

export type MoveDrag = {
  kind: "move";
  clickTarget?: string;
  start: Point;
  /** Inicio en px de pantalla y tipo de puntero: el umbral de arrastre no depende del zoom (`pointerModel.ts`). */
  client: Point;
  pointerType: string;
  /** Imanes enganchados (histéresis): no se sueltan hasta alejarse algo más que el umbral de entrada. */
  hold: SnapHold;
  /** Mayús sobre una capa ya elegida: si el gesto acaba en clic (sin mover), sale de la selección al soltar. */
  unselect?: string;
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
  /** Cambio de contenedor si se suelta ahora (`dropPreview.ts`). */
  drop?: DropState | null;
  /** Dónde estaba cada capa al pulsar: si otra persona la cambia de sitio, el gesto se descarta. */
  homes: Homes;
};

export type Drag = (
  | { kind: "pan"; start: Point; camera: Camera; link?: string | null; samples: PanSample[] }
  | MoveDrag
  | TransformDrag
  | RotateDrag
  | { kind: "create"; tool: Tool; start: Point; current: Point } & DrawTarget
  // `scope`: contenedor del recuadro con ⌘ (null = página). `pending`: ⌘ pulsado sobre una capa, aún sin moverse 3 px (D5).
  | { kind: "marquee"; start: Point; base: string[]; scope: string | null; prev: string[]; pending: { client: Point; picked: string; shift: boolean } | null; client: Point; pointerType: string; armed?: boolean }
  | { kind: "reorder"; ids: string[]; parent: string; horizontal: boolean; start: Point; client: Point; pointerType: string; moved: boolean; index: number | null; clickTarget?: string; drop?: DropState | null; homes: Homes }
  // Herramienta Zoom (Sprint 6 · D): puntos en px del viewport. Nunca toca el documento.
  | { kind: "zoom"; start: Point; current: Point }
) & { previewToken?: number };

export const isTransformDrag = (d: Drag | null): d is TransformDrag => !!d && (d.kind === "resize" || d.kind === "group-resize" || d.kind === "scale");

export const modsOf = (e: { shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): Mods => ({ shift: e.shiftKey, alt: e.altKey, noSnap: e.metaKey || e.ctrlKey });
