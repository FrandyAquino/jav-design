import { useLayoutEffect, useMemo, useRef } from "react";
import type { JavNode } from "../../../../core/model/types.ts";
import type { Camera } from "../../../state/store.ts";
import { LOD_SCALE, TILE_WORLD, intersects, tileBox, tilesOf } from "./lodModel.ts";
import type { LodState, Slice } from "./useLod.ts";

/**
 * Spike LOD: los mapas de bits de las raíces cubiertas, compuestos en teselas del mundo bajo el DOM. La cámara solo
 * cambia el `transform` del contenedor (lo compone la GPU); una tesela se repinta cuando cambia lo que contiene.
 */
export function LodLayer({ lod, roots, camera, mounted }: { lod: LodState; roots: readonly JavNode[]; camera: Camera; mounted: ReadonlySet<string> | null }) {
  const { covered, slices, version } = lod;
  // Se pinta lo cubierto que no tiene DOM (por debajo del umbral, o mientras entra por tandas al acercarse).
  const active = lod.enabled && mounted !== null;
  // Tesela → raíces cubiertas que la tocan, en orden de pintado.
  const plan = useMemo(() => {
    const out = new Map<string, { id: string; slice: Slice }[]>();
    if (!active) return out;
    for (const r of roots) {
      if (!covered.has(r.id) || mounted!.has(r.id)) continue;
      const slice = slices.get(r.id);
      if (!slice) continue;
      for (const key of tilesOf(slice.box)) {
        let list = out.get(key);
        if (!list) out.set(key, (list = []));
        list.push({ id: r.id, slice });
      }
    }
    return out;
    // `version` cambia cuando cambia un mapa de bits (el Map es estable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, roots, covered, slices, version, mounted]);

  const container = useRef<HTMLDivElement>(null);
  const drawn = useRef(new Map<string, { el: HTMLCanvasElement; list: { id: string; slice: Slice }[] }>());

  useLayoutEffect(() => {
    const canvases = new Map<string, HTMLCanvasElement>();
    for (const el of container.current?.querySelectorAll<HTMLCanvasElement>("canvas[data-tile]") ?? []) canvases.set(el.dataset.tile!, el);
    for (const [key, list] of plan) {
      const el = canvases.get(key);
      if (!el) continue;
      const prev = drawn.current.get(key);
      if (prev && prev.el === el && prev.list.length === list.length && prev.list.every((p, i) => p.slice === list[i]!.slice)) continue;
      const ctx = el.getContext("2d");
      if (!ctx) continue;
      const tile = tileBox(key);
      ctx.clearRect(0, 0, el.width, el.height);
      for (const { slice } of list) {
        if (!intersects(tile, slice.box)) continue;
        ctx.drawImage(slice.canvas, (slice.box.x - tile.x) * LOD_SCALE, (slice.box.y - tile.y) * LOD_SCALE, slice.box.w * LOD_SCALE, slice.box.h * LOD_SCALE);
      }
      drawn.current.set(key, { el, list });
    }
    for (const key of drawn.current.keys()) if (!plan.has(key)) drawn.current.delete(key);
  }, [plan]);

  if (!active || plan.size === 0) return null;
  const px = TILE_WORLD * LOD_SCALE;
  return (
    <div
      ref={container}
      data-jav-lod=""
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0"
      style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, transformOrigin: "0 0" }}
    >
      {[...plan.keys()].map((key) => {
        const t = tileBox(key);
        return (
          <canvas
            key={key}
            width={px}
            height={px}
            data-tile={key}
            style={{ position: "absolute", left: t.x, top: t.y, width: TILE_WORLD, height: TILE_WORLD }}
          />
        );
      })}
    </div>
  );
}
