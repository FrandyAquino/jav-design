import { useMemo, type SyntheticEvent } from "react";
import { Crosshair, Eraser, Flashlight, Keyboard, PenLine, Presentation, Proportions, Route, Scan, X, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { stopPresentation } from "../../state/presentation.ts";
import { runPresenterCommand, usePresentSession, type PresenterCommand } from "../../state/presentationSession.ts";
import { useEditor } from "../../state/store.ts";
import { useStageSlide } from "./PresentStage.tsx";
import { stageBox, zoomAvailability } from "./presentStageModel.ts";

type Variant = "overlay" | "panel";

export interface PresentToolsProps {
  /** `overlay`: flotando sobre la diapositiva (fondo negro translúcido, con «Terminar»). `panel`: bajo el escenario de la vista del presentador. */
  variant: Variant;
}

// Sobre la diapositiva el fondo es siempre negro: el chrome claro dejaría texto oscuro sobre negro, así que la
// variante flotante usa blanco translúcido y el activo en `bg-accent` (blanco encima 5,2:1).
const SKIN: Record<Variant, { bar: string; rest: string; idle: string; on: string; sep: string }> = {
  overlay: {
    bar: "border-white/10 bg-black/60 backdrop-blur",
    rest: "text-white/80",
    idle: "text-white/80 hover:bg-white/10 hover:text-white",
    on: "bg-accent text-white hover:bg-accent-hi",
    sep: "bg-white/15",
  },
  panel: {
    bar: "border-line bg-panel",
    rest: "text-muted-hi",
    idle: "text-muted-hi hover:bg-panel-hi hover:text-fg",
    on: "bg-accent/15 text-accent-soft",
    sep: "bg-line",
  },
};

interface ToolButtonProps {
  variant: Variant;
  label: string;
  keys: string;
  icon: LucideIcon;
  /** Conmutador: `aria-pressed`. */
  pressed?: boolean;
  /** Abre un diálogo: `aria-expanded`. */
  expanded?: boolean;
  /** Motivo por el que no se puede (sigue enfocable, con el motivo en el tooltip). */
  blocked?: string | null;
  /** No aplica en este modo: no se pinta. */
  disabled?: boolean;
  onRun: () => void;
}

function ToolButton({ variant, label, keys, icon: Icon, pressed, expanded, blocked, disabled, onRun }: ToolButtonProps) {
  const skin = SKIN[variant];
  if (disabled) return null;
  const active = pressed === true || expanded === true;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-keyshortcuts={keys}
      aria-disabled={blocked ? "true" : undefined}
      data-tip={blocked ? `${label} · ${blocked}` : undefined}
      onClick={() => {
        if (!blocked) onRun();
      }}
      className={`grid size-8 shrink-0 place-items-center rounded-md transition-[color,background-color,transform] duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${label === "Terminar" ? "active:scale-[0.97] motion-reduce:active:scale-100" : ""} ${
        blocked ? `cursor-not-allowed opacity-40 ${skin.rest}` : active ? skin.on : skin.idle
      }`}
    >
      <Icon size={15} aria-hidden />
    </button>
  );
}

function Separator({ variant }: { variant: Variant }) {
  return <span role="separator" aria-orientation="vertical" className={`mx-0.5 h-5 w-px shrink-0 self-center ${SKIN[variant].sep}`} />;
}

const run = (cmd: PresenterCommand) => () => runPresenterCommand(cmd);
// Los clics en la barra no llegan al escenario ni a la capa (que avanzan con un clic).
const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * Barra de herramientas de la presentación (spec 036). Cada botón llama a `runPresenterCommand`, el mismo camino que
 * el teclado, así que los anuncios y las reglas (excluirse entre herramientas, Esc por niveles) son los de siempre.
 * Sin flechas entre botones: `role="group"`, una parada de Tab por botón.
 */
export function PresentTools({ variant }: PresentToolsProps) {
  const doc = useEditor((s) => s.doc);
  const { pageId, slideId } = useStageSlide();
  const tool = usePresentSession((s) => s.tool);
  const mode = usePresentSession((s) => s.mode);
  const view = usePresentSession((s) => s.view);
  const help = usePresentSession((s) => s.help);
  const camera = usePresentSession((s) => s.camera);
  const frameFit = usePresentSession((s) => s.frameFit);
  const hasInk = usePresentSession((s) => s.ink.some((k) => k.slideId === slideId));

  const box = useMemo(() => stageBox(doc, pageId, slideId, mode), [doc, pageId, slideId, mode]);
  const zoom = box ? zoomAvailability(camera, box) : { canIn: false, canOut: false };
  const fitted = camera === null;
  const skin = SKIN[variant];

  return (
    <div
      role="group"
      aria-label="Herramientas de la presentación"
      data-jav-present-tools={variant}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      className={`flex max-w-full gap-1 overflow-x-auto rounded-lg border p-1 [scrollbar-width:none] ${skin.bar}`}
    >
      <ToolButton variant={variant} label="Láser" keys="L" icon={Crosshair} pressed={tool === "laser"} onRun={run({ kind: "tool", tool: "laser" })} />
      <ToolButton variant={variant} label="Dibujar" keys="D" icon={PenLine} pressed={tool === "draw"} onRun={run({ kind: "tool", tool: "draw" })} />
      <ToolButton variant={variant} label="Foco" keys="S" icon={Flashlight} pressed={tool === "spotlight"} onRun={run({ kind: "tool", tool: "spotlight" })} />
      <ToolButton
        variant={variant}
        label="Borrar dibujos"
        keys="E"
        icon={Eraser}
        blocked={hasInk ? null : "No hay dibujos en esta diapositiva"}
        onRun={run({ kind: "clearInk" })}
      />
      <Separator variant={variant} />
      <ToolButton
        variant={variant}
        label="Acercar"
        keys="Plus"
        icon={ZoomIn}
        blocked={zoom.canIn ? null : "Zoom máximo"}
        onRun={run({ kind: "zoom", dir: "in" })}
      />
      <ToolButton
        variant={variant}
        label="Alejar"
        keys="Minus"
        icon={ZoomOut}
        blocked={zoom.canOut ? null : fitted ? "Ya se ve entera" : "Zoom mínimo"}
        onRun={run({ kind: "zoom", dir: "out" })}
      />
      <ToolButton variant={variant} label="Encajar" keys="Z" icon={Scan} blocked={fitted ? "Ya se ve entera" : null} onRun={run({ kind: "fit" })} />
      {/* «Ajustar» ↔ «100 %»: un frame alto se ajusta al ancho y se desplaza; pulsado, píxeles reales. */}
      <ToolButton variant={variant} label="Tamaño real (100 %)" keys="A" icon={Proportions} pressed={frameFit === "actual"} disabled={mode === "tour"} onRun={run({ kind: "frameFit" })} />
      <Separator variant={variant} />
      <ToolButton variant={variant} label="Tour por el lienzo" keys="T" icon={Route} pressed={mode === "tour"} onRun={run({ kind: "toggleMode" })} />
      <ToolButton
        variant={variant}
        label="Vista del presentador"
        keys="V"
        icon={Presentation}
        pressed={view === "presenter"}
        onRun={run({ kind: "toggleView" })}
      />
      <ToolButton variant={variant} label="Atajos" keys="?" icon={Keyboard} expanded={help} onRun={run({ kind: "help" })} />
      {variant === "overlay" && (
        <>
          <Separator variant={variant} />
          <ToolButton variant={variant} label="Terminar" keys="Escape" icon={X} onRun={stopPresentation} />
        </>
      )}
    </div>
  );
}
