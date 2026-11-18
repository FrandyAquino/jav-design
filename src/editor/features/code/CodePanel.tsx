import { Check, Copy, TriangleAlert } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { exportCode, type CodeResult } from "../../../core/export/code.ts";
import { codeRoots } from "../../../core/export/exportHtml.ts";
import { iconRefsIn } from "../../../core/render/iconRefs.ts";
import { preloadIconGlyphs, type IconResolver } from "../../../core/render/iconSets.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Field, Section, Segmented, SelectInput, Switch } from "../../ui/fields.tsx";
import {
  EMPTY_MESSAGE,
  FORMAT_OPTIONS,
  LAYER_ATTRS_OPTIONS,
  SCOPE_OPTIONS,
  clipCode,
  clippedNotice,
  formatBytes,
  targetFor,
  type CodePrefs,
  type CodeScope,
} from "./codeModel.ts";
import { loadCodePrefs, saveCodePrefs } from "./codePrefs.ts";
import { SiteExport } from "./SiteExport.tsx";

type Outcome = { result: CodeResult; widened: boolean } | { error: string } | { loading: true } | null;

/**
 * Pestaña «Código» del panel derecho (spec 028 · D5): el código de la selección o de la página, calculado en el
 * editor con `exportCode`. Se calcula sobre el documento diferido para no frenar la edición; la vista se limita a
 * 400 KB y «Copiar» copia siempre el código completo.
 */
export default function CodePanel() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const [prefs, setPrefs] = useState<CodePrefs>(loadCodePrefs);
  const [scope, setScope] = useState<CodeScope>("selection");

  const deferredDoc = useDeferredValue(doc);
  const deferredSelection = useDeferredValue(selection);
  const stale = deferredDoc !== doc || deferredSelection !== selection;

  const plan = useMemo(() => (deferredDoc ? targetFor(deferredDoc, deferredSelection, pageId, scope) : null), [deferredDoc, deferredSelection, pageId, scope]);

  // Spec 033 · D9: los iconos de Material y Phosphor salen de sus trazados, que se precargan antes de exportar.
  // El resolutor lee la caché común de glifos: el último sirve para todo lo ya cargado.
  const iconRefs = useMemo(() => {
    if (!deferredDoc || !plan) return [];
    try {
      return iconRefsIn(deferredDoc, codeRoots(deferredDoc, plan.target).roots.map((r) => r.node)).filter((r) => r.set !== "lucide");
    } catch {
      return [];
    }
  }, [deferredDoc, plan]);
  const iconKey = iconRefs.map((r) => `${r.set}:${r.name}`).join("\n");
  const [icons, setIcons] = useState<{ key: string; resolve: IconResolver | null; error?: string } | null>(null);
  const [iconAttempt, setIconAttempt] = useState(0);
  const iconsReady = !iconKey || icons?.key === iconKey;
  useEffect(() => {
    if (!iconKey || icons?.key === iconKey) return;
    let alive = true;
    preloadIconGlyphs(iconRefs).then(
      (resolve) => alive && setIcons({ key: iconKey, resolve }),
      (err: unknown) => alive && setIcons((prev) => ({ key: iconKey, resolve: prev?.resolve ?? null, error: err instanceof Error ? err.message : String(err) })),
    );
    return () => {
      alive = false;
    };
    // iconRefs cambia de identidad con cada documento; iconKey es lo que importa.
  }, [iconKey, iconAttempt]);

  const outcome = useMemo<Outcome>(() => {
    if (!deferredDoc || !plan) return null;
    if (iconsReady && icons?.key === iconKey && icons.error) return { error: `no se pudieron cargar los iconos: ${icons.error}` };
    try {
      const resolver = iconKey ? (icons?.resolve ?? undefined) : undefined;
      return { result: exportCode(deferredDoc, plan.target, prefs.format, prefs.options, resolver), widened: plan.widened };
    } catch (err) {
      // Faltan glifos que aún se están cargando: en un momento se vuelve a calcular.
      if (!iconsReady) return { loading: true };
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [deferredDoc, plan, prefs, icons, iconKey, iconsReady]);

  const update = (next: CodePrefs) => {
    setPrefs(next);
    saveCodePrefs(next);
  };
  const setOption = <K extends keyof CodePrefs["options"]>(key: K, value: CodePrefs["options"][K]) =>
    update({ ...prefs, options: { ...prefs.options, [key]: value } });

  const html = prefs.format !== "react-tailwind";
  if (!doc) return null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0">
        <Section title="Código">
          <SelectInput label="Formato" value={prefs.format} options={FORMAT_OPTIONS} onChange={(format) => update({ ...prefs, format })} />
          <Segmented label="Alcance" value={scope} options={SCOPE_OPTIONS.map((o) => ({ ...o }))} onChange={setScope} />
          <Switch
            label="Documento completo"
            tip={html ? "Con <!doctype>, <head>, fuentes y scripts. Si no, solo el fragmento" : "Con el import del tema como comentario de uso"}
            checked={prefs.options.fullDocument}
            onChange={(v) => setOption("fullDocument", v)}
          />
          <Switch
            label="Incluir imágenes"
            tip="Imágenes en línea como data:. Si no, se enlazan a ./assets/ y el aviso lista los archivos"
            checked={prefs.options.assets}
            onChange={(v) => setOption("assets", v)}
          />
          <Field label="Atributos" title="Atributos de capa: data-layer con el nombre o data-jav-id con el id">
            <div className="min-w-0 flex-1">
              <Segmented
                label="Atributos de capa"
                value={prefs.options.layerAttrs}
                options={LAYER_ATTRS_OPTIONS.map((o) => ({ ...o }))}
                onChange={(v) => setOption("layerAttrs", v)}
              />
            </div>
          </Field>
        </Section>
      </div>
      <CodeView outcome={outcome} stale={stale} retry={icons?.error ? () => { setIcons(null); setIconAttempt((n) => n + 1); } : undefined} />
      <SiteExport />
    </div>
  );
}

function CodeView({ outcome, stale, retry }: { outcome: Outcome; stale: boolean; retry?: () => void }) {
  const clip = useMemo(() => (outcome && "result" in outcome ? clipCode(outcome.result.code) : null), [outcome]);

  if (!outcome) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-[12px] leading-snug text-muted">{EMPTY_MESSAGE}</p>
      </div>
    );
  }
  if ("loading" in outcome) {
    return (
      <div className="px-4 py-3.5">
        <p role="status" className="text-[11px] leading-snug text-muted">
          Cargando iconos…
        </p>
      </div>
    );
  }
  if ("error" in outcome) {
    return (
      <div className="px-4 py-3.5">
        <p role="alert" className="text-[11px] leading-snug text-danger">
          No pude generar el código: {outcome.error}
        </p>
        {retry && <button type="button" onClick={retry} className="mt-2 h-7 rounded-md bg-field px-2.5 text-[12px] text-fg hover:bg-panel-hi focus-visible:outline-2 focus-visible:outline-accent">Reintentar</button>}
      </div>
    );
  }
  const { result, widened } = outcome;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 py-3">
      <div className="flex shrink-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-hi" data-tip={result.filename}>
          {result.filename}
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted">{formatBytes(clip?.bytes ?? 0)}</span>
        {result.css && <CopyButton text={result.css} label="Copiar CSS" what="el CSS" />}
        <CopyButton text={result.code} label="Copiar" what="el código" primary />
      </div>
      {widened && <p className="shrink-0 text-[11px] leading-snug text-muted">Dentro de una instancia: se muestra la instancia entera.</p>}
      <pre
        data-text-region
        tabIndex={0}
        aria-label={`Código: ${result.filename}`}
        aria-busy={stale || undefined}
        className={`min-h-0 flex-1 overflow-auto rounded-md border border-line bg-canvas p-2.5 font-mono text-[11.5px] leading-[1.5] text-fg transition-opacity duration-150 motion-reduce:transition-none ${
          stale ? "opacity-60" : ""
        }`}
      >
        <code>{clip?.text}</code>
      </pre>
      {clip?.clipped && <p className="shrink-0 text-[11px] leading-snug text-muted">{clippedNotice(clip)}</p>}
      {result.warnings.length > 0 && (
        <ul aria-label="Avisos" className="flex max-h-28 shrink-0 flex-col gap-1 overflow-y-auto">
          {result.warnings.map((w, i) => (
            <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-muted">
              <TriangleAlert size={12} aria-hidden className="mt-px shrink-0" />
              <span className="min-w-0 break-words">{w}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Copia al portapapeles con «Copiado» breve; el texto completo, no lo recortado de la vista. */
function CopyButton({ text, label, what, primary = false }: { text: string; label: string; what: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      showError(`No pude copiar ${what}. Tu navegador no dio permiso para usar el portapapeles.`);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
        primary ? "bg-accent text-white hover:bg-accent-hi" : "bg-field text-fg hover:bg-panel-hi"
      }`}
    >
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      {copied ? "Copiado" : label}
    </button>
  );
}
