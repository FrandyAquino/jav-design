import { documentSequence } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import {
  auditFreshness, boundedTargets, findingEvidence, freshnessLabel, resolveTarget, RULE_LABELS, SEVERITY_LABELS,
  type AuditSession, type TargetResolution,
} from "./auditNavigation.ts";

const severityTone = { error: "border-danger text-danger", warning: "border-line text-fg", info: "border-line text-muted" } as const;

/** Resultados enlazados a sus capas. Solo pinta: revalidar y navegar lo decide `onNavigate` en el panel. */
export function AuditResults({ session, busy, onNavigate, onRerun }: {
  session: AuditSession;
  busy: boolean;
  onNavigate: (target: string) => void;
  onRerun: () => void;
}) {
  const docId = useEditor(s => s.docId), pageId = useEditor(s => s.pageId), doc = useEditor(s => s.doc);
  // Cada delta o resync trae otro `doc` y una reconexión cambia `connected`: ambos vuelven a leer la secuencia.
  useEditor(s => s.connected);
  const view = { docId, pageId, doc, sequence: documentSequence() };
  const { envelope, report } = session;
  const freshness = auditFreshness(envelope, view);
  const stale = freshness !== "current";
  return <section aria-labelledby="audit-results-title" aria-label="Resultados de auditoría" className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <h3 id="audit-results-title" tabIndex={-1} className="text-sm font-medium outline-none">{report.findings.length} {report.findings.length === 1 ? "hallazgo" : "hallazgos"}{report.truncated ? " mostrados; selecciona un alcance menor para ver los restantes" : ""}</h3>
      <span role="status" data-audit-freshness={freshness} className={`rounded-full border px-2 py-0.5 text-[11px] ${stale ? "border-danger text-danger" : "border-line text-muted"}`}>{freshnessLabel(freshness, envelope)}</span>
      <button type="button" disabled={busy} onClick={onRerun} className="rounded border border-line px-2 py-1 text-xs disabled:opacity-40">Volver a analizar</button>
    </div>
    <p className="text-xs text-muted">Alcance: {envelope.scopeIds ? `${envelope.scopeIds.length} ${envelope.scopeIds.length === 1 ? "capa elegida" : "capas elegidas"} al analizar` : "todo el documento"}. {stale ? "Los hallazgos pueden no reflejar el diseño actual; cada capa se comprueba de nuevo al abrirla." : "El servidor analizó la misma revisión que tiene este editor."}</p>
    {report.findings.length === 0 ? <p className="text-xs text-muted">No se encontraron problemas en este alcance. No certifica accesibilidad completa; revisa las limitaciones.</p> : null}
    <ol className="space-y-3">{report.findings.map(f => {
      const { shown, hidden } = boundedTargets(f.nodeIds);
      return <li key={f.id} className="rounded-lg border border-line p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${severityTone[f.severity]}`}>{SEVERITY_LABELS[f.severity]}</span>
          <span className="text-muted">Regla: {RULE_LABELS[f.kind] ?? f.kind}</span>
          {f.measurement === "estimated" ? <span className="rounded border border-line px-1.5 py-0.5 text-[11px]">Estimado</span> : null}
        </div>
        <p className="mt-1 font-semibold">{f.message}</p>
        <p className="mt-1 text-muted">{f.suggestion}</p>
        <ul aria-label="Evidencia" className="mt-1 list-disc pl-4 text-muted">{findingEvidence(f).map(e => <li key={e}>{e}</li>)}</ul>
        {shown.length ? <ul aria-label="Capas afectadas" className="mt-2 flex flex-wrap gap-1">{shown.map(id => <li key={id}><Target resolution={resolveTarget(envelope, view, id)} disabled={busy} onOpen={() => onNavigate(id)} /></li>)}</ul> : null}
        {hidden ? <p className="mt-1 text-muted">Y {hidden} {hidden === 1 ? "capa más no listada" : "capas más no listadas"}; analiza un alcance menor para verlas.</p> : null}
      </li>;
    })}</ol>
    {report.limitations.map(l => <p key={l} className="text-xs text-muted">{l}</p>)}
  </section>;
}

function Target({ resolution: r, disabled, onOpen }: { resolution: TargetResolution; disabled: boolean; onOpen: () => void }) {
  if (r.status !== "ok") return <span className="inline-block rounded border border-dashed border-line px-2 py-1 text-muted">{r.status === "missing" ? `«${r.previousName}» · ya no existe` : "Otro documento"}</span>;
  const detail = [r.renamed ? `antes «${r.previousName}»` : "", r.viaInstance ? `capa interna de «${r.instanceName}»` : "", r.otherPage ? `en la página «${r.pageName}»` : ""].filter(Boolean).join(" · ");
  return <button type="button" data-audit-target={r.id} disabled={disabled} onClick={onOpen} aria-label={`Seleccionar y centrar «${r.name}»${detail ? `, ${detail}` : ""}`} className="rounded border border-line px-2 py-1 text-left hover:bg-field disabled:opacity-40">
    {r.name}{detail ? <span className="text-muted"> · {detail}</span> : null}
  </button>;
}
