import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { shadowsOf } from "../../../core/model/paints.ts";
import { isVector } from "../../../core/model/vector.ts";
import type { JavNode, ThemeModes } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { ColorInput, Field, Grid, NumberInput, Section, SelectInput } from "../../ui/fields.tsx";
import {
  BACKDROP_NOTE,
  BLUR_TITLE,
  EFFECT_TYPE_OPTIONS,
  SHADOW_FIELDS,
  addEffect,
  addEffectBlocker,
  changeEffectType,
  clampBlur,
  effectRows,
  effectTypeBlocker,
  moveShadow,
  removeEffect,
  setShadow,
  toggleShadow,
  type EffectRow,
  type EffectsPatch,
} from "./effectsModel.ts";
import { EyeButton, IconButton } from "./InspectorControls.tsx";
import { FOCUS_ROW, useRemoveFocus } from "./removeFocus.ts";

/** Lo que un vector no admite (spec 020 · D13): su sombra es un `drop-shadow` que sigue la forma. */
const VECTOR_INNER_REASON = "Las sombras interiores no se aplican a vectores";
const VECTOR_SPREAD_REASON = "La sombra de un vector sigue su forma: sin extensión";

/**
 * «Efectos» (spec 012 · E): sombras (exteriores e interiores, la de arriba primero), desenfoque de capa y de fondo.
 * Cada cambio es un `update` con solo las claves que cambian, lote «Efectos». ⌥↑/⌥↓ sobre el tipo reordena sombras.
 */
export function EffectsSection({ id, node, modes }: { id: string; node: JavNode; modes: ThemeModes }) {
  const rows = effectRows(node);
  const shadows = shadowsOf(node.shadow);
  const vector = isVector(node);
  const commit = (patch: EffectsPatch | null) => patch && sendOps([{ op: "update", id, props: { ...patch } }], "Efectos");
  const [announce, setAnnounce] = useState("");
  const removal = useRemoveFocus(rows.map((r) => r.key).join());
  const list = useRef<HTMLDivElement>(null);
  // Tras reordenar, el foco sigue a la sombra movida (las filas van por índice: la del índice viejo es otra).
  const pendingFocus = useRef<number | null>(null);

  useEffect(() => {
    const to = pendingFocus.current;
    if (to === null) return;
    pendingFocus.current = null;
    list.current?.querySelector<HTMLElement>(`[data-effect-row="shadow-${to}"] [aria-haspopup]`)?.focus();
  }, [node.shadow]);

  const onTypeKey = (row: EffectRow) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (row.shadowIndex === undefined || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    e.stopPropagation();
    const to = row.shadowIndex + (e.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= shadows.length) return;
    pendingFocus.current = to;
    setAnnounce(`Sombra movida a la posición ${to + 1} de ${shadows.length}`);
    commit(moveShadow(node, row.shadowIndex, to - row.shadowIndex));
  };

  return (
    <Section
      title="Efectos"
      action={
        <>
          <span role="status" aria-live="polite" className="sr-only">
            {removal.announcement}
          </span>
          <IconButton title="Añadir efecto" focusRole="add" disabled={addEffectBlocker(node)} onClick={() => commit(addEffect(node))}>
            <Plus size={12} aria-hidden />
          </IconButton>
        </>
      }
    >
      {rows.length > 0 && (
        <div ref={list} className="flex flex-col gap-2">
          {rows.map((row, r) => {
            const shadow = row.shadowIndex !== undefined ? shadows[row.shadowIndex] : undefined;
            const hidden = shadow?.visible === false;
            const movable = !!shadow && shadows.length > 1;
            return (
              <div
                key={row.key}
                data-effect-row={row.key}
                {...{ [FOCUS_ROW]: r }}
                role="group"
                aria-label={`${EFFECT_TYPE_OPTIONS.find((o) => o.value === row.type)?.label ?? "Efecto"} ${r + 1}`}
                className={`flex flex-col gap-2 ${r > 0 ? "border-t border-line/60 pt-2" : ""}`}
              >
                <div className="flex min-w-0 items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <SelectInput
                      label="Tipo de efecto"
                      value={row.type}
                      options={EFFECT_TYPE_OPTIONS}
                      blocker={(t) => (vector && t === "inner" && row.type !== "inner" ? VECTOR_INNER_REASON : effectTypeBlocker(node, row, t))}
                      onChange={(t) => commit(changeEffectType(node, row, t))}
                      onTriggerKeyDown={onTypeKey(row)}
                      keyshortcuts={movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
                    />
                  </div>
                  {shadow ? (
                    <EyeButton hidden={hidden} noun="sombra" onClick={() => commit(toggleShadow(node, row.shadowIndex!))} />
                  ) : (
                    <span aria-hidden className="size-6 shrink-0" />
                  )}
                  <IconButton
                    title="Quitar efecto"
                    focusRole="remove"
                    onClick={() => {
                      removal.arm(r, rows.length, "Efecto quitado");
                      commit(removeEffect(node, row));
                    }}
                  >
                    <Minus size={12} aria-hidden />
                  </IconButton>
                </div>
                {shadow && (
                  <div className={`flex flex-col gap-2 transition-opacity duration-150 motion-reduce:transition-none ${hidden ? "opacity-50" : ""}`}>
                    <Grid>
                      {SHADOW_FIELDS.map((f) =>
                        vector && f.key === "spread" ? (
                          <Field key={f.key} label={f.label} title={VECTOR_SPREAD_REASON}>
                            <input
                              disabled
                              readOnly
                              aria-label={`${f.label}: no disponible en vectores`}
                              value="0"
                              className="h-7 w-full min-w-0 cursor-not-allowed rounded-md border border-transparent bg-field px-2 text-[12px] tabular-nums text-fg opacity-40"
                            />
                          </Field>
                        ) : (
                        <NumberInput
                          key={f.key}
                          label={f.label}
                          title={f.title}
                          value={shadow[f.key] ?? 0}
                          onCommit={(v) => typeof v === "number" && commit(setShadow(node, row.shadowIndex!, { [f.key]: v }))}
                        />
                        ),
                      )}
                    </Grid>
                    <ColorInput
                      modes={modes}
                      value={shadow.color}
                      allowEmpty={false}
                      onCommit={(v) => v && commit(setShadow(node, row.shadowIndex!, { color: v }))}
                    />
                  </div>
                )}
                {(row.type === "blur" || row.type === "backdrop") && (
                  <>
                    <NumberInput
                      label="Desenfoque"
                      title={BLUR_TITLE}
                      value={row.type === "blur" ? node.blur : node.backdropBlur}
                      onCommit={(v) => v !== null && commit({ [row.type === "blur" ? "blur" : "backdropBlur"]: clampBlur(v) })}
                    />
                    {row.type === "backdrop" && <p className="text-[11px] leading-snug text-muted">{BACKDROP_NOTE}</p>}
                  </>
                )}
              </div>
            );
          })}
          <p role="status" aria-live="polite" className="sr-only">
            {announce}
          </p>
        </div>
      )}
    </Section>
  );
}
