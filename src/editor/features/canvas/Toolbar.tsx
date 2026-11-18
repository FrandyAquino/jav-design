import { useDrawing } from "../../state/drawing.ts";
import { EDITOR_SIGNATURE } from "../../../core/agents/signature.ts";
import { Bot, Check, ChevronUp, Circle, Frame, Hand, MousePointer2, MoveUpRight, PenTool, Pentagon, Pointer, Scaling, ScanEye, Slash, Square, Star, StickyNote, Type, ZoomIn } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { ROLES } from "../../../core/agents/chat.ts";
import { isShapeTool, useEditor, type ShapeTool, type Tool } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { ROLE_TONE, runningRole } from "../agent/roles.ts";
import { InsertImageMenu } from "../assets/InsertImageMenu.tsx";
import { useWhiteboard } from "../whiteboard/whiteboard.ts";
import { isBoardTool } from "../whiteboard/whiteboardModel.ts";
import { WhiteboardToggle } from "../whiteboard/WhiteboardToggle.tsx";

type ToolDef = { id: Tool; icon: typeof Frame; label: string; key: string };

const BEFORE_SHAPES: ToolDef[] = [
  { id: "select", icon: MousePointer2, label: "Seleccionar", key: "V" },
  { id: "frame", icon: Frame, label: "Frame", key: "F" },
];
const AFTER_SHAPES: ToolDef[] = [
  { id: "pen", icon: PenTool, label: "Pluma", key: "P" },
  { id: "text", icon: Type, label: "Texto", key: "T" },
  { id: "note", icon: StickyNote, label: "Nota", key: "N" },
  { id: "scale", icon: Scaling, label: "Escala", key: "K" },
  { id: "interact", icon: Pointer, label: "Interactuar", key: "I" },
  { id: "hand", icon: Hand, label: "Mano", key: "H" },
  { id: "zoom", icon: ZoomIn, label: "Zoom", key: "Z" },
];

/** Formas del menú «Formas» (spec 020 · D8). Polígono y estrella no tienen atajo. */
const SHAPES: { id: ShapeTool; icon: typeof Square; label: string; key?: string }[] = [
  { id: "rect", icon: Square, label: "Rectángulo", key: "R" },
  { id: "line", icon: Slash, label: "Línea", key: "L" },
  { id: "arrow", icon: MoveUpRight, label: "Flecha", key: "Shift+L" },
  { id: "ellipse", icon: Circle, label: "Elipse", key: "O" },
  { id: "polygon", icon: Pentagon, label: "Polígono" },
  { id: "star", icon: Star, label: "Estrella" },
];

const BUTTON = "grid shrink-0 size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none";

function ToolButton({ def }: { def: ToolDef }) {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const active = tool === def.id;
  return (
    <button
      data-tip={def.label}
      aria-label={def.label}
      aria-pressed={active}
      aria-keyshortcuts={def.key}
      onClick={() => setTool(def.id)}
      className={`${BUTTON} ${active ? "bg-accent text-white" : "text-muted hover:bg-field hover:text-fg"}`}
    >
      <def.icon size={16} />
    </button>
  );
}

/**
 * Botón dividido «Formas»: el principal repite la última forma usada (su nombre es el `aria-label`, así que
 * «Rectángulo» sigue siendo el nombre por defecto) y el chevron abre las demás. Pulsado con cualquier forma activa.
 */
function ShapesButton() {
  const tool = useEditor((s) => s.tool);
  const lastShape = useEditor((s) => s.lastShape);
  const setTool = useEditor((s) => s.setTool);
  const mac = isMac();
  const active = isShapeTool(tool);
  const last = SHAPES.find((s) => s.id === lastShape) ?? SHAPES[0]!;
  return (
    <div className="flex items-center">
      <button
        data-tip={last.label}
        aria-label={last.label}
        aria-pressed={active}
        aria-keyshortcuts={last.key}
        onClick={() => setTool(last.id)}
        className={`${BUTTON} rounded-r-none ${active ? "bg-accent text-white" : "text-muted hover:bg-field hover:text-fg"}`}
      >
        <last.icon size={16} />
      </button>
      <Popover
        side="top"
        align="left"
        className="w-[196px] origin-bottom-left"
        trigger={(open) => (
          <button
            data-tip="Más formas"
            aria-label="Más formas"
            className={`relative grid h-8 w-4 place-items-center rounded-r-lg after:absolute after:inset-y-0 after:-left-1.5 after:-right-2.5 after:content-[''] transition-colors duration-150 motion-reduce:transition-none ${
              active ? "bg-accent text-white/80 hover:text-white" : open ? "bg-field text-fg" : "text-muted hover:bg-field hover:text-fg"
            }`}
          >
            <ChevronUp size={10} aria-hidden />
          </button>
        )}
      >
        {(close) =>
          SHAPES.map((shape) => {
            const on = lastShape === shape.id;
            return (
              <button
                key={shape.id}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                aria-keyshortcuts={shape.key}
                onClick={() => {
                  setTool(shape.id);
                  close();
                }}
                className="flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] text-fg outline-none transition-colors duration-150 hover:bg-field focus-visible:bg-field focus-visible:outline-offset-[-2px] motion-reduce:transition-none"
              >
                <shape.icon size={14} aria-hidden className="shrink-0 text-muted-hi" />
                <span className="min-w-0 flex-1 truncate">{shape.label}</span>
                {shape.key && <span className="shrink-0 text-[11px] text-muted tabular-nums">{formatShortcut(shape.key, mac)}</span>}
                <span className="grid size-3 shrink-0 place-items-center">{on && <Check size={12} aria-hidden className="text-accent-soft" />}</span>
              </button>
            );
          })
        }
      </Popover>
    </div>
  );
}

export function Toolbar() {
  const follow = useEditor((s) => s.follow);
  const setFollow = useEditor((s) => s.setFollow);
  const last = useEditor((s) => [...s.activity].reverse().find((a) => a.agent !== EDITOR_SIGNATURE));
  const role = useEditor((s) => runningRole(s.threads));
  const lastAt = last?.at;
  const [fresh, setFresh] = useState(false);

  // La actividad externa caduca a los 8 s: un solo temporizador hasta el vencimiento, sin re-renderizar cada segundo.
  useEffect(() => {
    const remaining = lastAt ? 8000 - (Date.now() - new Date(lastAt).getTime()) : 0;
    setFresh(remaining > 0);
    if (remaining <= 0) return;
    const t = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(t);
  }, [lastAt]);

  // El chat manda: su estado es la única fuente de "trabajando" para sus roles.
  // La actividad reciente solo cuenta para agentes externos (MCP desde la terminal).
  const external = !role && last && !ROLES.some((r) => r.label === last.agent) && fresh ? last.agent : null;
  const busyAgent = role ? ROLES.find((r) => r.id === role)!.label : external;
  const working = !!busyAgent;
  const tone = role ? ROLE_TONE[role] : "bg-agent/15 text-agent";
  // Pizarra: solo las herramientas pertinentes (sin Pluma, Escala ni Interactuar).
  const board = useWhiteboard();
  const after = board ? AFTER_SHAPES.filter((t) => isBoardTool(t.id)) : AFTER_SHAPES;

  return (
    <div className="@container pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
      <div onClickCapture={e => { const label = (e.target as Element).closest("button")?.getAttribute("aria-label"); if (label !== "Lápiz" && label !== "Pincel") useDrawing.getState().setMode(null); }} data-jav-ignore="" data-jav-board={board ? "" : undefined} role="group" aria-label={board ? "Herramientas de pizarra" : "Herramientas"} className="pointer-events-auto flex max-w-[calc(100%-16px)] items-center gap-0.5 overflow-x-auto [&>*]:shrink-0 rounded-xl border border-line bg-panel/95 p-1 shadow-2xl shadow-black/40 backdrop-blur">
        {BEFORE_SHAPES.map((t) => (
          <ToolButton key={t.id} def={t} />
        ))}
        <ShapesButton />
        <button className={BUTTON} aria-label="Lápiz" data-tip="Lápiz" onClick={() => { useDrawing.getState().setMode("pencil"); }}>✎</button>
        <button className={BUTTON} aria-label="Pincel" data-tip="Pincel" onClick={() => { useDrawing.getState().setMode("brush"); }}>〰</button>
        <button className={BUTTON} aria-label="Insertar tabla" data-tip="Insertar tabla" onClick={() => { void import("../data/insertData.ts").then(m => m.insertData("table")); }}>▦</button>
        <button className={BUTTON} aria-label="Insertar gráfico" data-tip="Insertar gráfico" onClick={() => { void import("../data/insertData.ts").then(m => m.insertData("chart")); }}>▥</button>
        {after.map((t) => (
          <Fragment key={t.id}>
            <ToolButton def={t} />
            {/* «Insertar imagen» va tras «Texto» (spec 034 · Entradas). */}
            {t.id === "text" && <InsertImageMenu />}
          </Fragment>
        ))}
        <div className="mx-1 h-5 w-px bg-line" />
        <button
          data-tip={working ? `${busyAgent} trabajando… · Abrir chat` : "Abrir chat con agentes"}
          aria-label={working ? `${busyAgent} trabajando… Abrir chat` : "Abrir chat con agentes"}
          onClick={() => useEditor.getState().setTab("agent")}
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors duration-150 motion-reduce:transition-none ${working ? tone : "text-muted hover:bg-field hover:text-fg"}`}
        >
          <Bot size={15} />
          {working && (
            <span className="relative flex size-1.5" aria-hidden="true">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-1.5 rounded-full bg-current" />
            </span>
          )}
          {/* En un canvas estrecho solo icono y punto: el nombre ya está en aria-label y data-tip. */}
          <span className="hidden whitespace-nowrap @[460px]:inline">{working ? `${busyAgent} trabajando…` : "Agente"}</span>
        </button>
        <button
          data-tip={follow ? "Siguiendo al agente. Clic para dejar de seguir" : "Seguir al agente con la cámara"}
          aria-label="Seguir al agente"
          aria-pressed={follow}
          onClick={() => setFollow(!follow)}
          className={`grid size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${follow ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
        >
          <ScanEye size={16} />
        </button>
        <div className="mx-1 h-5 w-px bg-line" />
        <WhiteboardToggle />
      </div>
    </div>
  );
}
