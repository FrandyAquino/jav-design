import { Check } from "lucide-react";
import { NOTE_COLORS } from "../../../core/library/stickyNote.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { rememberNoteColor } from "../../state/noteColor.ts";
import { Section } from "../../ui/fields.tsx";

/** Los seis colores de nota, con un clic. La siguiente nota sale con el último elegido. */
export function NoteColorSection({ id, node }: { id: string; node: JavNode }) {
  return (
    <Section title="Color de la nota">
      <div role="group" aria-label="Color de la nota" className="flex gap-1">
        {NOTE_COLORS.map((color) => {
          const on = typeof node.fill === "string" && node.fill.toUpperCase() === color.fill;
          return (
            <button
              key={color.id}
              type="button"
              aria-label={color.label}
              aria-pressed={on}
              data-tip={color.label}
              onClick={() => {
                rememberNoteColor(color.id);
                if (!on) sendOps([{ op: "update", id, props: { fill: color.fill } }], "Color de la nota");
              }}
              className="grid h-8 flex-1 place-items-center rounded-lg border border-line text-black/70 transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
              style={{ background: color.fill }}
            >
              {on && <Check size={14} aria-hidden />}
            </button>
          );
        })}
      </div>
    </Section>
  );
}
