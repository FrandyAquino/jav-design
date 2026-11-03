import { ArrowLeftRight, Component, Plus, ToggleLeft, Type, X, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { ComponentPropType } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";
import { addProp, editProp, removeProp } from "../../state/variantActions.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Section, TextInput } from "../../ui/fields.tsx";
import { ADD_PROP_ITEMS, componentPropsModel, withPreferred, withoutPreferred, type PropRow, type SwapChoice, type SwapInfo } from "./componentPropsModel.ts";
import { BTN_FOCUS, IconAction, TextAction } from "./VariantsSection.tsx";

const TYPE_ICON: Record<ComponentPropType, LucideIcon> = { boolean: ToggleLeft, text: Type, swap: ArrowLeftRight };
const TYPE_NAME: Record<ComponentPropType, string> = { boolean: "Booleana", text: "Texto", swap: "Intercambio de instancia" };
const MENU_ITEM =
  "flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] outline-none transition-colors duration-150 focus-visible:outline-none motion-reduce:transition-none";

/**
 * Sección «Propiedades» de un componente suelto o de un conjunto (spec 031 · D12.3). En una variante no sale:
 * la sección «Variante» explica que se definen en el conjunto.
 */
export function ComponentPropsSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const model = useMemo(() => (doc ? componentPropsModel(doc, id) : null), [doc, id]);
  if (!model) return null;
  const owner = model.ownerId;

  const action = model.addBlocker ? (
    <IconAction label="Añadir propiedad" blocker={model.addBlocker} onClick={() => undefined}>
      <Plus size={12} aria-hidden />
    </IconAction>
  ) : (
    <Popover
      align="right"
      className="w-[220px]"
      label="Añadir propiedad"
      trigger={() => (
        <button
          type="button"
          aria-label="Añadir propiedad"
          data-tip="Añadir propiedad"
          className={`-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg aria-expanded:bg-panel-hi aria-expanded:text-fg motion-reduce:transition-none ${BTN_FOCUS}`}
        >
          <Plus size={12} aria-hidden />
        </button>
      )}
    >
      {(close) =>
        ADD_PROP_ITEMS.map((item) => {
          const reason = model.addBlockers[item.type];
          const Icon = TYPE_ICON[item.type];
          return (
            <button
              key={item.type}
              type="button"
              role="menuitem"
              aria-disabled={reason ? true : undefined}
              data-tip={reason ?? undefined}
              onClick={() => {
                if (reason) return;
                close();
                addProp(owner, item.type);
              }}
              className={`${MENU_ITEM} ${reason ? "cursor-not-allowed text-muted opacity-50" : "text-fg hover:bg-field focus-visible:bg-field"}`}
            >
              <Icon size={12} aria-hidden className="shrink-0 text-component" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </button>
          );
        })
      }
    </Popover>
  );

  return (
    <Section title={model.title} action={action}>
      {model.emptyNote && <p className="text-[11px] leading-snug text-muted">{model.emptyNote}</p>}
      {model.rows.map((row) => (
        <PropRowView key={row.id} ownerId={owner} row={row} />
      ))}
    </Section>
  );
}

function PropRowView({ ownerId, row }: { ownerId: string; row: PropRow }) {
  const Icon = TYPE_ICON[row.type];
  const def = row.def;
  let value: ReactNode;
  if (def.type === "boolean") {
    value = <DefaultSwitch name={row.name} checked={def.default} onChange={(v) => editProp(ownerId, row.id, { default: v })} />;
  } else if (def.type === "text") {
    value = (
      <div className="w-[96px] shrink-0" data-tip={def.default || undefined}>
        <TextInput
          key={def.default}
          value={def.default}
          aria-label={`Valor por defecto de «${row.name}»`}
          onCommit={(v) => editProp(ownerId, row.id, { default: v })}
        />
      </div>
    );
  } else {
    value = row.swap && <SwapTrigger name={row.name} swap={row.swap} onPick={(compId) => editProp(ownerId, row.id, { default: compId })} />;
  }
  return (
    <div role="group" aria-label={row.name} className="flex min-w-0 flex-col gap-0.5">
      <div className="flex h-8 min-w-0 items-center gap-1.5">
        <span role="img" aria-label={TYPE_NAME[row.type]} className="grid size-4 shrink-0 place-items-center" data-tip={TYPE_NAME[row.type]}>
          <Icon size={12} aria-hidden className="text-component" />
        </span>
        {/* `data-tip` con el nombre completo: a 320 px el campo lo corta y un input no muestra puntos suspensivos. */}
        <div className="min-w-0 flex-1" data-tip={row.name}>
          <TextInput
            key={row.name}
            value={row.name}
            aria-label={`Nombre de la propiedad «${row.name}»`}
            onCommit={(v) => editProp(ownerId, row.id, { name: v })}
          />
        </div>
        {value}
        <IconAction label={`Quitar «${row.name}»`} onClick={() => removeProp(ownerId, row.id)}>
          <X size={12} aria-hidden />
        </IconAction>
      </div>
      <p className="pl-[22px] text-[11px] leading-snug text-muted">{row.bound}</p>
      {row.swap && <PreferredList ownerId={ownerId} propId={row.id} swap={row.swap} />}
    </div>
  );
}

/** Interruptor compacto sin etiqueta visible (el valor por defecto de una booleana). */
function DefaultSwitch({ name, checked, onChange }: { name: string; checked: boolean; onChange: (v: boolean) => void }) {
  const label = `Valor por defecto de «${name}»`;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-tip={label}
      onClick={() => onChange(!checked)}
      className={`group grid h-7 shrink-0 place-items-center rounded-md px-1 ${BTN_FOCUS}`}
    >
      <span
        aria-hidden
        className={`relative h-4 w-7 rounded-full transition-colors duration-150 motion-reduce:transition-none ${
          checked ? "bg-accent" : "bg-field ring-1 ring-line ring-inset group-hover:ring-muted/40"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-3 rounded-full transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${
            checked ? "translate-x-3 bg-white" : "bg-muted-hi"
          }`}
        />
      </span>
    </button>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted">{children}</div>;
}

function ChoiceItem({ choice, current, onPick }: { choice: SwapChoice; current?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-tip={choice.name}
      onClick={onPick}
      className={`${MENU_ITEM} ${current ? "bg-panel-hi text-fg" : "text-fg hover:bg-field focus-visible:bg-field"}`}
    >
      <Component size={12} aria-hidden className="shrink-0 text-component" />
      <span className="min-w-0 flex-1 truncate">{choice.name}</span>
    </button>
  );
}

/** Lista «Preferidos» / «Todos los componentes» con scroll propio a 280 px. */
function SwapMenu({ swap, onPick, currentId }: { swap: Pick<SwapInfo, "preferred" | "others">; onPick: (id: string) => void; currentId?: string }) {
  return (
    <div className="max-h-[280px] overflow-y-auto">
      {swap.preferred.length > 0 && (
        <div role="group" aria-label="Preferidos">
          <GroupLabel>Preferidos</GroupLabel>
          {swap.preferred.map((c) => (
            <ChoiceItem key={c.id} choice={c} current={c.id === currentId} onPick={() => onPick(c.id)} />
          ))}
        </div>
      )}
      {swap.others.length > 0 && (
        <div role="group" aria-label="Todos los componentes">
          <GroupLabel>Todos los componentes</GroupLabel>
          {swap.others.map((c) => (
            <ChoiceItem key={c.id} choice={c} current={c.id === currentId} onPick={() => onPick(c.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Disparador compacto con el componente por defecto de un intercambio y su menú. */
function SwapTrigger({ name, swap, onPick }: { name: string; swap: SwapInfo; onPick: (id: string) => void }) {
  const label = `Valor por defecto de «${name}»: ${swap.current.name}`;
  // El contenedor fija el ancho: el `div` del Popover es `min-w-0` y, sin él, encogería y el botón se saldría de la fila.
  return (
    <div className="w-[96px] shrink-0">
      <Popover
        align="right"
        className="w-[240px]"
        label={`Valor por defecto de «${name}»`}
        trigger={() => (
          <button
            type="button"
            aria-label={label}
            data-tip={label}
            className={`flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md bg-field px-2 text-[12px] transition-colors duration-150 hover:bg-panel-hi aria-expanded:bg-panel-hi motion-reduce:transition-none ${BTN_FOCUS} ${
              swap.current.missing ? "text-muted" : "text-fg"
            }`}
          >
            <Component size={12} aria-hidden className="shrink-0 text-component" />
            <span className="min-w-0 flex-1 truncate text-left">{swap.current.name}</span>
          </button>
        )}
      >
        {(close) => (
          <SwapMenu
            swap={swap}
            currentId={swap.current.id}
            onPick={(id) => {
              close();
              if (id !== swap.current.id) onPick(id);
            }}
          />
        )}
      </Popover>
    </div>
  );
}

/** «Preferidos» de un intercambio: lista con quitar y «Añadir preferido» (máx. 8). */
function PreferredList({ ownerId, propId, swap }: { ownerId: string; propId: string; swap: SwapInfo }) {
  const current = swap.preferredRows.map((p) => p.id);
  const set = (preferred: string[]) => editProp(ownerId, propId, { preferred });
  return (
    <div className="flex flex-col pl-[22px]">
      <h4 className="mt-1 mb-0.5 text-[11px] font-medium text-muted">Preferidos</h4>
      {swap.preferredRows.length > 0 && (
        <ul aria-label="Preferidos" className="flex flex-col">
          {swap.preferredRows.map((p) => (
            <li key={p.id} className="flex h-7 min-w-0 items-center gap-1.5">
              <Component size={12} aria-hidden className="shrink-0 text-component" />
              <span
                className={`min-w-0 flex-1 truncate text-[12px] ${p.missing ? "text-muted" : "text-fg"}`}
                data-tip={p.missing ? `El componente «${p.id}» ya no existe en el documento` : p.name}
              >
                {p.name}
              </span>
              <IconAction label={`Quitar «${p.name}» de preferidos`} onClick={() => set(withoutPreferred(current, p.id))}>
                <X size={12} aria-hidden />
              </IconAction>
            </li>
          ))}
        </ul>
      )}
      {swap.addBlocker ? (
        <span className="mt-0.5">
          <TextAction blocker={swap.addBlocker} onClick={() => undefined}>
            Añadir preferido
          </TextAction>
        </span>
      ) : (
        <Popover
          align="left"
          className="w-[240px]"
          trigger={() => (
            <button type="button" className={`mt-0.5 self-start rounded-sm text-[11px] text-accent-soft hover:underline ${BTN_FOCUS}`}>
              Añadir preferido
            </button>
          )}
        >
          {(close) => (
            <div className="max-h-[280px] overflow-y-auto">
              {swap.addChoices.map((c) => (
                <ChoiceItem
                  key={c.id}
                  choice={c}
                  onPick={() => {
                    close();
                    set(withPreferred(current, c.id));
                  }}
                />
              ))}
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}
