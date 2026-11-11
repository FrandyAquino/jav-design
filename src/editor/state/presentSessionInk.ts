// Tinta y láser de la presentación (spec 036 · D7, D8). Estado propio (trazo en curso, temporizador del láser);
// lo demás se lee y escribe por `SessionCtx`.
import {
  LASER_IDLE_MS,
  LASER_TRAIL_MS,
  appendPoint,
  canStartStroke,
  clearSlide,
  pushLaser,
  totalInkPoints,
  trimLaser,
  type InkStroke,
} from "../lib/presentInk.ts";
import type { SessionCtx } from "./presentSessionTypes.ts";

const INK_FULL = "Límite de dibujo en esta diapositiva: borra con E para seguir";

export function createInk(ctx: SessionCtx) {
  let strokeId: number | null = null;
  let strokeWarned = false;
  let nextStrokeId = 1;
  let laserTimer: unknown = null;

  function scheduleLaser(): void {
    if (laserTimer !== null) ctx.deps.clearTimeout(laserTimer);
    laserTimer = null;
    const laser = ctx.get().laser;
    const last = laser[laser.length - 1];
    if (!last) return;
    const now = ctx.deps.now();
    const delay = laser.length > 1 ? LASER_TRAIL_MS : Math.max(1, LASER_IDLE_MS - (now - last.t));
    laserTimer = ctx.deps.setTimeout(() => {
      laserTimer = null;
      if (!ctx.isActive()) return;
      ctx.set({ laser: trimLaser(ctx.get().laser, ctx.deps.now(), ctx.deps.reducedMotion()) });
      scheduleLaser();
    }, delay);
  }

  function dropLaser(): void {
    if (laserTimer !== null) ctx.deps.clearTimeout(laserTimer);
    laserTimer = null;
    if (ctx.get().laser.length) ctx.set({ laser: [] });
  }

  return {
    cancelStroke(): void {
      strokeId = null;
    },
    dropLaser,

    /** Libera temporizadores y trazo al terminar; no notifica (el núcleo restablece el estado). */
    dispose(): void {
      if (laserTimer !== null) ctx.deps.clearTimeout(laserTimer);
      laserTimer = null;
      strokeId = null;
      strokeWarned = false;
    },

    pointer(p: { x: number; y: number } | null): void {
      if (!p) {
        dropLaser();
        ctx.set({ pointer: null });
        return;
      }
      if (ctx.get().tool === "laser") {
        ctx.set({ pointer: p, laser: pushLaser(ctx.get().laser, { x: p.x, y: p.y, t: ctx.deps.now() }, ctx.deps.reducedMotion()) });
        scheduleLaser();
      } else {
        ctx.set({ pointer: p });
      }
    },

    clear(): void {
      const id = ctx.slideId();
      if (!id) return;
      strokeId = null;
      ctx.set({ ink: clearSlide(ctx.get().ink, id) });
      ctx.say("Dibujos borrados");
    },

    beginStroke(p: { x: number; y: number }, width: number): void {
      const id = ctx.slideId();
      if (!ctx.isActive() || ctx.get().tool !== "draw" || !id) return;
      strokeWarned = false;
      if (!canStartStroke(ctx.get().ink, id) || !(width > 0)) {
        strokeId = null;
        ctx.say(INK_FULL);
        return;
      }
      const stroke: InkStroke = { id: nextStrokeId++, slideId: id, width, points: [p.x, p.y] };
      strokeId = stroke.id;
      ctx.set({ ink: [...ctx.get().ink, stroke] });
    },

    extendStroke(p: { x: number; y: number }, minDist: number): void {
      if (!ctx.isActive() || strokeId === null) return;
      const all = ctx.get().ink;
      const i = all.findIndex((s) => s.id === strokeId);
      if (i < 0) return;
      const result = appendPoint(all[i]!, p, minDist, totalInkPoints(all));
      if (result === "same") return;
      if (result === "full") {
        // El trazo se corta ahí; se avisa una sola vez por trazo.
        strokeId = null;
        if (!strokeWarned) ctx.say(INK_FULL);
        strokeWarned = true;
        return;
      }
      const ink = all.slice();
      ink[i] = result;
      ctx.set({ ink });
    },

    endStroke(): void {
      strokeId = null;
    },
  };
}
