import { Plus, Search, SunMoon, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { aliasProblem, aliasTarget, MAX_AXES, type VariablesPatch } from "../../../core/model/themes.ts";
import type { JavDocument, ThemeAxis, Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented, SelectInput } from "../../ui/fields.tsx";
import { VariableTable } from "./VariableTable.tsx";
import { addLightDarkPatch, newAxisPatch, parseCellInput } from "./variablesModel.ts";

const NAME_RE = /^[\w.-]+$/;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

type Entry = [string, Variable];

/** ¿La variable coincide con la búsqueda? Por nombre, descripción o cualquiera de sus valores. */
function matches([name, v]: Entry, q: string): boolean {
  if (name.toLowerCase().includes(q) || v.description?.toLowerCase().includes(q)) return true;
  return [v.value, ...Object.values(v.values ?? {})].some((x) => String(x).toLowerCase().includes(q));
}

/** Filas por sección: una por eje (en el orden de `doc.themes`) y al final «Sin tema» (sin eje o eje desconocido). */
function sections(doc: JavDocument, rows: Entry[]): { axis: ThemeAxis | null; rows: Entry[] }[] {
  const axes = doc.themes ?? [];
  const known = new Set(axes.map((a) => a.id));
  return [
    ...axes.map((axis) => ({ axis, rows: rows.filter(([, v]) => v.axis === axis.id) })),
    { axis: null, rows: rows.filter(([, v]) => v.axis === undefined || !known.has(v.axis)) },
  ];
}

const sendPatch = (patch: VariablesPatch) => setVariables(patch.variables, patch.themes);

export function VariablesPanel() {
  const doc = useEditor((s) => s.doc);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  // Eje recién pedido con «Añadir eje»: su menú abre «Renombrar eje» al aparecer en el documento.
  const [pendingAxis, setPendingAxis] = useState<string | null>(null);
  const arrived = !!pendingAxis && !!doc?.themes?.some((a) => a.id === pendingAxis);
  useEffect(() => {
    if (arrived) setPendingAxis(null);
  }, [arrived]);
  const entries = useMemo(() => Object.entries(doc?.variables ?? {}).sort(([a], [b]) => a.localeCompare(b)), [doc?.variables]);
  if (!doc) return null;

  const axes = doc.themes ?? [];
  const q = query.trim().toLowerCase();
  const shown = q ? entries.filter((e) => matches(e, q)) : entries;
  // Con búsqueda se ocultan las secciones vacías; sin ella, los ejes se ven siempre (para gestionar sus modos).
  const visible = sections(doc, shown).filter((s) => s.rows.length > 0 || (!q && s.axis !== null));

  return (
    <div className="flex min-w-0 flex-col">
      <div className="sticky top-0 z-10 flex h-11 shrink-0 items-center gap-1.5 border-b border-line bg-panel px-3">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-field px-2.5 text-muted focus-within:ring-2 focus-within:ring-accent/60">
          <Search size={13} className="shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar en ${entries.length} variables`}
            aria-label="Buscar variables"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-muted"
          />
          {query && (
            <button aria-label="Limpiar búsqueda" onClick={() => setQuery("")} className="rounded transition-colors duration-150 hover:text-fg motion-reduce:transition-none">
              <X size={12} />
            </button>
          )}
        </label>
        <button
          data-tip="Nueva variable"
          aria-label="Nueva variable"
          aria-expanded={adding}
          onClick={() => setAdding(!adding)}
          className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${adding ? "bg-panel-hi text-fg" : "bg-accent text-white hover:bg-accent-hi"}`}
        >
          <Plus size={15} className={`transition-transform duration-150 motion-reduce:transition-none ${adding ? "rotate-45" : ""}`} />
        </button>
      </div>

      {axes.length === 0 && <ThemesIntro doc={doc} />}

      {adding && <NewVariable doc={doc} onDone={() => setAdding(false)} />}

      {shown.length === 0 && (
        <p className="px-4 py-6 text-center text-[12px] text-muted">{q ? `Nada coincide con «${query}».` : "Este documento no tiene variables todavía."}</p>
      )}

      {(shown.length > 0 || axes.length > 0) && (
        <div className="min-w-0 pt-1.5">
          {visible.map((s) => (
            <VariableTable key={s.axis?.id ?? ""} axis={s.axis} rows={s.rows} filtering={!!q} renameAxis={!!s.axis && s.axis.id === pendingAxis} />
          ))}
        </div>
      )}

      {axes.length > 0 && <AddAxis doc={doc} onAdd={setPendingAxis} />}
    </div>
  );
}

/** Bloque «Temas» de un documento sin ejes: explica y crea Claro/Oscuro en un solo commit. */
function ThemesIntro({ doc }: { doc: JavDocument }) {
  return (
    <div className="mx-3 mt-3 rounded-xl border border-line p-3">
      <h2 className="text-[12px] font-semibold text-fg">Temas</h2>
      <p className="mt-1 text-[11.5px] leading-snug text-muted">Da a cada variable un valor por tema: Claro, Oscuro…</p>
      <button
        type="button"
        onClick={() => sendPatch(addLightDarkPatch(doc))}
        data-tip="Crea el eje «Modo» con Claro y Oscuro y pasa a él los colores. Se puede deshacer"
        className="mt-2.5 flex h-7 items-center gap-1.5 rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
      >
        <SunMoon size={13} aria-hidden />
        Añadir claro y oscuro
      </button>
    </div>
  );
}

/** «Añadir eje» al final de la lista: «Eje N» con «Modo 1» y «Modo 2». */
function AddAxis({ doc, onAdd }: { doc: JavDocument; onAdd: (axisId: string) => void }) {
  const full = (doc.themes?.length ?? 0) >= MAX_AXES;
  return (
    <div className="border-t border-line px-3 py-2">
      <button
        type="button"
        disabled={full}
        data-tip={full ? "Máximo 4 ejes" : "Crea un eje de tema con dos modos. Se puede deshacer"}
        onClick={() => {
          const { patch, axisId } = newAxisPatch(doc);
          onAdd(axisId);
          sendPatch(patch);
        }}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition-colors duration-150 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted motion-reduce:transition-none"
      >
        <Plus size={12} aria-hidden />
        Añadir eje
      </button>
    </div>
  );
}

const NO_AXIS = "";

function NewVariable({ doc, onDone }: { doc: JavDocument; onDone: () => void }) {
  const taken = doc.variables;
  const axes = doc.themes ?? [];
  const [name, setName] = useState("");
  const [type, setType] = useState<Variable["type"]>("color");
  const [axisId, setAxisId] = useState<string>(axes[0]?.id ?? NO_AXIS);
  const [value, setValue] = useState("#5B4BFF");
  const axis = axes.find((a) => a.id === axisId);
  const clean = name.trim().replace(/^\$/, "");
  const parsed = parseCellInput(type, value);
  const target = "value" in parsed ? aliasTarget(parsed.value) : null;
  const error: ReactNode = !clean
    ? null
    : !NAME_RE.test(clean)
      ? "Solo letras, números, puntos, guiones y _"
      : Object.hasOwn(taken, clean)
        ? `$${clean} ya existe`
        : "error" in parsed
          ? parsed.error
          : target !== null
            ? aliasProblem(taken, clean, type, target)
            : null;
  const canAdd = !!clean && !error && "value" in parsed;

  const add = () => {
    if (!canAdd || !("value" in parsed)) return;
    setVariables({ [clean]: { type, value: parsed.value, ...(axis ? { axis: axis.id } : {}) } });
    onDone();
  };

  const changeType = (t: Variable["type"]) => {
    setType(t);
    setValue(t === "color" ? "#5B4BFF" : t === "number" ? "8" : "");
    // Los colores van al primer eje por defecto; medidas y textos, sin tema.
    setAxisId(t === "color" ? (axes[0]?.id ?? NO_AXIS) : NO_AXIS);
  };

  const valueLabel = axis ? `Valor en «${axis.modes[0]?.name ?? ""}»` : "Valor";

  return (
    <form
      className="mx-3 mt-3 flex animate-fade-in flex-col gap-2 rounded-xl border border-line bg-canvas/50 p-2.5 motion-reduce:animate-none"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
      onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && onDone()}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="nombre, p. ej. jav.brand"
        aria-label="Nombre de la variable"
        spellCheck={false}
        className="h-8 rounded-lg bg-field px-2.5 font-mono text-[12px] text-fg outline-none placeholder:font-sans placeholder:text-muted focus:ring-2 focus:ring-accent/60"
      />
      <Segmented
        label="Tipo de variable"
        value={type}
        onChange={changeType}
        options={[
          { value: "color", label: "Color" },
          { value: "number", label: "Número" },
          { value: "string", label: "Texto" },
        ]}
      />
      {axes.length > 0 && (
        <SelectInput
          label="Tema"
          value={axisId}
          onChange={setAxisId}
          options={[{ value: NO_AXIS, label: "Sin tema" }, ...axes.map((a) => ({ value: a.id, label: a.name }))]}
        />
      )}
      <div className="flex items-center gap-2">
        {type === "color" && (
          <label className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-line has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent" style={{ background: HEX_RE.test(value) ? value : "transparent" }}>
            <input type="color" aria-label="Elegir color" className="absolute inset-0 cursor-pointer opacity-0" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#5b4bff"} onChange={(e) => setValue(e.target.value.toUpperCase())} />
          </label>
        )}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={valueLabel}
          placeholder={type === "string" ? "Valor o $variable" : undefined}
          spellCheck={false}
          className="h-8 min-w-0 flex-1 rounded-lg bg-field px-2.5 font-mono text-[12px] text-fg outline-none focus:ring-2 focus:ring-accent/60"
        />
        <button
          type="submit"
          disabled={!canAdd}
          data-tip-key={canAdd ? "↵" : undefined}
          data-tip={canAdd ? "Añadir variable" : clean ? "Corrige el error para añadir" : "Escribe un nombre para añadir"}
          className="h-8 shrink-0 rounded-lg bg-accent px-3 text-[12px] font-medium text-white transition-colors duration-150 hover:bg-accent-hi motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent"
        >
          Añadir
        </button>
      </div>
      {axis && <p className="text-[11px] leading-snug text-muted">Los demás modos heredan este valor hasta que los cambies.</p>}
      {error && (
        <p role="alert" className="text-[11px] text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
