import { memo, useMemo } from 'react';
import { Diamond, Hash } from 'lucide-react';
import type { ScreenRect } from '../../lib/dom.ts';
import { frameLabelPosition, sameLabelCoordinate, type FrameLabelPosition, type LabelOrigin } from './frameLabelLayout.ts';

export interface FrameLabel { id: string; r: ScreenRect; name: string; component: boolean; /** «1440 × 900» en px del diseño. */ size?: string }
interface LabelProps extends FrameLabelPosition { id: string; name: string; component: boolean; size?: string; selected: boolean; interact: boolean }

const Label = memo(function FrameLabelView(l: LabelProps) {
  return <div
    data-jav-label={l.id}
    data-tip={l.name}
    className={`pointer-events-auto absolute flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] leading-[15px] font-medium transition-colors duration-150 motion-reduce:transition-none ${l.clamped ? 'rounded bg-canvas/85 px-1' : '-mt-0.5'} ${
      l.component ? 'text-component' : l.selected && !l.interact
        ? 'text-accent-soft'
        : l.clamped ? 'text-muted-hi hover:text-fg' : 'text-[var(--shell-muted,var(--color-muted-hi))] hover:text-[var(--shell-ink,var(--color-fg))]'
    }`}
    style={{ left: l.x, top: l.y, width: 'max-content', maxWidth: l.maxWidth }}
  >
    {/* Pen ha4WG · «Frame Label»: icono 12, nombre 12/500 y medidas en tenue; un componente lleva su rombo. */}
    {l.component ? <Diamond size={12} aria-hidden className="shrink-0" /> : <Hash size={12} aria-hidden className="shrink-0" />}
    <span className="min-w-0 truncate">{l.name}</span>
    {/* Las medidas solo si caben junto al nombre: en frames estrechos (móviles a poco zoom) se pisarían con la vecina. */}
    {l.size && l.maxWidth >= 140 && <span className="jav-frame-label-size">{l.size}</span>}
  </div>;
}, (a, b) => a.id === b.id && a.name === b.name && a.component === b.component && a.size === b.size && a.selected === b.selected &&
  a.interact === b.interact && a.clamped === b.clamped && sameLabelCoordinate(a.x, b.x) &&
  sameLabelCoordinate(a.y, b.y) && sameLabelCoordinate(a.maxWidth, b.maxWidth));

export function FrameLabels({ labels, origin, viewportWidth, topInset, selection, interact }: {
  labels: FrameLabel[]; origin: LabelOrigin; viewportWidth: number; topInset: number; selection: string[]; interact: boolean;
}) {
  const selected = useMemo(() => new Set(selection), [selection]);
  return <div data-jav-label-layer="" className="pointer-events-none absolute inset-0" style={{ transform: `translate(${origin.x}px, ${origin.y}px)` }}>
    {labels.map(l => <Label key={l.id} id={l.id} name={l.name} component={l.component} size={l.size} selected={selected.has(l.id)} interact={interact}
      {...frameLabelPosition(l.r, origin, viewportWidth, topInset)} />)}
  </div>;
}
