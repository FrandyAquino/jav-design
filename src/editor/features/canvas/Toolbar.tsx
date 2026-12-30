import { useDrawing } from "../../state/drawing.ts";
import { isPersonSignature } from "../../../core/agents/signature.ts";
import { Bot, Brush, Globe, ChartColumn, Check, ChevronUp, Circle, Hash, Hand, MousePointer2, MoveUpRight, Pencil, PenTool, Pentagon, Plus, Pointer, Ruler, Scaling, ScanEye, Slash, Square, Star, StickyNote, Table2, Type, ZoomIn, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ROLES } from "../../../core/agents/chat.ts";
import { useEditor, type ShapeTool, type Tool } from "../../state/store.ts";
import { PanelToggle } from "../../ui/PanelToggle.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { ROLE_TONE, runningRole } from "../agent/roles.ts";
import { InsertImageMenu } from "../assets/InsertImageMenu.tsx";
import { useWhiteboard } from "../whiteboard/whiteboard.ts";
import { WhiteboardToggle } from "../whiteboard/WhiteboardToggle.tsx";
import { PanelsToggle } from "./PanelsToggle.tsx";
import { Button as ArcButton } from "../../ui/arc/button/button.tsx";
import styles from "./Toolbar.module.css";
import { closeCapture, getCapture, openCapture, subscribeCapture } from "../../state/capture.ts";
import { captureBlockedReason } from "../capture/captureSettingsModel.ts";
import { openWebFramePrompt } from "../../state/webFrame.ts";
import { BROWSER_TOOL_CLOSE_TIP, BROWSER_TOOL_LABEL, BROWSER_TOOL_OPEN_TIP } from "../capture/captureBarModel.ts";
import { RULER_SIZE } from "./rulerModel.ts";

type ToolDef = { id: Tool; icon: LucideIcon; label: string; key?: string };
type MenuChoice = { id: string; icon: LucideIcon; label: string; key?: string; active?: boolean; kind?: "checkbox"; onSelect: () => void };

const SELECTION: ToolDef[] = [
  { id: "select", icon: MousePointer2, label: "Seleccionar", key: "V" },
  { id: "scale", icon: Scaling, label: "Escala", key: "K" },
  { id: "interact", icon: Pointer, label: "Interactuar", key: "I" },
];
const NAVIGATION: ToolDef[] = [
  { id: "hand", icon: Hand, label: "Mano", key: "H" },
  { id: "zoom", icon: ZoomIn, label: "Zoom", key: "Z" },
];
const SHAPES: (ToolDef & { id: ShapeTool })[] = [
  { id: "rect", icon: Square, label: "Rectángulo", key: "R" },
  { id: "line", icon: Slash, label: "Línea", key: "L" },
  { id: "arrow", icon: MoveUpRight, label: "Flecha", key: "Shift+L" },
  { id: "ellipse", icon: Circle, label: "Elipse", key: "O" },
  { id: "polygon", icon: Pentagon, label: "Polígono" },
  { id: "star", icon: Star, label: "Estrella" },
];

function MenuItem({ choice, close }: { choice: MenuChoice; close: () => void }) {
  return <button type="button" role={choice.active === undefined ? "menuitem" : choice.kind === "checkbox" ? "menuitemcheckbox" : "menuitemradio"}
    aria-checked={choice.active} aria-keyshortcuts={choice.key} aria-label={choice.label}
    className={`jav-action ${styles.menuItem}`} onClick={() => { choice.onSelect(); close(); }}>
    <choice.icon size={16} aria-hidden />
    <span className={styles.menuLabel}>{choice.label}</span>
    {choice.key && <span className={styles.shortcut}>{formatShortcut(choice.key, isMac())}</span>}
    <span className={styles.check}>{choice.active && <Check size={14} aria-hidden />}</span>
  </button>;
}

/** A whole-size disclosure replaces the tiny secondary targets of the previous rail. */
function ToolGroup({ label, icon: Icon, active, choices, children, description, className = "" }: {
  label: string; icon: LucideIcon; active?: boolean; choices: MenuChoice[]; children?: ReactNode; description?: string; className?: string;
}) {
  const selected = choices.find(choice => choice.active);
  return <Popover side="right" align="left" label={label} className={styles.menu}
    trigger={open => <ArcButton variant="ghost" size="sm" className={`${styles.tool} ${className}`}
      aria-label={label} aria-haspopup="menu" aria-description={description ?? (selected ? `Herramienta activa: ${selected.label}` : undefined)} aria-pressed={active} data-active={active || undefined}
      data-tip={description ? `${label} · ${description}` : selected ? `${label} · ${selected.label}` : label} data-open={open || undefined}>
      <span className={styles.groupGlyph}><Icon size={17} aria-hidden />
        {children}
      </span>
    </ArcButton>}>
    {close => <><div className={styles.menuHeading}>{label}</div>
      {choices.map(choice => <MenuItem key={choice.id} choice={choice} close={close} />)}
    </>}
  </Popover>;
}

function ToolButton({ def }: { def: ToolDef }) {
  const active = useEditor(s => s.tool === def.id);
  const drawing = useDrawing(s => s.mode !== null);
  return <ArcButton variant="ghost" size="sm" className={styles.tool}
    data-tip={def.label} aria-label={def.label} aria-pressed={active && !drawing}
    data-active={active && !drawing || undefined} aria-keyshortcuts={def.key}
    onClick={() => useEditor.getState().setTool(def.id)}><def.icon size={17} aria-hidden /></ArcButton>;
}

function ToolsGroup({ label, tools, defaultIcon }: { label: string; tools: ToolDef[]; defaultIcon?: LucideIcon }) {
  const tool = useEditor(s => s.tool);
  const drawing = useDrawing(s => s.mode !== null);
  const selected = tools.find(item => item.id === tool);
  return <ToolGroup label={label} icon={selected?.icon ?? defaultIcon ?? tools[0]!.icon} active={!!selected && !drawing}
    choices={tools.map(item => ({ ...item, active: item.id === tool && !drawing, onSelect: () => useEditor.getState().setTool(item.id) }))} />;
}

function ShapesGroup() {
  const lastShape = useEditor(s => s.lastShape);
  const tool = useEditor(s => s.tool);
  const drawing = useDrawing(s => s.mode !== null);
  const last = SHAPES.find(item => item.id === lastShape) ?? SHAPES[0]!;
  const active = SHAPES.some(item => item.id === tool) && !drawing;
  return <ToolGroup label="Formas" icon={last.icon} active={active}
    description={active ? undefined : `Última forma: ${last.label}`}
    choices={SHAPES.map(item => ({ ...item, active: item.id === lastShape, onSelect: () => useEditor.getState().setTool(item.id) }))} />;
}

function DrawingGroup({ board }: { board: boolean }) {
  const tool = useEditor(s => s.tool);
  const mode = useDrawing(s => s.mode);
  const choices: MenuChoice[] = [
    ...(!board ? [{ id: "pen", icon: PenTool, label: "Pluma", key: "P", active: tool === "pen" && !mode, onSelect: () => useEditor.getState().setTool("pen") }] : []),
    { id: "pencil", icon: Pencil, label: "Lápiz", active: mode === "pencil", onSelect: () => useDrawing.getState().setMode("pencil") },
    { id: "brush", icon: Brush, label: "Pincel", active: mode === "brush", onSelect: () => useDrawing.getState().setMode("brush") },
  ];
  const selected = choices.find(choice => choice.active);
  return <ToolGroup label="Dibujar" icon={selected?.icon ?? PenTool} active={!!selected} choices={choices} />;
}

function InsertGroup() {
  const note = useEditor(s => s.tool === "note");
  const drawing = useDrawing(s => s.mode !== null);
  const insertData = (kind: "table" | "chart") => {
    useDrawing.getState().setMode(null);
    void import("../data/insertData.ts").then(module => module.insertData(kind));
  };
  return <ToolGroup label="Insertar contenido" icon={note && !drawing ? StickyNote : Plus} active={note && !drawing}
    choices={[
      { id: "note", icon: StickyNote, label: "Nota", key: "N", active: note && !drawing, onSelect: () => useEditor.getState().setTool("note") },
      { id: "table", icon: Table2, label: "Insertar tabla", onSelect: () => insertData("table") },
      { id: "chart", icon: ChartColumn, label: "Insertar gráfico", onSelect: () => insertData("chart") },
    ]} />;
}

/** Status subscriptions stay in this control, without rerendering every drawing tool during streaming. */
function AgentGroup() {
  const follow = useEditor(s => s.follow);
  const last = useEditor(s => s.activity.findLast(activity => !isPersonSignature(activity.agent)));
  const role = useEditor(s => runningRole(s.threads));
  const lastAt = last?.at;
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const remaining = lastAt ? 8000 - (Date.now() - new Date(lastAt).getTime()) : 0;
    setFresh(remaining > 0);
    if (remaining <= 0) return;
    const timer = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(timer);
  }, [lastAt]);
  const external = !role && last && !ROLES.some(item => item.label === last.agent) && fresh ? last.agent : null;
  const busyAgent = role ? ROLES.find(item => item.id === role)!.label : external;
  const tone = role ? ROLE_TONE[role] : "text-agent";
  return <ToolGroup label="Agentes" icon={Bot} active={follow} className={styles.agent} description={busyAgent ? `${busyAgent} trabajando` : undefined} choices={[
    { id: "chat", icon: Bot, label: "Abrir chat con agentes", onSelect: () => { useDrawing.getState().setMode(null); useEditor.getState().setTab("agent"); } },
    { id: "follow", icon: ScanEye, label: "Seguir al agente", kind: "checkbox", active: follow, onSelect: () => { useDrawing.getState().setMode(null); useEditor.getState().setFollow(!follow); } },
  ]}>
    {/* Siempre montado: si el punto entrara y saliera, la etiqueta del botón cambiaría y Button la animaría (fundido y
        muelle de anchura, ~250 ms tras cada commit; docs/perf/ULTRAREVIEW.md · F7). `hidden` lo quita también del árbol
        de accesibilidad, como antes. */}
    <span className={`${styles.agentStatus} ${tone}`} role="img" aria-label={busyAgent ? `${busyAgent} trabajando` : undefined} hidden={!busyAgent} />
  </ToolGroup>;
}

/** Reglas y guías (también en el panel Página y con ⇧R): mismo estado persistido `jav.canvas.rulers`. */
function RulersToggle() {
  const on = useEditor(s => s.showRulers);
  const label = on ? "Ocultar reglas" : "Mostrar reglas";
  return <button type="button" data-jav-rulers-toggle="" data-tip={label} aria-label="Reglas" aria-pressed={on} aria-keyshortcuts="Shift+R"
    onClick={() => useEditor.getState().setShowRulers(!on)}><Ruler size={17} aria-hidden /></button>;
}

const WEB_FRAME_TOOL_TIP = "Frame web: una web en el lienzo";

/** Web: crea un frame web (dirección y dispositivo); cierra el navegador lateral si está abierto. */
function BrowserButton() {
  const capture = useSyncExternalStore(subscribeCapture, getCapture);
  const connected = useEditor(s => s.connected);
  const open = capture.bar === "shown";
  // Cerrar también cancelaría una captura en curso: mismo bloqueo que el menú (cerrar sin conexión sí se puede).
  const blocked = captureBlockedReason(open || connected, capture.phase);
  // Entrada principal: un frame web vivo en el lienzo. Con el navegador lateral abierto, el mismo botón lo cierra.
  const tip = blocked ? `${BROWSER_TOOL_LABEL}. ${blocked}` : open ? BROWSER_TOOL_CLOSE_TIP : WEB_FRAME_TOOL_TIP;
  return <ArcButton variant="ghost" size="sm" className={styles.tool}
    data-tip={tip} aria-label={open ? BROWSER_TOOL_LABEL : "Frame web"} aria-pressed={open} data-active={open || undefined}
    aria-disabled={blocked ? true : undefined}
    onClick={() => {
      // `aria-disabled` no frena el clic: sin esto, cerrar cancelaría la captura en curso.
      if (blocked) return;
      if (open) closeCapture();
      else openWebFramePrompt();
    }}><Globe size={17} aria-hidden /></ArcButton>;
}

export function Toolbar() {
  const board = useWhiteboard();
  const rulers = useEditor(state => state.showRulers);
  const rail = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const measureRail = () => {
    const element = rail.current;
    if (!element) return;
    setOverflow(element.scrollHeight > element.clientHeight + 1);
    setAtEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 1);
  };
  useLayoutEffect(() => {
    const element = rail.current;
    if (!element) return;
    const observer = new ResizeObserver(measureRail);
    observer.observe(element);
    measureRail();
    return () => observer.disconnect();
  }, [board]);

  return <div className={styles.dock} style={rulers ? { marginLeft: RULER_SIZE, marginTop: RULER_SIZE } : undefined}>
    <PanelToggle side="left" restore floating className={styles.restore} />
    <div data-jav-ignore="" data-jav-chrome="" data-jav-board={board ? "" : undefined}
      role="group" aria-label={board ? "Herramientas de pizarra" : "Herramientas"}
      className={`jav-tool-rail jav-glass ${styles.rail}`}>
      <PanelsToggle />
      <div className={styles.divider} role="separator" />
      <div className={styles.toolList} data-jav-tool-list="" ref={rail} onScroll={measureRail}>
        {board ? <ToolButton def={SELECTION[0]!} /> : <ToolsGroup label="Selección" tools={SELECTION} />}
        <ToolButton def={{ id: "frame", icon: Hash, label: "Frame", key: "F" }} />
        <ShapesGroup />
        <DrawingGroup board={board} />
        <ToolButton def={{ id: "text", icon: Type, label: "Texto", key: "T" }} />
        <div className={styles.divider} role="separator" />
        {/* Los diálogos y los avisos de imágenes deben sobrevivir al cierre del menú. */}
        <div onClickCapture={event => {
          if ((event.target as Element).closest('[role^="menuitem"]')) useDrawing.getState().setMode(null);
        }}><InsertImageMenu side="right" /></div>
        <InsertGroup />
        <div className={styles.divider} role="separator" />
        <ToolsGroup label="Navegación" tools={NAVIGATION} />
        <AgentGroup />
        <BrowserButton />
      </div>
    </div>
    {overflow && <button type="button" aria-label={atEnd ? "Ver herramientas superiores" : "Ver herramientas inferiores"}
      data-tip={atEnd ? "Ver herramientas superiores" : "Ver herramientas inferiores"}
      className={`jav-icon-button jav-glass ${styles.scrollButton}`} onClick={() => {
        const element = rail.current;
        if (element) element.scrollTop = atEnd ? 0 : element.scrollHeight;
      }}><ChevronUp size={12} aria-hidden className={atEnd ? "" : "rotate-180"} /></button>}
    <div data-jav-ignore="" data-jav-chrome="" onClickCapture={() => useDrawing.getState().setMode(null)} role="group" aria-label="Vista" className={`jav-glass ${styles.board}`}>
      {/* Dentro de la pizarra, «Salir de pizarra» ocupa el sitio de las reglas: salir nunca queda escondido. */}
      {board ? <WhiteboardToggle /> : <RulersToggle />}
    </div>
  </div>;
}
