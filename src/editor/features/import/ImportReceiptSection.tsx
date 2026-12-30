import { useRef, useState, type KeyboardEvent } from "react";
import { receiptRootOf, receiptTargets } from "../../../core/model/importReceiptTree.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Section } from "../../ui/fields.tsx";
import { locateTarget, planReplace, RECEIPT_COPY, receiptCounts, receiptHeadline, receiptIssues, TARGET_STATE_LABELS, unlinkedMissing, type ReceiptScope } from "./importReceiptModel.ts";

const button = "h-6 shrink-0 rounded-md bg-field px-2 text-[11px] text-fg hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus";
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif";

/**
 * Recibo de «Importar web» (U10) en el inspector: origen, alcance, aproximaciones y recursos ausentes del frame
 * importado. Seleccionar y reemplazar revalidan documento, frame y capa en el momento; el reemplazo es la escritura
 * del relleno de imagen (un lote confirmado por el servidor, un ⌘Z).
 */
export default function ImportReceiptSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const owner = doc ? receiptRootOf(doc, id) : null;
  const receipt = owner?.root.importReceipt;
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const pending = useRef<{ scope: ReceiptScope; target: string } | null>(null);
  if (!owner || !receipt || !docId) return null;
  const scope: ReceiptScope = { docId, rootId: owner.root.id };
  const targets = receiptTargets(owner.root);
  const issues = receiptIssues(receipt);
  const unlinked = unlinkedMissing(receipt);

  // Enter en un botón del recibo es solo del botón: el atajo global «Entrar en el grupo» cambiaría la selección y
  // desmontaría el botón antes de su clic.
  const onEnter = (action: () => void) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.disabled) action();
  };

  // Al cambiar la selección el inspector monta otra instancia de la sección: se busca el botón en el documento y se
  // repite unos fotogramas por si el que se enfocó era el de la instancia que se desmonta.
  const refocus = (target: string, frames = 10) => {
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLButtonElement>(`[data-receipt-target="${CSS.escape(target)}"]`);
      const active = document.activeElement;
      // Solo si el foco se perdió o sigue en el recibo: nunca se le quita a otro control que la persona eligió.
      if (el && active !== el && (!active || active === document.body || !active.isConnected || active.hasAttribute("data-receipt-target"))) el.focus();
      if (frames > 0) refocus(target, frames - 1);
    });
  };

  const select = (target: string) => {
    const { doc, docId } = useEditor.getState();
    const where = locateTarget(doc, docId, scope, target);
    if ("error" in where) return setError(where.error);
    setError(null);
    const state = useEditor.getState();
    if (state.pageId !== where.page) state.setPage(where.page);
    state.setSelection([target]);
    refocus(target);
  };

  const choose = (target: string) => {
    const { doc, docId } = useEditor.getState();
    const where = locateTarget(doc, docId, scope, target);
    if ("error" in where) return setError(where.error);
    setError(null);
    pending.current = { scope, target };
    file.current?.click();
  };

  const replace = async (picked: File | undefined) => {
    const job = pending.current;
    pending.current = null;
    if (!picked || !job) return;
    setStatus(null);
    const bytes = new Uint8Array(await picked.arrayBuffer());
    // Se revalida con el documento de ahora: el selector de archivos puede tardar y otra persona o un agente editar.
    const { doc, docId } = useEditor.getState();
    const plan = planReplace(doc, docId, job.scope, job.target, bytes);
    if ("error" in plan) {
      setError(plan.error);
      return refocus(job.target);
    }
    setBusy(job.target);
    try {
      await sendConfirmedOps({ docId: job.scope.docId, page: plan.page, ops: plan.ops, intent: "Reemplazar imagen del recibo" });
      setError(null);
      setStatus("Imagen reemplazada. ⌘Z la deshace.");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : RECEIPT_COPY.offline);
    } finally {
      setBusy(null);
      refocus(job.target);
    }
  };

  return (
    <Section title={RECEIPT_COPY.title} summary={receipt.origin} defaultOpen={id === owner.root.id || receipt.missing.ids.includes(id)}>
      <div className="flex flex-col gap-2 text-[11px] text-muted">
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
          <dt>Origen</dt>
          <dd className="min-w-0 truncate font-mono text-fg" data-tip={receipt.origin}>{receipt.origin}</dd>
          <dt>Alcance</dt>
          <dd className="text-fg">{receiptHeadline(receipt)}</dd>
          <dt>Contenido</dt>
          <dd className="text-fg">{receiptCounts(receipt)}</dd>
        </dl>
        <div>
          <h4 className="mb-1 text-fg">Aproximaciones conocidas</h4>
          {issues.length ? (
            <ul className="list-disc space-y-0.5 pl-4">{issues.map((t) => <li key={t}>{t}</li>)}</ul>
          ) : (
            <p>Ninguna registrada. No garantiza una copia exacta.</p>
          )}
        </div>
        <div>
          <h4 className="mb-1 text-fg">Recursos ausentes ({receipt.missing.total})</h4>
          {targets.length > 0 && (
            <ul className="space-y-1" aria-label="Capas con recurso ausente">
              {targets.map((t, i) => (
                <li key={t.id} className="flex items-center gap-1.5">
                  <button type="button" data-receipt-target={t.id} className={`${button} min-w-0 flex-1 truncate text-left`} aria-disabled={t.state === "gone" || undefined}
                    aria-label={`Seleccionar recurso ${i + 1}: ${TARGET_STATE_LABELS[t.state]}`} onClick={() => select(t.id)} onKeyDown={onEnter(() => select(t.id))}>
                    {`Recurso ${i + 1}`} <span className="text-muted">· {TARGET_STATE_LABELS[t.state]}</span>
                  </button>
                  <button type="button" className={button} disabled={t.state === "gone" || busy !== null} aria-label={`Reemplazar imagen del recurso ${i + 1}`} onClick={() => choose(t.id)} onKeyDown={onEnter(() => choose(t.id))}>
                    {busy === t.id ? "Guardando…" : "Reemplazar…"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {unlinked > 0 && <p className="mt-1">{unlinked === 1 ? "1 recurso sin capa enlazada (fondo o por encima del tope)." : `${unlinked} recursos sin capa enlazada (fondos o por encima del tope).`}</p>}
          {receipt.missing.total === 0 && <p>Ninguno.</p>}
        </div>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <p role="status" aria-live="polite" className={status ? "text-fg" : "sr-only"}>{status ?? ""}</p>
        <p>{RECEIPT_COPY.note}</p>
        <input ref={file} type="file" accept={ACCEPT} tabIndex={-1} aria-hidden className="sr-only" onChange={(e) => { void replace(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </Section>
  );
}
