import { Brain, Check, ChevronDown, ChevronRight, Globe, Info, Search, Settings2, SlidersHorizontal, WandSparkles, Zap } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useRef, useState } from 'react';
import type { AgentProvider } from '../../../core/agents/chat.ts';
import { CAPABILITIES, type AgentSettings, type ProviderCapabilities } from '../../../core/agents/settings.ts';
import { useEditor } from '../../state/store.ts';
import { Popover } from '../../ui/Popover.tsx';
import arcComposer from '../../ui/arc/blocks/ai-composer/ai-composer.module.css';
import { apiCapabilities, providerName } from './apiProvidersModel.ts';
import { AgentNamesField, BudgetField } from './ModelAdvanced.tsx';

const ApiProvidersDialog = lazy(() => import('./ApiProvidersDialog.tsx').then(module => ({ default: module.ApiProvidersDialog })));

interface Props {
  provider: AgentProvider;
  settings: AgentSettings;
  lockedTo?: AgentProvider | null;
  onPickModel: (provider: AgentProvider, model: string) => void;
  onChange: (next: AgentSettings) => void;
  agentNames?: string;
  onAgentNames?: (raw: string) => void;
  compact?: boolean;
  name?: string;
  className?: string;
}

/** Composición Arc con estado Jav: selección para el próximo envío, sin simulaciones de respuesta. */
export function ModelPicker(props: Props) {
  const { provider, settings, compact = false, name = 'Modelo', className = '' } = props;
  const providers = useEditor(state => state.providers);
  const capabilities = useEditor(state => state.capabilities);
  const caps = provider === 'api' ? apiCapabilities(providers.find(item => item.id === 'api')) : capabilities?.[provider] ?? CAPABILITIES[provider];
  const model = caps.models.find(item => item.id === settings.model)?.label ?? 'Modelo';
  const effort = settings.effort ? caps.efforts.find(item => item.id === settings.effort)?.label ?? settings.effort : 'Auto';
  const [apiOpen, setApiOpen] = useState(false);
  const [apiMounted, setApiMounted] = useState(false);
  const apiVisible = useRef(apiOpen);
  apiVisible.current = apiOpen;
  const wrap = useRef<HTMLDivElement>(null);
  return <div ref={wrap} className={`jav-model-picker ${compact ? 'jav-model-picker-compact' : ''} ${className}`}>
    <Popover side="top" align="left" anchored role="dialog" label="Modelo y esfuerzo" className="jav-agent-menu jav-model-popover w-[306px] max-w-[calc(100vw-16px)]" trigger={open => <button type="button" aria-label={`${name}: ${model} · esfuerzo ${effort.toLocaleLowerCase()}`} data-tip={`${providerName(provider)} · ${model}. Se aplica al próximo mensaje.`} data-jav-model-trigger className={`${arcComposer.modelChip} jav-model-trigger ${open ? 'bg-field' : ''}`}><span data-model className="min-w-0 truncate">{model}</span><ChevronDown size={12} aria-hidden /></button>}>
      {close => <ModelMenu {...props} caps={caps} onConfigure={() => { close(); setApiMounted(true); setApiOpen(true); }} close={close} />}
    </Popover>
    {!compact && caps.efforts.length > 0 && <Popover side="top" align="left" anchored label="Esfuerzo del próximo mensaje" className="jav-agent-menu jav-effort-popover w-[292px] max-w-[calc(100vw-16px)]" trigger={open => <button type="button" aria-label={`Esfuerzo: ${effort}`} data-tip="Esfuerzo de razonamiento para el próximo mensaje" className={`${arcComposer.modelChip} jav-effort-trigger ${open ? 'bg-field' : ''}`}><Globe size={12} aria-hidden /><span>{effort}</span><ChevronDown size={12} aria-hidden /></button>}>
      {close => <EffortControl caps={caps} value={settings.effort} onChange={value => { props.onChange({ ...settings, effort: value }); close(); }} />}
    </Popover>}
    {apiMounted && <Suspense fallback={<span role="status" className="sr-only">Abriendo proveedores…</span>}><ApiProvidersDialog open={apiOpen} onExitComplete={() => { if (!apiVisible.current) setApiMounted(false); }} returnFocus={() => wrap.current?.querySelector<HTMLButtonElement>("[data-jav-model-trigger]")?.focus()} onClose={() => setApiOpen(false)} onSaved={id => { if (!props.lockedTo || props.lockedTo === 'api') props.onPickModel('api', id); }} /></Suspense>}
  </div>;
}

function ModelMenu({ caps, onConfigure, close, ...props }: Props & { caps: ProviderCapabilities; onConfigure: () => void; close: () => void }) {
  const providers = useEditor(state => state.providers);
  const capabilities = useEditor(state => state.capabilities);
  const [query, setQuery] = useState('');
  // Sin mover el puntero ni las flechas, la opción activa es la elegida (ya en relieve): nada más se ilumina.
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const options = useMemo(() => providers.filter(provider => !props.compact || provider.id !== 'api').flatMap(provider => {
    const locked = !!props.lockedTo && props.lockedTo !== provider.id;
    const models = provider.id === 'api' ? provider.models : (capabilities?.[provider.id] ?? CAPABILITIES[provider.id]).models;
    return models.filter(model => `${provider.label} ${model.label} ${model.hint}`.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())).map(model => ({
      ...model, provider: provider.id, providerLabel: provider.label,
      reason: locked ? 'Abre otra conversación para cambiar de proveedor' : !provider.available && provider.id !== 'api' ? `${providerName(provider.id)} no está instalado` : 'needsKey' in model && model.needsKey ? 'Añade la clave en Proveedores por API' : null,
    }));
  }), [providers, capabilities, props.compact, props.lockedTo, query]);
  const current = options.findIndex(option => props.provider === option.provider && props.settings.model === option.id);
  const selected = Math.min(active ?? Math.max(0, current), Math.max(0, options.length - 1));
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.reason) { search.current?.focus(); return; }
    props.onPickModel(option.provider, option.id);
    // En el lanzador compacto el esfuerzo vive en este menú; el compositor lo ofrece al lado.
    if (props.compact) search.current?.focus();
    else close();
  };
  return <div className="jav-model-menu">
    <div className="jav-am-head"><span>Modelo</span><p>Para tu próximo mensaje</p></div>
    <div className="jav-am-search-wrap"><label className="jav-am-search"><Search size={13} aria-hidden /><input ref={search} autoFocus role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options[selected] ? `${id}-${selected}` : undefined} aria-label="Buscar modelos" data-jav-model-search value={query} placeholder="Buscar modelo o proveedor" onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); choose(selected); return; }
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? Math.min(options.length - 1, selected + 1) : event.key === 'ArrowUp' ? Math.max(0, selected - 1) : -1;
      if (next >= 0) { event.preventDefault(); setActive(next); list.current?.querySelector(`[id=${JSON.stringify(`${id}-${next}`)}]`)?.scrollIntoView({ block: 'nearest' }); }
    }} /></label></div>
    <div ref={list} id={`${id}-list`} role="listbox" aria-label="Modelos disponibles" className="jav-am-list max-h-[260px] overflow-y-auto">
      {options.map((option, index) => {
        const current = props.provider === option.provider && props.settings.model === option.id;
        return <div key={`${option.provider}-${option.id}`} className="contents">
          {(index === 0 || options[index - 1]?.provider !== option.provider) && <p className="jav-am-group">{option.providerLabel}</p>}
          <button type="button" role="option" id={`${id}-${index}`} aria-selected={current} aria-disabled={!!option.reason} data-tip={option.reason || option.hint} data-active={selected === index || undefined} data-current={current || undefined} tabIndex={-1} onPointerMove={() => setActive(index)} onClick={() => choose(index)} className="jav-am-item jav-model-option">
            <span className="jav-am-text"><span>{option.label}</span><span>{option.reason || option.hint}</span></span>
            <span className="jav-am-check">{current && <Check size={14} aria-hidden />}</span>
          </button>
        </div>;
      })}
    </div>
    {!options.length && <p role="status" className="jav-am-empty">No hay modelos que coincidan.</p>}
    {props.compact && caps.efforts.length > 0 && <div className="mt-2 border-t border-line pt-2"><EffortControl caps={caps} value={props.settings.effort} onChange={effort => { props.onChange({ ...props.settings, effort }); close(); }} /></div>}
    {!props.compact && <>
      <div className="jav-am-divider" role="separator" />
      <details className="jav-model-advanced"><summary className="jav-am-item"><SlidersHorizontal size={14} aria-hidden className="jav-am-icon" /><span className="jav-am-text"><span>Ajustes avanzados</span></span><ChevronRight size={13} aria-hidden className="jav-am-chevron" /></summary>
        {caps.supportsBudget && <BudgetField value={props.settings.budgetUsd} onChange={budgetUsd => props.onChange({ ...props.settings, budgetUsd })} />}
        {props.onAgentNames && <AgentNamesField value={props.agentNames ?? ''} onChange={props.onAgentNames} />}
        <button type="button" className="jav-am-item" onClick={onConfigure}><Settings2 size={14} aria-hidden className="jav-am-icon" /><span className="jav-am-text"><span>Configurar proveedores por API…</span></span></button>
      </details>
    </>}
  </div>;
}

/** Alto de cada barra del esfuerzo (Pen · «Effort Bars»): de 14 a 64 px en escalones iguales, sea cual sea el número de niveles. */
const barHeight = (index: number, count: number) => Math.round(count <= 1 ? 64 : 14 + (50 * index) / (count - 1));

function EffortControl({ caps, value, onChange }: { caps: ProviderCapabilities; value: string | null; onChange: (value: string | null) => void }) {
  const options = [{ id: null, label: 'Auto' }, ...caps.efforts];
  const at = options.findIndex(option => option.id === value);
  const current = options[at] ?? options[0]!;
  return <div role="group" aria-label="Esfuerzo" className="jav-effort-control">
    <div className="jav-effort-head">
      <div className="jav-am-head"><span>Esfuerzo de razonamiento</span><p>Para tu próximo mensaje</p></div>
      <span className="jav-effort-value">{current.id === null && <WandSparkles size={11} aria-hidden />}{current.label}</span>
    </div>
    {/* Pen · «Effort Track»: cada nivel es una barra más alta; hasta el elegido se rellena. Auto no fija nivel. */}
    <div role="menu" aria-label="Niveles de esfuerzo" className="jav-effort-levels" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault(); event.stopPropagation(); buttons[next]?.focus();
    }}>{options.map((option, index) => <button type="button" role="menuitemradio" aria-checked={value === option.id} key={option.id ?? 'auto'} data-filled={index > 0 && at > 0 && index <= at || undefined} onClick={() => onChange(option.id)} className="jav-effort-level">
      {index === 0
        ? <span aria-hidden className="jav-effort-bar jav-effort-auto"><WandSparkles size={16} /></span>
        : <span aria-hidden className="jav-effort-bar" style={{ height: barHeight(index - 1, options.length - 1) }} />}
      {option.label}
    </button>)}</div>
    <div aria-hidden className="jav-effort-axis"><Zap size={12} /><span>Más rápido</span><span>Más profundo</span><Brain size={12} /></div>
    <p className="jav-effort-note"><Info size={13} aria-hidden />Auto deja el nivel al agente. Más esfuerzo puede aumentar el tiempo de respuesta.</p>
  </div>;
}
