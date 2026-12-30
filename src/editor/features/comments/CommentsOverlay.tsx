import { useEffect, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { commentIsOrphaned, commentPage } from "../../../core/model/comments.ts";
import { materialize, measuredRootBox, type WorldBox } from "../../lib/canvasMount.ts";
import { linearOfTransform, nodeEl, worldEl } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { useResponsive } from "../../state/responsive.ts";
import { selectComment } from "./commentUi.ts";

interface Pin { id: string; x: number; y: number; label: string }
/** Mount directly inside the canvas viewport, outside data-jav-world. Kept out of export captures. */
export function CommentsOverlay({ onOpen }: { onOpen: () => void }) {
  const doc = useEditor(state => state.doc), docId = useEditor(state => state.docId), pageId = useEditor(state => state.pageId), camera = useEditor(state => state.camera);
  const responsive = useResponsive(state => state.preview?.docId === docId ? state.preview : null);
  const host = useRef<HTMLDivElement>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [size, setSize] = useState(0);
  useEffect(() => {
    const viewport = host.current?.parentElement;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setSize(value => value + 1));
    observer.observe(viewport);
    const fontsChanged = () => setSize(value => value + 1);
    document.fonts.addEventListener("loadingdone", fontsChanged);
    return () => { observer.disconnect(); document.fonts.removeEventListener("loadingdone", fontsChanged); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setPins([]);
    if (!doc) return;
    const comments = (doc.comments ?? []).filter(comment => !comment.resolved && !commentIsOrphaned(doc, comment) && commentPage(doc, comment) === pageId);
    if (!comments.length) return;
    void (async () => {
      let release: (() => void) | undefined;
      try {
        // Un ancla en una raíz que el culling desmontó con caja medida vigente no la remonta en cada lote.
        const roots = new Map((doc.pages.find(page => page.id === pageId)?.children ?? []).map(node => [node.id, node]));
        const known = new Map<string, WorldBox>();
        for (const comment of comments) {
          if (comment.anchor.kind !== "node") continue;
          const root = roots.get(comment.anchor.nodeId);
          const box = root && !nodeEl(root.id) ? measuredRootBox(root) : null;
          if (box) known.set(root!.id, box);
        }
        const ids = comments.flatMap(comment => comment.anchor.kind === "node" && !known.has(comment.anchor.nodeId) ? [comment.anchor.nodeId] : []);
        if (ids.length) release = await materialize({ ids }, controller.signal);
        controller.signal.throwIfAborted();
        const world = worldEl();
        if (!world) return;
        const origin = world.getBoundingClientRect();
        const zoom = linearOfTransform(getComputedStyle(world).transform)[0];
        if (zoom <= 0) return;
        const next: Pin[] = [];
        for (const comment of comments) {
          const anchor = comment.anchor;
          if (anchor.kind === "point") next.push({ id: comment.id, x: anchor.x, y: anchor.y, label: comment.messages[0]!.body });
          else if (known.has(anchor.nodeId)) {
            const box = known.get(anchor.nodeId)!;
            next.push({ id: comment.id, x: box.x + box.w, y: box.y, label: comment.messages[0]!.body });
          } else {
            const rect = nodeEl(anchor.nodeId)?.getBoundingClientRect();
            if (rect) next.push({ id: comment.id, x: (rect.right - origin.left) / zoom, y: (rect.top - origin.top) / zoom, label: comment.messages[0]!.body });
          }
        }
        setPins(next);
      } catch {}
      finally { release?.(); }
    })();
    return () => controller.abort();
  }, [doc, docId, pageId, size, responsive]);
  return <div ref={host} className="pointer-events-none absolute inset-0" aria-label="Comentarios en canvas">
    {pins.map(pin => <button key={pin.id} data-jav-chrome="" className="pointer-events-auto absolute grid size-6 place-items-center rounded-full bg-accent text-white shadow-sm" style={{ left: camera.x + pin.x * camera.zoom, top: camera.y + pin.y * camera.zoom }} aria-label={`Abrir comentario: ${pin.label.slice(0, 100)}`} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); selectComment(docId, pin.id); onOpen(); }}><MessageSquare size={13} /></button>)}
  </div>;
}
