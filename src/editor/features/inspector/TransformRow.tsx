// En lucide, FlipVertical2 dibuja el eje vertical (espejo izquierda↔derecha): es el de voltear en horizontal.
import { FlipHorizontal2, FlipVertical2, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { flipSelection } from "../../state/transformActions.ts";
import { inUndoGesture, repeatedGesture } from "../../state/undoGesture.ts";
import { BoxField } from "../../ui/fields.tsx";
import { activeScrub } from "../../ui/scrub.ts";
import { formatRotation, parseRotation, rotationOf, rotationProp, stepRotation } from "./rotationInput.ts";

// Botones de 30 px en relieve (Pen ha4WG · «Flip H/V»); activo = hundido, con el icono en acento.
const flipButton = "jav-raised jav-flip";

/** Fila «Rotación» + voltear del Inspector (spec 013 · B). Una sola capa seleccionada; también en auto layout e instancias. */
export function TransformRow({ id, node }: { id: string; node: JavNode }) {
  const current = rotationOf(node.rotation);
  const shown = formatRotation(current);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  // Dentro de un gesto manda lo último enviado: volver al valor inicial antes del eco también es un cambio.
  const sent = useRef<{ gesture: string; deg: number } | null>(null);
  // Con el eco de lo enviado vuelve a mandar el documento: otro cambio posterior (deshacer, otra persona) cuenta.
  useEffect(() => { if (sent.current?.deg === current) sent.current = null; }, [node, current]);
  const write = (deg: number, gesture?: string) => {
    // Un valor raro de un agente (300) se muestra normalizado (−60) pero no se reescribe si la persona no lo cambia.
    if (deg === (gesture && sent.current?.gesture === gesture ? sent.current.deg : current)) return;
    sent.current = gesture ? { gesture, deg } : null;
    sendOps([{ op: "update", id, props: { rotation: rotationProp(deg) } }], "Rotar");
  };

  const confirm = () => {
    if (draft === shown) return;
    const parsed = parseRotation(draft, current);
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
      const scrub = activeScrub();
      let next = parseRotation(e.currentTarget.value, current) ?? current;
      for (let i = 0; i < (scrub?.steps ?? 1); i++) next = stepRotation(next, e.key, e.shiftKey);
      setDraft(formatRotation(next));
      const gesture = scrub?.gesture ?? repeatedGesture(`rotation:${id}`);
      inUndoGesture(gesture, () => write(next, gesture));
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <BoxField scrub icon={RotateCw} title="Rotación en grados, en el sentido de las agujas del reloj. Mayús al arrastrar el tirador: pasos de 15°">
        <input
          inputMode="decimal"
          aria-label="Rotación"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={confirm}
          onKeyDown={onKeyDown}
        />
      </BoxField>
      <div role="group" aria-label="Voltear" className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          aria-label="Voltear en horizontal"
          data-tip="Voltear en horizontal"
          aria-keyshortcuts="Shift+H"
          aria-pressed={!!node.flipX}
          onClick={() => flipSelection("x", { announce: false })}
          className={flipButton}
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
          className={flipButton}
        >
          <FlipHorizontal2 size={13} aria-hidden />
        </button>
      </div>
    </div>
  );
}
