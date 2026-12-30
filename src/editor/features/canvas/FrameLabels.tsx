import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Diamond, Globe, Maximize2, MousePointerClick } from 'lucide-react';
import type { JavNode } from '../../../core/model/types.ts';
import { LayerTypeIcon } from '../layers/LayerTypeIcon.tsx';
import type { ScreenRect } from '../../lib/dom.ts';
import { startLiveFrame, stopLiveFrame } from '../../state/canvasLive.ts';
import { presentFrame } from '../../state/presentation.ts';
import { isMac } from '../../ui/tooltipModel.ts';
import { frameActionsPosition, frameLabelPositions, sameLabelCoordinate, type FrameLabelPosition, type LabelOrigin } from './frameLabelLayout.ts';

export interface FrameLabel {
  id: string; r: ScreenRect; name: string; component: boolean; type: JavNode['type']; /** «1440 × 900» en px del diseño. */ size?: string;
  /** Frame raíz que se puede ver a pantalla completa o volver vivo. */ actions?: boolean;
  /** Frame web: elegido o vivo, su barra de navegador ocupa el sitio de la etiqueta y de sus acciones. */ web?: boolean;
}
interface LabelProps extends FrameLabelPosition { id: string; name: string; component: boolean; type: JavNode['type']; size?: string; web?: boolean; selected: boolean; interact: boolean; onHot: (id: string | null) => void }

const Label = memo(function FrameLabelView(l: LabelProps) {
  return <div
    data-jav-label={l.id}
    onPointerEnter={() => l.onHot(l.id)}
    onPointerLeave={() => l.onHot(null)}
    data-tip={l.name}
    className={`pointer-events-auto absolute flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] leading-[15px] font-medium transition-colors duration-150 motion-reduce:transition-none ${l.clamped ? 'rounded bg-canvas/85 px-1' : '-mt-0.5'} ${
      l.component ? 'text-component' : l.selected && !l.interact
        ? 'text-accent-soft'
        : l.clamped ? 'text-muted-hi hover:text-fg' : 'text-[var(--shell-muted,var(--color-muted-hi))] hover:text-[var(--shell-ink,var(--color-fg))]'
    }`}
    style={{ left: l.x, top: l.y, width: 'max-content', maxWidth: l.maxWidth }}
  >
    {/* Pen ha4WG · «Frame Label»: icono 12 (el de su tipo, como en Capas), nombre 12/500 y medidas en tenue; un componente lleva su rombo. */}
    {l.component ? <Diamond size={12} aria-hidden className="shrink-0" /> : l.web ? <Globe size={12} aria-hidden className="shrink-0" /> : <span aria-hidden className="shrink-0"><LayerTypeIcon node={{ id: l.id, type: l.type }} size={12} /></span>}
    <span className="min-w-0 truncate">{l.name}</span>
    {/* Las medidas solo si caben junto al nombre: en frames estrechos (móviles a poco zoom) se pisarían con la vecina. */}
    {l.size && l.maxWidth >= 140 && <span className="jav-frame-label-size">{l.size}</span>}
  </div>;
}, (a, b) => a.onHot === b.onHot && a.id === b.id && a.web === b.web && a.name === b.name && a.component === b.component && a.type === b.type && a.size === b.size && a.selected === b.selected &&
  a.interact === b.interact && a.clamped === b.clamped && sameLabelCoordinate(a.x, b.x) &&
  sameLabelCoordinate(a.y, b.y) && sameLabelCoordinate(a.maxWidth, b.maxWidth));

/**
 * Acciones de un frame raíz junto a su etiqueta: pantalla completa (⌘↵) e interactuar en el sitio (⇧I). Se ven con el
 * frame elegido o el puntero sobre la etiqueta (solo entonces se montan). No inician gestos del lienzo.
 */
const FrameActions = memo(function FrameActions({ id, name, x, y, live, onHot }: { id: string; name: string; x: number; y: number; live: boolean; onHot: (id: string | null) => void }) {
  const mac = isMac();
  return <div
    data-jav-ignore=""
    data-jav-frame-actions={id}
    onPointerEnter={() => onHot(id)}
    onPointerLeave={() => onHot(null)}
    onPointerDown={(e) => e.stopPropagation()}
    onDoubleClick={(e) => e.stopPropagation()}
    className="pointer-events-auto absolute flex animate-fade-in items-center gap-1 motion-reduce:animate-none"
    style={{ left: x, top: y }}
  >
    <button
      type="button"
      aria-label={`Pantalla completa: ${name}`}
      aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
      data-tip={`Pantalla completa · ${mac ? '⌘↵' : 'Ctrl+↵'}`}
      onClick={() => presentFrame(id)}
      className="grid size-5 place-items-center rounded text-muted-hi transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none"
    >
      <Maximize2 size={12} aria-hidden />
    </button>
    <button
      type="button"
      aria-label={`Interactuar con ${name}`}
      aria-pressed={live}
      aria-keyshortcuts="Shift+I"
      data-tip={live ? 'Volver a editar · Esc' : 'Interactuar · ⇧I'}
      onClick={() => (live ? stopLiveFrame() : startLiveFrame(id))}
      className={`grid size-5 place-items-center rounded transition-colors duration-150 motion-reduce:transition-none ${live ? 'bg-accent/15 text-accent-soft' : 'text-muted-hi hover:bg-panel-hi hover:text-fg'}`}
    >
      <MousePointerClick size={12} aria-hidden />
    </button>
  </div>;
});

export function FrameLabels({ labels, origin, viewportWidth, topInset, selection, interact, live = null }: {
  labels: FrameLabel[]; origin: LabelOrigin; viewportWidth: number; topInset: number; selection: string[]; interact: boolean; live?: string | null;
}) {
  const selected = useMemo(() => new Set(selection), [selection]);
  // Puntero sobre la etiqueta: sus acciones aparecen; al salir esperan un momento para poder llegar a ellas.
  const [hot, setHot] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onHot = useMemo(() => (id: string | null) => {
    clearTimeout(timer.current);
    if (id) setHot(id);
    else timer.current = setTimeout(() => setHot(null), 400);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const positions = frameLabelPositions(labels.map(l => l.r), origin, viewportWidth, topInset, i => selected.has(labels[i]!.id));
  const only = selection.length === 1 ? selection[0] : null;
  return <div data-jav-label-layer="" className="pointer-events-none absolute inset-0" style={{ transform: `translate(${origin.x}px, ${origin.y}px)` }}>
    {labels.map((l, i) => positions[i]!.maxWidth > 0 && !(l.web && (only === l.id || live === l.id)) && <Label key={l.id} id={l.id} name={l.name} component={l.component} type={l.type} size={l.size} web={l.web} selected={selected.has(l.id)} interact={interact} onHot={onHot}
      {...positions[i]!} />)}
    {!interact && labels.map(l => {
      if (!l.actions || l.web || (only !== l.id && hot !== l.id && live !== l.id)) return null;
      const p = frameActionsPosition(l.r, origin, viewportWidth, topInset);
      return <FrameActions key={`a:${l.id}`} id={l.id} name={l.name} x={p.x} y={p.y} live={live === l.id} onHot={onHot} />;
    })}
  </div>;
}
