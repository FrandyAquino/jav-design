import { Minus } from "lucide-react";
import { useMemo } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Section, SelectInput } from "../../ui/fields.tsx";
import { inheritedModes, nextTheme } from "./inheritedModes.ts";

/** Valor del menú para «Heredado»: no puede chocar con un id de modo (los ids empiezan por letra). */
const INHERIT = "";

/**
 * Sección «Tema» del Inspector (frames e instancias, solo si el documento tiene ejes): un menú por eje
 * con «Heredado · X» y cada modo. Dentro de una instancia `update` lo guarda como override.
 */
export function ThemeSection({ id, theme }: { id: string; theme: JavNode["theme"] }) {
  const doc = useEditor((s) => s.doc)!;
  const axes = doc.themes;
  const inherited = useMemo(() => inheritedModes(doc, id), [doc, id]);
  if (!axes || axes.length === 0) return null;

  const own = theme ?? {};
  const explicit = axes.some((a) => Object.hasOwn(own, a.id));
  const choose = (axis: string, mode: string | null) => updateNode(id, { theme: nextTheme(theme, axis, mode) });

  return (
    <Section
      title="Tema"
      action={
        explicit && (
          <button
            type="button"
            data-tip="Quitar tema"
            aria-label="Quitar tema"
            onClick={() => updateNode(id, { theme: null })}
            className="-my-0.5 grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg active:bg-panel-hi/70 motion-reduce:transition-none"
          >
            <Minus size={12} />
          </button>
        )
      }
    >
      {axes.map((axis) => {
        const set = Object.hasOwn(own, axis.id) && axis.modes.some((m) => m.id === own[axis.id]);
        const heir = axis.modes.find((m) => m.id === inherited[axis.id]) ?? axis.modes[0];
        return (
          <div key={axis.id} className="flex min-w-0 items-center gap-1.5">
            <span className="w-16 shrink-0 truncate text-[11px] text-muted" data-tip={axis.name}>
              {axis.name}
            </span>
            <div className="min-w-0 flex-1">
              <SelectInput
                label={`Tema: ${axis.name}`}
                value={set ? own[axis.id] : INHERIT}
                muted={!set}
                onChange={(v) => choose(axis.id, v === INHERIT ? null : v)}
                options={[{ value: INHERIT, label: `Heredado · ${heir?.name ?? ""}` }, ...axis.modes.map((m) => ({ value: m.id, label: m.name }))]}
              />
            </div>
          </div>
        );
      })}
    </Section>
  );
}
