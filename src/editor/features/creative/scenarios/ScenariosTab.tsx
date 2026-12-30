import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  createScenario, MAX_NAME, MAX_SCENARIOS, MAX_TARGETS, MAX_TEXT, presetName, previewRoot, putScenario,
  removeScenario, scenarioStatus, scenariosFor, scopeOf, textTargets, validText, type ContentScenario, type ScenarioPreset, type ScenarioStatus,
} from "../../../../core/content/scenarios.ts";
import type { JavNode } from "../../../../core/model/types.ts";
import { confirmDocumentRevision, documentSequence, sendConfirmedOps } from "../../../services/net.ts";
import { useEditor } from "../../../state/store.ts";
import { NodeView } from "../../canvas/NodeView.tsx";
import { loadScenarios, saveScenarios } from "./scenarioPrefs.ts";
import { planApply } from "./scenarioApply.ts";

const presets: ScenarioPreset[] = ["normal", "long", "empty", "error"];
const field = "w-full min-w-0 rounded-md border border-line bg-field px-3 py-2 text-sm text-fg";
const primary = "rounded-md bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-40";
const secondary = "rounded-md border border-line px-3 py-2 text-sm disabled:opacity-40";

function statusLabel(s: ScenarioStatus): string {
  if (s.kind === "ready") return "Listo para aplicar";
  if (s.kind === "applied") return "Aplicado";
  if (s.kind === "missing-root") return "La raíz ya no existe";
  return "Desactualizado";
}

/**
 * Escenarios de contenido locales (U8). La vista previa pinta una copia con el renderer real fuera del lienzo:
 * ni ops, ni selección, ni capturas. Solo «Aplicar» escribe, en un lote con `expectedText` y docId.
 */
export default function ScenariosTab({ docId, root, busy, run, check }: {
  docId: string; root: JavNode | null; busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>; check: () => void;
}) {
  const doc = useEditor(s => s.doc), connected = useEditor(s => s.connected);
  const [store, setStore] = useState(loadScenarios);
  const [active, setActive] = useState<string | null>(null);
  const [preset, setPreset] = useState<ScenarioPreset>("long");
  const [name, setName] = useState("");
  const [error, setError] = useState(""), [applied, setApplied] = useState("");
  const original = useRef<HTMLButtonElement>(null);
  // Al salir de un escenario su botón desaparece: el foco vuelve a «Original» y no se pierde fuera del diálogo.
  const showOriginal = () => { setActive(null); requestAnimationFrame(() => original.current?.focus()); };
  const rootId = root?.id ?? null;
  const scope = useMemo(() => doc && rootId ? scopeOf(doc, rootId) : null, [doc, rootId]);
  const targets = scope?.targets ?? null;
  const list = rootId ? scenariosFor(store, docId, rootId) : [];
  const current = list.find(s => s.id === active) ?? null;
  const status = doc && rootId && current ? scenarioStatus(doc, rootId, current) : null;
  const preview = doc && rootId && current ? previewRoot(doc, rootId, current) : null;

  const commit = (next: ReturnType<typeof putScenario>) => {
    if (!next) { setError(`Cada raíz admite ${MAX_SCENARIOS} escenarios. Elimina uno antes de crear otro.`); return false; }
    if (!saveScenarios(next)) { setError("No se pudo guardar en este navegador: el almacenamiento está lleno o bloqueado."); return false; }
    setStore(next); setError(""); return true;
  };
  const create = () => void run(async () => {
    if (!doc || !rootId) return;
    const proof = await confirmDocumentRevision(docId).catch(() => null);
    check();
    const fresh = useEditor.getState().doc;
    const made = fresh ? createScenario(fresh, rootId, name, preset, proof?.revision ?? null) : { error: "No hay un documento abierto." };
    if ("error" in made) throw new Error(made.error);
    if (commit(putScenario(store, docId, rootId, made.scenario))) { setActive(made.scenario.id); setName(""); }
  });
  // Mismo criterio que al crear y al releer: lo no admitido no se guarda, nunca se recorta.
  const edit = (s: ContentScenario, id: string, value: string) => {
    if (!rootId) return;
    if (!validText(value)) { setError(`El texto admite hasta ${MAX_TEXT} caracteres y no puede llevar caracteres de control ni marcas de dirección.`); return; }
    commit(putScenario(store, docId, rootId, { ...s, texts: { ...s.texts, [id]: value } }));
  };
  // Revisión explícita: toma el texto actual como nueva base y descarta los destinos que ya no existen.
  const rebase = (s: ContentScenario) => {
    if (!doc || !rootId) return;
    const now = new Map((textTargets(doc, rootId) ?? []).map(t => [t.id, t.text]));
    const ids = Object.keys(s.baseline).filter(id => now.has(id));
    if (!ids.length) { setError("Ninguno de los textos del escenario sigue en la raíz. Elimínalo y crea otro."); return; }
    if (ids.some(id => !validText(now.get(id)))) { setError(`Algún texto actual supera ${MAX_TEXT} caracteres o lleva caracteres de control; no se puede usar como base.`); return; }
    commit(putScenario(store, docId, rootId, { ...s, baseline: Object.fromEntries(ids.map(id => [id, now.get(id)!])), texts: Object.fromEntries(ids.map(id => [id, s.texts[id]])) }));
  };
  const remove = (s: ContentScenario) => {
    if (!rootId) return;
    const next = removeScenario(store, docId, rootId, s.id);
    if (!saveScenarios(next)) { setError("No se pudo guardar en este navegador."); return; }
    setStore(next); setError(""); showOriginal();
  };
  // Grupo de opciones con foco itinerante: Tab entra en el elegido y las flechas, Inicio y Fin se mueven.
  const roving = (e: KeyboardEvent<HTMLDivElement>) => {
    const ids: (string | null)[] = [null, ...list.map(s => s.id)];
    const at = ids.indexOf(current?.id ?? null);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (at + 1) % ids.length : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (at - 1 + ids.length) % ids.length : e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : -1;
    if (next < 0) return;
    // React suelta `currentTarget` al terminar el evento: se guarda antes de esperar al siguiente cuadro.
    const group = e.currentTarget;
    e.preventDefault(); setActive(ids[next]); setApplied("");
    requestAnimationFrame(() => group.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus());
  };
  const apply = (s: ContentScenario) => void run(async () => {
    if (!rootId) return;
    // Confirma las ediciones pendientes de esta ventana y que el editor tiene la revisión del servidor.
    const proof = await confirmDocumentRevision(docId);
    check();
    const plan = planApply({ docId, rootId, scenario: s, proofSequence: proof.sequence, sequence: documentSequence(), state: useEditor.getState() });
    if ("error" in plan) throw new Error(plan.error);
    const { ops, page } = plan;
    await sendConfirmedOps({ docId, page, ops, intent: `Escenario «${s.name}»` });
    showOriginal();
    setError("");
    setApplied(`Aplicado «${s.name}» en un solo paso. ⌘Z lo deshace.`);
  });

  if (!root) return <p className="text-sm text-muted">Selecciona un frame raíz antes de abrir las herramientas para crear escenarios de contenido.</p>;
  if (scope?.tooMany) return <p role="alert" className="text-sm text-muted">«{root.name ?? root.id}» tiene más de {MAX_TARGETS} textos: un escenario debe aplicarse en un solo paso. Elige una raíz más pequeña.</p>;
  if (!targets?.length) return <p className="text-sm text-muted">«{root.name ?? root.id}» no tiene textos propios. Los textos dentro de instancias se cambian en su componente.</p>;
  return <section aria-labelledby="scenarios-title" className="space-y-4">
    <div>
      <h3 id="scenarios-title" className="text-sm font-semibold">Escenarios de «{root.name ?? root.id}»</h3>
      <p className="text-xs text-muted">{targets.length} {targets.length === 1 ? "texto" : "textos"}. Los escenarios se guardan solo en este navegador; previsualizar no cambia el documento ni sus exportaciones.</p>
      {scope?.skipped ? <p data-scenario-skipped className="text-xs text-muted">{scope.skipped} {scope.skipped === 1 ? "instancia no se incluye" : "instancias no se incluyen"}: sus textos pertenecen al componente y se cambian allí.</p> : null}
    </div>
    <div className="space-y-2 rounded-lg border border-line p-3">
      <fieldset className="flex flex-wrap gap-2" disabled={busy}><legend className="mb-1 text-xs">Punto de partida</legend>
        {presets.map(p => <label key={p} className="flex items-center gap-1 text-xs"><input type="radio" name="scenario-preset" checked={preset === p} onChange={() => setPreset(p)} />{presetName(p)}</label>)}
      </fieldset>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs">Nombre<input aria-label="Nombre del escenario" value={name} maxLength={MAX_NAME} disabled={busy} onChange={e => setName(e.target.value)} placeholder={presetName(preset)} className={`${field} mt-1`} /></label>
        <button type="button" className={primary} disabled={busy || list.length >= MAX_SCENARIOS} onClick={create}>Crear escenario</button>
      </div>
    </div>
    <div role="radiogroup" aria-label="Escenario en vista previa" onKeyDown={roving} className="flex flex-wrap gap-1">
      <button ref={original} type="button" role="radio" aria-checked={!current} tabIndex={current ? -1 : 0} disabled={busy} onClick={() => setActive(null)} className={`rounded-md px-3 py-1.5 text-xs ${!current ? "bg-field font-semibold" : "text-muted hover:bg-field"}`}>Original</button>
      {list.map(s => <button type="button" role="radio" key={s.id} aria-checked={current?.id === s.id} tabIndex={current?.id === s.id ? 0 : -1} disabled={busy} onClick={() => { setActive(s.id); setApplied(""); }} className={`max-w-[180px] truncate rounded-md px-3 py-1.5 text-xs ${current?.id === s.id ? "bg-field font-semibold" : "text-muted hover:bg-field"}`}>{s.name}</button>)}
    </div>
    {!list.length ? <p className="text-xs text-muted">Todavía no hay escenarios para esta raíz.</p> : null}
    {current && status ? <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" data-scenario-status={status.kind} className={`rounded-full border px-2 py-0.5 text-[11px] ${status.kind === "stale" || status.kind === "missing-root" ? "border-danger text-danger" : "border-line text-muted"}`}>{statusLabel(status)}</span>
        <span className="text-xs text-muted">Vista previa local · el documento no cambia</span>
      </div>
      {status.kind === "stale" ? <div role="alert" className="space-y-2 rounded-lg border border-danger p-3 text-xs">
        <p>{status.changed.length ? `${status.changed.length} ${status.changed.length === 1 ? "texto cambió" : "textos cambiaron"} en el documento` : ""}{status.changed.length && status.missing.length ? " y " : ""}{status.missing.length ? `${status.missing.length} ya no ${status.missing.length === 1 ? "existe" : "existen"}` : ""} desde que creaste el escenario. No se aplicará nada hasta revisarlo.</p>
        <button type="button" disabled={busy} className={secondary} onClick={() => rebase(current)}>Usar el texto actual como base</button>
      </div> : null}
      {preview ? <Preview node={preview} /> : null}
      <div className="space-y-2">{targets.map(t => Object.hasOwn(current.texts, t.id) ? <label key={t.id} className="block text-xs">{t.name}
        <textarea aria-label={`Texto de «${t.name}»`} value={current.texts[t.id]} maxLength={MAX_TEXT} rows={2} disabled={busy} onChange={e => edit(current, t.id, e.target.value)} className={`${field} mt-1 resize-y`} />
      </label> : null)}</div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={busy || !connected || status.kind !== "ready"} onClick={() => apply(current)}>Aplicar al documento</button>
        <button type="button" className={secondary} disabled={busy} onClick={showOriginal}>Volver al original</button>
        <button type="button" className={secondary} disabled={busy} onClick={() => remove(current)}>Eliminar escenario</button>
      </div>
    </div> : null}
    {error ? <p role="alert" className="rounded-lg border border-danger p-3 text-xs text-danger">{error}</p> : null}
    {applied ? <p role="status" className="rounded-lg bg-field p-3 text-xs">{applied}</p> : null}
  </section>;
}

/** Renderer real del lienzo sobre la copia; inerte y fuera de `[data-jav-world]`, así no lo ven selección ni capturas. */
function Preview({ node }: { node: JavNode }) {
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1), [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = inner.current?.firstElementChild as HTMLElement | null, outer = box.current;
    if (!el || !outer) return;
    const measure = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!w || !h) return;
      const s = Math.min(1, outer.clientWidth / w, 280 / h);
      setScale(s); setHeight(h * s);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el); observer.observe(outer);
    return () => observer.disconnect();
  }, [node]);
  return <div ref={box} data-scenario-preview inert aria-hidden className="pointer-events-none overflow-hidden rounded-lg border border-line bg-white" style={{ height: height || undefined }}>
    <div ref={inner} className="relative origin-top-left" style={{ transform: `scale(${scale})`, width: "max-content" }}>
      <NodeView node={{ ...node, x: 0, y: 0 }} parentLayout="root" />
    </div>
  </div>;
}
