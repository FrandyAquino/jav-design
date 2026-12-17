import { Check, Copy, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ThemeAxis, Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { AxisMenu, ModeHeader, VariableAxisMenu } from "./ThemeMenus.tsx";
import { VariableCell } from "./VariableCell.tsx";

export const TYPE_GROUPS: { type: Variable["type"]; label: string }[] = [
  { type: "color", label: "Colores" },
  { type: "number", label: "Medidas" },
  { type: "string", label: "Texto" },
];

// Rejilla de la tabla (px): nombre mínimo, ancho de cada columna de modo, separación y padding de fila.
const NAME_MIN = 96;
const NAME_STICKY = 120;
// 84 y no 76: un hex de 7 caracteres cabe sin truncar junto a la muestra. Los cortes de la spec se
// mantienen (2 modos sin scroll a 340 px, 6 a 680 px).
const COL = 84;
// «Sin tema» tiene una sola columna: más ancha, para valores de texto.
const SINGLE_COL = 112;
const GAP = 8;
const PAD = 8;

// Mientras hay un menú, diálogo, lista o error abiertos, la barra de scroll horizontal (8 px) se oculta: si no,
// quedaría 280 px más abajo, encima de las filas de la sección siguiente. El margen compensa sus 8 px.
const OVERLAY_ROOM =
  "[&:has([aria-expanded=true],[role=alert],[role=status],[role=dialog])]:-mb-[272px] [&:has([aria-expanded=true],[role=alert],[role=status],[role=dialog])]:pb-[280px] [&:has([aria-expanded=true],[role=alert],[role=status],[role=dialog])]:[scrollbar-width:none]";

/** Ancho que necesita la tabla sin scroll: nombre + columnas + padding de la fila. */
export const tableWidth = (columns: number, col = COL) => NAME_MIN + columns * (col + GAP) + PAD * 2;

/**
 * ¿Hay que hacer scroll horizontal? Si no caben las columnas, la sección hace scroll y la columna del
 * nombre queda fija. `scrolled` pinta el borde de la columna fija solo cuando hay contenido debajo.
 */
function useOverflow(columns: number, col: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const next = el.clientWidth < tableWidth(columns, col);
      setOverflow(next);
      if (!next) setScrolled(false);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [columns, col]);
  return { ref, overflow, scrolled, onScroll: (e: React.UIEvent<HTMLDivElement>) => setScrolled(e.currentTarget.scrollLeft > 0) };
}

/**
 * Sección de la tabla de variables: un eje con una columna por modo, o «Sin tema» (`axis` null) con una
 * sola columna «Valor». Dentro, subgrupos Colores / Medidas / Texto.
 */
export function VariableTable({
  axis,
  rows,
  filtering,
  renameAxis = false,
  onRenameShown,
}: {
  axis: ThemeAxis | null;
  rows: [string, Variable][];
  filtering: boolean;
  /** Eje recién creado con «Añadir eje»: abre su diálogo de renombrar al montarse. */
  renameAxis?: boolean;
  /** El diálogo de renombrar de `renameAxis` ya se presentó: quien lo pidió puede olvidarlo. */
  onRenameShown?: () => void;
}) {
  const modes = axis ? axis.modes : null;
  const columns = modes ? modes.length : 1;
  const col = modes ? COL : SINGLE_COL;
  const { ref, overflow, scrolled, onScroll } = useOverflow(columns, col);
  const grid: CSSProperties = {
    gridTemplateColumns: `${overflow ? `${NAME_STICKY}px` : `minmax(${NAME_MIN}px,1fr)`} repeat(${columns}, ${col}px)`,
  };
  // Primera columna: fija al hacer scroll, con el fondo de la fila para tapar lo que pasa por debajo.
  const nameCell = overflow
    ? `sticky left-0 z-[1] self-stretch flex flex-col justify-center bg-panel pl-2 rounded-l-lg group-hover:bg-field group-focus-within:bg-field transition-[background-color] duration-150 motion-reduce:transition-none ${scrolled ? "border-r border-line" : ""}`
    : "relative pl-2";
  const title = axis ? axis.name : "Sin tema";

  return (
    <section aria-label={axis ? `Tema «${axis.name}»` : "Sin tema"} className="border-t border-line px-1.5 pt-1 pb-2 first:border-t-0">
      <div className="flex h-8 min-w-0 items-center gap-1.5 px-2">
        <h2 className="min-w-0 truncate text-[11.5px] font-semibold text-fg" data-tip={title}>
          {title}
        </h2>
        <span className="shrink-0 text-[11.5px] text-muted tabular-nums">{axis ? `${columns} ${columns === 1 ? "modo" : "modos"}` : rows.length}</span>
        {axis && (
          <div className="ml-auto shrink-0">
            <AxisMenu axis={axis} autoRename={renameAxis} onAutoRename={onRenameShown} />
          </div>
        )}
      </div>

      {/*
        Con scroll horizontal el contenedor también recorta en vertical: mientras hay un menú, diálogo, lista
        de alias o error abiertos (todos `absolute`), se le da hueco abajo con un margen negativo que lo
        compensa, así el contenido de debajo no se mueve.
      */}
      <div ref={ref} onScroll={onScroll} className={overflow ? `overflow-x-auto overscroll-x-contain ${OVERLAY_ROOM}` : ""}>
        <div className={overflow ? "w-max min-w-full" : ""}>
          <div className="group grid h-7 items-center gap-x-2 pr-2 text-[11px] font-medium text-muted" style={grid}>
            <span className={`${overflow ? `sticky left-0 z-[1] flex h-full items-center bg-panel pl-2 ${scrolled ? "border-r border-line" : ""}` : "pl-2"}`}>
              Nombre
            </span>
            {modes && axis ? (
              modes.map((mode, i) => (
                <div key={mode.id} className="min-w-0">
                  <ModeHeader axis={axis} mode={mode} index={i} />
                </div>
              ))
            ) : (
              <span className="px-1.5">
                Valor
              </span>
            )}
          </div>

          {rows.length === 0 && !filtering && <p className="px-2 py-2 text-[11px] text-muted">Ninguna variable usa este tema todavía.</p>}

          {TYPE_GROUPS.map((g) => {
            const group = rows.filter(([, v]) => v.type === g.type);
            if (group.length === 0) return null;
            return (
              <div key={g.type} className="pt-1.5">
                <h3 className={`mb-0.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-fg ${overflow ? "sticky left-0 w-max pl-2" : "px-2"}`}>
                  {g.label}
                  <span className="font-normal text-muted tabular-nums">{group.length}</span>
                </h3>
                {group.map(([name, v]) => (
                  <div
                    key={name}
                    className="group grid min-h-7 items-center gap-x-2 rounded-lg py-1 pr-2 transition-colors duration-150 hover:bg-field focus-within:bg-field motion-reduce:transition-none"
                    style={grid}
                  >
                    <div className={`min-w-0 ${nameCell}`}>
                      <NameCell name={name} variable={v} />
                    </div>
                    {modes && axis ? (
                      modes.map((mode) => (
                        <div key={mode.id} className="min-w-0">
                          <VariableCell name={name} variable={v} axis={axis} mode={mode} />
                        </div>
                      ))
                    ) : (
                      <div className="min-w-0">
                        <VariableCell name={name} variable={v} axis={null} mode={null} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** Nombre con sus acciones (copiar, tema, borrar). `label`/`row`: texto corto y estilo de la lista por grupos (Pen ha4WG · «Var Text»). */
export function NameCell({ name, variable: v, label, row = false }: { name: string; variable: Variable; label?: string; row?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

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

  return (
    <>
      <span className={row ? "jav-var-name" : "block min-w-0 truncate font-mono text-[12px] leading-tight text-fg"} data-tip={`$${name}`}>
        {label ?? name}
      </span>
      {/*
        Acciones encima del final del nombre (no le quitan ancho cuando no se ven): aparecen al pasar por la
        fila, con foco dentro o con su menú abierto.
      */}
      <div className="pointer-events-none absolute top-1/2 right-0 flex -translate-y-1/2 items-center gap-1 rounded-md bg-field pl-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 motion-reduce:transition-none">
        <RowAction label={copied ? "Copiado" : `Copiar $${name}`} onClick={copy} active={copied}>
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </RowAction>
        <VariableAxisMenu name={name} variable={v} />
        <RowAction label={`Borrar $${name}`} hint={`Borrar $${name}. Se puede deshacer`} onClick={() => setVariables({ [name]: null })} danger>
          <Trash2 size={11} />
        </RowAction>
      </div>
      {v.description && (
        <div className={row ? "jav-var-desc" : "mt-0.5 truncate text-[11px] leading-tight text-muted"} data-tip={v.description}>
          {v.description}
        </div>
      )}
    </>
  );
}

const actionClass = "grid size-6 shrink-0 place-items-center rounded transition-[opacity,color,background-color] duration-150 hover:bg-panel-hi focus-visible:opacity-100 motion-reduce:transition-none";

/** Acción pequeña de la fila: visible al pasar el ratón o con foco de teclado. */
function RowAction({ label, hint, onClick, active = false, danger = false, children }: { label: string; hint?: string; onClick: () => void; active?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      data-tip={hint ?? label}
      aria-label={label}
      onClick={onClick}
      className={`${actionClass} ${active ? "text-ok opacity-100" : `text-muted opacity-0 group-hover:opacity-100 ${danger ? "hover:text-danger" : "hover:text-fg"}`}`}
    >
      {children}
    </button>
  );
}
