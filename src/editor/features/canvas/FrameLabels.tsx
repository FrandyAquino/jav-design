import { memo, useMemo } from 'react';
import { Diamond } from 'lucide-react';
import type { ScreenRect } from '../../lib/dom.ts';
import { frameLabelPosition, sameLabelCoordinate, type FrameLabelPosition, type LabelOrigin } from './frameLabelLayout.ts';

export interface FrameLabel { id: string; r: ScreenRect; name: string; component: boolean }
interface LabelProps extends FrameLabelPosition { id: string; name: string; component: boolean; selected: boolean; interact: boolean }

const Label = memo(function FrameLabelView(l: LabelProps) {
  return <div
    data-jav-label={l.id}
    data-tip={l.name}
    className={`pointer-events-auto absolute flex min-w-0 items-center gap-1 text-[11px] leading-4 font-medium transition-colors duration-150 motion-reduce:transition-none ${l.clamped ? 'rounded bg-canvas/85 px-1' : 'pb-1'} ${
      l.component ? 'text-component' : l.selected && !l.interact
        ? 'text-accent-soft'
        : l.clamped ? 'text-muted-hi hover:text-fg' : 'text-[var(--stage-label,var(--color-muted-hi))] hover:text-[var(--stage-label-hover,var(--color-fg))]'
    }`}
    style={{ left: l.x, top: l.y, width: 'max-content', maxWidth: l.maxWidth }}
  >
    {l.component && <Diamond size={11} aria-hidden className="shrink-0" />}
    <span className="min-w-0 truncate">{l.name}</span>
  </div>;
}, (a, b) => a.id === b.id && a.name === b.name && a.component === b.component && a.selected === b.selected &&
  a.interact === b.interact && a.clamped === b.clamped && sameLabelCoordinate(a.x, b.x) &&
  sameLabelCoordinate(a.y, b.y) && sameLabelCoordinate(a.maxWidth, b.maxWidth));

export function FrameLabels({ labels, origin, viewportWidth, topInset, selection, interact }: {
  labels: FrameLabel[]; origin: LabelOrigin; viewportWidth: number; topInset: number; selection: string[]; interact: boolean;
}) {
  const selected = useMemo(() => new Set(selection), [selection]);
  return <div data-jav-label-layer="" className="pointer-events-none absolute inset-0" style={{ transform: `translate(${origin.x}px, ${origin.y}px)` }}>
    {labels.map(l => <Label key={l.id} id={l.id} name={l.name} component={l.component} selected={selected.has(l.id)} interact={interact}
      {...frameLabelPosition(l.r, origin, viewportWidth, topInset)} />)}
  </div>;
}
