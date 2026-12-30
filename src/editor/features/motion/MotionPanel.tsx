import { useEffect, useRef, useState } from "react";
import {
  MotionSchema,
  motionPropertyProblem,
  MOTION_PROPERTIES,
  MOTION_EASINGS,
  motionRoots,
  insertedKeyframe,
  type Motion,
  type MotionTrack,
} from "../../../core/model/motion.ts";
import { locate, walk } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";
import { MotionStage } from "./MotionStage.tsx";
import surface from "../../ui/toolSurface.module.css";
import {
  exportMotion,
  type MotionFormat,
} from "../../services/motionExport.tsx";
const control =
  "mt-1 w-full min-w-0 bg-field px-2 text-[12px] text-fg";
const PROPERTY_LABELS: Record<MotionTrack["property"], string> = {
  x: "Posición X", y: "Posición Y", width: "Ancho", height: "Alto", rotation: "Rotación", opacity: "Opacidad", fill: "Relleno",
};
const EASING_LABELS: Record<(typeof MOTION_EASINGS)[number], string> = {
  linear: "Lineal", hold: "Sin transición", "ease-in": "Acelera", "ease-out": "Frena", "ease-in-out": "Acelera y frena",
};
export default function MotionPanel({
  snapshot,
  docId,
  frameId,
  close,
}: {
  snapshot: JavDocument;
  docId: string;
  frameId: string;
  close: () => void;
}) {
  const source = motionRoots(snapshot).find((n) => n.id === frameId)!;
  const [draft, setDraft] = useState<Motion>(() =>
    structuredClone(source.motion ?? { durationMs: 1000, fps: 30, tracks: [] }),
  );
  const baseline = useRef(JSON.stringify(source.motion ?? null));
  const observed = useRef(snapshot);
  const [current, setCurrent] = useState(snapshot),
    [stale, setStale] = useState(false),
    [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<{
    track: number;
    key: number;
  } | null>(null);
  const [nodeId, setNodeId] = useState(frameId),
    [property, setProperty] = useState<MotionTrack["property"]>("opacity");
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [loop, setLoop] = useState(false);
  const [format, setFormat] = useState<MotionFormat>("mp4"),
    [progress, setProgress] = useState<number | null>(null);
  const job = useRef<AbortController | null>(null),
    dialog = useRef<HTMLDivElement>(null);
  const saving = useRef(false),
    saved = useRef<string | null>(null);
  useEffect(
    () =>
      useEditor.subscribe((s) => {
        if (s.docId !== docId || !s.doc) {
          job.current?.abort();
          close();
          return;
        }
        if (!motionRoots(s.doc).some((n) => n.id === frameId)) {
          job.current?.abort();
          close();
          return;
        }
        if (s.doc !== observed.current) {
          observed.current = s.doc;
          setPlaying(false);
          job.current?.abort();
          const next = JSON.stringify(
            locate(s.doc, frameId)?.node.motion ?? null,
          );
          if (saving.current && next === saved.current) {
            baseline.current = next;
            setStale(false);
          } else if (next !== baseline.current) {
            setStale(true);
            setNotice(
              "Las pistas cambiaron mientras editabas. El borrador se conserva; recarga para usar la revisión actual.",
            );
          }
          setCurrent(s.doc);
        }
      }),
    [docId, frameId, close],
  );
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (!playing) return;
    let raf = 0,
      last = performance.now(),
      elapsed = time;
    const tick = (now: number) => {
      elapsed += now - last;
      last = now;
      if (elapsed >= draft.durationMs) {
        if (loop) elapsed %= draft.durationMs;
        else {
          setTime(draft.durationMs);
          setPlaying(false);
          return;
        }
      }
      setTime(elapsed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, draft.durationMs]);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-motion-play]")?.focus();
    const key = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      // Espacio reproduce o pausa, salvo en un control que ya lo use.
      if (e.key === " " && !(e.target instanceof Element && e.target.closest("button,input,select"))) {
        e.preventDefault();
        if (!e.repeat) dialog.current?.querySelector<HTMLElement>("[data-motion-play]")?.click();
      }
      if (e.key === "Tab") {
        const all = [
          ...dialog.current!.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not(:disabled),select:not(:disabled)",
          ),
        ];
        const index = all.indexOf(document.activeElement as HTMLElement);
        if (
          index < 0 ||
          (!e.shiftKey && index === all.length - 1) ||
          (e.shiftKey && index === 0)
        ) {
          e.preventDefault();
          (e.shiftKey ? all.at(-1) : all[0])?.focus();
        }
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [close]);
  const latestRoot =
    motionRoots(current).find((n) => n.id === frameId) ?? source;
  const nodes: JavNode[] = [];
  walk([latestRoot], (n) => {
    nodes.push(n);
  });
  const target = nodes.find((n) => n.id === nodeId) ?? source;
  const valid = MotionSchema.safeParse(draft),
    activeTrack = selected && draft.tracks[selected.track],
    activeKey = activeTrack && activeTrack.keyframes[selected!.key];
  const edit = (next: Motion) => {
    setPlaying(false);
    job.current?.abort();
    setDraft(next);
  };
  const changeKey = (patch: Partial<MotionTrack["keyframes"][number]>) => {
    if (!selected) return;
    const next = structuredClone(draft),
      track = next.tracks[selected.track]!,
      key = track.keyframes[selected.key]!;
    Object.assign(key, patch);
    track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
    setSelected({ track: selected.track, key: track.keyframes.indexOf(key) });
    edit(next);
  };
  const add = () => {
    const next = structuredClone(draft);
    let index = next.tracks.findIndex(
      (t) => t.nodeId === nodeId && t.property === property,
    );
    if (index < 0) {
      index = next.tracks.length;
      next.tracks.push({ nodeId, property, keyframes: [] });
    }
    const track = next.tracks[index]!,
      timeMs = Math.round(time);
    if (track.keyframes.some((k) => k.timeMs === timeMs)) {
      setNotice(
        "Ya hay un keyframe en ese instante. Selecciónalo para editar.",
      );
      return;
    }
    // En medio de una pista, el valor que se ve en ese instante: añadirlo no cambia la animación.
    const raw = target[property],
      value = property === "fill"
          ? /^#[0-9a-f]{6}$/i.test(String(raw))
            ? String(raw)
            : "#000000"
          : typeof raw === "number"
            ? raw
            : property === "opacity"
              ? 1
              : 0;
    const k = track.keyframes.length
      ? insertedKeyframe(track, timeMs)
      : { timeMs, value, easing: "linear" as const };
    track.keyframes.push(k);
    track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
    edit(next);
    setSelected({ track: index, key: track.keyframes.indexOf(k) });
    setNotice("Keyframe añadido al borrador. Guarda para confirmar un undo.");
  };
  const save = async () => {
    if (saving.current) return;
    const now = useEditor.getState();
    if (
      !now.doc ||
      now.docId !== docId ||
      JSON.stringify(locate(now.doc, frameId)?.node.motion ?? null) !==
        baseline.current
    ) {
      setStale(true);
      setNotice(
        "Las pistas cambiaron mientras editabas. El borrador se conserva.",
      );
      return;
    }
    if (!valid.success) return;
    saving.current = true;
    saved.current = JSON.stringify(valid.data);
    try {
      const response = await fetch("/api/rpc", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-jav-client": "editor",
        },
        body: JSON.stringify({
          method: "setMotion",
          params: {
            docId,
            id: frameId,
            motion: valid.data,
            expected: baseline.current,
            agent: "Tú",
          },
        }),
      });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error);
      baseline.current = saved.current!;
      setStale(false);
      setNotice("Motion guardado. Un paso de deshacer.");
    } catch (e) {
      setNotice(String(e));
    } finally {
      saving.current = false;
    }
  };
  const download = async () => {
    setPlaying(false);
    const controller = new AbortController();
    job.current = controller;
    setProgress(0);
    setNotice("");
    try {
      const result = await exportMotion(
        frameId,
        format,
        controller.signal,
        setProgress,
        valid.success ? valid.data : undefined,
      );
      controller.signal.throwIfAborted();
      const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(
        new Blob([bytes], { type: result.mimeType }),
      );
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `motion.${format === "lottie" ? "json" : format}`;
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
      setNotice(result.warnings.join(" ") || "Exportación completada.");
    } catch (e) {
      setNotice(String(e));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setProgress(null);
      }
    }
  };
  const reload = () => {
    const n = locate(current, frameId)?.node;
    if (!n) {
      close();
      return;
    }
    edit(
      structuredClone(n.motion ?? { durationMs: 1000, fps: 30, tracks: [] }),
    );
    baseline.current = JSON.stringify(n.motion ?? null);
    setStale(false);
    setSelected(null);
    setNodeId(frameId);
    setNotice("Revisión actual cargada.");
  };
  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="Motion"
      className={`${surface.surface} fixed inset-0 z-[100] flex min-w-0 flex-col bg-panel text-fg`}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="min-w-0 truncate text-[13px] font-semibold">Motion · {source.name ?? frameId}</h2>
        <span role="status" className="min-w-0 flex-1 basis-64 px-2 text-[12px] text-muted">
          {notice}
        </span>
        <button onClick={reload}>Recargar pistas</button>
        <button onClick={close}>Cerrar Motion</button>
        <button
          data-primary=""
          disabled={!valid.success || stale || progress !== null}
          onClick={() => void save()}
        >
          Guardar Motion
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-wrap overflow-auto">
        <div
          className="flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden bg-canvas p-5"
          style={{ flexBasis: 400 }}
        >
          <div className="max-w-full overflow-auto" data-motion-preview>
            {valid.success && (
              <MotionStage
                doc={current}
                frameId={frameId}
                timeMs={time}
                motion={valid.data}
              />
            )}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 text-[12px]">
            <button
              data-motion-play=""
              disabled={!valid.success || stale}
              onClick={() => {
                if (time >= draft.durationMs) setTime(0);
                setPlaying(!playing);
              }}
            >
              {playing ? "Pausar" : "Reproducir"}
            </button>
            <button
              onClick={() => {
                setPlaying(false);
                setTime(0);
              }}
            >
              Reiniciar Motion
            </button>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={loop}
                onChange={(e) => setLoop(e.target.checked)}
              />
              Repetir
            </label>
            <output aria-label="Tiempo actual" className="w-16 text-right tabular-nums text-muted">{Math.round(time)} ms</output>
          </div>
        </div>
        <aside
          aria-label="Propiedades Motion"
          className="flex min-w-0 flex-col gap-3 overflow-auto border-l border-line p-4 text-[12px]"
          style={{ width: 320, maxWidth: "100%" }}
        >
          <div className="grid grid-cols-2 gap-2">
            <label>
              Duración (ms)
              <input
                aria-label="Duración Motion"
                className={control}
                type="number"
                min={100}
                max={30000}
                value={draft.durationMs}
                onChange={(e) => {
                  const durationMs = Number(e.target.value);
                  edit({ ...draft, durationMs });
                  setTime((t) => Math.min(t, durationMs));
                }}
              />
            </label>
            <label>
              FPS
              <input
                aria-label="FPS Motion"
                className={control}
                type="number"
                min={1}
                max={60}
                value={draft.fps}
                onChange={(e) =>
                  edit({ ...draft, fps: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <label>
            Capa
            <select
              aria-label="Nodo Motion"
              className={control}
              value={nodeId}
              onChange={(e) => setNodeId(e.target.value)}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name ?? n.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Propiedad
            <select
              aria-label="Propiedad Motion"
              className={control}
              value={property}
              onChange={(e) =>
                setProperty(e.target.value as MotionTrack["property"])
              }
            >
              {MOTION_PROPERTIES.map((p) => (
                <option
                  key={p}
                  disabled={!!motionPropertyProblem(latestRoot, nodeId, p)}
                  value={p}
                >
                  {PROPERTY_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          <p className="text-muted">
            La posición necesita una capa libre; el tamaño, píxeles fijos; el
            relleno, un color sólido. Lo que pruebas aquí no cambia el diseño
            hasta guardar.
          </p>
          <button
            disabled={!!motionPropertyProblem(latestRoot, nodeId, property)}
            onClick={add}
          >
            Añadir keyframe
          </button>
          {activeKey && (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 font-semibold">Keyframe seleccionado</legend>
              <label>
                Tiempo (ms)
                <input
                  aria-label="Tiempo keyframe"
                  className={control}
                  type="number"
                  min={0}
                  max={draft.durationMs}
                  value={activeKey.timeMs}
                  onChange={(e) =>
                    changeKey({ timeMs: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Valor
                <input
                  aria-label="Valor keyframe"
                  className={control}
                  type={activeTrack?.property === "fill" ? "color" : "number"}
                  step="any"
                  value={activeKey.value}
                  onChange={(e) =>
                    changeKey({
                      value:
                        activeTrack?.property === "fill"
                          ? e.target.value
                          : Number(e.target.value),
                    })
                  }
                />
              </label>
              <label>
                Curva de salida
                <select
                  aria-label="Easing keyframe"
                  className={control}
                  value={activeKey.easing}
                  onChange={(e) =>
                    changeKey({
                      easing: e.target.value as typeof activeKey.easing,
                    })
                  }
                >
                  {MOTION_EASINGS.map((v) => (
                    <option key={v} value={v}>{EASING_LABELS[v]}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => {
                  const next = structuredClone(draft),
                    t = next.tracks[selected!.track]!;
                  t.keyframes.splice(selected!.key, 1);
                  if (!t.keyframes.length)
                    next.tracks.splice(selected!.track, 1);
                  edit(next);
                  setSelected(null);
                }}
              >
                Eliminar keyframe
              </button>
            </fieldset>
          )}
          {!valid.success && (
            <p role="alert">{valid.error.issues[0]?.message}</p>
          )}
          <label>
            Formato de exportación
            <select
              aria-label="Formato Motion"
              className={control}
              value={format}
              onChange={(e) => setFormat(e.target.value as MotionFormat)}
            >
              {(["mp4", "webm", "gif", "lottie"] as const).map((f) => (
                <option key={f} value={f}>
                  {f.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={!valid.success || stale || progress !== null}
            onClick={() => void download()}
          >
            Descargar Motion
          </button>
          {progress !== null && (
            <>
              <progress aria-label="Progreso Motion" max={1} value={progress} />
              <button onClick={() => job.current?.abort()}>
                Cancelar exportación
              </button>
            </>
          )}
        </aside>
      </div>
      <section
        aria-label="Línea de tiempo"
        className="max-h-[35vh] min-h-40 shrink-0 overflow-auto border-t border-line px-4 py-3 text-[12px]"
      >
        {/* Cabezal, regla y pistas comparten columnas: 144 px de nombre, el tiempo y 108 px para el valor exacto. */}
        <div style={{ minWidth: 640 }}>
        <div className="flex items-center">
          <span className="w-36 shrink-0">Cabezal</span>
          <input
            aria-label="Cabezal Motion"
            type="range"
            min={0}
            max={draft.durationMs}
            step={1}
            value={time}
            className="-mx-2 min-w-0 flex-1"
            onChange={(e) => {
              setPlaying(false);
              setTime(Number(e.target.value));
            }}
          />
          <input
            aria-label="Tiempo Motion"
            type="number"
            className={control}
            style={{ width: 96, marginLeft: 20, marginTop: 0 }}
            min={0}
            max={draft.durationMs}
            value={Math.round(time)}
            onChange={(e) => {
              setPlaying(false);
              setTime(
                Math.max(0, Math.min(draft.durationMs, Number(e.target.value))),
              );
            }}
          />
        </div>
          <div className="relative ml-36 h-8 text-[11px] tabular-nums text-muted" style={{ marginRight: 108 }}>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <span key={t} className="absolute top-2 -translate-x-1/2 whitespace-nowrap" style={{ left: `${t * 100}%` }}>{Math.round(t * draft.durationMs)} ms</span>
            ))}
          </div>
          {draft.tracks.length === 0 && (
            <p className="border-t border-line py-4 text-center text-muted">
              Sin pistas todavía. Elige capa y propiedad, mueve el cabezal y añade un keyframe.
            </p>
          )}
          {draft.tracks.map((t, ti) => (
            <div
              key={`${t.nodeId}:${t.property}`}
              className="flex h-9 items-center border-t border-line"
              style={{ paddingRight: 108 }}
            >
              <span className="w-36 shrink-0 truncate pr-2">
                {nodes.find((n) => n.id === t.nodeId)?.name ?? t.nodeId} ·{" "}
                {PROPERTY_LABELS[t.property]}
              </span>
              <div
                className="relative h-full flex-1 bg-field"
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setTime(
                      ((e.clientX -
                        e.currentTarget.getBoundingClientRect().left) /
                        e.currentTarget.clientWidth) *
                        draft.durationMs,
                    );
                    setPlaying(false);
                  }
                }}
              >
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-accent"
                  style={{ left: `${(time / draft.durationMs) * 100}%` }}
                />
                {t.keyframes.map((k, ki) => (
                  <button
                    key={ki}
                    aria-label={`Keyframe ${ti + 1}.${ki + 1} ${k.timeMs} ms`}
                    aria-pressed={selected?.track === ti && selected.key === ki}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", `${ti}:${ki}`);
                      setSelected({ track: ti, key: ki });
                    }}
                    onDragEnd={(e) => {
                      const box =
                        e.currentTarget.parentElement!.getBoundingClientRect();
                      if (e.clientX >= box.left && e.clientX <= box.right) {
                        const next = structuredClone(draft),
                          track = next.tracks[ti]!,
                          key = track.keyframes[ki]!;
                        key.timeMs = Math.round(
                          ((e.clientX - box.left) / box.width) *
                            draft.durationMs,
                        );
                        track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
                        edit(next);
                        setSelected({
                          track: ti,
                          key: track.keyframes.indexOf(key),
                        });
                      }
                    }}
                    onClick={() => {
                      setSelected({ track: ti, key: ki });
                      setTime(k.timeMs);
                      setPlaying(false);
                    }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 px-1 text-[15px] leading-none text-muted-hi hover:text-fg aria-pressed:text-accent"
                    style={{ left: `${(k.timeMs / draft.durationMs) * 100}%` }}
                  >
                    ◆
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
