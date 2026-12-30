import { pickerHex } from "../../lib/color.ts";
import { ChevronsUpDown, Columns2, Layers, Plus, Search, SunMoon, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { aliasProblem, aliasTarget, MAX_AXES, type VariablesPatch } from "../../../core/model/themes.ts";
import type { JavDocument, ThemeAxis, Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { isMac } from "../../ui/tooltipModel.ts";
import { Segmented, SelectInput } from "../../ui/fields.tsx";
import { collectionsOf, varPath } from "./variableGroups.ts";
import { VariableGroups } from "./VariableGroups.tsx";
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
  const docId = useEditor((s) => s.docId);
  const [query, setQuery] = useState("");
  // Prefijo con el que abre «Nueva variable» (`null`: cerrado). El «+» de la cabecera lo abre dentro de la colección.
  const [adding, setAdding] = useState<string | null>(null);
  // `null`: todas las colecciones.
  const [collection, setCollection] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // Eje recién pedido con «Añadir eje»: su menú abre «Renombrar eje» al aparecer en el documento. Se olvida solo cuando
  // ese diálogo se ha presentado (no al llegar el eje), y su sección se muestra aunque los filtros la dejen vacía.
  const [pendingAxis, setPendingAxis] = useState<string | null>(null);
  const renameShown = useCallback(() => setPendingAxis(null), []);
  // ⌘F / Ctrl+F con la pestaña abierta: busca en las variables en vez de en la página del navegador.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      // Con el panel derecho cerrado (sigue montado) o en otra pestaña, ⌘F no es de Variables: no se roba.
      const s = useEditor.getState();
      if (!s.panels || !s.rightPanel || s.tab !== "variables") return;
      e.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Orden del documento (sin ordenar): en la lista por grupos es el orden de la escala que dio quien la creó.
  const all = useMemo(() => Object.entries(doc?.variables ?? {}), [doc?.variables]);
  const collections = useMemo(() => collectionsOf(all), [all]);
  if (!doc) return null;

  // Una colección que ya no existe (se borró su última variable) vuelve a «todas».
  const active = collection !== null && collections.some((c) => c.name === collection) ? collection : null;
  const entries = active === null ? all : all.filter(([name]) => varPath(name).collection === active);
  const q = query.trim().toLowerCase();
  const shown = q ? entries.filter((e) => matches(e, q)) : entries;
  const byAxis = sections(doc, shown);
  const loose = byAxis[byAxis.length - 1].rows;
  // Con búsqueda o con una colección elegida se ocultan los ejes sin filas; con «todas», se ven siempre (para gestionar sus modos).
  const axisSections = byAxis.filter((s) => s.axis !== null && (s.rows.length > 0 || s.axis.id === pendingAxis || (!q && active === null)));
  // Con una sola colección, «todas» y esa son lo mismo: el selector muestra su nombre, como el diseño.
  const label = active ?? (collections.length === 1 ? collections[0].name || "Sin colección" : "Todas las variables");
  const prefix = active ?? (collections.length === 1 ? collections[0].name : "");

  return (
    <div className="jav-vars">
      <div className="jav-vars-head">
        <CollectionMenu label={label} count={entries.length} collections={collections} active={active} total={all.length} onPick={setCollection} />
        <button
          type="button"
          className="jav-raised jav-vars-add"
          data-tip={prefix ? `Nueva variable en ${prefix}` : "Nueva variable"}
          aria-label={prefix ? `Nueva variable en ${prefix}` : "Nueva variable"}
          aria-expanded={adding !== null}
          onClick={() => setAdding(adding === null ? (prefix ? `${prefix}.` : "") : null)}
        >
          <Plus size={13} aria-hidden />
        </button>
      </div>
      <label className="jav-vars-search">
        <Search size={13} aria-hidden />
        <input
          ref={search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
          placeholder="Buscar variable"
          aria-label="Buscar variables"
          aria-keyshortcuts="Meta+F Control+F"
        />
        {query ? (
          <button type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery("")} className="jav-vars-clear">
            <X size={12} aria-hidden />
          </button>
        ) : (
          <kbd aria-hidden>{isMac() ? "⌘F" : "Ctrl F"}</kbd>
        )}
      </label>

      {/* Las tablas por modo llevan su propia cabecera. */}
      {loose.length > 0 && (
        <div className="jav-vars-cols" aria-hidden>
          <span>Nombre</span>
          <span>Escala</span>
          <span>Valor · Base</span>
        </div>
      )}

      <div className="jav-vars-list">
        {adding !== null && <NewVariable key={`${docId}/${adding}`} doc={doc} prefix={adding} onDone={() => setAdding(null)} />}

        {shown.length === 0 && (
          <p className="jav-vars-empty">{q ? `Nada coincide con «${query}».` : "Este documento no tiene variables todavía."}</p>
        )}

        {loose.length > 0 && <VariableGroups rows={loose} />}

        {axisSections.map((s) => (
          <VariableTable key={s.axis!.id} axis={s.axis} rows={s.rows} filtering={!!q} renameAxis={s.axis!.id === pendingAxis} onRenameShown={renameShown} />
        ))}
      </div>

      <div className="jav-vars-foot">
        <button type="button" className="jav-raised jav-vars-foot-btn" aria-expanded={adding !== null} onClick={() => setAdding(adding === null ? "" : null)}>
          <Plus size={13} aria-hidden />
          Nueva variable
        </button>
        <AddAxis doc={doc} onAdd={setPendingAxis} />
      </div>
    </div>
  );
}

/**
 * Selector de colección (Pen ha4WG · «Collection Select»): las colecciones son prefijos de los nombres, así que elegir
 * una solo filtra la vista; no cambia el documento.
 */
function CollectionMenu({ label, count, collections, active, total, onPick }: {
  label: string;
  count: number;
  collections: { name: string; count: number }[];
  active: string | null;
  total: number;
  onPick: (c: string | null) => void;
}) {
  const options: { value: string | null; text: string; count: number }[] = [
    { value: null, text: "Todas las variables", count: total },
    ...collections.map((c) => ({ value: c.name, text: c.name || "Sin colección", count: c.count })),
  ];
  return (
    <Popover
      align="left"
      label="Colección"
      className="min-w-[220px]"
      trigger={() => (
        <button type="button" className="jav-raised jav-vars-collection" aria-label={`Colección: ${label}, ${count} ${count === 1 ? "variable" : "variables"}`}>
          <Layers size={13} aria-hidden className="jav-vars-collection-icon" />
          <span className="jav-vars-collection-name">{label}</span>
          <span className="jav-vars-collection-count">{count}</span>
          <ChevronsUpDown size={12} aria-hidden className="jav-vars-collection-chevrons" />
        </button>
      )}
    >
      {(close) =>
        options.map((o) => {
          const on = o.value === active;
          return (
            <button
              key={o.value ?? "*"}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              onClick={() => {
                close();
                onPick(o.value);
              }}
              className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors duration-150 motion-reduce:transition-none ${on ? "bg-panel-hi text-fg" : "text-fg hover:bg-field"}`}
            >
              <span className="min-w-0 flex-1 truncate">{o.text}</span>
              <span className="shrink-0 text-[11px] text-muted tabular-nums">{o.count}</span>
            </button>
          );
        })
      }
    </Popover>
  );
}

/**
 * «Añadir eje» del pie. Sin ejes ofrece también «Claro y oscuro» (crea «Modo» y pasa a él los colores); con ejes,
 * crea «Eje N» con dos modos. Ambos en un solo commit, que se puede deshacer.
 */
function AddAxis({ doc, onAdd }: { doc: JavDocument; onAdd: (axisId: string) => void }) {
  const full = (doc.themes?.length ?? 0) >= MAX_AXES;
  const addAxis = () => {
    const { patch, axisId } = newAxisPatch(doc);
    onAdd(axisId);
    sendPatch(patch);
  };
  const button = (props: Record<string, unknown> = {}) => (
    <button
      type="button"
      className="jav-raised jav-vars-foot-btn"
      aria-disabled={full || undefined}
      data-tip={full ? "Máximo 4 ejes" : "Crea un eje de tema con sus modos. Se puede deshacer"}
      {...props}
    >
      <Columns2 size={13} aria-hidden />
      Añadir eje
    </button>
  );
  if ((doc.themes?.length ?? 0) > 0) return button({ onClick: () => !full && addAxis() });
  return (
    <Popover align="right" side="top" label="Añadir eje" className="min-w-[220px]" trigger={() => button()}>
      {(close) => (
        <>
          <button type="button" role="menuitem" onClick={() => { close(); sendPatch(addLightDarkPatch(doc)); }}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none">
            <SunMoon size={13} aria-hidden className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">Claro y oscuro</span>
          </button>
          <button type="button" role="menuitem" onClick={() => { close(); addAxis(); }}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none">
            <Columns2 size={13} aria-hidden className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">Eje vacío con dos modos</span>
          </button>
        </>
      )}
    </Popover>
  );
}

const NO_AXIS = "";

function NewVariable({ doc, prefix, onDone }: { doc: JavDocument; prefix: string; onDone: () => void }) {
  const taken = doc.variables;
  const axes = doc.themes ?? [];
  const [name, setName] = useState(prefix);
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
    // Sin conexión el formulario se queda abierto con lo escrito.
    if (!setVariables({ [clean]: { type, value: parsed.value, ...(axis ? { axis: axis.id } : {}) } })) return;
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
      className="mb-2 flex animate-fade-in flex-col gap-2 rounded-xl border border-line bg-canvas/50 p-2.5 motion-reduce:animate-none"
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
        className="h-8 rounded-lg bg-field px-2.5 font-mono text-[12px] text-fg outline-none placeholder:font-sans placeholder:text-muted focus-visible:outline-focus"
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
          <label className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-line has-[:focus-visible]:outline-focus" style={{ background: HEX_RE.test(value) ? value : "transparent" }}>
            <input type="color" aria-label="Elegir color" className="absolute inset-0 cursor-pointer opacity-0" value={pickerHex(value) ?? "#5b4bff"} onChange={(e) => setValue(e.target.value.toUpperCase())} />
          </label>
        )}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={valueLabel}
          placeholder={type === "string" ? "Valor o $variable" : undefined}
          spellCheck={false}
          className="h-8 min-w-0 flex-1 rounded-lg bg-field px-2.5 font-mono text-[12px] text-fg outline-none focus-visible:outline-focus"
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
