import { Check, ChevronDown, Ellipsis, Search, Upload, WifiOff } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fontUses } from "../../../core/model/fontsPatch.ts";
import { resolveValue } from "../../../core/render/resolve.ts";
import { GOOGLE_FONTS, googleFont, type FontCategory } from "../../../core/render/googleFonts.ts";
import { availableWeights, fontSource, usedFonts } from "../../../core/render/typography.ts";
import { readFontUsage } from "../../lib/fontUsage.ts";
import { DEFAULT_FONT } from "../../../core/render/style.ts";
import { ensurePreview } from "../../services/fonts.ts";
import { removeFonts, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Segmented, SelectInput } from "../../ui/fields.tsx";
import { FontUploadDialog } from "./FontUploadDialog.tsx";
import { CATEGORY_LABEL, CATEGORY_SHORT, buildFontList, previewsOffline, windowRows, type FontListRow, type FontOption, type FontOrigin } from "./fontPickerModel.ts";
import { nearestWeight, sourceTag } from "./textSectionModel.ts";

type Row = FontListRow | { kind: "note"; key: string; group: "google"; first: boolean };

const ROW_H = 32;
const OVERSCAN = 8;
const PREVIEW_DELAY = 120;
const PREVIEW_PARALLEL = 6;
const MAX_UPLOAD = 16;

/** Pila de la vista previa: la familia es un dato del catálogo o del documento (ya validado con `isSafeFont`). */
const previewStack = (family: string) => `"${family}", "Inter Variable", system-ui, sans-serif`;

/**
 * Selector de fuente del Inspector (spec 011 · B): disparador con aspecto de campo y `Popover` diálogo con búsqueda
 * (combobox), filtros, lista virtualizada por grupos y subida de fuentes propias. `onChange` recibe el peso más
 * cercano disponible si el actual no existe en la familia nueva.
 */
export function FontPicker({ value, weight, onChange }: { value: string | undefined; weight: number; onChange: (family: string, weight?: number) => void }) {
  const doc = useEditor((s) => s.doc)!;
  const [files, setFiles] = useState<File[] | null>(null);
  const isVar = typeof value === "string" && value.startsWith("$");
  const resolved = value === undefined ? DEFAULT_FONT : resolveValue(doc, value);
  const family = typeof resolved === "string" && resolved ? resolved : DEFAULT_FONT;
  const tag = isVar ? value : sourceTag(fontSource(doc, value));

  const choose = (next: string, known?: number[]) => {
    const latest = useEditor.getState().doc ?? doc;
    const w = nearestWeight(known ?? availableWeights(latest, next), weight);
    onChange(next, w !== weight ? w : undefined);
  };

  return (
    <Popover
      align="left"
      role="dialog"
      label={files ? "Nueva fuente" : "Elegir fuente"}
      className="flex w-[280px] flex-col overflow-hidden! p-0!"
      trigger={() => (
        <button
          type="button"
          aria-label={`Fuente: ${family}`}
          data-tip={family}
          className="flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent bg-field px-2 text-left text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus:border-accent motion-reduce:transition-none aria-expanded:border-accent"
        >
          <span className="min-w-0 flex-1 truncate">{family}</span>
          <span className={`max-w-[45%] shrink-0 truncate text-[11px] text-muted ${isVar ? "font-mono" : ""}`}>{tag}</span>
          <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
        </button>
      )}
    >
      {(close) =>
        files ? (
          <FontUploadDialog
            files={files}
            onCancel={() => setFiles(null)}
            onAdded={(added, weights) => {
              setFiles(null);
              // Segundo lote «Fuente»: la subida ya es su propio commit. Si la familia ya tenía otros pesos
              // en el documento, también cuentan.
              const latest = useEditor.getState().doc ?? doc;
              const before = Object.values(latest.fonts ?? {}).filter((f) => f.family.toLowerCase() === added.toLowerCase()).map((f) => f.weight);
              choose(added, [...new Set([...before, ...weights])]);
            }}
            onUnmount={() => setFiles(null)}
          />
        ) : (
          <FontList
            current={family}
            onPick={(f) => {
              close();
              if (f !== family || isVar) choose(f);
            }}
            onFiles={(list) => setFiles(list.slice(0, MAX_UPLOAD))}
          />
        )
      }
    </Popover>
  );
}

function FontList({ current, onPick, onFiles }: { current: string; onPick: (family: string) => void; onFiles: (files: File[]) => void }) {
  const doc = useEditor((s) => s.doc)!;
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState<FontOrigin>("all");
  const [category, setCategory] = useState<FontCategory | "all">("all");
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(320);
  const [menu, setMenu] = useState<{ family: string; ids: string[]; top: number } | null>(null);
  const previews = usePreviews();
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-o${i}`;

  const used = useMemo(() => [...readFontUsage(doc, usedFonts).keys()], [doc]);
  const list = useMemo(
    () =>
      buildFontList({
        used,
        documentFonts: doc.fonts ?? {},
        catalog: GOOGLE_FONTS,
        lookup: googleFont,
        query,
        origin,
        category: category === "all" ? undefined : category,
        defaultFamily: DEFAULT_FONT,
      }),
    [used, doc.fonts, query, origin, category],
  );
  const currentIndex = list.options.findIndex((o) => o.family.toLowerCase() === current.toLowerCase());
  const [active, setActive] = useState(Math.max(0, currentIndex));
  const activeIndex = Math.min(active, list.options.length - 1);
  // Sin conexión, bajo la cabecera de Google va una nota que ocupa dos filas (la lista virtual usa un solo alto).
  const rows = useMemo<Row[]>(() => {
    if (!previews.offline) return list.rows;
    const at = list.rows.findIndex((r) => r.kind === "header" && r.group === "google");
    if (at < 0) return list.rows;
    const note = (k: number): Row => ({ kind: "note", key: `note-${k}`, group: "google", first: k === 0 });
    return [...list.rows.slice(0, at + 1), note(0), note(1), ...list.rows.slice(at + 1)];
  }, [list, previews.offline]);
  const rowOf = useMemo(() => {
    const map = new Map<FontOption, number>();
    rows.forEach((r, i) => r.kind === "font" && map.set(r, i));
    return map;
  }, [rows]);
  const groupLabel = useMemo(() => new Map(list.rows.flatMap((r) => (r.kind === "header" ? [[r.group, r.label] as const] : []))), [list]);

  // Foco en la búsqueda al abrir, también con teclado (el Popover enfoca antes la opción marcada del filtro).
  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, []);

  // La fila actual a la vista al abrir.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    setViewH(el.clientHeight);
    const row = currentIndex >= 0 ? rowOf.get(list.options[currentIndex]) ?? 0 : 0;
    el.scrollTop = Math.max(0, row * ROW_H - el.clientHeight / 2 + ROW_H / 2);
    setScrollTop(el.scrollTop);
    // Solo al montar: después manda el usuario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollToOption = (i: number) => {
    const el = listRef.current;
    const opt = list.options[i];
    if (!el || !opt) return;
    const row = rowOf.get(opt) ?? 0;
    // La cabecera del grupo queda a la vista cuando la opción es la primera.
    const top = (rows[row - 1]?.kind === "header" ? row - 1 : row) * ROW_H;
    const bottom = (row + 1) * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  };

  const move = (i: number) => {
    if (list.options.length === 0) return;
    const next = Math.max(0, Math.min(list.options.length - 1, i));
    setActive(next);
    scrollToOption(next);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const keys: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };
    if (e.key in keys) {
      e.preventDefault();
      move(activeIndex + keys[e.key]);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      move(e.key === "Home" ? 0 : list.options.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const opt = list.options[activeIndex];
      if (opt) onPick(opt.family);
    }
  };

  const { start, end } = windowRows(scrollTop, ROW_H, viewH, rows.length, OVERSCAN);
  const visible = rows.slice(start, end);
  const slugKey = visible.flatMap((r) => (r.kind === "font" && r.slug && r.source === "google" ? [r.slug] : [])).join("|");
  const { request } = previews;
  useEffect(() => request(slugKey ? slugKey.split("|") : []), [slugKey, request]);

  // Filas visibles agrupadas para `role="group"`: cada grupo con su nombre aunque su cabecera esté fuera.
  const groups: { group: string; label: string; items: { row: Row; index: number }[] }[] = [];
  visible.forEach((row, k) => {
    const index = start + k;
    const last = groups[groups.length - 1];
    if (last?.group === row.group) last.items.push({ row, index });
    else groups.push({ group: row.group, label: groupLabel.get(row.group) ?? "", items: [{ row, index }] });
  });

  const openMenu = (family: string, ids: string[], target: HTMLElement) => {
    const panel = panelRef.current?.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    setMenu({ family, ids, top: r.bottom - (panel?.top ?? 0) + 4 });
  };

  return (
    <div ref={panelRef} className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-line p-2">
        <div className="relative flex items-center">
          <Search size={12} aria-hidden className="pointer-events-none absolute left-2 text-muted" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Buscar fuentes"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={list.options.length ? optionId(activeIndex) : undefined}
            placeholder="Buscar fuentes"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              if (listRef.current) listRef.current.scrollTop = 0;
              setScrollTop(0);
            }}
            onKeyDown={onKeyDown}
            className="h-7 w-full min-w-0 rounded-md border border-transparent bg-field pr-2 pl-6 text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus:border-accent motion-reduce:transition-none"
          />
        </div>
        <Segmented<FontOrigin>
          label="Origen"
          value={origin}
          onChange={(v) => {
            setOrigin(v);
            setActive(0);
          }}
          options={[
            { value: "all", label: "Todas" },
            { value: "document", label: "Documento" },
            { value: "google", label: "Google" },
          ]}
        />
        <SelectInput<FontCategory | "all">
          label="Categoría"
          value={category}
          onChange={(v) => {
            setCategory(v);
            setActive(0);
          }}
          options={[
            { value: "all", label: "Todas las categorías" },
            ...(Object.keys(CATEGORY_LABEL) as FontCategory[]).map((c) => ({ value: c, label: CATEGORY_LABEL[c] })),
          ]}
        />
      </div>

      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Fuentes"
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop);
          setMenu(null);
        }}
        className="relative min-h-[96px] flex-1 overflow-y-auto"
      >
        {list.options.length === 0 ? (
          <p role="status" className="px-3 py-6 text-center text-[12px] text-muted">
            {query.trim() ? `Ninguna fuente coincide con «${query.trim()}».` : "No hay fuentes con estos filtros."}
          </p>
        ) : (
          <div style={{ height: rows.length * ROW_H }} className="relative">
            {groups.map((g) => (
              <div key={`${g.group}-${g.items[0].index}`} role="group" aria-label={g.label.replace(" · ", ", ")}>
                {g.items.map(({ row, index }) => {
                  const style = { top: index * ROW_H, height: ROW_H };
                  if (row.kind === "header") {
                    return (
                      <div key={row.key} role="presentation" style={style} className="absolute inset-x-0 flex items-end px-3 pb-1 text-[11px] font-semibold text-muted tabular-nums">
                        {row.label}
                      </div>
                    );
                  }
                  if (row.kind === "note") {
                    return row.first ? (
                      <p key={row.key} role="status" style={{ top: index * ROW_H, height: ROW_H * 2 }} className="absolute inset-x-0 flex gap-1.5 px-3 pt-0.5 text-[11px] leading-snug text-muted">
                        <WifiOff size={12} aria-hidden className="mt-px shrink-0" />
                        <span>Sin conexión: las fuentes que no estén descargadas se verán con la de reserva.</span>
                      </p>
                    ) : null;
                  }
                  const i = list.options.indexOf(row);
                  const selected = row.family.toLowerCase() === current.toLowerCase();
                  const painted = row.source !== "google" || (row.slug !== undefined && previews.loaded.has(row.slug));
                  return (
                    <div key={row.key} role="presentation" style={style} className="absolute inset-x-0 px-1.5">
                      <div
                        id={optionId(i)}
                        role="option"
                        aria-selected={selected}
                        onPointerMove={() => i !== activeIndex && setActive(i)}
                        onClick={() => onPick(row.family)}
                        className={`flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 transition-colors duration-150 motion-reduce:transition-none ${
                          i === activeIndex ? "bg-panel-hi" : ""
                        } ${row.fontIds ? "pr-8" : ""}`}
                      >
                        <span className="w-3 shrink-0">{selected && <Check size={12} aria-hidden className="text-accent-soft" />}</span>
                        <span
                          className="min-w-0 flex-1 truncate text-[13px] leading-8 text-fg"
                          style={painted ? { fontFamily: previewStack(row.family) } : undefined}
                          data-tip={row.family}
                        >
                          {row.family}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted">
                          {row.category ? CATEGORY_SHORT[row.category] : row.source === "document" ? "Propia" : row.source === "system" ? "Sistema" : ""}
                        </span>
                      </div>
                      {row.fontIds && (
                        <button
                          type="button"
                          aria-label={`Opciones de «${row.family}»`}
                          aria-haspopup="menu"
                          aria-expanded={menu?.family === row.family}
                          onClick={(e) => (menu?.family === row.family ? setMenu(null) : openMenu(row.family, row.fontIds!, e.currentTarget))}
                          className="absolute top-1 right-2.5 grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
                        >
                          <Ellipsis size={12} aria-hidden />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-line p-2">
        <button
          type="button"
          data-tip="TTF, OTF, WOFF o WOFF2 de hasta 4 MB. Se guarda dentro del documento"
          onClick={() => fileRef.current?.click()}
          className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          <Upload size={13} aria-hidden /> Subir fuente…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          multiple
          tabIndex={-1}
          aria-hidden
          className="sr-only"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = "";
            if (picked.length) onFiles(picked);
          }}
        />
      </div>

      {menu && <FontMenu family={menu.family} ids={menu.ids} top={menu.top} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Menú «…» de una fuente propia: «Quitar del documento» (con aviso si la usan textos; se deshace con ⌘Z). */
function FontMenu({ family, ids, top, onClose }: { family: string; ids: string[]; top: number; onClose: () => void }) {
  const doc = useEditor((s) => s.doc)!;
  const ref = useRef<HTMLDivElement>(null);
  const uses = useMemo(() => fontUses(doc, family).length, [doc, family]);
  const tip = uses > 0 ? `${uses} ${uses === 1 ? "texto la usa" : "textos la usan"}: se verán con la de reserva. Se puede deshacer` : "Se puede deshacer";

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [onClose]);

  const remove = async () => {
    onClose();
    try {
      const { warnings } = await removeFonts(ids);
      pushToast({
        message: warnings[0] ?? `Quitaste «${family}» del documento.`,
        tone: "info",
        actions: [],
        duration: 6000,
        group: "fonts",
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Opciones de «${family}»`}
      style={{ top }}
      onKeyDown={(e) => e.key === "Tab" && onClose()}
      className="absolute right-2 z-10 min-w-[180px] origin-top-right animate-pop-in rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50 motion-reduce:animate-none"
    >
      <button
        type="button"
        role="menuitem"
        data-tip={tip}
        onClick={remove}
        className="flex h-7 w-full items-center rounded-md px-2 text-left text-[12px] text-danger transition-colors duration-150 hover:bg-field focus-visible:outline-offset-[-2px] motion-reduce:transition-none"
      >
        Quitar del documento
      </button>
    </div>
  );
}

/**
 * Vistas previas de Google para las filas visibles: tras 120 ms sin cambios, como mucho 6 a la vez.
 * `offline`: alguna no se pudo descargar (sin red y sin caché).
 */
function usePreviews() {
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(0);
  const wanted = useRef<string[]>([]);
  const done = useRef(new Set<string>());
  const running = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const pump = () => {
    while (running.current < PREVIEW_PARALLEL) {
      const slug = wanted.current.find((s) => !done.current.has(s));
      if (!slug) return;
      done.current.add(slug);
      running.current++;
      ensurePreview(slug)
        .then((ok) => {
          if (!alive.current) return;
          if (ok) setLoaded((prev) => new Set(prev).add(slug));
          else setFailed((n) => n + 1);
        })
        .catch(() => alive.current && setFailed((n) => n + 1))
        .finally(() => {
          running.current--;
          if (alive.current) pump();
        });
    }
  };

  // Estable: `pump` solo lee refs.
  const request = useCallback((slugs: string[]) => {
    wanted.current = slugs;
    clearTimeout(timer.current);
    timer.current = setTimeout(pump, PREVIEW_DELAY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const offline = previewsOffline(failed, loaded.size, typeof navigator === "undefined" || navigator.onLine);
  return { loaded, offline, request };
}
