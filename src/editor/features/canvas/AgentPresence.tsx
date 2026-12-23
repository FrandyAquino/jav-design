import { presenceLabel } from '../../lib/teamPresenceIdentity.ts';
import { stopTeamFollow, useTeams } from '../../state/teams.ts';
import { ordinaryTeamMember } from '../teams/teamModel.ts';
import { trackTeamFollow } from '../teams/teamFollow.ts';
import { MIN_ZOOM } from "../../lib/camera.ts";
import { prefersReducedMotion as reduceMotion } from "../../state/editorPreferences.ts";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { agentLabel, type ChatThread } from "../../../core/agents/chat.ts";
import { nodeEl, rectIn, type ScreenRect } from "../../lib/dom.ts";
import { useEditor, type AgentPresence, type EditorState } from "../../state/store.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { pageOf } from "../../../core/model/pages.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { agentColor as colorOf, createGroupZonesSelector, type GroupZone } from "./agentColors.ts";

/** Cuánto tiempo sigue visible un agente tras su última acción. */
export const LIVE_MS = 9000;
/** Si tocaste el canvas hace menos de esto, la cámara no te quita el control. */
const USER_GRACE_MS = 3000;
const LOOK_ACTIONS = new Set(["Mirando", "Capturando", "Buscando", "Revisando variables"]);
/** Solo lo que cambia el lienzo mueve la cámara: mirar o capturar no debe arrastrarte a otro sitio. */
const FOLLOW_ACTIONS = new Set(["Diseñando", "Importando kit", "Deshaciendo"]);

/** Agentes del chat con un encargo en curso (con la misma firma que su presencia): siguen "vivos" mientras piensan. */
function workingAgents(threads: Record<string, ChatThread>): Set<string> {
  const out = new Set<string>();
  for (const t of Object.values(threads)) {
    if (t.status !== "running") continue;
    const role = t.items.findLast((i) => i.role)?.role;
    if (role) out.add(agentLabel(t.agentName, role));
  }
  return out;
}

/**
 * Color del agente con los hilos actuales del store (D3: el de su grupo o el de su rol). Para quien pinta
 * fuera de `AgentCursors` (destello de `Overlay`): lee el store en el render, sin suscribirse.
 */
export function agentColor(agent: string): string {
  return colorOf(agent, useEditor.getState().threads);
}

function unionRect(ids: string[], box: DOMRect): ScreenRect | null {
  let r: ScreenRect | null = null;
  for (const id of ids) {
    const el = nodeEl(id);
    if (!el) continue;
    const q = rectIn(el, box);
    if (!r) r = { ...q };
    else {
      const x = Math.min(r.x, q.x);
      const y = Math.min(r.y, q.y);
      r = { x, y, w: Math.max(r.x + r.w, q.x + q.w) - x, h: Math.max(r.y + r.h, q.y + q.h) - y };
    }
  }
  return r;
}

/** Página donde trabaja el agente: la que trae la presencia o, si no, la del primer nodo que toca. */
export function presencePage(doc: JavDocument | null, p: Pick<AgentPresence, "pageId" | "nodeIds">): string | undefined {
  if (p.pageId) return p.pageId;
  const first = p.nodeIds[0];
  return doc && first ? pageOf(doc, first)?.id : undefined;
}

interface Cursor {
  id: string;
  agent: string;
  action: string;
  detail?: string;
  r: ScreenRect;
  fading: boolean;
  instant: boolean;
}



/**
 * Agentes trabajando en vivo: un cursor con su nombre y lo que hace, sobre los nodos que toca,
 * y (si está activado) la cámara los sigue cuando trabajan fuera de la vista.
 */
export function AgentCursors({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const [cursors, setCursors] = useState<Cursor[]>([]);
  // Última posición conocida por agente: las acciones sin nodos (orientarse, leer guías) no lo mueven.
  const lastRect = useRef(new Map<string, ScreenRect>());
  const lastIds = useRef(new Map<string, string>());

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    let docId = "";
    let camera = useEditor.getState().camera;
    let pageId = "";
    return observeCanvas(vp, () => {
      const state = useEditor.getState();
      if (docId !== state.docId) {
        lastRect.current.clear();
        lastIds.current.clear();
        docId = state.docId;
      }
      // Las posiciones recordadas son de la página anterior: no valen en esta.
      if (pageId !== state.pageId) {
        lastRect.current.clear();
        pageId = state.pageId;
      }
      // Si se movió la cámara, el cursor va pegado al nodo (sin transición que lo haga flotar detrás).
      const panning = state.camera !== camera;
      camera = state.camera;
      // Mientras el agente tenga un encargo en curso sigue vivo aunque tarde en su próxima llamada.
      const working = workingAgents(state.threads);
      const now = Date.now();
      const workingHere = (p: AgentPresence) => !p.sessionId && working.has(p.agent);
      const expiry = (p: AgentPresence) => p.sessionId && p.expiresAt ? p.expiresAt : p.at + LIVE_MS;
      const alive = (p: AgentPresence) => workingHere(p) || now < expiry(p);
      const box = vp.getBoundingClientRect();
      const next: Cursor[] = [];
      let deadline: number | undefined;
      for (const agent of new Set([...lastRect.current.keys(), ...lastIds.current.keys()])) {
        if (!state.presence[agent] || !alive(state.presence[agent])) {
          lastRect.current.delete(agent);
          lastIds.current.delete(agent);
        }
      }
      for (const [id, p] of Object.entries(state.presence)) {
        if (!alive(p) || p.scan || p.frameId || p.frameTargets || ordinaryTeamMember(p, state.threads, useTeams.getState().teams)) continue;
        // Solo los agentes de la página activa; los demás se ven como punto en el panel de páginas.
        const page = presencePage(state.doc, p);
        if (page && page !== state.pageId) {
          lastRect.current.delete(id);
          continue;
        }
        const fading = !workingHere(p) && now >= expiry(p) - 2500;
        // Con encargo en curso se revisa cada segundo si terminó (para empezar a desvanecerse).
        const due = workingHere(p) ? now + 1000 : expiry(p) - (fading ? 0 : 2500);
        deadline = Math.min(deadline ?? Infinity, due);
        const measured = p.nodeIds.length ? unionRect(p.nodeIds, box) : null;
        if (measured) lastRect.current.set(id, measured);
        const r = measured ?? lastRect.current.get(id);
        if (!r) continue;
        next.push({ id, agent: presenceLabel(p), action: p.action, detail: p.detail, r, fading, instant: panning });
      }
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setCursors(next);
      }
      return deadline;
    });
  }, [viewportRef]);

  useFollowAgent(viewportRef, lastIds);
  return (
    <>
      <GroupZoneOutlines viewportRef={viewportRef} />
      {cursors.map((c) => <AgentCursor key={c.id} cursor={c} />)}
    </>
  );
}

function AgentCursor({ cursor: c }: { cursor: Cursor }) {
  const color = useEditor(s => colorOf(c.agent, s.threads));
  const look = LOOK_ACTIONS.has(c.action);
  // El cursor se apoya en la esquina superior izquierda de lo que toca (un poco dentro).
  const x = c.r.x + Math.min(20, c.r.w / 2);
  const y = c.r.y + Math.min(20, c.r.h / 2);
  return (
    <div className={`transition-opacity duration-500 motion-reduce:transition-none ${c.fading ? "opacity-0" : "opacity-100"}`}>
      {look && (
        <div
          aria-hidden
          className="absolute rounded-sm border border-dashed"
          style={{ left: c.r.x - 3, top: c.r.y - 3, width: c.r.w + 6, height: c.r.h + 6, borderColor: color }}
        />
      )}
      <div
        role="status"
        aria-label={`${c.agent}: ${c.action}${c.detail ? `, ${c.detail}` : ""}`}
        className={`absolute top-0 left-0 flex items-start ${c.instant ? "" : "transition-transform duration-[450ms] ease-jav-in-out motion-reduce:transition-none"}`}
        style={{ transform: `translate(${x}px, ${y}px)` }}
      >
        <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]">
          <path d="M1 1 L1 15 L5 11 L8 17 L10.5 16 L7.5 10 L13 10 Z" fill={color} stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        <span
          className="mt-3 -ml-0.5 max-w-[260px] truncate rounded-md px-1.5 py-1 text-[11px] leading-none font-medium text-canvas shadow-lg shadow-black/30"
          style={{ background: color }}
        >
          {c.agent} · {c.action}
          {c.detail && <span className="font-normal opacity-80"> · {c.detail}</span>}
        </span>
      </div>
    </div>
  );
}

interface MeasuredZone extends GroupZone {
  r: ScreenRect;
}

/**
 * Contorno del contenedor reservado de cada agente de grupo que trabaja (spec 021): 1 px discontinuo en su
 * color, a 2 px fuera del frame. Es overlay, no contenido; sin transición (aparece y desaparece).
 */
function GroupZoneOutlines({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const selectZones = useMemo(createGroupZonesSelector, []);
  const zones = useEditor(selectZones);
  const [measured, setMeasured] = useState<MeasuredZone[]>([]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || zones.length === 0) {
      setMeasured([]);
      return;
    }
    let last = "";
    return observeCanvas(vp, () => {
      const box = vp.getBoundingClientRect();
      const next: MeasuredZone[] = [];
      // Un contenedor de otra página no está en el DOM: no se pinta.
      for (const z of zones) {
        const el = nodeEl(z.zoneId);
        if (el) next.push({ ...z, r: rectIn(el, box) });
      }
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setMeasured(next);
      }
    });
  }, [viewportRef, zones]);

  return measured.map((z) => (
    <div
      key={z.zoneId}
      aria-hidden
      data-agent-zone={z.zoneId}
      className="absolute border border-dashed"
      style={{ left: z.r.x - 3, top: z.r.y - 3, width: z.r.w + 6, height: z.r.h + 6, borderColor: z.color }}
    />
  ));
}

/**
 * Seguir al agente: cuando toca nodos fuera de la vista, la cámara se desplaza (y aleja si no caben)
 * para mostrarlos; si trabaja en otra página, primero cambia a ella. Nunca mientras tú estás usando el canvas.
 */
function useFollowAgent(viewportRef: RefObject<HTMLDivElement | null>, lastIds: RefObject<Map<string, string>>) {
  const lastUser = useRef(0);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const mark = () => {
      lastUser.current = Date.now();
      stopTeamFollow();
    };
    const keydown = (event: KeyboardEvent) => {
      lastUser.current = Date.now();
      if (event.key === "Escape") stopTeamFollow();
    };
    vp.addEventListener("pointerdown", mark);
    vp.addEventListener("wheel", mark, { passive: true });
    window.addEventListener("keydown", keydown);
    return () => {
      vp.removeEventListener("pointerdown", mark);
      vp.removeEventListener("wheel", mark);
      window.removeEventListener("keydown", keydown);
    };
  }, [viewportRef]);

  useEffect(() => {
    let anim = 0;
    let retry = 0;
    const cancel = () => {
      cancelAnimationFrame(anim);
      cancelAnimationFrame(retry);
    };
    const move = (ids: string[], teamWrite?: EditorState["setCamera"], measured?: (ok: boolean) => void) => {
      const { docId, pageId, setCamera } = useEditor.getState();
      const write = teamWrite ?? setCamera;
      // La presencia llega antes que el documento actualizado: se reintenta unos frames hasta que
      // los nodos nuevos estén en el DOM (máx. ~1 s).
      let tries = 0;
      const attempt = () => {
        const cur = useEditor.getState();
        // Si mientras tanto cambiaste de página o de documento, o tocaste el canvas, se abandona.
        if (cur.docId !== docId || cur.pageId !== pageId) return;
        if (!teamWrite && (!cur.follow || Date.now() - lastUser.current < USER_GRACE_MS)) return;
        const vp = viewportRef.current;
        if (!vp) return measured?.(false);
        const box = vp.getBoundingClientRect();
        const r = unionRect(ids, box);
        if (!r) {
          if (++tries < 60) retry = requestAnimationFrame(attempt);
          else measured?.(false);
          return;
        }
        measured?.(true);
        const margin = 48;
        const visible = r.x >= margin && r.y >= margin && r.x + r.w <= box.width - margin && r.y + r.h <= box.height - margin;
        if (visible) return;
        const cam = useEditor.getState().camera;
        // Si no cabe, se aleja lo justo (nunca acerca: eso lo decides tú).
        const fit = Math.min(1, ((box.width - margin * 2) / r.w) * 0.9, ((box.height - margin * 2) / r.h) * 0.9);
        const zoom = fit < 1 ? Math.max(MIN_ZOOM, cam.zoom * fit) : cam.zoom;
        // Centro del objetivo en coordenadas del mundo → misma posición centrada con el zoom nuevo.
        const wx = (r.x + r.w / 2 - cam.x) / cam.zoom;
        const wy = (r.y + r.h / 2 - cam.y) / cam.zoom;
        const target = { zoom, x: box.width / 2 - wx * zoom, y: box.height / 2 - wy * zoom };
        cancelAnimationFrame(anim);
        if (reduceMotion()) return write(target);
        const from = { ...cam };
        const start = performance.now();
        const step = (t: number) => {
          // Si el usuario toca el canvas a mitad, se detiene.
          if (!teamWrite && Date.now() - lastUser.current < 50) return;
          const p = Math.min(1, (t - start) / 450);
          const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
          write({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, zoom: from.zoom + (target.zoom - from.zoom) * e });
          if (p < 1) anim = requestAnimationFrame(step);
        };
        anim = requestAnimationFrame(step);
      };
      retry = requestAnimationFrame(attempt);
    };
    const unsubscribeTeam = trackTeamFollow(cancel, move);
    const unsub = useEditor.subscribe((s, prev) => {
      if (useTeams.getState().following) return;
      if (s.docId !== prev.docId || !s.follow) cancel();
      if (s.presence === prev.presence || !s.follow) return;
      // Al expirar una sesión no repetir la última acción de las que quedan.
      const changed = Object.entries(s.presence).find(([id, entry]) => prev.presence[id] !== entry);
      if (!changed) return;
      const [id, latest] = changed;
      if (latest.scan || !latest.nodeIds.length || !FOLLOW_ACTIONS.has(latest.action)) return;
      if (ordinaryTeamMember(latest, s.threads, useTeams.getState().teams)) return;
      if (latest.docId && latest.docId !== s.docId) return;
      const key = latest.nodeIds.join(",");
      if (lastIds.current.get(id) === key) return;
      const found = presencePage(s.doc, latest);
      const page = found && s.doc?.pages.some((p) => p.id === found) ? found : s.pageId;
      lastIds.current.set(id, key);
      if (Date.now() - lastUser.current < USER_GRACE_MS) return;
      cancel();
      if (page !== s.pageId) s.setPage(page);
      move(latest.nodeIds);
    });
    return () => {
      unsub();
      unsubscribeTeam();
    };
  }, [viewportRef, lastIds]);
}
