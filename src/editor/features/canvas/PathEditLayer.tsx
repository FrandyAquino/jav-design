import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { isFreeChild } from "../../../core/model/layout.ts";
import type { Vec } from "../../../core/model/path.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, NodeProps, PathPoint, SubPath } from "../../../core/model/types.ts";
import { cutSegment, deletePoints, insertPoint, moveHandle, movePoints, rebasePath, toggleSmooth, type PointRef } from "../../../core/operations/pathEdit.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { idPath, nodeEl, orientedRect } from "../../lib/dom.ts";
import { modeKeyBlocked } from "../../lib/editorKeyGates.ts";
import { hasForegroundLayer, isTypingTarget } from "../../lib/keyboardScope.ts";
import { sendOps } from "../../services/net.ts";
import { deleteSelection } from "../../state/actions.ts";
import { keyTarget, useKeyHold, useKeyRelease, useModeHotkeys } from "../../state/modeHotkeys.ts";
import { useEditor } from "../../state/store.ts";
import { canEditPoints, enterPathEdit, exitPathEdit } from "../../state/vectorActions.ts";
import { PathEditBar } from "./PathEditBar.tsx";
import { PathEditGraphics } from "./PathEditGraphics.tsx";
import { observeCanvas } from "./observeCanvas.ts";
import {
  allRefs,
  boxToScreen,
  clampRefs,
  constrain45,
  constrainAxis,
  deletedAnnouncement,
  geometrySignature,
  isNudgeStale,
  STALE_NUDGE_ANNOUNCE,
  editablePaths,
  hasRef,
  hitTest,
  openEndpoint,
  otherEndpoint,
  PEN_DRAG_MIN,
  pathReplacement,
  pathsToScreen,
  penAnchor,
  penGesturePaths,
  penPoint,
  sameRef,
  screenDeltaToBox,
  screenPoint,
  screenToBox,
  toggleRef,
  type EditFrame,
  type EditHit,
  type PenTarget,
} from "./pathEditModel.ts";

const LABEL = "Editar trazado";
const ENTER_ANNOUNCE = "Editando trazado. Esc para salir.";

/**
 * Doble clic sobre la capa ya seleccionada (la más profunda bajo el puntero) entra en la edición de puntos (D11).
 * En captura sobre el viewport y solo si entra: así el doble clic del Canvas (bajar un nivel) no cambia la selección.
 */
export function usePathEditEntry(viewportRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onDbl = (e: MouseEvent) => {
      const s = useEditor.getState();
      if (!s.doc || s.pathEdit || s.tool !== "select" || s.selection.length !== 1) return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (!under || under.closest("[data-jav-ignore]")) return;
      const path = idPath(under);
      if (path[path.length - 1] !== s.selection[0]) return;
      if (enterPathEdit(s.selection[0])) e.stopPropagation();
    };
    vp.addEventListener("dblclick", onDbl, true);
    return () => vp.removeEventListener("dblclick", onDbl, true);
  }, [viewportRef]);
}

/** Capa de edición de puntos: solo existe mientras hay `pathEdit` (la monta `Overlay`). */
export function PathEditLayer({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const id = useEditor((s) => s.pathEdit?.id ?? null);
  if (!id) return null;
  return <PathEditSession key={id} id={id} viewportRef={viewportRef} />;
}

/**
 * Geometría que se está mostrando sin estar aún en el documento: la de un gesto en curso (`committed: false`) o
 * la que se acaba de enviar y espera el eco (`doc` = documento al enviar). Va con la caja congelada del inicio
 * del gesto: `rebasePath` compensa en pantalla, así que puntos y capa coinciden mientras dura.
 */
interface Live {
  paths: SubPath[];
  frame: EditFrame;
  committed: boolean;
  doc: JavDocument | null;
}

type Drag =
  | { kind: "points"; start: Vec; base: SubPath[]; frame: EditFrame; refs: PointRef[]; moved: boolean; force: string | null; next: SubPath[]; clicked: PointRef | null }
  | { kind: "handle"; base: SubPath[]; frame: EditFrame; ref: PointRef; which: "in" | "out"; moved: boolean; next: SubPath[] }
  | { kind: "pen"; start: Vec; at: Vec; base: SubPath[]; frame: EditFrame; target: PenTarget; drag: Vec | null; alt: boolean; next: SubPath[] | null };

const CONTROL = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=slider]";
const isControl = (t: EventTarget | null) => t instanceof Element && !!t.closest(CONTROL);

function PathEditSession({ id, viewportRef }: { id: string; viewportRef: RefObject<HTMLDivElement | null> }) {
  const doc = useEditor((s) => s.doc);
  const points = useEditor((s) => s.pathEdit?.points);
  const mode = useEditor((s) => s.pathEdit?.mode ?? "move");
  const selected = useMemo(() => points ?? [], [points]);
  const node = useMemo(() => (doc ? (locate(doc, id)?.node ?? null) : null), [doc, id]);

  const [frame, setFrame] = useState<EditFrame | null>(null);
  const [live, setLiveState] = useState<Live | null>(null);
  const liveRef = useRef<Live | null>(null);
  const setLive = useCallback((l: Live | null) => {
    liveRef.current = l;
    setLiveState(l);
  }, []);
  const [hover, setHover] = useState<EditHit | null>(null);
  const [pointer, setPointer] = useState<Vec | null>(null);
  const [alt, setAlt] = useState(false);
  /** Primer punto de un subtrayecto nuevo con la Pluma: local hasta el segundo (D11; un subtrayecto de 1 punto no se envía). */
  const [pending, setPendingState] = useState<PathPoint | null>(null);
  const pendingRef = useRef<PathPoint | null>(null);
  const setPending = useCallback((p: PathPoint | null) => {
    pendingRef.current = p;
    setPendingState(p);
  }, []);
  const [announce, setAnnounceState] = useState("");
  const drag = useRef<Drag | null>(null);
  const surface = useRef<HTMLDivElement>(null);

  const raf = useRef(0);
  const say = useCallback((msg: string) => {
    // Vaciar y volver a escribir: el mismo texto dos veces seguidas también se lee.
    setAnnounceState("");
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setAnnounceState(msg));
  }, []);
  useEffect(() => say(ENTER_ANNOUNCE), [say]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Caja del nodo medida ahora mismo en el DOM (px de la caja sin zoom + orientación en pantalla). */
  const measure = useCallback((): EditFrame | null => {
    const vp = viewportRef.current;
    const el = nodeEl(id);
    if (!vp || !el) return null;
    const zoom = useEditor.getState().camera.zoom || 1;
    const o = orientedRect(el, vp.getBoundingClientRect(), zoom);
    return { cx: o.cx, cy: o.cy, w: el.offsetWidth, h: el.offsetHeight, zoom, m: o.m };
  }, [id, viewportRef]);

  // Re-mide al cambiar el canvas (cámara, documento, parches). Al llegar el eco de un envío, suelta la
  // geometría local en el mismo render en que llega la caja nueva: así no hay un fotograma con saltos.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    return observeCanvas(vp, () => {
      const f = measure();
      const key = JSON.stringify(f);
      if (key !== last) {
        last = key;
        setFrame(f);
      }
      const l = liveRef.current;
      if (l?.committed && useEditor.getState().doc !== l.doc) setLive(null);
    });
  }, [measure, setLive, viewportRef]);

  // Un error del servidor (lote rechazado): fuera la vista previa, vuelve lo del documento.
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.error && s.error !== prev.error && liveRef.current?.committed) {
          setLive(null);
          s.setPatches({});
        }
      }),
    [setLive],
  );

  // Si un agente borra la capa o la vuelve no editable, se sale; si cambia sus `paths`, se recortan los índices.
  useEffect(() => {
    if (!doc) return;
    if (!canEditPoints(doc, id)) exitPathEdit();
  }, [doc, id]);

  const setPoints = useCallback((refs: PointRef[]) => {
    const pe = useEditor.getState().pathEdit;
    if (pe) useEditor.getState().setPathEdit({ ...pe, points: refs });
  }, []);

  const docPaths = useMemo(() => (doc && node && frame ? editablePaths(doc, node, frame.w, frame.h) : null), [doc, node, frame]);

  useEffect(() => {
    if (!docPaths || liveRef.current) return;
    const clamped = clampRefs(docPaths, selected);
    if (clamped.length !== selected.length) setPoints(clamped);
  }, [docPaths, selected, setPoints]);

  // El primer punto de la Pluma está en px de la caja: si la caja cambia por otra vía, ya no vale.
  useEffect(() => setPending(null), [node, setPending]);

  const paths = live?.paths ?? docPaths;
  const f = live?.frame ?? frame;
  const screenPaths = useMemo(() => (paths && f ? pathsToScreen(f, paths) : null), [paths, f]);

  /** Geometría para empezar un gesto: la local si sigue valiendo; si no, la del documento medida ahora. */
  const current = (): { paths: SubPath[]; frame: EditFrame } | null => {
    const l = liveRef.current;
    const s = useEditor.getState();
    if (l && (!l.committed || l.doc === s.doc)) return { paths: l.paths, frame: l.frame };
    const fr = measure();
    const n = s.doc ? locate(s.doc, id)?.node : null;
    const p = fr && n && s.doc ? editablePaths(s.doc, n, fr.w, fr.h) : null;
    return p && fr ? { paths: p, frame: fr } : null;
  };

  const setMode = (m: "move" | "pen") => {
    const pe = useEditor.getState().pathEdit;
    setPending(null);
    if (pe && pe.mode !== m) useEditor.getState().setPathEdit({ ...pe, mode: m });
  };

  /** Props de la geometría editada (px de la caja `fr`) para el nodo del documento, sin que nada salte. */
  const geometry = (next: SubPath[], fr: EditFrame): { op: Op; patch: Partial<NodeProps> } | null => {
    const s = useEditor.getState();
    const found = s.doc ? locate(s.doc, id) : null;
    if (!found) return null;
    const n = found.node;
    const props = rebasePath({ ...n, width: fr.w, height: fr.h }, next, { free: isFreeChild(n, found.parent) });
    if (n.type === "path") return { op: { op: "update", id, props }, patch: props };
    // Primera edición de un rect, elipse, polígono o estrella: se convierte en el mismo lote (mismo id y estilo).
    const replacement = pathReplacement(n, props as Record<string, unknown>);
    return { op: { op: "replace", id, node: replacement }, patch: { ...props, type: "path", fillRule: "nonzero" } as Partial<NodeProps> };
  };

  const preview = (next: SubPath[], fr: EditFrame) => {
    const g = geometry(next, fr);
    if (!g) return;
    setLive({ paths: next, frame: fr, committed: false, doc: null });
    useEditor.getState().setPatches({ [id]: g.patch });
  };

  const commit = (next: SubPath[], fr: EditFrame, message?: string) => {
    const s = useEditor.getState();
    if (next.length === 0) {
      // No queda nada: se borra la capa (con su aviso y Deshacer) y se sale del modo.
      setLive(null);
      s.setPatches({});
      exitPathEdit();
      deleteSelection();
      return;
    }
    const g = geometry(next, fr);
    if (!g) return;
    sendOps([g.op], LABEL);
    // La vista previa se queda hasta que llega el documento (net.ts vacía los parches con él).
    s.setPatches({ [id]: g.patch });
    setLive({ paths: next, frame: fr, committed: true, doc: s.doc });
    if (message) say(message);
  };

  const cancelDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    if (liveRef.current && !liveRef.current.committed) {
      setLive(null);
      useEditor.getState().setPatches({});
    }
  };

  const local = (e: { clientX: number; clientY: number }): Vec => {
    const r = viewportRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Botón central: pan del Canvas. El derecho va por onContextMenu.
    if (e.button !== 0) return;
    e.stopPropagation();
    const g = current();
    if (!g) return;
    const s = local(e);
    surface.current?.setPointerCapture(e.pointerId);
    const sp = pathsToScreen(g.frame, g.paths);
    if (mode === "pen") return penDown(e, s, g.paths, g.frame, sp);
    const hit = hitTest(sp, s, selected);
    if (!hit) {
      // Fuera del contorno: vuelve a la selección normal (la capa sigue seleccionada).
      exitPathEdit();
      return;
    }
    if (hit.kind === "handle") {
      drag.current = { kind: "handle", base: g.paths, frame: g.frame, ref: hit.ref, which: hit.which, moved: false, next: g.paths };
      return;
    }
    if (hit.kind === "point") {
      let refs: PointRef[];
      if (e.shiftKey) {
        refs = toggleRef(selected, hit.ref);
        setPoints(refs);
        if (!hasRef(refs, hit.ref)) return;
      } else {
        refs = hasRef(selected, hit.ref) ? selected : [hit.ref];
        if (refs !== selected) setPoints(refs);
      }
      drag.current = { kind: "points", start: s, base: g.paths, frame: g.frame, refs, moved: false, force: null, next: g.paths, clicked: e.shiftKey ? null : hit.ref };
      return;
    }
    if (e.altKey) {
      setPoints([]);
      commit(cutSegment(g.paths, hit.sub, hit.index), g.frame, "Tramo cortado");
      return;
    }
    // Clic en un tramo: punto nuevo seleccionado; si se arrastra sin soltar, se mueve en el mismo lote.
    const next = insertPoint(g.paths, hit.sub, hit.index, hit.t);
    const ref = { sub: hit.sub, point: hit.index + 1 };
    setPoints([ref]);
    preview(next, g.frame);
    drag.current = { kind: "points", start: s, base: next, frame: g.frame, refs: [ref], moved: false, force: "Punto insertado", next, clicked: null };
  };

  const penDown = (e: ReactPointerEvent, s: Vec, base: SubPath[], fr: EditFrame, sp: SubPath[]) => {
    const end = openEndpoint(base, selected);
    const hit = hitTest(sp, s, selected, { segments: false });
    const p = pendingRef.current;
    if (hit?.kind === "point" && !p) {
      const other = end ? otherEndpoint(base, end) : null;
      if (end && other && sameRef(hit.ref, other)) {
        drag.current = { kind: "pen", start: s, at: screenToBox(fr, s), base, frame: fr, target: { type: "close", ...end, ref: other }, drag: null, alt: e.altKey, next: null };
        return;
      }
      // Clic en el extremo de un abierto: la Pluma sigue desde ahí.
      if (openEndpoint(base, [hit.ref])) {
        setPoints([hit.ref]);
        return;
      }
    }
    const anchor = p ?? (end ? base[end.sub]!.points[end.atStart ? 0 : base[end.sub]!.points.length - 1]! : null);
    const at = e.shiftKey && anchor ? constrain45(boxToScreen(fr, anchor), s) : s;
    const target: PenTarget = p ? { type: "second", pending: p } : end ? { type: "append", ...end } : { type: "first" };
    drag.current = { kind: "pen", start: at, at: screenToBox(fr, at), base, frame: fr, target, drag: null, alt: e.altKey, next: null };
    penPreview(drag.current);
  };

  /** Geometría de un gesto de Pluma (sin el primer punto de un subtrayecto, que es local). */
  const penPaths = (d: Extract<Drag, { kind: "pen" }>) => penGesturePaths(d.base, d.target, d.at, d.drag, d.alt);

  const penPreview = (d: Extract<Drag, { kind: "pen" }>) => {
    const next = penPaths(d);
    d.next = next;
    if (next) preview(next, d.frame);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = local(e);
    const d = drag.current;
    if (!d) {
      if (alt !== e.altKey) setAlt(e.altKey);
      if (mode === "pen") setPointer(s);
      const h = screenPaths ? hitTest(screenPaths, s, selected, { segments: mode === "move" }) : null;
      if (JSON.stringify(h) !== JSON.stringify(hover)) setHover(h);
      return;
    }
    e.stopPropagation();
    if (d.kind === "points") {
      let delta = { x: s.x - d.start.x, y: s.y - d.start.y };
      if (!d.moved && Math.hypot(delta.x, delta.y) < 2) return;
      d.moved = true;
      if (e.shiftKey) delta = constrainAxis(delta);
      const b = screenDeltaToBox(d.frame, delta);
      d.next = movePoints(d.base, d.refs, b.x, b.y);
      preview(d.next, d.frame);
    } else if (d.kind === "handle") {
      d.moved = true;
      const pt = d.base[d.ref.sub]!.points[d.ref.point]!;
      const to = e.shiftKey ? constrain45(boxToScreen(d.frame, pt), s) : s;
      d.next = moveHandle(d.base, d.ref, d.which, screenToBox(d.frame, to), e.altKey);
      preview(d.next, d.frame);
    } else {
      let v = { x: s.x - d.start.x, y: s.y - d.start.y };
      if (!d.drag && Math.hypot(v.x, v.y) < PEN_DRAG_MIN) return;
      if (e.shiftKey) v = { x: constrain45({ x: 0, y: 0 }, v).x, y: constrain45({ x: 0, y: 0 }, v).y };
      d.drag = screenDeltaToBox(d.frame, v);
      d.alt = e.altKey;
      if (d.target.type === "first") setPending(null);
      setPointer(s);
      penPreview(d);
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    e.stopPropagation();
    if (d.kind === "points") {
      if (d.moved || d.force) commit(d.next, d.frame, d.force ?? undefined);
      // Clic sin mover en un punto de una selección de varios: se queda solo ese.
      else if (d.clicked && d.refs.length > 1) setPoints([d.clicked]);
      return;
    }
    if (d.kind === "handle") {
      if (d.moved) commit(d.next, d.frame);
      return;
    }
    const t = d.target;
    if (t.type === "first") {
      setPending(penPoint(d.at, d.drag, d.alt));
      return;
    }
    const next = d.next ?? penPaths(d);
    if (!next) return;
    if (t.type === "close") {
      setPoints([]);
      commit(next, d.frame);
      return;
    }
    if (t.type === "second") {
      setPending(null);
      setPoints([{ sub: d.base.length, point: 1 }]);
    } else setPoints([{ sub: t.sub, point: t.atStart ? 0 : d.base[t.sub]!.points.length }]);
    commit(next, d.frame);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    // Siempre: el doble clic del Canvas cambiaría la selección y sacaría del modo.
    e.stopPropagation();
    if (mode !== "move" || !screenPaths) return;
    const hit = hitTest(screenPaths, local(e), selected, { segments: false });
    if (hit?.kind !== "point") return;
    const g = current();
    if (g) commit(toggleSmooth(g.paths, hit.ref), g.frame);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    // Sale del modo y abre el menú de la capa (sigue seleccionada).
    e.preventDefault();
    e.stopPropagation();
    cancelDrag();
    exitPathEdit();
    useEditor.setState({ contextMenu: { x: e.clientX, y: e.clientY, source: "canvas" } });
  };

  // Teclado (D11), ámbito `pathEdit` de `state/modeHotkeys.ts`: lo que se usa aquí no llega a los atajos del editor.
  interface PendingNudge {
    base: SubPath[]; frame: EditFrame; refs: PointRef[]; x: number; y: number;
    /** Documento y huellas de la geometría al empezar y de la nuestra pendiente de eco (`isNudgeStale`). */
    docId: string; keys: string[]; start: string | null; own: string | null;
  }
  const nudgeRef = useRef<PendingNudge | null>(null);
  /** Tras descartar un empujón obsoleto, el resto de esa pulsación no mueve nada: hace falta pulsar de nuevo. */
  const staleRef = useRef(false);
  const docGeometry = (keys: readonly string[]) => {
    const s = useEditor.getState();
    return geometrySignature(s.doc ? locate(s.doc, id)?.node : null, keys);
  };
  /** Otro participante cambió el trazado mientras se mantenía la flecha: fuera la vista previa, sin enviar nada. */
  const dropStale = (n: PendingNudge): boolean => {
    if (useEditor.getState().docId === n.docId && !isNudgeStale(docGeometry(n.keys), n.start, n.own)) return false;
    nudgeRef.current = null;
    staleRef.current = true;
    if (liveRef.current && !liveRef.current.committed) {
      setLive(null);
      useEditor.getState().setPatches({});
    }
    say(STALE_NUDGE_ANNOUNCE);
    return true;
  };
  /** Envía el desplazamiento acumulado con flechas como un solo lote (si sigue valiendo sobre el documento). */
  const flushNudge = () => {
    const n = nudgeRef.current;
    nudgeRef.current = null;
    if (!n || dropStale(n)) return;
    const b = screenDeltaToBox({ ...n.frame, zoom: 1 }, { x: n.x, y: n.y });
    commit(movePoints(n.base, n.refs, b.x, b.y), n.frame);
  };
  const nudge = (e: KeyboardEvent) => {
    if (drag.current) return;
    if (!e.repeat) staleRef.current = false;
    if (staleRef.current) return;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    // Un gesto = un lote: mientras la tecla se mantiene, el desplazamiento se acumula en la vista previa
    // y se envía una sola vez al soltar (keyup, o perder el foco: `useKeyRelease`).
    let n = nudgeRef.current;
    if (n && dropStale(n)) return;
    if (!n) {
      const g = current();
      const s = useEditor.getState();
      if (!g || !selected.length || !s.docId) return;
      const own = geometry(g.paths, g.frame)?.patch ?? null;
      const keys = own ? Object.keys(own) : [];
      n = nudgeRef.current = { base: g.paths, frame: g.frame, refs: selected, x: 0, y: 0, docId: s.docId, keys, start: docGeometry(keys), own: geometrySignature(own, keys) };
    }
    const step = e.shiftKey ? 10 : 1;
    n.x += dir[0]! * step;
    n.y += dir[1]! * step;
    // En ejes del lienzo (lo que se ve), aunque la capa esté girada.
    const b = screenDeltaToBox({ ...n.frame, zoom: 1 }, { x: n.x, y: n.y });
    preview(movePoints(n.base, n.refs, b.x, b.y), n.frame);
  };
  /** Cualquier otra tecla del modo cierra antes el empujón en curso: un gesto, un lote, sin mezclarse. */
  const after = (run: () => void) => () => {
    flushNudge();
    run();
  };
  useModeHotkeys(
    "pathEdit",
    {
      "pathEdit.escape": after(() => {
        if (drag.current) cancelDrag();
        else if (mode === "pen") setMode("move");
        else if (selected.length) setPoints([]);
        else exitPathEdit();
      }),
      "pathEdit.exit": after(() => exitPathEdit()),
      // Siempre se queda la tecla: Supr nunca llega al editor (borraría la capa entera).
      "pathEdit.deletePoints": after(() => {
        if (drag.current) return;
        if (pendingRef.current) return setPending(null);
        const g = current();
        if (!g || !selected.length) return;
        const n = clampRefs(g.paths, selected).length;
        setPoints([]);
        const next = deletePoints(g.paths, selected);
        commit(next, g.frame, next.length ? deletedAnnouncement(n) : undefined);
      }),
      "pathEdit.nudge": nudge,
      "pathEdit.nudgeLarge": nudge,
      "pathEdit.selectAllPoints": after(() => {
        const g = current();
        if (g) setPoints(allRefs(g.paths));
      }),
      // Deshacer dentro del borrador: quita el primer punto suelto, sin tocar el historial.
      "pathEdit.undoPending": after(() => setPending(null)),
      "pathEdit.moveMode": after(() => setMode("move")),
      "pathEdit.penMode": after(() => setMode("pen")),
    },
    {
      // Sin punto pendiente, ⌘Z sigue hacia el Deshacer del documento.
      enabled: (id) => id !== "pathEdit.undoPending" || !!pendingRef.current,
      guard: modeKeyBlocked,
    },
  );
  // Soltar la flecha (o ⌘/Ctrl: macOS no envía el keyup de una tecla soltada con ⌘ pulsado), perder el foco,
  // ocultar la pestaña o cambiar de documento confirman el empujón; desmontar lo descarta (vista previa abajo).
  useKeyRelease(
    (e) => (e.key.startsWith("Arrow") || e.key === "Meta" || e.key === "Control") && flushNudge(),
    (cause) => (cause === "unmount" || cause === "document" ? (nudgeRef.current = null) : flushNudge()),
  );
  const space = useKeyHold({ key: "canvas.panHold", accept: (e) => !hasForegroundLayer() && !isTypingTarget(keyTarget(e)) && !isControl(keyTarget(e)) });
  useKeyHold({ key: (e) => e.key === "Alt", accept: () => !hasForegroundLayer(), releaseOnSystemKey: false, onChange: (held) => setAlt(held) });

  // Al salir (desmontar) no debe quedar una vista previa colgada de un gesto a medias.
  useEffect(
    () => () => {
      if (liveRef.current && !liveRef.current.committed) useEditor.getState().setPatches({});
    },
    [],
  );

  const exit = () => exitPathEdit();

  const pendingOnScreen = pending && f ? screenPoint(f, pending) : null;
  const cutting = mode === "move" && alt && hover?.kind === "segment";
  const cursor = mode === "pen" ? "crosshair" : cutting ? "crosshair" : hover?.kind === "segment" ? "copy" : "default";

  return (
    <>
      <div
        ref={surface}
        className="absolute inset-0"
        style={{ pointerEvents: space ? "none" : "auto", cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={cancelDrag}
        onPointerLeave={() => {
          if (!drag.current) {
            setHover(null);
            setPointer(null);
          }
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        {screenPaths && f && (
          <PathEditGraphics
            paths={screenPaths}
            selected={selected}
            hover={drag.current ? null : hover}
            cutting={cutting}
            pen={mode === "pen" ? { pending: pendingOnScreen, pointer, anchor: penAnchor(screenPaths, selected, pendingOnScreen) } : null}
          />
        )}
      </div>
      <PathEditBar mode={mode} onMode={setMode} onDone={exit} announce={announce} />
    </>
  );
}
