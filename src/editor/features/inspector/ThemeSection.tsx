import { GitBranch, Minus, Moon, Sun, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import type { JavNode, ThemeAxis } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Section, Segmented, SelectInput } from "../../ui/fields.tsx";
import { inheritedTheme, nextTheme } from "./inheritedModes.ts";
import { themeFitsSegmented } from "./themeSectionModel.ts";

/** Valor del menú para «Heredado»: no puede chocar con un id de modo (los ids empiezan por letra). */
const INHERIT = "";


/** Icono de un modo por su nombre (Pen ha4WG · «Theme Segmented»): sol/luna para claro/oscuro; el resto, sin icono. */
function modeIcon(name: string): LucideIcon | null {
  if (/^(claro|light)/i.test(name)) return Sun;
  if (/^(oscuro|dark)/i.test(name)) return Moon;
  return null;
}

const segment = (Icon: LucideIcon | null, text: string) => (
  <>
    {Icon && <Icon size={11} aria-hidden className="shrink-0" />}
    <span className="truncate">{text}</span>
  </>
);

/**
 * Sección «Tema» del Inspector (frames e instancias, solo si el documento tiene ejes): por eje, un segmentado
 * Heredado / modo… y una nota con lo que se hereda y de dónde. Dentro de una instancia `update` lo guarda como override.
 */
export function ThemeSection({ id, theme }: { id: string; theme: JavNode["theme"] }) {
  const doc = useEditor((s) => s.doc)!;
  const axes = doc.themes;
  // Modo y procedencia en un solo recorrido (también dentro de instancias y slots).
  const inherited = useMemo(() => inheritedTheme(doc, id), [doc, id]);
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
      {axes.map((axis) => (
        <AxisRow key={axis.id} axis={axis} own={own} inherited={inherited.modes[axis.id]} source={inherited.from[axis.id]} onChoose={(mode) => choose(axis.id, mode)} />
      ))}
    </Section>
  );
}

function AxisRow({ axis, own, inherited, source, onChoose }: {
  axis: ThemeAxis;
  own: Record<string, string>;
  inherited: string | undefined;
  /** Nodo del que sale el modo heredado; sin él, del documento («de la página»). */
  source: JavNode | undefined;
  onChoose: (mode: string | null) => void;
}) {
  const set = Object.hasOwn(own, axis.id) && axis.modes.some((m) => m.id === own[axis.id]);
  const heir = axis.modes.find((m) => m.id === inherited) ?? axis.modes[0];
  const value = set ? own[axis.id] : INHERIT;
  const pick = (v: string) => onChoose(v === INHERIT ? null : v);
  const note = set || !heir ? null : `Hereda ${heir.name} ${source ? `de «${source.name ?? source.id}»` : "de la página"}`;
  return (
    <>
      {/* Fila sin <label>: un clic en el texto activaría la primera opción del radiogroup. */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden className="jav-prop-label w-[52px]" data-tip={axis.name}>
          {axis.name}
        </span>
        <div className="min-w-0 flex-1">
          {themeFitsSegmented(["Heredado", ...axis.modes.map((m) => m.name)]) ? (
            <Segmented
              size="sm"
              label={`Tema: ${axis.name}`}
              value={value}
              onChange={pick}
              options={[
                { value: INHERIT, label: segment(GitBranch, "Heredado"), title: `Heredado · ${heir?.name ?? ""}` },
                ...axis.modes.map((m) => ({ value: m.id, label: segment(modeIcon(m.name), m.name), title: m.name })),
              ]}
            />
          ) : (
            <SelectInput
              label={`Tema: ${axis.name}`}
              value={value}
              muted={!set}
              onChange={pick}
              options={[{ value: INHERIT, label: `Heredado · ${heir?.name ?? ""}` }, ...axis.modes.map((m) => ({ value: m.id, label: m.name }))]}
            />
          )}
        </div>
      </div>
      {note && <p className="jav-section-note">{note}</p>}
    </>
  );
}
