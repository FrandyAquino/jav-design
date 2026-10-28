import { Check, Copy, Hash, Plus, Search, Trash2, X } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented, useDraft } from "../../ui/fields.tsx";

const GROUPS: { type: Variable["type"]; label: string }[] = [
  { type: "color", label: "Colores" },
  { type: "number", label: "Medidas" },
  { type: "string", label: "Texto" },
];

const NAME_RE = /^[\w.-]+$/;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function VariablesPanel() {
  const doc = useEditor((s) => s.doc);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const entries = useMemo(() => Object.entries(doc?.variables ?? {}).sort(([a], [b]) => a.localeCompare(b)), [doc?.variables]);
  if (!doc) return null;

  const q = query.trim().toLowerCase();
  const shown = q ? entries.filter(([k, v]) => k.toLowerCase().includes(q) || v.description?.toLowerCase().includes(q) || String(v.value).toLowerCase().includes(q)) : entries;

  return (
    <div className="flex flex-col">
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
            <button aria-label="Limpiar búsqueda" onClick={() => setQuery("")} className="hover:text-fg">
              <X size={12} />
            </button>
          )}
        </label>
        <button
          data-tip="Nueva variable"
          aria-label="Nueva variable"
          aria-expanded={adding}
          onClick={() => setAdding(!adding)}
          className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors ${adding ? "bg-panel-hi text-fg" : "bg-accent text-white hover:bg-accent-hi"}`}
        >
          <Plus size={15} className={`transition-transform duration-150 ${adding ? "rotate-45" : ""}`} />
        </button>
      </div>

      {adding && <NewVariable taken={doc.variables} onDone={() => setAdding(false)} />}

      {shown.length === 0 && (
        <p className="px-4 py-6 text-center text-[12px] text-muted">{q ? `Nada coincide con «${query}».` : "Este documento no tiene variables todavía."}</p>
      )}

      {GROUPS.map((g) => {
        const rows = shown.filter(([, v]) => v.type === g.type);
        if (rows.length === 0) return null;
        return (
          <section key={g.type} className="px-1.5 pt-3 pb-1">
            <h3 className="mb-1 flex items-center gap-1.5 px-2 text-[11.5px] font-semibold text-fg">
              {g.label}
              <span className="font-normal text-muted tabular-nums">{rows.length}</span>
            </h3>
            {rows.map(([key, v]) => (
              <VariableRow key={key} name={key} variable={v} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function VariableRow({ name, variable: v }: { name: string; variable: Variable }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const commit = (value: Variable["value"]) => setVariables({ [name]: { ...v, value } });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`$${name}`);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      // Sin permiso de portapapeles.
    }
  };

  // Rejilla fija: muestra · nombre y descripción · valor · borrar. El valor siempre cae en la misma columna.
  return (
    <div className="group grid grid-cols-[28px_minmax(0,1fr)_88px] items-center gap-x-2.5 rounded-lg px-2 py-1.5 hover:bg-field focus-within:bg-field">
      <Preview name={name} variable={v} onColor={(hex) => commit(hex)} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-0.5">
          <span className="truncate font-mono text-[12px] leading-tight text-fg" data-tip={`$${name}`}>
            {name}
          </span>
          <RowAction label={copied ? "Copiado" : `Copiar $${name}`} onClick={copy} active={copied}>
            {copied ? <Check size={11} /> : <Copy size={11} />}
          </RowAction>
          <RowAction label={`Borrar $${name}`} hint={`Borrar $${name}. Se puede deshacer`} onClick={() => setVariables({ [name]: null })} danger>
            <Trash2 size={11} />
          </RowAction>
        </div>
        {v.description && (
          <div className="mt-0.5 truncate text-[11px] leading-tight text-muted" data-tip={v.description}>
            {v.description}
          </div>
        )}
      </div>
      {v.type === "color" && <HexInput value={String(v.value)} onCommit={commit} />}
      {v.type === "number" && <NumberValue value={Number(v.value)} onCommit={commit} />}
      {v.type === "string" && <TextValue value={String(v.value)} onCommit={commit} />}
    </div>
  );
}

/** Acción pequeña de la fila: visible al pasar el ratón o con foco de teclado. */
function RowAction({ label, hint, onClick, active = false, danger = false, children }: { label: string; hint?: string; onClick: () => void; active?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      data-tip={hint ?? label}
      aria-label={label}
      onClick={onClick}
      className={`grid size-5 shrink-0 place-items-center rounded transition-opacity hover:bg-panel-hi focus-visible:opacity-100 ${
        active ? "text-ok opacity-100" : `text-muted opacity-0 group-hover:opacity-100 ${danger ? "hover:text-danger" : "hover:text-fg"}`
      }`}
    >
      {children}
    </button>
  );
}

/** Muestra visual del valor: muestra de color, esquina con el radio o barra con el espacio. */
function Preview({ name, variable: v, onColor }: { name: string; variable: Variable; onColor: (hex: string) => void }) {
  const box = "relative grid size-7 shrink-0 place-items-center overflow-hidden rounded-md border border-line";
  if (v.type === "color") {
    const value = String(v.value);
    return (
      <label className={`${box} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent`} style={{ background: value }}>
        <input
          type="color"
          aria-label={`Color de $${name}`}
          data-tip="Cambiar color"
          className="absolute inset-0 cursor-pointer opacity-0"
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"}
          onChange={(e) => onColor(e.target.value.toUpperCase())}
        />
      </label>
    );
  }
  if (v.type === "number" && /radius|radio|round/i.test(name)) {
    // Escala proporcional para que sm, md y lg se distingan a simple vista.
    const r = Math.min(16, Math.round(Number(v.value) * 0.55));
    return (
      <span className={`${box} bg-field`}>
        <span className="absolute top-2 left-2 size-5 border-t-[1.5px] border-l-[1.5px] border-fg/60" style={{ borderTopLeftRadius: r }} />
      </span>
    );
  }
  if (v.type === "number" && /space|gap|padding|spacing/i.test(name)) {
    const w = Math.max(2, Math.min(Number(v.value) / 2, 20));
    return (
      <span className={`${box} bg-field`}>
        <span className="h-3 rounded-[2px] bg-accent/70" style={{ width: w }} />
      </span>
    );
  }
  return (
    <span className={`${box} bg-field text-muted`}>
      <Hash size={12} />
    </span>
  );
}

function HexInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const draft = useDraft(value, (raw) => {
    const t = raw.trim();
    const hex = t.startsWith("#") ? t : `#${t}`;
    if (HEX_RE.test(hex)) onCommit(hex.toUpperCase());
  });
  return (
    <input
      aria-label="Valor hexadecimal"
      spellCheck={false}
      className="h-7 w-full min-w-0 rounded-md bg-field px-2 text-right font-mono text-[11.5px] text-fg uppercase outline-none group-hover:bg-panel-hi focus:ring-2 focus:ring-accent/60"
      {...draft}
    />
  );
}

function NumberValue({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const draft = useDraft(String(value), (raw) => {
    const n = Number.parseFloat(raw);
    if (Number.isFinite(n)) onCommit(n);
  });
  return (
    <label className="flex h-7 w-full min-w-0 items-center rounded-md bg-field px-2 group-hover:bg-panel-hi focus-within:ring-2 focus-within:ring-accent/60">
      <input aria-label="Valor" inputMode="decimal" className="w-full min-w-0 bg-transparent text-right font-mono text-[11.5px] text-fg tabular-nums outline-none" {...draft} />
      <span className="pl-1 text-[11px] text-muted group-hover:text-muted-hi">px</span>
    </label>
  );
}

function TextValue({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  return <input aria-label="Valor" data-tip={value} className="h-7 w-full min-w-0 truncate rounded-md bg-field px-2 text-right font-mono text-[11.5px] text-fg outline-none group-hover:bg-panel-hi focus:ring-2 focus:ring-accent/60" {...useDraft(value, onCommit)} />;
}

function NewVariable({ taken, onDone }: { taken: Record<string, Variable>; onDone: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<Variable["type"]>("color");
  const [value, setValue] = useState("#5B4BFF");
  const clean = name.trim().replace(/^\$/, "");
  const error: ReactNode = !clean
    ? null
    : !NAME_RE.test(clean)
      ? "Solo letras, números, puntos, guiones y _"
      : taken[clean]
        ? `$${clean} ya existe`
        : type === "color" && !HEX_RE.test(value.trim())
          ? "Color en formato #RRGGBB"
          : type === "number" && !Number.isFinite(Number.parseFloat(value))
            ? "Escribe un número"
            : null;
  const canAdd = !!clean && !error;

  const add = () => {
    if (!canAdd) return;
    const parsed = type === "number" ? Number.parseFloat(value) : type === "color" ? value.trim().toUpperCase() : value;
    setVariables({ [clean]: { type, value: parsed } });
    onDone();
  };

  const changeType = (t: Variable["type"]) => {
    setType(t);
    setValue(t === "color" ? "#5B4BFF" : t === "number" ? "8" : "");
  };

  return (
    <form
      className="mx-3 mt-3 flex flex-col gap-2 rounded-xl border border-line bg-canvas/50 p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="nombre, p. ej. jav.brand"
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
      <div className="flex items-center gap-2">
        {type === "color" && (
          <label className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-line has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent" style={{ background: HEX_RE.test(value) ? value : "transparent" }}>
            <input type="color" aria-label="Elegir color" className="absolute inset-0 cursor-pointer opacity-0" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#5b4bff"} onChange={(e) => setValue(e.target.value.toUpperCase())} />
          </label>
        )}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Valor"
          placeholder={type === "string" ? "Valor" : undefined}
          className="h-8 min-w-0 flex-1 rounded-lg bg-field px-2.5 font-mono text-[12px] text-fg outline-none focus:ring-2 focus:ring-accent/60"
        />
        <button
          type="submit"
          disabled={!canAdd}
          data-tip-key={canAdd ? "↵" : undefined}
          data-tip={canAdd ? "Añadir variable" : clean ? "Corrige el error para añadir" : "Escribe un nombre para añadir"}
          className="h-8 shrink-0 rounded-lg bg-accent px-3 text-[12px] font-medium text-white transition-colors hover:bg-accent-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent"
        >
          Añadir
        </button>
      </div>
      {error && <p className="text-[11px] text-danger">{error}</p>}
    </form>
  );
}
