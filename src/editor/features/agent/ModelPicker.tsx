import { Check, ChevronDown, ChevronRight, Search, Settings2, SlidersHorizontal } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AgentProvider } from '../../../core/agents/chat.ts';
import { CAPABILITIES, type AgentSettings, type ProviderCapabilities } from '../../../core/agents/settings.ts';
import { useEditor } from '../../state/store.ts';
import { Popover } from '../../ui/Popover.tsx';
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
  /** Apartados propios del compositor (permisos, revisión) entre el modelo y «Avanzado». */
  sections?: ReactNode;
}

const capsOf = (provider: AgentProvider, providers: ReturnType<typeof useEditor.getState>['providers'], capabilities: ReturnType<typeof useEditor.getState>['capabilities']) =>
  provider === 'api' ? apiCapabilities(providers.find(item => item.id === 'api')) : capabilities?.[provider] ?? CAPABILITIES[provider];

/**
 * Modelo y esfuerzo en un solo selector (como Cursor): la píldora dice «Opus 5.5 · Alto» y el popover lleva el
 * esfuerzo arriba, los modelos con búsqueda debajo y, en el compositor, los apartados de permisos y revisión.
 */
export function ModelPicker(props: Props) {
  const { provider, settings, compact = false, name = 'Modelo', className = '' } = props;
  const providers = useEditor(state => state.providers);
  const capabilities = useEditor(state => state.capabilities);
  const caps = capsOf(provider, providers, capabilities);
  const model = caps.models.find(item => item.id === settings.model)?.label ?? 'Modelo';
  const effort = settings.effort ? caps.efforts.find(item => item.id === settings.effort)?.label ?? settings.effort : null;
  const [apiOpen, setApiOpen] = useState(false);
  const [apiMounted, setApiMounted] = useState(false);
  const apiVisible = useRef(apiOpen);
  apiVisible.current = apiOpen;
  const wrap = useRef<HTMLDivElement>(null);
  // «Codex por defecto»: en estrecho basta «Codex»; el nombre entero sigue en la etiqueta y la ayuda.
  const [, short, rest] = /^(.+?)( por defecto)$/.exec(model) ?? [null, model, ''];
  const label = `${name}: ${model} · esfuerzo ${(effort ?? 'Auto').toLocaleLowerCase()}`;
  return <div ref={wrap} className={`jav-model-picker ${compact ? 'jav-model-picker-compact' : ''} ${className}`}>
    <Popover side="top" align="left" anchored role="dialog" label="Modelo y esfuerzo" className="jav-agent-menu jav-model-popover w-[300px] max-w-[calc(100vw-16px)]"
      trigger={open => <button type="button" aria-label={label} data-tip={`${providerName(provider)} · ${model}${effort ? ` · ${effort}` : ''}. Se aplica al próximo mensaje.`} data-jav-model-trigger data-state={open ? 'open' : 'closed'} className="jav-model-trigger">
        <span data-model className="min-w-0 truncate">{short}{rest && <span className="jav-model-default">{rest}</span>}</span>
        {effort && !compact && <span aria-hidden className="jav-model-effort">{effort}</span>}
        <ChevronDown size={12} aria-hidden className="shrink-0" />
      </button>}>
      {close => <ModelMenu {...props} caps={caps} onConfigure={() => { close(); setApiMounted(true); setApiOpen(true); }} close={close} />}
    </Popover>
    {apiMounted && <Suspense fallback={<span role="status" className="sr-only">Abriendo proveedores…</span>}><ApiProvidersDialog open={apiOpen} onExitComplete={() => { if (!apiVisible.current) setApiMounted(false); }} returnFocus={() => wrap.current?.querySelector<HTMLButtonElement>("[data-jav-model-trigger]")?.focus()} onClose={() => setApiOpen(false)} onSaved={id => { if (!props.lockedTo || props.lockedTo === 'api') props.onPickModel('api', id); }} /></Suspense>}
  </div>;
}

function ModelMenu({ caps, onConfigure, close, ...props }: Props & { caps: ProviderCapabilities; onConfigure: () => void; close: () => void }) {
  const providers = useEditor(state => state.providers);
  const capabilities = useEditor(state => state.capabilities);
  const [query, setQuery] = useState('');
  // Sin mover el puntero ni las flechas, la opción activa es la elegida (ya marcada): nada más se ilumina.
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
    close();
  };
  return <div className="jav-model-menu">
    {caps.efforts.length > 0 && <EffortControl caps={caps} value={props.settings.effort} onChange={effort => props.onChange({ ...props.settings, effort })} />}
    <div className="jav-am-search-wrap"><label className="jav-am-search"><Search size={13} aria-hidden /><input ref={search} autoFocus role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options[selected] ? `${id}-${selected}` : undefined} aria-label="Buscar modelos" data-jav-model-search value={query} placeholder="Buscar modelo" onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); choose(selected); return; }
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? Math.min(options.length - 1, selected + 1) : event.key === 'ArrowUp' ? Math.max(0, selected - 1) : -1;
      if (next >= 0) { event.preventDefault(); setActive(next); list.current?.querySelector(`[id=${JSON.stringify(`${id}-${next}`)}]`)?.scrollIntoView({ block: 'nearest' }); }
    }} /></label></div>
    <div ref={list} id={`${id}-list`} role="listbox" aria-label="Modelos disponibles" className="jav-am-list max-h-[220px] overflow-y-auto">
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
    {!props.compact && <>
      {props.sections}
      <div className="jav-am-divider" role="separator" />
      <details className="jav-model-advanced"><summary className="jav-am-item"><SlidersHorizontal size={14} aria-hidden className="jav-am-icon" /><span className="jav-am-text"><span>Avanzado</span></span><ChevronRight size={13} aria-hidden className="jav-am-chevron" /></summary>
        {caps.supportsBudget && <BudgetField value={props.settings.budgetUsd} onChange={budgetUsd => props.onChange({ ...props.settings, budgetUsd })} />}
        {props.onAgentNames && <AgentNamesField value={props.agentNames ?? ''} onChange={props.onAgentNames} />}
        <button type="button" className="jav-am-item" onClick={onConfigure}><Settings2 size={14} aria-hidden className="jav-am-icon" /><span className="jav-am-text"><span>Configurar proveedores por API…</span></span></button>
      </details>
    </>}
  </div>;
}

/** Esfuerzo como segmentado (Auto · Bajo · … · Máximo): no cierra el popover, el modelo se elige después. */
function EffortControl({ caps, value, onChange }: { caps: ProviderCapabilities; value: string | null; onChange: (value: string | null) => void }) {
  const options = [{ id: null, label: 'Auto' }, ...caps.efforts];
  return <div role="group" aria-label="Esfuerzo" className="jav-effort-control">
    <p className="jav-am-group">Esfuerzo de razonamiento</p>
    <div role="menu" aria-label="Niveles de esfuerzo" className="jav-effort-levels" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault(); event.stopPropagation(); buttons[next]?.focus();
    }}>{options.map(option => <button type="button" role="menuitemradio" aria-checked={value === option.id} key={option.id ?? 'auto'} data-tip={option.id === null ? 'El agente decide cuánto pensar' : undefined} onClick={() => onChange(option.id)} className="jav-effort-level">{option.label}</button>)}</div>
  </div>;
}
