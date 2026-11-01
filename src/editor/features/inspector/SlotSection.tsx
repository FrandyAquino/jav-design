import { Component, Minus, Plus, SquareDashed, TriangleAlert, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useEditor } from "../../state/store.ts";
import { convertToSlot, insertIntoSlot, removeSlot, setSuggested } from "../../state/slotActions.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Section } from "../../ui/fields.tsx";
import {
  NO_SUGGESTED,
  slotSectionModel,
  withSuggested,
  withoutSuggested,
  type ComponentChoice,
  type OrphanRow,
  type SlotRow,
} from "./slotSectionModel.ts";

const BTN_FOCUS = "outline-none focus-visible:outline-2 focus-visible:outline-accent";
const DISABLED = "cursor-not-allowed opacity-40";

/**
 * Sección «Slot» / «Slots» del Inspector (spec 030 · D8). Decide sola si se pinta (`slotSectionModel`):
 * convertir un frame de un componente, ajustar un slot, o rellenar los slots de una instancia.
 */
export function SlotSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const model = useMemo(() => (doc ? slotSectionModel(doc, id) : null), [doc, id]);
  if (!model) return null;

  if (model.kind === "convert") {
    const blocked = model.problem;
    return (
      <Section title={model.title}>
        <button
          type="button"
          aria-disabled={blocked ? true : undefined}
          data-tip={blocked ?? undefined}
          onClick={() => !blocked && convertToSlot(id)}
          className={`flex h-7 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${blocked ? DISABLED : "hover:bg-panel-hi"}`}
        >
          <SquareDashed size={13} aria-hidden /> Convertir en slot
        </button>
        <p className="text-[11px] leading-snug text-muted">{blocked ?? model.note}</p>
      </Section>
    );
  }

  if (model.kind === "slot") {
    const blocked = model.removeBlocker;
    const current = model.suggested.map((s) => s.id);
    return (
      <Section
        title={model.title}
        action={
          <button
            type="button"
            aria-label="Quitar slot"
            aria-disabled={blocked ? true : undefined}
            data-tip={blocked ?? "Quitar slot"}
            onClick={() => !blocked && removeSlot(id)}
            className={`-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${blocked ? DISABLED : "hover:bg-panel-hi hover:text-fg"}`}
          >
            <Minus size={12} aria-hidden />
          </button>
        }
      >
        <p className="text-[11px] leading-snug text-muted">{model.note}</p>
        <div className="flex flex-col">
          <h4 className="mb-1 text-[11px] font-medium text-muted">Componentes sugeridos</h4>
          {model.suggested.length === 0 ? (
            <p className="text-[11px] leading-snug text-muted">{NO_SUGGESTED}</p>
          ) : (
            <ul aria-label="Componentes sugeridos" className="flex flex-col">
              {model.suggested.map((s) => (
                <li key={s.id} className="flex h-7 min-w-0 items-center gap-1.5">
                  <Component size={12} aria-hidden className="shrink-0 text-component" />
                  <span className={`min-w-0 flex-1 truncate text-[12px] ${s.missing ? "text-muted" : "text-fg"}`} data-tip={s.missing ? `El componente «${s.id}» ya no existe en el documento` : s.name}>
                    {s.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar «${s.name}» de sugeridos`}
                    data-tip={`Quitar «${s.name}» de sugeridos`}
                    onClick={() => setSuggested(id, withoutSuggested(current, s.id))}
                    className={`grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none ${BTN_FOCUS}`}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {model.addBlocker ? (
          <button
            type="button"
            aria-disabled
            data-tip={model.addBlocker}
            className={`self-start rounded-sm text-[11px] text-accent-soft ${DISABLED} ${BTN_FOCUS}`}
          >
            Añadir sugerido
          </button>
        ) : (
          <Popover
            align="left"
            className="w-[240px]"
            trigger={() => (
              <button type="button" className={`rounded-sm text-[11px] text-accent-soft hover:underline ${BTN_FOCUS}`}>
                Añadir sugerido
              </button>
            )}
          >
            {(close) => (
              <MenuScroll>
                {model.choices.map((c) => (
                  <ChoiceItem
                    key={c.id}
                    choice={c}
                    showPage
                    onPick={() => {
                      close();
                      setSuggested(id, withSuggested(current, c.id));
                    }}
                  />
                ))}
              </MenuScroll>
            )}
          </Popover>
        )}
      </Section>
    );
  }

  return (
    <Section title={model.title}>
      {model.rows.map((row) => (
        <SlotRowView key={row.ref} row={row} />
      ))}
      {model.orphans && <OrphanRowView orphans={model.orphans} />}
    </Section>
  );
}

/** Lista con scroll propio a 280 px: el popover base llega a 440. */
function MenuScroll({ children }: { children: ReactNode }) {
  return <div className="max-h-[280px] overflow-y-auto">{children}</div>;
}

function ChoiceItem({ choice, onPick, showPage = false }: { choice: ComponentChoice; onPick: () => void; showPage?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-tip={choice.name}
      onClick={onPick}
      className="flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] text-fg outline-none hover:bg-field focus-visible:bg-field focus-visible:outline-none"
    >
      <Component size={12} aria-hidden className="shrink-0 text-component" />
      <span className="min-w-0 flex-1 truncate">{choice.name}</span>
      {showPage && choice.page && <span className="max-w-[72px] shrink-0 truncate text-[11px] text-muted">{choice.page}</span>}
    </button>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted">{children}</div>;
}

function SlotRowView({ row }: { row: SlotRow }) {
  const instId = row.ref.slice(0, row.ref.lastIndexOf("/"));
  const label = `Insertar en «${row.name}»`;
  const triggerClass = `flex h-6 shrink-0 items-center gap-1 rounded-md bg-field px-2 text-[11px] text-fg transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS}`;
  return (
    <div className="flex h-8 min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-[12px] text-fg" data-tip={row.name}>
        {row.name}
      </span>
      <span className="shrink-0 text-[11px] tabular-nums text-muted">{row.status}</span>
      {row.blocker ? (
        <button type="button" aria-label={label} aria-disabled aria-haspopup="menu" data-tip={row.blocker} className={`${triggerClass} ${DISABLED}`}>
          <Plus size={12} aria-hidden /> Insertar
        </button>
      ) : (
        <Popover
          align="right"
          className="w-[240px]"
          trigger={() => (
            <button type="button" aria-label={label} className={`${triggerClass} hover:bg-panel-hi aria-expanded:bg-panel-hi`}>
              <Plus size={12} aria-hidden /> Insertar
            </button>
          )}
        >
          {(close) => {
            const pick = (compId: string) => {
              close();
              insertIntoSlot(instId, row.slotId, compId);
            };
            return (
              <MenuScroll>
                {row.suggested.length > 0 && (
                  <div role="group" aria-label="Sugeridos">
                    <GroupLabel>Sugeridos</GroupLabel>
                    {row.suggested.map((c) => (
                      <ChoiceItem key={c.id} choice={c} onPick={() => pick(c.id)} />
                    ))}
                  </div>
                )}
                {row.all.length > 0 && (
                  <div role="group" aria-label="Todos los componentes">
                    <GroupLabel>Todos los componentes</GroupLabel>
                    {row.all.map((c) => (
                      <ChoiceItem key={c.id} choice={c} onPick={() => pick(c.id)} />
                    ))}
                  </div>
                )}
              </MenuScroll>
            );
          }}
        </Popover>
      )}
    </div>
  );
}

function OrphanRowView({ orphans }: { orphans: OrphanRow }) {
  return (
    <div className="flex h-8 min-w-0 items-center gap-2">
      <TriangleAlert size={12} aria-hidden className="shrink-0 text-danger" />
      <span
        className="min-w-0 flex-1 truncate text-[12px] text-fg"
        data-tip="Su slot ya no existe en el componente: no se ven. Muévelas o bórralas"
      >
        {orphans.label}
      </span>
      <button
        type="button"
        aria-label={`Seleccionar ${orphans.label}`}
        onClick={() => useEditor.getState().setSelection(orphans.ids)}
        className={`flex h-6 shrink-0 items-center rounded-md bg-field px-2 text-[11px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none ${BTN_FOCUS}`}
      >
        Seleccionar
      </button>
    </div>
  );
}
