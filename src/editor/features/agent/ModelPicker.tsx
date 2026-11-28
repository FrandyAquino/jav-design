import { Brain, Check, ChevronDown, Search, Settings2 } from 'lucide-react';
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
    <Popover side="top" align="left" anchored role="dialog" label="Modelo y esfuerzo" className="jav-model-popover w-[304px] max-w-[calc(100vw-16px)]" trigger={open => <button type="button" aria-label={`${name}: ${model} · esfuerzo ${effort.toLocaleLowerCase()}`} data-tip={`${providerName(provider)} · ${model}. Se aplica al próximo mensaje.`} data-jav-model-trigger className={`${arcComposer.modelChip} jav-model-trigger ${open ? 'bg-field' : ''}`}><span data-model className="min-w-0 flex-1 truncate">{model}</span><ChevronDown size={12} aria-hidden /></button>}>
      {close => <ModelMenu {...props} caps={caps} onConfigure={() => { close(); setApiMounted(true); setApiOpen(true); }} close={close} />}
    </Popover>
    {!compact && caps.efforts.length > 0 && <Popover side="top" align="left" anchored label="Esfuerzo del próximo mensaje" className="jav-effort-popover w-[272px] max-w-[calc(100vw-16px)]" trigger={open => <button type="button" aria-label={`Esfuerzo: ${effort}`} data-tip="Esfuerzo de razonamiento para el próximo mensaje" className={`${arcComposer.modelChip} jav-effort-trigger ${open ? 'bg-field' : ''}`}><Brain size={13} aria-hidden /><span>{effort}</span><ChevronDown size={11} aria-hidden /></button>}>
      {close => <EffortControl caps={caps} value={settings.effort} onChange={value => { props.onChange({ ...settings, effort: value }); close(); }} />}
    </Popover>}
    {apiMounted && <Suspense fallback={<span role="status" className="sr-only">Abriendo proveedores…</span>}><ApiProvidersDialog open={apiOpen} onExitComplete={() => { if (!apiVisible.current) setApiMounted(false); }} returnFocus={() => wrap.current?.querySelector<HTMLButtonElement>("[data-jav-model-trigger]")?.focus()} onClose={() => setApiOpen(false)} onSaved={id => { if (!props.lockedTo || props.lockedTo === 'api') props.onPickModel('api', id); }} /></Suspense>}
  </div>;
}

function ModelMenu({ caps, onConfigure, close, ...props }: Props & { caps: ProviderCapabilities; onConfigure: () => void; close: () => void }) {
  const providers = useEditor(state => state.providers);
  const capabilities = useEditor(state => state.capabilities);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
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
  const selected = Math.min(active, Math.max(0, options.length - 1));
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.reason) { search.current?.focus(); return; }
    props.onPickModel(option.provider, option.id);
    // En el lanzador compacto el esfuerzo vive en este menú; el compositor lo ofrece al lado.
    if (props.compact) search.current?.focus();
    else close();
  };
  return <div className="jav-model-menu">
    <div className="jav-chat-menu-heading"><span>Modelo</span><p>Para tu próximo mensaje</p></div>
    <label className="jav-model-search"><Search size={14} aria-hidden /><input ref={search} autoFocus role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options[selected] ? `${id}-${selected}` : undefined} aria-label="Buscar modelos" data-jav-model-search value={query} placeholder="Buscar modelo o proveedor" onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); choose(selected); return; }
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? Math.min(options.length - 1, selected + 1) : event.key === 'ArrowUp' ? Math.max(0, selected - 1) : -1;
      if (next >= 0) { event.preventDefault(); setActive(next); list.current?.querySelector(`[id=${JSON.stringify(`${id}-${next}`)}]`)?.scrollIntoView({ block: 'nearest' }); }
    }} /></label>
    <div ref={list} id={`${id}-list`} role="listbox" aria-label="Modelos disponibles" className="max-h-[260px] overflow-y-auto">
      {options.map((option, index) => <div key={`${option.provider}-${option.id}`}>
        {(index === 0 || options[index - 1]?.provider !== option.provider) && <p className="jav-model-provider-heading">{option.providerLabel}</p>}
        <button type="button" role="option" id={`${id}-${index}`} aria-selected={props.provider === option.provider && props.settings.model === option.id} aria-disabled={!!option.reason} data-tip={option.reason || option.hint} tabIndex={-1} onPointerMove={() => setActive(index)} onClick={() => choose(index)} className={`jav-model-option ${selected === index ? 'bg-field' : ''}`}>
          <span className="min-w-0 flex-1"><span className="block text-[12px] font-medium">{option.label}</span><span className="block text-[11px] text-muted">{option.reason || option.hint}</span></span>
          {props.provider === option.provider && props.settings.model === option.id && <Check size={14} aria-hidden />}
        </button>
      </div>)}
    </div>
    {!options.length && <p role="status" className="px-2.5 py-4 text-[12px] text-muted">No hay modelos que coincidan.</p>}
    {props.compact && caps.efforts.length > 0 && <div className="mt-2 border-t border-line pt-2"><EffortControl caps={caps} value={props.settings.effort} onChange={effort => { props.onChange({ ...props.settings, effort }); close(); }} /></div>}
    {!props.compact && <details className="jav-model-advanced"><summary>Ajustes avanzados</summary>
      {caps.supportsBudget && <BudgetField value={props.settings.budgetUsd} onChange={budgetUsd => props.onChange({ ...props.settings, budgetUsd })} />}
      {props.onAgentNames && <AgentNamesField value={props.agentNames ?? ''} onChange={props.onAgentNames} />}
      <button type="button" className="jav-model-option text-[12px]" onClick={onConfigure}><Settings2 size={14} aria-hidden />Configurar proveedores por API…</button>
    </details>}
  </div>;
}

function EffortControl({ caps, value, onChange }: { caps: ProviderCapabilities; value: string | null; onChange: (value: string | null) => void }) {
  const options = [{ id: null, label: 'Auto' }, ...caps.efforts];
  return <div role="group" aria-label="Esfuerzo" className="jav-effort-control">
    <div className="jav-chat-menu-heading"><span>Esfuerzo de razonamiento</span><p>Para tu próximo mensaje</p></div>
    <div role="menu" aria-label="Niveles de esfuerzo" className="jav-effort-levels" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault(); event.stopPropagation(); buttons[next]?.focus();
    }}>{options.map(option => <button type="button" role="menuitemradio" aria-checked={value === option.id} key={option.id ?? 'auto'} onClick={() => onChange(option.id)} className="jav-effort-level">{option.label}</button>)}</div>
    <p className="jav-chat-menu-footnote">Más esfuerzo puede aumentar el tiempo de respuesta.</p>
  </div>;
}
