import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Eraser, Image, Loader2, Shapes, Sparkles, Spline, X, type LucideIcon } from "lucide-react";
import type { AssetJobKind, AssetJobView } from "../../../core/assets/assets.ts";
import { nodeEl, worldEl } from "../../lib/dom.ts";
import { announce, cancelAssetJob, CANCELED_ANNOUNCE, getAssets, subscribeAssets } from "../../state/assets.ts";
import { useEditor } from "../../state/store.ts";
import { agentColor } from "../canvas/AgentPresence.tsx";
import { observeCanvas } from "../canvas/observeCanvas.ts";
import {
  agentTag,
  CANCEL_LABEL,
  CANCEL_TIP,
  isMinimal,
  jobsForView,
  placeholderLabel,
  placeholderRect,
  placeholderText,
  progressLabel,
  progressPercent,
  revealCamera,
  statusText,
  type Rect,
} from "./placeholderModel.ts";

/**
 * Placeholders de assets (spec 034 · D8): capa de chrome sobre el lienzo respaldada por `assets:jobs`, no nodos del
 * documento. Montado en `Overlay` (mismas coordenadas que la selección); solo el botón «Cancelar» recibe el puntero.
 */

const ICONS: Record<AssetJobKind, LucideIcon> = { image: Sparkles, stock: Image, icon: Shapes, removeBackground: Eraser, vectorize: Spline };
const REVEAL_MS = 4000;

function measureRects(vp: HTMLElement, jobs: readonly AssetJobView[], zoom: number): Record<string, Rect> {
  const box = vp.getBoundingClientRect();
  const w = worldEl()?.getBoundingClientRect();
  const world = w ? { x: w.left - box.left, y: w.top - box.top } : { x: 0, y: 0 };
  const out: Record<string, Rect> = {};
  for (const job of jobs) {
    const t = job.targetId ? nodeEl(job.targetId)?.getBoundingClientRect() : undefined;
    const pEl = job.parentId ? nodeEl(job.parentId) : null;
    const p = pEl?.getBoundingClientRect();
    const r = placeholderRect(job, {
      zoom,
      world,
      target: t ? { x: t.left - box.left, y: t.top - box.top, w: t.width, h: t.height } : null,
      parent: pEl && p ? { x: p.left - box.left + pEl.clientLeft * zoom, y: p.top - box.top + pEl.clientTop * zoom, scrollX: pEl.scrollLeft, scrollY: pEl.scrollTop } : null,
    });
    if (r) out[job.id] = r;
  }
  return out;
}

export function AssetPlaceholders({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const docId = useEditor((st) => st.docId);
  const pageId = useEditor((st) => st.pageId);
  const jobs = jobsForView(s.jobs, docId, pageId);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [now, setNow] = useState(() => Date.now());
  const jobsKey = jobs.map((j) => `${j.id}:${j.targetId ?? ""}:${j.parentId ?? ""}:${JSON.stringify(j.box)}`).join("|");
  // Revelar (Experiencia · 8): el último trabajo pedido aquí, cuando ya se puede medir; nunca selecciona.
  const reveal = useRef<{ jobId: string; until: number } | null>(null);

  useEffect(() => {
    if (s.reveal) reveal.current = { jobId: s.reveal.jobId, until: Date.now() + REVEAL_MS };
  }, [s.reveal]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    return observeCanvas(vp, () => {
      const st = useEditor.getState();
      const zoom = st.camera.zoom || 1;
      const next = measureRects(vp, jobsRef.current, zoom);
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setRects(next);
      }
      const want = reveal.current;
      if (want && Date.now() > want.until) reveal.current = null;
      else if (want && next[want.jobId]) {
        reveal.current = null;
        const cam = revealCamera(st.camera, next[want.jobId]!, { w: vp.clientWidth, h: vp.clientHeight });
        if (cam) st.setCamera(cam);
      }
      return reveal.current ? Date.now() + 200 : undefined;
    });
  }, [viewportRef, jobsKey, s.reveal]);

  // Segundos de los indeterminados: un tic por segundo solo mientras haya alguno.
  const ticking = jobs.some((j) => j.progress === null);
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  if (!jobs.length) return null;
  const mine = new Set(s.pending.flatMap((p) => (p.jobId ? [p.jobId] : [])));
  return (
    <div data-jav-ignore="" data-jav-asset-layer="" className="pointer-events-none absolute inset-0">
      {jobs.map((job) => {
        const r = rects[job.id];
        return r ? <Placeholder key={job.id} job={job} r={r} now={now} localStep={s.localStep} own={mine.has(job.id)} /> : null;
      })}
    </div>
  );
}

function Placeholder({ job, r, now, localStep, own }: { job: AssetJobView; r: Rect; now: number; localStep: "model" | "running" | null; own: boolean }) {
  const minimal = isMinimal(job.kind, r);
  const over = !!job.targetId;
  const Icon = ICONS[job.kind];
  const pct = progressPercent(job.progress);
  const tag = agentTag(job.by);
  const [status, setStatus] = useState(() => statusText(job, null, localStep));
  const next = statusText(job, status, localStep);
  if (next !== status) setStatus(next);

  const cancel = () => {
    if (!cancelAssetJob(job.id)) return;
    // Lo pedido aquí lo anuncia `assets:done`; lo de otro editor o agente, este botón.
    if (!own) announce(CANCELED_ANNOUNCE);
  };

  return (
    <>
      {tag && (
        <span
          className="absolute max-w-[260px] truncate rounded-md px-1.5 py-1 text-[11px] leading-none font-medium text-canvas shadow-lg shadow-black/30"
          style={{ left: r.x, top: r.y - 22, background: agentColor(job.by) }}
        >
          {tag}
        </span>
      )}
      <div
        role="group"
        aria-label={placeholderLabel(job, localStep)}
        data-jav-asset-job={job.id}
        data-minimal={minimal ? "" : undefined}
        className={`absolute animate-fade-in overflow-hidden rounded-[2px] border border-dashed border-accent/60 motion-reduce:animate-none ${over ? "bg-black/35" : "bg-panel/60"}`}
        style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
      >
        <div aria-hidden className="jav-asset-shimmer absolute inset-0 animate-asset-shimmer bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.06),transparent)] motion-reduce:animate-none" />
        <span role="status" className="sr-only">
          {status.text}
        </span>
        {minimal ? (
          <button
            type="button"
            aria-label={CANCEL_LABEL}
            data-tip={CANCEL_TIP}
            onClick={cancel}
            className="group pointer-events-auto absolute top-1/2 left-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md text-muted-hi transition-colors duration-150 hover:bg-panel/90 hover:text-fg focus-visible:bg-panel/90 focus-visible:text-fg motion-reduce:transition-none"
          >
            <Loader2 size={12} aria-hidden className="animate-spin group-hover:hidden group-focus-visible:hidden" />
            <X size={13} aria-hidden className="hidden group-hover:block group-focus-visible:block" />
          </button>
        ) : (
          <>
            <div aria-hidden className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-2 text-center">
              <Icon size={16} className="shrink-0 text-accent-soft" />
              <span className="max-w-full truncate text-[11px] leading-4 text-fg">{placeholderText(job, localStep)}</span>
              {pct !== null && (
                <span className="h-1 w-[min(160px,70%)] overflow-hidden rounded-full bg-field">
                  <span className="block h-full rounded-full bg-accent transition-[width] duration-200 ease-jav-out motion-reduce:transition-none" style={{ width: `${pct}%` }} />
                </span>
              )}
              <span className="text-[11px] leading-4 text-muted-hi tabular-nums">{progressLabel(job, now)}</span>
            </div>
            <button
              type="button"
              aria-label={CANCEL_LABEL}
              data-tip={CANCEL_TIP}
              onClick={cancel}
              className="pointer-events-auto absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-panel/90 text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none"
            >
              <X size={13} aria-hidden />
            </button>
          </>
        )}
      </div>
    </>
  );
}
