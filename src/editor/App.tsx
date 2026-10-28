import { useEffect } from "react";
import { locate } from "../core/tree.ts";
import { Canvas } from "./components/Canvas.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { LayersPanel } from "./components/LayersPanel.tsx";
import { Toolbar } from "./components/Toolbar.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { parseClipboard } from "../core/edit.ts";
import { addAutoLayout, copyPayload, deleteSelection, group, insertImages, paste, ungroup } from "./lib/actions.ts";
import { isAbsolute } from "./lib/doc.ts";
import { parentIdOf } from "./lib/dom.ts";
import { publishSelection, redo, sendOps, undo } from "./lib/net.ts";
import { useEditor, type Tool } from "./lib/store.ts";

const TOOL_KEYS: Record<string, Tool> = { v: "select", f: "frame", r: "rect", o: "ellipse", t: "text", h: "hand" };

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      const s = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const editable = s.selection.filter((id) => !id.includes("/"));

      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        redo();
      } else if (mod && key === "d") {
        e.preventDefault();
        if (editable.length) sendOps(editable.map((id) => ({ op: "duplicate", id })), "Duplicar");
      } else if (mod && e.altKey && key === "k") {
        e.preventDefault();
        const frames = editable.filter((id) => s.doc && locate(s.doc, id)?.node.type === "frame");
        if (frames.length) sendOps(frames.map((id) => ({ op: "update", id, props: { reusable: true } })), "Crear componente");
      } else if (mod && key === "g") {
        e.preventDefault();
        if (e.shiftKey) ungroup();
        else group(false);
      } else if (e.shiftKey && !mod && key === "a") {
        e.preventDefault();
        addAutoLayout();
      } else if (mod && key === "a") {
        e.preventDefault();
        s.setSelection(s.doc?.children.map((n) => n.id) ?? []);
      } else if (mod && (key === "=" || key === "+" || key === "-")) {
        e.preventDefault();
        const c = s.camera;
        const zoom = Math.min(8, Math.max(0.05, c.zoom * (key === "-" ? 1 / 1.25 : 1.25)));
        const cx = window.innerWidth / 2 - 240;
        const cy = window.innerHeight / 2;
        s.setCamera({ zoom, x: cx - (cx - c.x) * (zoom / c.zoom), y: cy - (cy - c.y) * (zoom / c.zoom) });
      } else if ((mod && key === "0") || (e.shiftKey && e.code === "Digit1")) {
        e.preventDefault();
        s.requestFit();
      } else if (key === "backspace" || key === "delete") {
        if (editable.length) {
          e.preventDefault();
          deleteSelection();
        }
      } else if (key === "escape") {
        if (s.tool !== "select") s.setTool("select");
        else if (s.selection.length === 1) {
          const parent = parentIdOf(s.selection[0]);
          s.setSelection(parent ? [parent] : []);
        } else s.setSelection([]);
      } else if (key === "enter" && s.selection.length === 1) {
        const node = s.doc && locate(s.doc, s.selection[0])?.node;
        if (node?.type === "text") s.setEditingText(node.id);
        else if (node?.children?.length) s.setSelection([node.children[0].id]);
      } else if (key.startsWith("arrow") && s.doc) {
        const movable = editable.filter((id) => isAbsolute(s.doc!, id));
        if (!movable.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        sendOps(
          movable.map((id) => {
            const n = locate(s.doc!, id)!.node;
            return { op: "update", id, props: { x: (n.x ?? 0) + dx, y: (n.y ?? 0) + dy } };
          }),
          "Mover",
        );
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        s.setTool(TOOL_KEYS[key]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Copiar/cortar/pegar con los eventos del sistema: funcionan entre pestañas y documentos sin pedir permisos. */
function useClipboard() {
  useEffect(() => {
    const typing = () => {
      const t = document.activeElement as HTMLElement | null;
      return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    };
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (typing()) return;
      const payload = copyPayload();
      if (!payload) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", JSON.stringify(payload));
      if (cut) deleteSelection();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typing() || !e.clipboardData) return;
      const files = [...e.clipboardData.files];
      if (files.some((f) => f.type.startsWith("image/"))) {
        e.preventDefault();
        const { camera } = useEditor.getState();
        // Centro aproximado del lienzo visible, en coordenadas del canvas.
        void insertImages(files, { x: (window.innerWidth / 2 - 240 - camera.x) / camera.zoom, y: (window.innerHeight / 2 - camera.y) / camera.zoom });
        return;
      }
      const payload = parseClipboard(e.clipboardData.getData("text/plain"));
      if (payload) {
        e.preventDefault();
        paste(payload);
      }
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    window.addEventListener("copy", copy);
    window.addEventListener("cut", cut);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", cut);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}

export function App() {
  useShortcuts();
  useClipboard();
  const selection = useEditor((s) => s.selection);
  const error = useEditor((s) => s.error);
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.doc);

  // El servidor guarda la selección para que los agentes sepan qué estás mirando.
  useEffect(() => publishSelection(selection), [selection]);

  return (
    <div className="flex h-dvh flex-col bg-canvas text-fg">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <LayersPanel />
        <main className="relative min-w-0 flex-1">
          <Canvas />
          <Toolbar />
          {error && (
            <div className="absolute top-3 left-1/2 max-w-[560px] -translate-x-1/2 rounded-lg border border-danger/40 bg-panel px-3 py-2 text-[12px] text-fg shadow-xl">
              <span className="font-semibold text-danger">Error · </span>
              {error}
            </div>
          )}
          {!connected && !doc && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
              <img src="/brand/wordmark-light.png" alt="Jav" width={240} height={113} className="animate-fade-in motion-reduce:animate-none" draggable={false} />
              <p className="text-[12px] text-muted">Conectando con el servidor Jav…</p>
            </div>
          )}
        </main>
        <Inspector />
      </div>
    </div>
  );
}
