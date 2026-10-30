// En lucide, FlipVertical2 dibuja el eje vertical (espejo izquierda↔derecha): es el de voltear en horizontal.
import { FlipHorizontal2, FlipVertical2 } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { flipSelection } from "../../state/transformActions.ts";
import { Field } from "../../ui/fields.tsx";
import { formatRotation, parseRotation, rotationOf, rotationProp, stepRotation } from "./rotationInput.ts";

const inputClass =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] tabular-nums text-fg outline-none transition-colors duration-150 hover:border-line focus:border-accent motion-reduce:transition-none";

const flipButton = (pressed: boolean) =>
  `grid size-6 shrink-0 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${
    pressed ? "bg-accent/15 text-accent-soft" : "text-muted hover:bg-panel-hi hover:text-fg"
  }`;

/** Fila «Rotación» + voltear del Inspector (spec 013 · B). Una sola capa seleccionada; también en auto layout e instancias. */
export function TransformRow({ id, node }: { id: string; node: JavNode }) {
  const current = rotationOf(node.rotation);
  const shown = formatRotation(current);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  const write = (deg: number) => {
    // Un valor raro de un agente (300) se muestra normalizado (−60) pero no se reescribe si la persona no lo cambia.
    if (deg === current) return;
    sendOps([{ op: "update", id, props: { rotation: rotationProp(deg) } }], "Rotar");
  };

  const confirm = () => {
    if (draft === shown) return;
    const parsed = parseRotation(draft);
    // Texto inválido o vacío: vuelve al valor anterior sin enviar nada.
    if (parsed === null) return setDraft(shown);
    setDraft(formatRotation(parsed));
    write(parsed);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
    else if (e.key === "Escape") {
      setDraft(shown);
      const el = e.currentTarget;
      requestAnimationFrame(() => el.blur());
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // ↑/↓ son del campo: no mueven la capa en el canvas.
      e.preventDefault();
      e.stopPropagation();
      const next = stepRotation(parseRotation(draft) ?? current, e.key, e.shiftKey);
      setDraft(formatRotation(next));
      write(next);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <Field label="Rotación" title="Grados, en el sentido de las agujas del reloj. Mayús al arrastrar el tirador: pasos de 15°">
        <input
          className={inputClass}
          inputMode="decimal"
          aria-label="Rotación"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={confirm}
          onKeyDown={onKeyDown}
        />
      </Field>
      <div role="group" aria-label="Voltear" className="flex items-center gap-0.5">
        <button
          type="button"
          aria-label="Voltear en horizontal"
          data-tip="Voltear en horizontal"
          aria-keyshortcuts="Shift+H"
          aria-pressed={!!node.flipX}
          onClick={() => flipSelection("x", { announce: false })}
          className={flipButton(!!node.flipX)}
        >
          <FlipVertical2 size={13} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Voltear en vertical"
          data-tip="Voltear en vertical"
          aria-keyshortcuts="Shift+V"
          aria-pressed={!!node.flipY}
          onClick={() => flipSelection("y", { announce: false })}
          className={flipButton(!!node.flipY)}
        >
          <FlipHorizontal2 size={13} aria-hidden />
        </button>
      </div>
    </div>
  );
}
