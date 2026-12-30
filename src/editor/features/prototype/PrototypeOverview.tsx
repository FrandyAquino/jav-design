import { useMemo } from "react";
import { assessExport, EXPORT_CAPABILITIES, EXPORT_OUTPUTS } from "../../../core/export/capabilities.ts";
import { prototypeFrames, prototypeStartFrame } from "../../../core/model/prototype.ts";
import { prototypeOverview, type PrototypeLinkStatus, type PrototypeOverviewLink } from "../../../core/model/prototypeOverview.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

/** Por qué un enlace no funciona, en palabras de la persona. */
const STATUS_TEXT: Record<Exclude<PrototypeLinkStatus, "ok" | "back">, string> = {
  missing: "El destino ya no existe.",
  hidden: "El destino está oculto; muéstralo o elige otro.",
  note: "El destino es una nota y no se reproduce.",
  notRoot: "El destino no es un frame raíz; elige un frame de primer nivel.",
  sourceHidden: "La capa de origen está oculta y no responde.",
  sourceOutside: "El origen no está dentro de un frame raíz visible.",
};
const TRIGGER: Record<PrototypeOverviewLink["trigger"], string> = { click: "Clic", hover: "Entrada", afterDelay: "Tiempo" };

/**
 * Localiza una capa revalidando contra el documento vigente: si cambió el archivo o el id ya no sirve, lo
 * explica en vez de seleccionar otra cosa. `frame` exige un frame raíz visible (destino del prototipo).
 */
function locateLayer(docId: string, id: string, frame: boolean): void {
  const s = useEditor.getState();
  if (s.docId !== docId || !s.doc) { showError("El documento cambió; vuelve a abrir el resumen del flujo."); return; }
  const page = s.doc.pages.find((p) => frame ? p.children.some((n) => n.id === id) : findIn(p.children, id));
  if (!page || (frame && !prototypeFrames(s.doc).some((n) => n.id === id))) { showError("Esa capa ya no está disponible en este documento."); return; }
  s.setPage(page.id); s.setSelection([id]); s.requestFit([id]);
}
const findIn = (nodes: JavDocument["pages"][number]["children"], id: string): boolean =>
  nodes.some((n) => n.id === id || (n.children ? findIn(n.children, id) : false));

/**
 * Recuento de todo el documento, independiente de las filas visibles. `null`: superó el tope y no se sabe cuántos hay.
 * Si hay más de los listados, se dice cuántos faltan.
 */
const problemsText = (total: number | null, listed: number): string => {
  if (total === null) return listed ? `Al menos ${listed} enlaces no funcionan; hay enlaces sin revisar porque el flujo es demasiado grande` : "Hay enlaces sin revisar: el flujo es demasiado grande";
  const head = total === 1 ? "1 enlace no funciona" : `${total} enlaces no funcionan`;
  return total > listed ? `${head} (${total - listed} más sin listar)` : head;
};
/** Qué se ha revisado: es orientativo, no la comprobación previa exacta de una exportación. */
const scopeText = (output: string): string => output === "prototype-html"
  ? "Revisado: todos los frames del prototipo."
  : "Revisado: el frame de inicio (orientativo; no es la selección exacta que exportarás).";

export default function PrototypeOverview() {
  const doc = useEditor((s) => s.doc), docId = useEditor((s) => s.docId), selection = useEditor((s) => s.selection), pageId = useEditor((s) => s.pageId);
  const startId = doc ? prototypeStartFrame(doc, selection, pageId)?.id ?? null : null;
  const overview = useMemo(() => doc ? prototypeOverview(doc, startId) : null, [doc, startId]);
  const assessments = useMemo(() => doc && overview ? EXPORT_OUTPUTS.map((o) => assessExport(doc, o, o === "prototype-html" ? overview.frames : overview.start ? [overview.start] : [])) : [], [doc, overview]);
  if (!doc || !overview) return null;
  // Texto de primer plano subrayado: el acento en 12 px no llega a 4,5:1 sobre el panel claro.
  const btn = "rounded px-1.5 py-0.5 text-xs text-fg underline underline-offset-2 hover:bg-field";
  const problems = overview.links.filter((l) => l.status !== "ok" && l.status !== "back");
  const working = overview.links.filter((l) => l.status === "ok" || l.status === "back");
  const row = (l: PrototypeOverviewLink, i: number) => <li key={`${l.sourceId}:${l.trigger}:${i}`} className="flex min-w-0 flex-col gap-0.5 py-1">
    <div className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 flex-1 truncate">{l.sourceName} · {TRIGGER[l.trigger]}{l.delayMs ? ` ${l.delayMs} ms` : ""} → {l.status === "back" ? "Volver" : l.status === "ok" ? `${l.targetName}${l.action === "overlay" ? " (overlay)" : ""}` : l.targetName ?? l.targetId}</span>
      {l.status === "ok" && <button className={btn} aria-label={`Ir al destino ${l.targetName}`} onClick={() => locateLayer(docId, l.targetId!, true)}>Ir</button>}
      {l.status !== "ok" && l.status !== "back" && <button className={btn} aria-label={`Seleccionar el origen ${l.sourceName}`} onClick={() => locateLayer(docId, l.sourceId, false)}>Origen</button>}
    </div>
    {l.status !== "ok" && l.status !== "back" && <span className="text-danger">{STATUS_TEXT[l.status]}</span>}
  </li>;
  return <div className="flex min-w-0 flex-col gap-3 text-xs">
    <section aria-label="Flujo del prototipo" className="flex min-w-0 flex-col gap-1">
      <h4 className="font-medium text-fg">Flujo</h4>
      {overview.start
        ? <p className="text-muted">Inicio: <button className={btn} aria-label={`Ir al inicio ${overview.start.name ?? overview.start.id}`} onClick={() => locateLayer(docId, overview.start!.id, true)}>{overview.start.name ?? overview.start.id}</button> · {overview.reachable ? `${overview.reachable.length} de ${overview.frames.length} frames alcanzables` : "alcance sin calcular: el flujo es demasiado grande"}</p>
        : <p className="text-muted">Esta página no tiene un frame raíz visible para empezar; selecciona uno.</p>}
      {!overview.links.length && <p className="text-muted">Ninguna capa tiene enlaces todavía. Selecciona una capa dentro de un frame y usa «Añadir enlace».</p>}
      {(overview.problems !== 0 || problems.length > 0) && <p role="status" className="text-danger">{problemsText(overview.problems, problems.length)}</p>}
      {problems.length > 0 && <ul aria-label="Enlaces que no funcionan" className="min-w-0">{problems.map(row)}</ul>}
      {working.length > 0 && <ul aria-label="Enlaces que funcionan" className="min-w-0">{working.map(row)}</ul>}
      {overview.unreachable && overview.unreachable.length > 0 && <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-muted">Sin camino desde el inicio:</p>
        <ul aria-label="Frames sin camino desde el inicio" className="flex min-w-0 flex-wrap gap-1">{overview.unreachable.map((n) => <li key={n.id}><button className={btn} aria-label={`Ir al frame ${n.name ?? n.id}`} onClick={() => locateLayer(docId, n.id, true)}>{n.name ?? n.id}</button></li>)}</ul>
      </div>}
      {overview.truncated && <p className="text-muted">Se muestran {overview.links.length} enlaces, primero los que no funcionan{overview.reachable ? "; el alcance y el recuento usan todos" : ""}.</p>}
    </section>
    <details className="min-w-0">
      <summary className="cursor-pointer font-medium text-fg">Qué conserva cada exportación</summary>
      <ul className="mt-1 flex min-w-0 flex-col gap-2">{assessments.map((a) => {
        const info = EXPORT_CAPABILITIES[a.output];
        return <li key={a.output} className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium text-fg">{info.label}</span>
          <span className="text-muted">{info.summary}</span>
          <span className="text-muted">{scopeText(a.output)}</span>
          {a.limits.length ? <ul aria-label={`Limitaciones de ${info.label}`} className="list-disc pl-4">{a.limits.map((l) => <li key={l.feature}><span className="text-fg">{l.label}:</span> {l.note}</li>)}</ul>
            : <span className="text-muted">{a.truncated ? "Sin limitaciones en la parte revisada." : "Sin limitaciones para lo que usa."}</span>}
          {a.truncated && <span className="text-muted">Revisión incompleta: el diseño supera el tope y puede usar funciones no listadas.</span>}
        </li>;
      })}</ul>
    </details>
  </div>;
}
