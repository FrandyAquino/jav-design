import { Check, ChevronDown, Component, RotateCcw } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useEditor } from "../../state/store.ts";
import { INSTANCE_BATCH, resetInstanceProps, setInstanceProp, setInstanceVariant } from "../../state/instanceActions.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Section, Segmented, SelectInput, Switch, TextInput } from "../../ui/fields.tsx";
import { instanceSectionModel, propValueFor, type AxisRow, type PropRow } from "./instanceSectionModel.ts";
import type { ComponentChoice } from "./slotSectionModel.ts";

const BTN_FOCUS = "outline-none focus-visible:outline-2 focus-visible:outline-accent";
const DISABLED = "cursor-not-allowed opacity-40";

/**
 * «Variante» y «Propiedades» de una instancia (spec 031 · D12.1). Decide sola si se pinta
 * (`instanceSectionModel`): instancia de una variante de un conjunto o de un componente con propiedades.
 * Cada cambio es un lote `setInstance`.
 */
export function InstanceSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const model = useMemo(() => (doc ? instanceSectionModel(doc, id) : null), [doc, id]);
  if (!model) return null;
  const { instId, variant, props } = model;
  return (
    <>
      {variant && (
        <Section title="Variante">
          {variant.rows.map((row) => (
            <AxisRowView key={row.axisId} instId={instId} row={row} />
          ))}
        </Section>
      )}
      {props && (
        <Section
          title="Propiedades"
          action={
            <button
              type="button"
              aria-label={INSTANCE_BATCH.reset}
              aria-disabled={props.resetBlocker ? true : undefined}
              aria-description={props.resetBlocker ?? undefined}
              data-tip={props.resetBlocker ?? INSTANCE_BATCH.reset}
              onClick={() => !props.resetBlocker && resetInstanceProps(instId)}
              className={`-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${props.resetBlocker ? DISABLED : "hover:bg-panel-hi hover:text-fg"}`}
            >
              <RotateCcw size={12} aria-hidden />
            </button>
          }
        >
          {props.rows.map((row) => (
            <PropRowView key={row.propId} instId={instId} row={row} />
          ))}
        </Section>
      )}
    </>
  );
}

/**
 * Fila con etiqueta de 84 px (hasta dos líneas con `line-clamp-2`, nombre completo en `data-tip`) para que
 * los controles queden alineados y «Icono intercambiable» se lea entero a 320 px de panel. `asLabel`: un `<label>` (enfoca el campo al pulsar el nombre); con botones dentro sería un
 * `<div>`, porque pulsar el nombre activaría el primer botón (elegiría el primer valor).
 */
function Row({ label, asLabel = false, children }: { label: string; asLabel?: boolean; children: ReactNode }) {
  const inner = (
    <>
      <span className="line-clamp-2 w-[84px] shrink-0 text-[11px] leading-tight break-words text-muted" data-tip={label}>
        {label}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </>
  );
  const cls = "flex min-w-0 items-center gap-2";
  return asLabel ? <label className={cls}>{inner}</label> : <div className={cls}>{inner}</div>;
}

function AxisRowView({ instId, row }: { instId: string; row: AxisRow }) {
  const pick = (v: string) => v !== row.value && setInstanceVariant(instId, row.axisId, v);
  return (
    <Row label={row.name}>
      {row.control === "segmented" ? (
        <Segmented label={row.name} value={row.value} options={row.options.map((o) => ({ value: o.value, label: o.label, title: o.label }))} onChange={pick} />
      ) : (
        <SelectInput
          label={row.name}
          value={row.value}
          placeholder="Sin valor"
          options={row.options}
          blocker={(v) => row.options.find((o) => o.value === v)?.blocker}
          onChange={pick}
        />
      )}
    </Row>
  );
}

function PropRowView({ instId, row }: { instId: string; row: PropRow }) {
  if (row.kind === "boolean") {
    return <Switch label={row.name} checked={row.value} onChange={(v) => setInstanceProp(instId, row.propId, propValueFor(row, v))} />;
  }
  if (row.kind === "text") {
    return (
      <Row label={row.name} asLabel>
        <TextInput value={row.value} placeholder={row.placeholder} onCommit={(v) => setInstanceProp(instId, row.propId, propValueFor(row, v))} />
      </Row>
    );
  }
  return (
    <Row label={row.name}>
      <SwapPicker instId={instId} row={row} />
    </Row>
  );
}

function SwapPicker({ instId, row }: { instId: string; row: Extract<PropRow, { kind: "swap" }> }) {
  const name = `${row.name}: ${row.current}`;
  const triggerClass = `flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md border border-transparent bg-field px-2 text-left text-[12px] transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${row.isDefault || row.missing ? "text-muted" : "text-fg"}`;
  const content = (
    <>
      <Component size={12} aria-hidden className="shrink-0 text-component" />
      <span className="min-w-0 flex-1 truncate">{row.current}</span>
      <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
    </>
  );
  if (row.blocker) {
    return (
      <button type="button" aria-label={name} aria-haspopup="menu" aria-disabled aria-description={row.blocker} data-tip={row.blocker} className={`${triggerClass} ${DISABLED}`}>
        {content}
      </button>
    );
  }
  return (
    // A la derecha (D12.1 dice izquierda): con 240 px desde el disparador, a 320 px de panel se saldría por la derecha.
    <Popover
      align="right"
      label={row.name}
      className="w-[240px]"
      trigger={() => (
        <button type="button" aria-label={name} data-tip={row.current} className={`${triggerClass} hover:border-line aria-expanded:border-accent`}>
          {content}
        </button>
      )}
    >
      {(close) => {
        const pick = (compId: string) => {
          close();
          if (compId !== row.value) setInstanceProp(instId, row.propId, propValueFor(row, compId));
        };
        return (
          <div className="max-h-[280px] overflow-y-auto">
            {row.preferred.length > 0 && <ChoiceGroup label="Preferidos" choices={row.preferred} current={row.value} onPick={pick} />}
            {row.others.length > 0 && <ChoiceGroup label="Todos los componentes" choices={row.others} current={row.value} onPick={pick} />}
          </div>
        );
      }}
    </Popover>
  );
}

function ChoiceGroup({ label, choices, current, onPick }: { label: string; choices: ComponentChoice[]; current: string; onPick: (id: string) => void }) {
  return (
    <div role="group" aria-label={label}>
      <div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted">{label}</div>
      {choices.map((c) => {
        const on = c.id === current;
        return (
          <button
            key={c.id}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            data-tip={c.page ? `${c.name} · ${c.page}` : c.name}
            onClick={() => onPick(c.id)}
            className={`flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field focus-visible:bg-field focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${on ? "bg-panel-hi" : ""}`}
          >
            <Component size={12} aria-hidden className="shrink-0 text-component" />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.page && <span className={`max-w-[72px] shrink-0 truncate text-[11px] ${on ? "text-muted-hi" : "text-muted"}`}>{c.page}</span>}
            {on && <Check size={12} aria-hidden className="shrink-0 text-accent-soft" />}
          </button>
        );
      })}
    </div>
  );
}
