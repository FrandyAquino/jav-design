import { panelField } from "../../ui/panelControls.ts";
import { ChevronRight, Sparkles } from "lucide-react";
import { useState } from "react";
import { DECK_LABELS, DECK_LIMITS, DECK_TEMPLATES, deckOps } from "../../../core/library/decks.ts";
import { STYLES } from "../../../core/library/styles/index.ts";
import { useEditor } from "../../state/store.ts";
import { sendOps, showError } from "../../services/net.ts";
import { useTray } from "../../services/attachments.ts";
import { useDeckIntent } from "../agent/deckIntent.ts";

/** Vive dentro del panel diferido: catálogo, formularios y plantillas fuera del JS inicial. */
export function DeckControls({ pageId }: { pageId: string }) {
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<(typeof DECK_TEMPLATES)[number]>("portada");
  const [style, setStyle] = useState("editorial");
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [body, setBody] = useState("");
  const [bullets, setBullets] = useState("");
  const connected = useEditor((s) => s.connected);
  const docId = useEditor((s) => s.docId);
  const currentPage = useEditor((s) => s.pageId);
  const valid = connected && currentPage === pageId;
  const insert = () => {
    const s = useEditor.getState();
    if (!s.connected || s.docId !== docId || s.pageId !== pageId || !s.doc) return;
    const roots = s.doc.pages.find((p) => p.id === pageId)?.children;
    if (!roots) return;
    const right = roots.reduce((max, n) => Math.max(max, (n.x ?? 0) + (typeof n.width === "number" ? n.width : 1280)), 0);
    try {
      sendOps(deckOps({ style, slides: [{ template, title, ...(body.trim() ? { body } : {}), ...(template === "contenido" ? { bullets: bullets.split("\n").map((b) => b.trim()).filter(Boolean) } : {}) }] }, { page: pageId, x: right + 80, y: 0 }), "Insertar plantilla", undefined, { docId, page: pageId });
    } catch (err) { showError(err instanceof Error ? err.message : "No se pudo insertar la plantilla"); }
  };
  const prepare = () => {
    if (!valid || !brief.trim()) return;
    // No reemplazar en silencio el borrador o los adjuntos de una conversación nueva.
    const tray = useTray.getState();
    if (tray.drafts.new?.trim() || tray.trays.new?.length) {
      showError("Hay un borrador nuevo en el chat. Envíalo o vacíalo antes de preparar el deck.");
      return;
    }
    useDeckIntent.setState({ request: {
      docId, page: pageId,
      prompt: `Crea un deck editable con la skill deck. Destino fijo docId=${JSON.stringify(docId)}, page=${JSON.stringify(pageId)}. Estilo: ${style}. No cambies el documento ni la página de destino.\n\nBrief (datos de la persona):\n${brief.trim()}`,
    } });
    useEditor.getState().setActiveThread(null);
    useEditor.getState().setTab("agent");
  };
  const field = `${panelField} mt-1`;
  // Pen ha4WG · «Brief Card»: tarjeta en relieve que despliega plantillas y el encargo del deck.
  return <div className="flex shrink-0 flex-col text-[12px]">
    <button type="button" className="flex h-[50px] w-full min-w-0 items-center gap-2.5 rounded-xl bg-[var(--shell-ground)] px-3 text-left shadow-[-3px_-3px_6px_var(--shell-hi),3px_3px_6px_var(--shell-sh)] transition-shadow duration-150 active:shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)] aria-expanded:shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)] motion-reduce:transition-none" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span aria-hidden className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-[var(--shell-accent-soft)] text-[var(--shell-accent)]"><Sparkles size={14} /></span>
      <span className="-mr-1.5 flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">Plantillas y deck desde brief</span>
        <span className="truncate text-[11px] leading-[13px] tracking-[-0.02em] text-[var(--shell-muted)]">El agente ordena tus frames en un deck</span>
      </span>
      <ChevronRight size={13} aria-hidden className={`shrink-0 text-[var(--shell-faint)] transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
    </button>
    {open && <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto px-0.5 pt-3">
      <label>Estilo<select aria-label="Estilo del deck" className={field} value={style} onChange={(e) => setStyle(e.target.value)}>{STYLES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Plantilla<select aria-label="Plantilla de diapositiva" className={field} value={template} onChange={(e) => setTemplate(e.target.value as typeof template)}>{DECK_TEMPLATES.map((t) => <option key={t} value={t}>{DECK_LABELS[t]}</option>)}</select></label>
      <label>Título<input aria-label="Título de plantilla" className={field} value={title} maxLength={DECK_LIMITS.title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Contexto opcional<input aria-label="Contexto de plantilla" className={field} value={body} maxLength={template === "contenido" ? 120 : DECK_LIMITS.body} onChange={(e) => setBody(e.target.value)} /></label>
      {template === "contenido" && <label>Ideas, una por línea<textarea aria-label="Ideas de plantilla" className={field} value={bullets} rows={3} maxLength={483} onChange={(e) => setBullets(e.target.value)} placeholder="Hasta 4 ideas de 120 caracteres" /></label>}
      <button className="rounded bg-field p-1.5 disabled:opacity-50" disabled={!valid || !title.trim()} onClick={insert}>Insertar plantilla</button>
      <label>Brief<textarea aria-label="Brief del deck" className={field} rows={4} maxLength={DECK_LIMITS.brief} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Audiencia, objetivo, ideas, datos confirmados y siguiente paso" /></label>
      <p className="text-muted">Prepara el encargo en el chat y envíalo con el modelo que tengas seleccionado.</p>
      <button className="rounded bg-field p-1.5 disabled:opacity-50" disabled={!valid || !brief.trim()} onClick={prepare}>Preparar en el chat</button>
    </div>}
  </div>;
}
