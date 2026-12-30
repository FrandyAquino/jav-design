import { DialogClose } from "../../ui/DialogClose.tsx";
import { useEffect, useRef, useState } from "react";
import { BRANCH_LIMITS, type BranchInfo, type BranchReview } from "../../../core/branches/types.ts";

export interface BranchesDialogProps {
  docId: string;
  request: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onOpen: (id: string) => void;
  onClose: () => void;
}
export default function BranchesDialog({ docId, request, onOpen, onClose }: BranchesDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const [items, setItems] = useState<BranchInfo[]>([]);
  const [review, setReview] = useState<BranchReview | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    return () => { alive.current = false; generation.current++; };
  }, []);
  useEffect(() => {
    const g = ++generation.current;
    setItems([]); setReview(null); setError(""); setNotice(""); setBusy(true); pending.current = true;
    void request({ action: "list", id: docId }).then((r) => {
      if (!alive.current || generation.current !== g) return;
      if (!r.ok) throw new Error(String(r.error));
      setItems(r.branches as BranchInfo[]);
    }).catch((e: unknown) => { if (alive.current && generation.current === g) setError(e instanceof Error ? e.message : "No se pudieron cargar las ramas."); })
      .finally(() => { if (alive.current && generation.current === g) { setBusy(false); pending.current = false; } });
  }, [docId, request]);
  const run = async (action: "create" | "review" | "merge", branchId?: string, cursor?: string | null) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setNotice("");
    const g = generation.current;
    try {
      const r = await request({ action, id: docId, branchId, ...(cursor ? { cursor } : {}), ...(action === "create" ? { name } : {}), ...(action === "merge" ? { reviewToken: review?.token } : {}) });
      if (!alive.current || generation.current !== g) return;
      if (!r.ok) throw new Error(String(r.error));
      if (typeof r.warning === "string") setNotice(r.warning);
      if (action === "review") setReview(r.review as BranchReview);
      else {
        setReview(null);
        if (action === "create") setName("");
        const list = await request({ action: "list", id: docId });
        if (!alive.current || generation.current !== g) return;
        if (!list.ok) throw new Error(String(list.error));
        setItems(list.branches as BranchInfo[]);
      }
    } catch (e) {
      if (alive.current && generation.current === g) { setError(e instanceof Error ? e.message : "No se pudo completar la operación."); if (action === "merge") setReview(null); }
    } finally { if (alive.current && generation.current === g) { setBusy(false); pending.current = false; } }
  };
  const button = "rounded-md border border-line px-3 py-1.5 text-xs disabled:opacity-40 hover:bg-field";
  return <dialog ref={dialog} aria-labelledby="branches-title" onCancel={onClose} className="m-auto w-[min(640px,calc(100vw-32px))] max-h-[85vh] overflow-auto rounded-xl border border-line bg-panel p-5 text-fg shadow-2xl backdrop:bg-black/40">
    <header className="mb-4 flex items-center justify-between"><h2 id="branches-title" className="text-sm font-semibold">Ramas de documento</h2><DialogClose label="Cerrar ramas" onClose={onClose} /></header>
    <p className="mb-4 text-xs text-muted">Trabaja en una copia independiente y revisa sus cambios antes de fusionarla con el original.</p>
    <form className="mb-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); void run("create"); }}>
      <input aria-label="Nombre de la rama" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={busy} className="min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 text-sm" placeholder="Exploración alternativa" />
      <button className={button} disabled={busy || !name.trim()}>Crear rama</button>
    </form>
    {error && <p role="alert" className="mb-3 text-xs text-danger">{error}</p>}
    {notice && <p role="status" className="mb-3 text-xs text-muted">{notice}</p>}
    {busy && <p role="status" className="mb-2 text-xs text-muted">Procesando…</p>}
    {!busy && !items.length && <p className="text-xs text-muted">Todavía no hay ramas para este documento.</p>}
    <ul className="space-y-3">{items.map((b) => <li key={b.id} className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2"><strong className="min-w-0 flex-1 truncate text-sm">{b.name}</strong><span className="text-xs text-muted">{b.pending ? "Confirmación pendiente" : b.merged ? "Fusionada" : "En curso"}</span></div>
      <div className="mt-2 flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => onOpen(b.branchId)}>Abrir rama</button><button className={button} disabled={busy} onClick={() => onOpen(b.sourceId)}>Abrir original</button><button className={button} disabled={busy || b.merged} onClick={() => void run("review", b.id)}>Revisar cambios</button></div>
    </li>)}</ul>
    {review && <section className="mt-5 border-t border-line pt-4" aria-label="Revisión de la rama">
      <h3 className="text-sm font-semibold">Revisión: {review.branch.name}</h3>
      {review.conflicts.length > 0 && <><p className="my-2 text-xs">Hay conflictos. Edita la rama o el original para resolverlos y vuelve a revisar.</p><ul className="max-h-36 overflow-auto text-xs text-danger">{review.conflicts.map((c) => <li key={c} className="break-all">{c}</li>)}</ul></>}
      <p className="my-2 text-xs text-muted">{review.totalChanges} cambios · {review.totalConflicts} conflictos. Página {Math.floor(review.offset / BRANCH_LIMITS.pageSize) + 1} de {Math.max(1, Math.ceil(Math.max(review.totalChanges, review.totalConflicts) / BRANCH_LIMITS.pageSize))}.</p>
      <p className="my-2 text-xs text-muted">{review.changes.length ? "Cambios propuestos:" : "No hay cambios nuevos para fusionar."}</p>
      <ul className="max-h-40 overflow-auto text-xs">{review.details.map((c) => <li key={c.path} className="mb-2 break-all"><strong>{c.path}</strong><div className="text-muted">{c.before} → {c.after}</div></li>)}</ul>
      {review.nextCursor && <button className={button} disabled={busy} onClick={() => void run('review', review.branch.id, review.nextCursor)}>Ver siguientes cambios</button>}
      {review.nextCursor && <p className="mt-2 text-xs text-muted">Revisa todas las páginas para habilitar la fusión.</p>}
      <p className="my-3 text-xs text-muted">Se guardará una versión del original antes de fusionar. La fusión se puede deshacer.</p>
      <button className={button} disabled={busy || !review.token || !!review.conflicts.length} onClick={() => void run("merge", review.branch.id)}>Fusionar en el original</button>
    </section>}
  </dialog>;
}
