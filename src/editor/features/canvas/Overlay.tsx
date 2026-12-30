import { isVariantSet } from "../../../core/model/componentVariants.ts";
import { lazy, Suspense, memo, useEffect, useMemo, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { idPath, nodeEl, orientedRect, rectIn, type Mat2, type OrientedRect, type ScreenRect } from "../../lib/dom.ts";
import { compactRoute, routeNames } from "./deepSelect.ts";
import { isAbsolute, layerName, pageRoots } from "../../lib/doc.ts";
import { isLockedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { useEditor } from "../../state/store.ts";
import { useTeams } from '../../state/teams.ts';
import { useCanvasLive } from "../../state/canvasLive.ts";
import { overlayRootKind, rootFlashes } from "../teams/presenceGeometry.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { AgentCursors, agentColor } from "./AgentPresence.tsx";
import { CORNERS, handlePosition, resizeCursor, rotateCursor, rotateZonePosition, sideHandleRect, visibleHandles, type Corner, type Handle, type Side } from "./handleModel.ts";
import { transformableIds, unionRect } from "./groupDrag.ts";
import { cornerGrabPad } from "./pointerModel.ts";
import { formatScale } from "./scaleInput.ts";
import { InteractBar } from "./InteractBar.tsx";
import { SlotOverlay } from "./SlotOverlay.tsx";
import { PathEditLayer, usePathEditEntry } from "./PathEditLayer.tsx";
import { CropLayer, useCropEntry } from "./CropLayer.tsx";
import { useRevealSelection } from "./useRevealSelection.ts";
import { AssetPlaceholders } from "../assets/AssetPlaceholders.tsx";
import { CaptureBar } from "../capture/CaptureGate.tsx";
import { CaptureGhost } from "../capture/CaptureGhost.tsx";
import { RULER_SIZE } from "./rulerModel.ts";
import { FrameLabels, type FrameLabel } from "./FrameLabels.tsx";
import type { LabelOrigin } from "./frameLabelLayout.ts";

interface Measured {
  /** `o`: caja orientada (gira con el nodo); `r`: AABB visual, para colocar la píldora sin girarla. */
  /** `scroll`: eje de `data-jav-scroll` (frame con scroll), para la pastilla «· Scroll vertical». */
  selection: { id: string; o: OrientedRect; r: ScreenRect; component: boolean; instance: boolean; scroll: string | null }[];
  hover: OrientedRect | null;
  /** Con ⌘/Ctrl: ruta de la capa que elegiría la selección profunda y su caja en pantalla (para colocarla). */
  route: { full: string[]; names: string[]; r: ScreenRect } | null;
  /** Grupos «entrados» (spec 016 · D6): padre `group` de una capa seleccionada o con hover; caja discontinua. */
  entered: { id: string; o: OrientedRect }[];
  flash: { id: string; o: OrientedRect; agent: string; until: number }[];
  labels: FrameLabel[];
  obstacles: { r: ScreenRect }[];
  labelOrigin: LabelOrigin;
  viewportWidth: number;
}

const EMPTY: Measured = { selection: [], hover: null, route: null, entered: [], flash: [], labels: [], obstacles: [], labelOrigin: { x: 0, y: 0 }, viewportWidth: 0 };

/** Guía de alineación en pantalla: w = 0 es vertical, h = 0 es horizontal. */
export type Guide = ScreenRect;

interface OverlayProps {
  viewportRef: RefObject<HTMLDivElement | null>;
  box: { r: ScreenRect; kind: "create" | "marquee" | "zoom" } | null;
  guides: Guide[];
  dropLine: ScreenRect | null;
  /** Ángulo mientras se arrastra el tirador de rotación: la píldora lo muestra en vez de las medidas. */
  rotating?: number | null;
  /** Factor mientras se arrastra con la herramienta Escala: la píldora dice «150 %». */
  scaling?: number | null;
}

/** Sufijo de la pastilla de medidas de un frame con scroll (spec 017 · D8). */
const SCROLL_PILL: Record<string, string> = { y: " · Scroll vertical", x: " · Scroll horizontal", both: " · Scroll" };

const IDENTITY: Mat2 = [1, 0, 0, 1];

/*
 * Capas que solo reciben el viewport (una ref estable) y se suscriben a lo suyo. Seleccionar vuelve a renderizar el
 * Overlay; sin `memo` las renderizaba todas dentro del mismo clic sin que nada suyo cambiara (F6).
 */
const TeamPresenceOverlay = memo(lazy(() => import("../teams/TeamPresenceOverlay.tsx")));
const SlotOverlayLayer = memo(SlotOverlay);
const AgentCursorsLayer = memo(AgentCursors);
const AssetPlaceholdersLayer = memo(AssetPlaceholders);
const CaptureGhostLayer = memo(CaptureGhost);
const CaptureBarLayer = memo(CaptureBar);
const PathEditLayerMemo = memo(PathEditLayer);
const CropLayerMemo = memo(CropLayer);
const SIDES: readonly Side[] = ["n", "e", "s", "w"];
const isCorner = (h: Handle): h is Corner => h.length === 2;

export function Overlay({ viewportRef, box, guides, dropLine, rotating = null, scaling = null }: OverlayProps) {
  const teamPresence = useTeams(s => s.presence.length > 0);
  const framePresence = useEditor(s => Object.values(s.presence).some(p => !!p.frameId || !!p.scan));
  const [m, setM] = useState<Measured>(EMPTY);
  const bounds = useMemo(() => m.obstacles.length ? [...m.labels, ...m.obstacles] : m.labels, [m]);
  const editingText = useEditor((s) => s.editingText);
  const tool = useEditor((s) => s.tool);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  // La geometría cambia en cada cuadro; qué capas pueden transformarse solo depende del documento y selección.
  const transformable = useMemo(() => new Set(doc ? transformableIds(doc, selection) : []), [doc, selection]);
  // Interactuar (spec 017 · D4): la selección se conserva pero no se pinta; etiquetas y agentes, sí.
  const interact = tool === "interact";
  // Edición de puntos (spec 020 · D11): la caja y los tiradores de la capa editada desaparecen (los puntos mandan).
  const editingPath = useEditor((s) => s.pathEdit?.id ?? null);
  // Recorte de imagen (spec 023 · D7): la ventana y sus tiradores sustituyen a la caja de selección.
  const cropping = useEditor((s) => s.crop?.id ?? null);
  // Frame vivo: su copia interactiva tiene su propio borde; la caja y los tiradores del original no se pintan.
  const liveRoot = useCanvasLive((s) => s.live?.rootId ?? null);
  // Con reglas, la etiqueta de un frame recortada arriba baja por debajo de la regla.
  const topInset = useEditor((s) => (s.showRulers ? RULER_SIZE + 4 : 4));
  useRevealSelection();
  usePathEditEntry(viewportRef);
  useCropEntry(viewportRef);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    let indexedRoots: ReturnType<typeof pageRoots> | undefined;
    let byId = new Map<string, ReturnType<typeof pageRoots>[number]>();
    const observer = observeCanvas(vp, () => {
      const s = useEditor.getState();
      if (!s.doc) return;
      const box = vp.getBoundingClientRect();
      const zoom = s.camera.zoom || 1;
      const now = Date.now();
      let deadline: number | undefined;
      const next: Measured = { selection: [], hover: null, route: null, entered: [], flash: [], labels: [], obstacles: [], labelOrigin: { x: 0, y: 0 }, viewportWidth: box.width };
      const selected = new Set(s.selection);
      for (const id of s.selection) {
        const el = nodeEl(id);
        if (el) next.selection.push({ id, o: orientedRect(el, box, zoom), r: rectIn(el, box), component: el.hasAttribute("data-jav-component"), instance: el.hasAttribute("data-jav-instance"), scroll: el.getAttribute("data-jav-scroll") });
      }
      if (s.hover) {
        const el = nodeEl(s.hover);
        // El contorno de hover no se repite sobre una capa seleccionada; la ruta de ⌘ sí se muestra.
        if (el && !selected.has(s.hover)) next.hover = orientedRect(el, box, zoom);
        if (el && s.hoverDeep) {
          const full = routeNames(s.doc, idPath(el));
          next.route = { full, names: compactRoute(full), r: rectIn(el, box) };
        }
      }
      const groups = new Set<string>();
      for (const id of s.hover ? [...s.selection, s.hover] : s.selection) {
        const parent = id.includes("/") ? null : locateInEditor(s.doc, id)?.parent;
        if (parent?.type === "group" && !selected.has(parent.id)) groups.add(parent.id);
      }
      for (const id of groups) {
        const el = nodeEl(id);
        if (el) next.entered.push({ id, o: orientedRect(el, box, zoom) });
      }
      for (const [id, f] of rootFlashes(s.doc, s.pageId, s.flash, now)) {
        deadline = Math.min(deadline ?? Infinity, f.until);
        const el = nodeEl(id);
        if (el) next.flash.push({ id, o: orientedRect(el, box, zoom), agent: f.agent, until: f.until });
      }
      // Etiquetas: una lectura por raíz montada, sin buscar cada id en todo el mundo (con miles de raíces eso era
      // O(raíces × nodos) por frame). Las desmontadas por el culling están fuera de la vista: no llevan etiqueta.
      const world = vp.querySelector("[data-jav-world]");
      // Leer el origen real conserva fracciones y offsets incluso con coordenadas muy grandes.
      const origin = world?.getBoundingClientRect();
      if (origin) next.labelOrigin = { x: origin.left - box.left, y: origin.top - box.top };
      const roots = pageRoots(s.doc, s.pageId);
      if (roots !== indexedRoots) {
        indexedRoots = roots;
        byId = new Map(roots.map(n => [n.id, n]));
      }
      const active = useTeams.getState().presence.length > 0 || Object.values(s.presence).some(p => !!p.frameId);
      for (const el of world?.children ?? []) {
        const n = byId.get(el.getAttribute("data-jav-id") ?? "");
        if (!n) continue;
        const kind = overlayRootKind(n, active);
        if (kind === "skip") continue;
        const r = rectIn(el, box);
        // Fuera del viewport no se pinta: no entra en el estado (ni en la comparación de cada frame).
        if (r.x > box.width || r.x + Math.max(r.w, 320) < 0 || r.y - 20 > box.height || r.y + r.h < 0) continue;
        if (kind === "obstacle") { next.obstacles.push({ r }); continue; }
        // Medidas del frame en px del diseño (Pen ha4WG · «Frame Size»): las guardadas o, en «Ajustar»/«Llenar», las medidas.
        const w = typeof n.width === "number" ? n.width : Math.round(r.w / zoom);
        const h = typeof n.height === "number" ? n.height : Math.round(r.h / zoom);
        next.labels.push({ id: n.id, r, name: layerName(n), component: !!n.reusable || isVariantSet(n), type: n.type, size: `${Math.round(w)} × ${Math.round(h)}`, ...(n.type === "frame" && n.note !== true ? { actions: true } : {}), ...(n.web ? { web: true } : {}) });
      }
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setM(next);
      }
      return deadline;
    });
    // La primera asignación puede no cambiar ningún nodo montado.
    const off = useTeams.subscribe((s, prev) => {
      if (!!s.presence.length !== !!prev.presence.length) observer.invalidate();
    });
    return () => { off(); observer(); };
  }, [viewportRef]);

  const zoom = useEditor.getState().camera.zoom || 1;
  const single = m.selection.length === 1 && !editingText && !interact && !editingPath && !cropping && m.selection[0]!.id !== liveRoot ? m.selection[0] : null;
  // Varias capas: caja común (unión de las AABB) de las no bloqueadas ni internas de instancia (D6).
  const groupIds = !single && !editingText && !interact && doc && m.selection.length > 1 ? transformable : null;
  const groupSel = groupIds ? m.selection.filter((s) => groupIds.has(s.id)) : [];
  const group = groupSel.length > 1 ? unionRect(groupSel.map((s) => s.r)) : null;
  const shown =
    single && doc
      ? visibleHandles({ absolute: isAbsolute(doc, single.id), internal: single.id.includes("/"), locked: isLockedInEditor(doc, single.id), multi: false, tool, editingText: false })
      : group
        ? visibleHandles({ absolute: true, internal: false, locked: false, multi: true, tool, editingText: false })
        : { handles: [] as readonly Handle[], rotate: false };
  const groupComponent = groupSel.length > 0 && groupSel.every((s) => s.component || s.instance);
  const pill = (w: number, h: number, scroll: string | null = null) =>
    scaling !== null ? formatScale(scaling) : rotating !== null ? `${rotating}°` : `${Math.round(w / zoom)} × ${Math.round(h / zoom)}${(scroll && SCROLL_PILL[scroll]) ?? ""}`;

  return (
    <div className="pointer-events-none absolute inset-0">
      {(teamPresence || framePresence) && <Suspense fallback={null}>
        <TeamPresenceOverlay viewportRef={viewportRef} roots={bounds} />
      </Suspense>}
      {/* Debajo de todo: los slots son una pista del lienzo; selección, hover y agentes van encima (spec 030 · D7). */}
      <SlotOverlayLayer viewportRef={viewportRef} />
      <AgentCursorsLayer viewportRef={viewportRef} />
      <FrameLabels labels={m.labels} origin={m.labelOrigin} viewportWidth={m.viewportWidth} topInset={topInset} selection={selection} interact={interact} live={liveRoot} />

      {!interact && m.entered.map((g) => (
        <OrientedBox key={g.id} o={g.o} className="border border-dashed border-accent/50" />
      ))}

      {m.hover && !interact && !editingPath && !cropping && <OrientedBox o={m.hover} className="border border-accent/70" />}
      {m.route && !interact && !editingPath && !cropping && <DeepRoute route={m.route} viewportWidth={m.viewportWidth} />}

      {/* Lo que acaba de editar un agente: contorno con su color (el nombre lo lleva su cursor). */}
      {m.flash.map((f) => (
        <OrientedBox key={f.id + ":" + f.until} o={f.o} className="jav-flash rounded-sm border border-dashed" style={{ borderColor: agentColor(f.agent) }} />
      ))}

      {!interact && m.selection.filter((s) => s.id !== editingPath && s.id !== cropping && s.id !== liveRoot).map((s) => (
        <OrientedBox key={s.id} o={s.o} className={`border-[1.5px] ${s.component || s.instance ? "border-component" : "border-accent"}`} />
      ))}

      {group && <Box r={group} className={`border-[1.5px] ${groupComponent ? "border-component" : "border-accent"}`} />}

      {(single || group) && (
        <div
          data-jav-size-pill=""
          className={`absolute ${(single ? single.component || single.instance : groupComponent) ? "rounded px-1.5 py-1 text-[11px] leading-none font-medium tabular-nums bg-component text-canvas" : "jav-size-pill"}`}
          style={single ? { left: single.r.x + single.r.w / 2, top: single.r.y + single.r.h + 8, transform: "translateX(-50%)" } : { left: group!.x + group!.w / 2, top: group!.y + group!.h + 8, transform: "translateX(-50%)" }}
        >
          {single ? pill(single.o.w, single.o.h, single.scroll) : pill(group!.w, group!.h)}
        </div>
      )}

      {/* Tiradores: hijos de una caja sin borde que gira con el nodo (esquinas y lados locales). */}
      {single && (shown.rotate || shown.handles.length > 0) && (
        <OrientedBox o={single.o}>
          <Handles handles={shown.handles} rotate={shown.rotate} w={single.o.w} h={single.o.h} m={single.o.m} />
        </OrientedBox>
      )}
      {group && shown.handles.length > 0 && (
        <div className="absolute" style={{ left: group.x, top: group.y, width: group.w, height: group.h }}>
          <Handles handles={shown.handles} rotate={false} w={group.w} h={group.h} m={IDENTITY} />
        </div>
      )}

      {/* Spec 034 · D8: generaciones en curso (chrome respaldado por `assets:jobs`, nunca nodos del documento). */}
      <AssetPlaceholdersLayer viewportRef={viewportRef} />
      {/* Spec 066 · F2-T11: fantasma de la captura en vivo (chrome en coordenadas del mundo, sin puntero). */}
      <CaptureGhostLayer viewportRef={viewportRef} />

      {interact && <InteractBar />}
      {/* Spec 066 · F2-T11: barra del navegador de captura (se pinta sola cuando el estado la muestra). */}
      <CaptureBarLayer />

      <PathEditLayerMemo viewportRef={viewportRef} />
      <CropLayerMemo viewportRef={viewportRef} />

      {box && (
        <Box
          r={box.r}
          className={box.kind === "marquee" ? "border border-accent/80 bg-accent/8" : box.kind === "zoom" ? "border border-dashed border-accent bg-accent/5" : "border border-accent bg-accent/10"}
        />
      )}

      {guides.map((g, i) => (
        <div
          key={i}
          className="absolute bg-agent"
          style={{ left: g.x - (g.w ? 0 : 0.5), top: g.y - (g.h ? 0 : 0.5), width: g.w || 1, height: g.h || 1 }}
        />
      ))}

      {dropLine && (
        <div
          className="absolute rounded-full bg-accent"
          style={{ left: dropLine.x - (dropLine.w ? 0 : 1), top: dropLine.y - (dropLine.h ? 0 : 1), width: dropLine.w || 2, height: dropLine.h || 2 }}
        />
      )}
    </div>
  );
}

/**
 * Tiradores de una caja w × h (px de pantalla) con orientación `m`. Orden en el DOM (D1): franjas de lado
 * (debajo), zonas de rotación y cuadrados de las esquinas (encima).
 */
function Handles({ handles, rotate, w, h, m }: { handles: readonly Handle[]; rotate: boolean; w: number; h: number; m: Mat2 }) {
  const mat = m;
  const pad = cornerGrabPad(w, h);
  return (
    <>
      {SIDES.filter((side) => handles.includes(side)).map((side) => {
        const r = sideHandleRect(side, w, h);
        return r ? (
          <div key={side} data-jav-handle={side} aria-hidden className="pointer-events-auto absolute" style={{ ...r, cursor: resizeCursor(side, mat) }} />
        ) : null;
      })}
      {rotate &&
        CORNERS.map((c) => {
          const z = rotateZonePosition(c, w, h);
          return (
            <div
              key={`rotate-${c}`}
              data-jav-handle={`rotate-${c}`}
              aria-hidden
              className="pointer-events-auto absolute"
              style={{ left: z.left, top: z.top, width: z.size, height: z.size, cursor: rotateCursor(c, mat) }}
            />
          );
        })}
      {handles.filter(isCorner).map((c) => (
        <div
          key={c}
          data-jav-handle={c}
          className="pointer-events-auto absolute size-2 rounded-[2px] border-[1.5px] border-accent bg-white"
          style={{ ...handlePosition(c, w, h), cursor: resizeCursor(c, mat) }}
        >
          {/* Zona de agarre mayor que el cuadrado de 8 px (es el mismo tirador); en cajas pequeñas se encoge para no tapar el cuerpo. */}
          {pad > 0 && <span aria-hidden className="absolute" style={{ inset: -pad - 1.5 }} />}
        </div>
      ))}
    </>
  );
}

const isIdentity = (m: OrientedRect["m"]) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** Caja que gira con el nodo: centrada en su centro, con su tamaño sin transformar y su matriz lineal. Sin giro no lleva `transform`. */
function OrientedBox({ o, className = "", style, children }: { o: OrientedRect; className?: string; style?: CSSProperties; children?: ReactNode }) {
  return (
    <div
      className={`absolute ${className}`}
      style={{
        left: o.cx - o.w / 2,
        top: o.cy - o.h / 2,
        width: o.w,
        height: o.h,
        ...(isIdentity(o.m) ? {} : { transform: `matrix(${o.m.join(", ")}, 0, 0)` }),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Box({ r, className }: { r: ScreenRect; className: string }) {
  return <div className={`absolute ${className}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />;
}

/**
 * Ruta de la selección profunda (⌘/Ctrl): encima de la caja de hover, o debajo si no cabe. Dice qué capa elegirá
 * el clic y dónde está, sin abrir Capas. Solo lectura: no recibe el puntero.
 */
function DeepRoute({ route, viewportWidth }: { route: { full: string[]; names: string[]; r: ScreenRect }; viewportWidth: number }) {
  const { full, names, r } = route;
  const above = r.y >= 30;
  // Cabe siempre en el lienzo: si no hay sitio a la derecha de la capa, se apoya en el borde derecho.
  const width = Math.min(480, Math.max(0, viewportWidth - 16));
  const left = Math.max(8, Math.min(r.x, viewportWidth - 8 - width));
  return (
    <div
      data-jav-deep-route=""
      role="status"
      aria-label={`Selección profunda: ${full.join(" › ")}`}
      className="absolute flex items-center gap-1 overflow-hidden rounded bg-accent px-1.5 py-1 text-[11px] leading-none font-medium text-canvas shadow-sm"
      style={{ left, top: above ? r.y - 24 : r.y + r.h + 6, maxWidth: width }}
    >
      {names.map((name, i) => (
        // Los ancestros se recortan antes que el objetivo: su nombre (el último) no se encoge.
        <span key={i} className={i === names.length - 1 ? "shrink-0" : "min-w-0 truncate opacity-75"}>
          {i > 0 && <span aria-hidden className="pr-1 opacity-60">›</span>}
          {name}
        </span>
      ))}
    </div>
  );
}
