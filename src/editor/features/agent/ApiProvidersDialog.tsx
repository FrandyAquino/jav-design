import { KeyRound, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { kindInfo, type ApiKind, type ApiProfileView } from "../../../core/agents/apiProfiles.ts";
import {
  clearApiProviderKey,
  getApiProviders,
  removeApiProvider,
  requestApiProviders,
  saveApiProvider,
  subscribeApiProviders,
} from "../../state/apiProviders.ts";
import { useEditor } from "../../state/store.ts";
import {
  API_DIALOG_INTRO,
  API_DIALOG_TITLE,
  KEY_KEEP_HINT,
  LOCAL_KEY_HINT,
  changeKind,
  draftDestination,
  draftFromView,
  draftPatch,
  emptyDraft,
  kindOptions,
  profileStatus,
  saveBlocker,
  type ApiDraft,
} from "./apiProvidersModel.ts";

const FIELD =
  "h-8 w-full min-w-0 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none placeholder:text-muted focus:border-accent";
const LABEL = "text-[11px] text-muted";
const NOTE = "text-[11px] leading-snug text-muted";
const SECONDARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const PRIMARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-colors duration-150 hover:bg-accent-hi motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const ICON_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")).filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null,
  );
}

/**
 * Ajustes › Proveedores por API (Sprint 7 · R3). Diálogo modal en un portal (fuera de las container queries del
 * compositor): lista de perfiles con su destino y si hay clave, y un formulario para crear o editar. La clave va en un
 * campo de contraseña que se vacía al guardar; el servidor nunca la devuelve. Esc y clic fuera cierran; el foco
 * vuelve a quien lo abrió. Sin animación con «reducir movimiento».
 */
export function ApiProvidersDialog({ onClose, onSaved }: { onClose: () => void; onSaved?: (id: string) => void }) {
  const s = useSyncExternalStore(subscribeApiProviders, getApiProviders);
  const connected = useEditor((st) => st.connected);
  const [draft, setDraft] = useState<ApiDraft | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  const first = useRef<HTMLButtonElement>(null);
  const id = useId();
  const savedSeq = useRef(s.noticeSeq);

  useEffect(() => {
    requestApiProviders();
    first.current?.focus();
    const back = opener.current;
    return () => { queueMicrotask(() => back?.isConnected && back.focus()); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (s.saving) return;
      if (confirmRemove) { setConfirmRemove(null); return; }
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, confirmRemove, s.saving]);

  // Guardado correcto: se cierra el formulario (y la clave escrita se olvida) y se avisa al menú de modelo.
  useEffect(() => {
    if (s.noticeSeq === savedSeq.current) return;
    savedSeq.current = s.noticeSeq;
    if (s.notice === "Proveedor guardado") {
      setDraft(null);
      if (s.savedId) onSaved?.(s.savedId);
    }
    if (s.notice === "Proveedor eliminado") setConfirmRemove(null);
  }, [s.noticeSeq, s.notice, s.savedId, onSaved]);

  const editing = draft?.id ? (s.profiles.find((p) => p.id === draft.id) ?? null) : null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-intro`}
        className="flex max-h-[calc(100dvh-32px)] w-[min(520px,100%)] flex-col overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
        onKeyDown={(e) => {
          if (e.key !== "Tab" || !dialog.current) return;
          const list = focusables(dialog.current);
          if (!list.length) return;
          const i = list.indexOf(document.activeElement as HTMLElement);
          const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
          e.preventDefault();
          list[next]!.focus();
        }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id={`${id}-title`} className="text-[13px] font-semibold text-fg">
            {API_DIALOG_TITLE}
          </h2>
          <button ref={first} type="button" aria-label="Cerrar" aria-keyshortcuts="Escape" onClick={onClose} className={ICON_BUTTON}>
            <X size={14} aria-hidden />
          </button>
        </header>
        <p id={`${id}-intro`} className={`${NOTE} px-4 pt-3`}>
          {API_DIALOG_INTRO}
        </p>
        <p role="status" aria-live="polite" className="sr-only">
          {s.notice ?? ""}
        </p>
        {s.error && (
          <p role="alert" className="mx-4 mt-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-fg">
            {s.error}
          </p>
        )}

        <section aria-label="Proveedores guardados" className="flex flex-col px-4 py-3">
          {s.loading && !s.loaded ? (
            <p className={`${NOTE} flex items-center gap-2`}>
              <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" /> Cargando…
            </p>
          ) : s.profiles.length === 0 ? (
            <p className={NOTE}>Aún no hay proveedores. Añade uno para elegirlo en el menú de modelo del chat.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
              {s.profiles.map((p) => (
                <ProfileRow
                  key={p.id}
                  profile={p}
                  busy={s.saving || !connected}
                  confirming={confirmRemove === p.id}
                  onEdit={() => setDraft(draftFromView(p))}
                  onAskRemove={() => setConfirmRemove(p.id)}
                  onCancelRemove={() => setConfirmRemove(null)}
                  onRemove={() => removeApiProvider(p.id)}
                  onClearKey={() => clearApiProviderKey(p)}
                />
              ))}
            </ul>
          )}
          {!draft && (
            <button type="button" className={`${SECONDARY} mt-3 self-start`} aria-disabled={!connected || undefined} onClick={() => connected && setDraft(emptyDraft())}>
              <Plus size={13} aria-hidden /> Añadir proveedor
            </button>
          )}
        </section>

        {draft && <ProfileForm draft={draft} saved={editing} setDraft={setDraft} connected={connected} saving={s.saving} />}
      </div>
    </div>,
    document.body,
  );
}

function ProfileRow(p: {
  profile: ApiProfileView;
  busy: boolean;
  confirming: boolean;
  onEdit(): void;
  onAskRemove(): void;
  onCancelRemove(): void;
  onRemove(): void;
  onClearKey(): void;
}) {
  const v = p.profile;
  const status = profileStatus(v);
  const dest = v.destination.kind === "loopback" ? `Este equipo · ${v.destination.host}` : v.destination.host;
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-fg">{v.label}</p>
          <p className="truncate text-[11px] text-muted" data-tip={`${kindInfo(v.kind).label} · ${v.baseUrl}`}>
            {v.model} · {dest} · {v.destination.scheme.toUpperCase()}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-hi">
          <span aria-hidden className={`size-1.5 rounded-full ${status.tone === "ok" ? "bg-ok" : "bg-danger"}`} />
          {status.text}
        </span>
        <button type="button" aria-label={`Editar ${v.label}`} data-tip="Editar" className={ICON_BUTTON} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onEdit()}>
          <Pencil size={13} aria-hidden />
        </button>
        {v.keyConfigured && (
          <button type="button" aria-label={`Borrar la clave de ${v.label}`} data-tip="Borrar la clave" className={ICON_BUTTON} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onClearKey()}>
            <KeyRound size={13} aria-hidden />
          </button>
        )}
        <button type="button" aria-label={`Eliminar ${v.label}`} data-tip="Eliminar" className={ICON_BUTTON} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onAskRemove()}>
          <Trash2 size={13} aria-hidden />
        </button>
      </div>
      {p.confirming && (
        <div role="group" aria-label={`Confirmar eliminar ${v.label}`} className="flex items-center justify-end gap-2 pt-1">
          <span className="mr-auto text-[11px] text-muted">Se borran el proveedor y su clave. Las conversaciones que lo usan no podrán seguir.</span>
          <button type="button" className={SECONDARY} onClick={p.onCancelRemove}>
            Cancelar
          </button>
          <button type="button" className={`${SECONDARY} text-danger`} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onRemove()}>
            Eliminar
          </button>
        </div>
      )}
    </li>
  );
}

function ProfileForm({ draft, saved, setDraft, connected, saving }: { draft: ApiDraft; saved: ApiProfileView | null; setDraft: (d: ApiDraft | null) => void; connected: boolean; saving: boolean }) {
  const id = useId();
  const blocker = saveBlocker(draft, saved, { connected, saving });
  const dest = draftDestination(draft);
  const local = "local" in dest && dest.local;
  const optionalKey = local || draft.kind === "openai-compatible" || draft.kind === "anthropic-compatible";
  const kind = kindInfo(draft.kind);
  const set = (patch: Partial<ApiDraft>) => setDraft({ ...draft, ...patch });
  const keyHint = saved?.keyConfigured ? KEY_KEEP_HINT : local ? LOCAL_KEY_HINT : optionalKey ? "Opcional si este endpoint no requiere autenticación." : `Se envía en la cabecera ${kind.auth} solo a este destino.`;
  return (
    <form
      noValidate
      autoComplete="off"
      aria-label={draft.id ? `Editar ${draft.label || "proveedor"}` : "Nuevo proveedor"}
      className="flex flex-col gap-3 border-t border-line px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocker) saveApiProvider(draftPatch(draft));
      }}
    >
      <h3 className="text-[12px] font-semibold text-fg">{draft.id ? "Editar proveedor" : "Nuevo proveedor"}</h3>
      <div className="grid grid-cols-1 gap-3">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Tipo</span>
          <select className={FIELD} value={draft.kind} onChange={(e) => setDraft(changeKind(draft, e.target.value as ApiKind))}>
            {kindOptions.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Nombre</span>
          <input className={FIELD} value={draft.label} maxLength={40} onChange={(e) => set({ label: e.target.value })} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>URL base</span>
        <input className={FIELD} value={draft.baseUrl} spellCheck={false} inputMode="url" aria-describedby={`${id}-dest`} onChange={(e) => set({ baseUrl: e.target.value })} />
        <span id={`${id}-dest`} className={`${NOTE} ${"problem" in dest ? "text-danger" : ""}`}>
          {"problem" in dest ? dest.problem : `Destino: ${dest.label}`}
        </span>
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Modelo</span>
          <input className={FIELD} value={draft.model} spellCheck={false} placeholder={kind.modelHint} maxLength={120} onChange={(e) => set({ model: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Contexto (tokens)</span>
          <input className={FIELD} value={draft.contextTokens} inputMode="numeric" placeholder="Opcional" onChange={(e) => set({ contextTokens: e.target.value.replace(/[^\d]/g, "").slice(0, 8) })} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>Clave {optionalKey ? "(opcional)" : ""}</span>
        <input
          className={FIELD}
          type="password"
          value={draft.key}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={saved?.keyConfigured ? "•••••••• (guardada)" : "Pega la clave"}
          aria-describedby={`${id}-key`}
          onChange={(e) => set({ key: e.target.value.slice(0, 512) })}
        />
        <span id={`${id}-key`} className={NOTE}>
          {keyHint}
        </span>
      </label>
      {draft.kind === "openai-compatible" && <p className={NOTE}>Los modelos GPT-6 de OpenAI usan herramientas solo por Responses: para ellos elige «OpenAI (Responses)».</p>}
      <div className="flex items-center justify-end gap-2">
        <button type="button" className={SECONDARY} onClick={() => setDraft(null)}>
          Cancelar
        </button>
        <button type="submit" className={PRIMARY} aria-disabled={blocker ? "true" : undefined} data-tip={blocker ?? undefined}>
          {saving && <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />}
          Guardar
        </button>
      </div>
    </form>
  );
}
