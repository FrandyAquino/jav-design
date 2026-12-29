import { Code, Download, Image as ImageIcon, Palette, Plus, Type } from "lucide-react";
import { memo, useDeferredValue, useMemo, useState } from "react";
import { walk } from "../../../core/model/tree.ts";
import type { JavPage } from "../../../core/model/types.ts";
import { toHex } from "../../lib/color.ts";
import { activePage } from "../../lib/doc.ts";
import { renderResourcesOf } from "../../lib/renderResources.ts";
import { colorVariableName, mergeSwatches, pageColors, pageFonts, replaceColorOps, type PageSwatch } from "../../lib/pageStyles.ts";
import { sendOps, showError } from "../../services/net.ts";
import { clearPageGuides } from "../../state/canvasAidsActions.ts";
import { downloadExport, exportUrl } from "../../state/downloadExport.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, Field, Section, Switch, TextInput } from "../../ui/fields.tsx";
import { uiNameError } from "../layers/PagesPanel.tsx";

/** Filas que se ven antes de «Ver todos». */
const PREVIEW = 8;

const ROW =
  "group flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field focus-visible:bg-field motion-reduce:transition-none";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Selecciona capas sin repetir (un mismo nodo puede usar un color en relleno y borde). */
const selectIds = (ids: string[]) => useEditor.getState().setSelection([...new Set(ids)]);

/**
 * Pestaña Diseño sin selección: lo que vale para toda la página activa (como Figma con nada seleccionado).
 * Nombre, lienzo (fondo, cuadrícula, imanes), colores y tipografía en uso, y exportación de la página.
 */
export const PagePanel = memo(function PagePanel() {
  const docName = useEditor((s) => s.doc?.name ?? '');
  const page = useEditor((s) => activePage(s) ?? s.doc?.pages[0]);
  if (!page) return null;
  return (
    <div>
      <PageSection page={page} />
      <CanvasSection page={page} />
      <ColorsSection page={page} />
      <TypeSection page={page} />
      <ExportSection page={page} docName={docName} />
    </div>
  );
});

/*
 * Resúmenes de la página (recuentos, colores, tipografía): recorren todas sus capas. Con `useDeferredValue` se
 * calculan después de pintar el commit, no dentro de él: un agente que escribe en ráfaga no espera a este panel.
 */
function PageSection({ page }: { page: JavPage }) {
  const children = useDeferredValue(page.children);
  const counts = useMemo(() => {
    let layers = 0;
    let components = 0;
    walk(children, (n) => {
      layers++;
      if (n.reusable) components++;
    });
    return { frames: children.length, layers, components };
  }, [children]);
  const rename = (value: string) => {
    const doc = useEditor.getState().doc;
    if (!doc) return;
    const next = value.trim();
    if (next === page.name) return;
    const err = uiNameError(next, doc, page.id);
    if (err) showError(err);
    else sendOps([{ op: "renamePage", page: page.id, name: next }], "Renombrar página");
  };
  return (
    <Section title="Página" action={<span className="shrink-0 text-[12px] text-[var(--shell-faint)] tabular-nums">
      {[`${counts.frames} raíz`, plural(counts.layers, "capa", "capas"), counts.components ? plural(counts.components, "componente", "componentes") : null]
        .filter(Boolean)
        .join(" · ")}
    </span>}>
      <TextInput large value={page.name} onCommit={rename} placeholder="Nombre de la página" aria-label="Nombre de la página" />
    </Section>
  );
}

function CanvasSection({ page }: { page: JavPage }) {
  const showGrid = useEditor((s) => s.showGrid);
  const snap = useEditor((s) => s.snap);
  const rulers = useEditor((s) => s.showRulers);
  const pixel = useEditor((s) => s.pixelSnap);
  return (
    <Section title="Lienzo">
      <Field label="Fondo" title="Color del lienzo de esta página; sale en las capturas y en el HTML exportado">
        <ColorInput value={page.background} placeholder="Por defecto" onCommit={(v) => sendOps([{ op: "updatePage", page: page.id, props: { background: v } }], "Fondo de página")} />
      </Field>
      <Switch label="Cuadrícula de puntos" checked={showGrid} onChange={(v) => useEditor.getState().setShowGrid(v)} />
      <Switch label="Imanes" tip="Al mover, se alinea con los hermanos y el contenedor (⌘ los desactiva mientras arrastras)" checked={snap} onChange={(v) => useEditor.getState().setSnap(v)} />
      <Switch label="Reglas y guías" tip="⇧R · Arrastra desde una regla para crear una guía; suéltala en su regla para borrarla" checked={rulers} onChange={(v) => useEditor.getState().setShowRulers(v)} />
      <Switch label="Ajuste a píxeles" tip="⌘' · Mover, redimensionar y crear en píxeles enteros" checked={pixel} onChange={(v) => useEditor.getState().setPixelSnap(v)} />
      {!!page.guides?.length && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
          <span>{plural(page.guides.length, "guía", "guías")} en esta página</span>
          <button type="button" onClick={() => clearPageGuides()} className="rounded px-1 text-accent-soft outline-none hover:underline focus-visible:outline-focus">
            Borrar guías
          </button>
        </div>
      )}
    </Section>
  );
}

function ColorsSection({ page }: { page: JavPage }) {
  const resources = useDeferredValue(useEditor((s) => renderResourcesOf(s.doc)));
  const children = useDeferredValue(page.children);
  // toHex pinta en un canvas: una vez por color y por cambio de página, no en cada render de fila.
  const colors = useMemo(() => mergeSwatches(pageColors(resources, { children }), toHex), [resources, children]);
  const [all, setAll] = useState(false);
  const shown = all ? colors : colors.slice(0, PREVIEW);
  const loose = colors.filter((c) => !c.variable).length;
  return (
    <Section title={colors.length ? `Colores · ${colors.length}` : "Colores"}>
      {colors.length === 0 ? (
        <p className="jav-empty-note"><Palette size={14} aria-hidden />Esta página aún no usa colores.</p>
      ) : (
        <>
          {loose > 0 && (
            <p className="text-[11px] text-muted">
              {plural(loose, "color suelto", "colores sueltos")}: conviértelos en variables para reutilizarlos y que los agentes los respeten.
            </p>
          )}
          <ul className="-mx-1.5 flex flex-col">
            {shown.map((c) => (
              <ColorRow key={c.value} color={c} />
            ))}
          </ul>
          {colors.length > PREVIEW && (
            <button type="button" onClick={() => setAll(!all)} className="self-start text-[11px] text-accent-soft hover:underline">
              {all ? "Ver menos" : `Ver todos (${colors.length})`}
            </button>
          )}
        </>
      )}
    </Section>
  );
}

const ColorRow = memo(function ColorRow({ color }: { color: PageSwatch }) {
  const hex = color.hex;
  const label = color.variable ?? hex ?? color.value;
  const ids = color.uses.map((u) => u.id);
  const layers = new Set(ids).size;
  const createVariable = () => {
    const doc = useEditor.getState().doc;
    if (!hex || !doc) return;
    const name = colorVariableName(doc, hex);
    // Variable y usos en el mismo lote: un solo paso de deshacer y nada huérfano si falla.
    sendOps(replaceColorOps(doc, color, name), "Crear variable de color", { [name]: { type: "color", value: hex } });
  };
  return (
    <li className="flex min-w-0 items-center gap-1">
      <button type="button" className={ROW} data-tip={`Seleccionar ${plural(layers, "capa", "capas")} con ${label}`} onClick={() => selectIds(ids)}>
        <span aria-hidden className="size-4 shrink-0 rounded border border-line" style={{ background: color.resolved }} />
        <span className={`min-w-0 flex-1 truncate ${color.variable ? "" : "font-mono text-[11px]"}`}>{label}</span>
        <span className="shrink-0 text-[11px] text-muted tabular-nums">{layers}</span>
      </button>
      {hex && (
        <button
          type="button"
          aria-label={`Crear variable con ${hex}`}
          data-tip="Crear variable y usarla en estas capas"
          onClick={createVariable}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
        >
          <Plus size={13} aria-hidden />
        </button>
      )}
    </li>
  );
});

function TypeSection({ page }: { page: JavPage }) {
  const resources = useDeferredValue(useEditor((s) => renderResourcesOf(s.doc)));
  const children = useDeferredValue(page.children);
  const fonts = useMemo(() => pageFonts(resources, { children }), [resources, children]);
  const [all, setAll] = useState(false);
  const shown = all ? fonts : fonts.slice(0, PREVIEW);
  return (
    <Section title={fonts.length ? `Tipografía · ${fonts.length}` : "Tipografía"}>
      {fonts.length === 0 ? (
        <p className="jav-empty-note"><Type size={14} aria-hidden />Esta página aún no tiene textos.</p>
      ) : (
        <>
          <ul className="-mx-1.5 flex flex-col">
            {shown.map((f) => (
              <li key={`${f.family}|${f.size}|${f.weight}`}>
                <button type="button" className={ROW} data-tip={`Seleccionar ${plural(f.ids.length, "texto", "textos")}`} onClick={() => selectIds(f.ids)}>
                  <span aria-hidden className="w-6 shrink-0 text-center text-[13px] text-muted" style={{ fontWeight: f.weight }}>
                    Aa
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {f.family} <span className="text-muted tabular-nums">· {f.size} / {f.weight}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted tabular-nums">{f.ids.length}</span>
                </button>
              </li>
            ))}
          </ul>
          {fonts.length > PREVIEW && (
            <button type="button" onClick={() => setAll(!all)} className="self-start text-[11px] text-accent-soft hover:underline">
              {all ? "Ver menos" : `Ver todos (${fonts.length})`}
            </button>
          )}
        </>
      )}
    </Section>
  );
}

const safeFile = (name: string) => name.replace(/[^\p{L}\p{N} ._()-]/gu, "").trim() || "pagina";

function ExportSection({ page, docName }: { page: JavPage; docName: string }) {
  const [busy, setBusy] = useState(false);
  const empty = page.children.length === 0;
  const png = async () => {
    setBusy(true);
    const docId = useEditor.getState().docId;
    try {
      const { screenshot } = await import("../../services/screenshot.ts");
      if (useEditor.getState().docId !== docId) throw new Error("El documento cambió antes de la captura.");
      const shot = await screenshot({ page: page.id, scale: 2 });
      const a = document.createElement("a");
      a.href = `data:image/png;base64,${shot.data}`;
      a.download = `${safeFile(`${docName} - ${page.name}`)}.png`;
      a.click();
    } catch (err) {
      showError(`No se pudo exportar la página como PNG: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };
  const button =
    "jav-raised flex h-[34px] flex-1 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-45";
  const disabledTip = empty ? "La página está vacía" : undefined;
  return (
    <Section title="Exportar página" action={<Download size={14} aria-hidden className="text-[var(--shell-muted)]" />}>
      <div className="flex gap-2">
        <button
          type="button"
          className={button}
          // Con la página vacía sigue enfocable (anuncia aria-disabled y su motivo), pero no descarga. Va por
          // `fetch` + `blob:`: un enlace directo a /api/export lo cancela la app de escritorio.
          aria-disabled={empty || undefined}
          data-tip={disabledTip ?? "Página HTML autocontenida"}
          onClick={() => !empty && void downloadExport(exportUrl("html", { page: page.id }))}
        >
          <Code size={15} aria-hidden /> HTML
        </button>
        <button type="button" className={button} aria-disabled={empty || busy || undefined} data-tip={disabledTip ?? "Imagen PNG a 2×"} onClick={() => !empty && !busy && void png()}>
          <ImageIcon size={15} aria-hidden /> {busy ? "Exportando…" : "PNG"}
        </button>
      </div>
    </Section>
  );
}
