import { Atom, Check, Copy, File, FileCode, MousePointer2, TriangleAlert } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { exportCode, type CodeResult } from "../../../core/export/code.ts";
import { codeRoots } from "../../../core/export/exportHtml.ts";
import { iconRefsIn } from "../../../core/render/iconRefs.ts";
import { preloadIconGlyphs, type IconResolver } from "../../../core/render/iconSets.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { walk } from "../../../core/model/tree.ts";
import { Segmented, SelectInput, Switch } from "../../ui/fields.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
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

// El disparador muestra el nombre completo («React + Tailwind», Pen · «Framework Select»): hay sitio a 320 px.
const FORMAT_LABELS = FORMAT_OPTIONS.map(({ value, label }) => ({ value, label }));
const SCOPE_ICONS = { selection: MousePointer2, page: File } as const;
const SCOPE_ITEMS = SCOPE_OPTIONS.map((o) => {
  const Icon = SCOPE_ICONS[o.value];
  return { value: o.value, label: <><Icon size={12} aria-hidden />{o.label}</> };
});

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
  const roots = useMemo(() => {
    if (!deferredDoc || !plan) return [];
    try {
      return codeRoots(deferredDoc, plan.target).roots.map((r) => r.node);
    } catch {
      return [];
    }
  }, [deferredDoc, plan]);
  const iconRefs = useMemo(() => {
    if (!deferredDoc) return [];
    try {
      return iconRefsIn(deferredDoc, roots).filter((r) => r.set !== "lucide");
    } catch {
      return [];
    }
  }, [deferredDoc, roots]);
  // Nodos exportados para la cabecera del archivo (Pen · «File Meta»): un recorrido por cambio de destino.
  const nodeCount = useMemo(() => {
    let n = 0;
    walk(roots, () => {
      n++;
    });
    return n;
  }, [roots]);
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
      <div className="jav-code-format relative shrink-0">
        <Atom size={14} aria-hidden className="pointer-events-none absolute top-[10px] left-[10px] z-[1] text-[var(--shell-accent)]" />
        <SelectInput label="Formato" value={prefs.format} options={FORMAT_LABELS} onChange={(format) => update({ ...prefs, format })} />
      </div>
      <div className="jav-seg shrink-0">
        <Segmented label="Alcance" value={scope} options={SCOPE_ITEMS} onChange={setScope} />
      </div>
      <div className="jav-code-options flex shrink-0 flex-col gap-0.5 px-0.5">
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
        <div className="flex min-w-0 items-center gap-2.5" data-tip="Atributos de capa: data-layer con el nombre o data-jav-id con el id">
          <span aria-hidden className="w-[62px] shrink-0 text-[12px] leading-[15px] text-[var(--shell-muted)]">Atributos</span>
          <div className="jav-seg min-w-0 flex-1">
            <Segmented label="Atributos de capa" value={prefs.options.layerAttrs} options={LAYER_ATTRS_OPTIONS.map((o) => ({ ...o }))} onChange={(v) => setOption("layerAttrs", v)} />
          </div>
        </div>
      </div>
      <hr className="jav-divider mt-1" />
      <CodeView outcome={outcome} stale={stale} nodes={nodeCount} retry={icons?.error ? () => { setIcons(null); setIconAttempt((n) => n + 1); } : undefined} />
      <SiteExport />
    </div>
  );
}

function CodeView({ outcome, stale, nodes, retry }: { outcome: Outcome; stale: boolean; nodes: number; retry?: () => void }) {
  const clip = useMemo(() => (outcome && "result" in outcome ? clipCode(outcome.result.code) : null), [outcome]);

  if (!outcome) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-[12px] leading-snug text-[var(--shell-muted)]">{EMPTY_MESSAGE}</p>
      </div>
    );
  }
  if ("loading" in outcome) {
    return (
      <div className="flex-1 py-2">
        <p role="status" className="text-[11px] leading-snug text-[var(--shell-muted)]">
          Cargando iconos…
        </p>
      </div>
    );
  }
  if ("error" in outcome) {
    return (
      <div className="flex-1 py-2">
        <p role="alert" className="text-[11px] leading-snug text-[var(--shell-danger)]">
          No pude generar el código: {outcome.error}
        </p>
        {retry && <button type="button" onClick={retry} className="jav-btn mt-2">Reintentar</button>}
      </div>
    );
  }
  const { result, widened } = outcome;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex h-[30px] shrink-0 items-center gap-2">
        <FileCode size={14} aria-hidden className="shrink-0 text-[var(--shell-accent)]" />
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="truncate text-[13px] leading-4 font-semibold text-[var(--shell-ink)]" data-tip={result.filename}>
            {result.filename}
          </span>
          <span className="truncate text-[11px] leading-[13px] text-[var(--shell-faint)] tabular-nums">
            {formatBytes(clip?.bytes ?? 0)} · {nodes} {nodes === 1 ? "nodo" : "nodos"}
          </span>
        </div>
        {result.css && <CopyButton text={result.css} label="CSS" name="Copiar CSS" what="el CSS" />}
        <CopyButton text={result.code} label="Copiar" what="el código" primary />
      </div>
      {widened && <p className="shrink-0 text-[11px] leading-snug text-[var(--shell-muted)]">Dentro de una instancia: se muestra la instancia entera.</p>}
      <CodeBlock code={clip?.text ?? ""} label={`Código: ${result.filename}`} busy={stale} className={`flex-1 transition-opacity duration-150 motion-reduce:transition-none ${stale ? "opacity-60" : ""}`} />
      {clip?.clipped && <p className="shrink-0 text-[11px] leading-snug text-[var(--shell-muted)]">{clippedNotice(clip)}</p>}
      {result.warnings.length > 0 && (
        <ul aria-label="Avisos" className="flex max-h-28 shrink-0 flex-col gap-1 overflow-y-auto">
          {result.warnings.map((w, i) => (
            <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-[var(--shell-muted)]">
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
function CopyButton({ text, label, name, what, primary = false }: { text: string; label: string; name?: string; what: string; primary?: boolean }) {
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
    <button type="button" onClick={copy} aria-label={name && !copied ? name : undefined} className={primary ? "jav-btn jav-btn-primary px-3" : "jav-btn"}>
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      {copied ? "Copiado" : label}
    </button>
  );
}
