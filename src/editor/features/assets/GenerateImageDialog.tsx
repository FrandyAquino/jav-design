import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { ASSET_LIMITS, ASSET_PROVIDER_IDS, ASSET_SIZE_IDS, type AssetProviderId, type AssetSize } from "../../../core/assets/assets.ts";
import {
  assetsOpener,
  busySlots,
  closeAssetDialog,
  effectiveProvider,
  getAssets,
  openProviderSettings,
  selectedImageId,
  setImageField,
  submitGenerateImage,
  subscribeAssets,
} from "../../state/assets.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented, Switch } from "../../ui/fields.tsx";
import { IMAGE_PROMPT_PLACEHOLDER, generateBlocker, imageDialogView, imageNote, promptCounter, providerReason, sizeTip } from "./assetsModel.ts";

// ── Piezas compartidas por los diálogos de assets (forma de `WebImportDialog`, spec 025) ──────────────

export const FIELD =
  "h-8 w-full min-w-0 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none placeholder:text-muted focus:border-accent";
export const LABEL = "text-[11px] text-muted";
export const NOTE = "text-[11px] leading-snug text-muted";
export const CODE = "rounded bg-field px-1 font-mono text-[11px] text-fg";
const SECONDARY =
  "h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none";

/** Primario con `aria-disabled` (sigue en el orden de Tab con su motivo en `data-tip`). */
export function PrimaryButton({ blocker, children, onRun, type = "submit", keys }: { blocker: string | null; children: ReactNode; onRun?: () => void; type?: "submit" | "button"; keys?: string }) {
  return (
    <button
      type={type}
      aria-disabled={blocker ? "true" : undefined}
      aria-keyshortcuts={keys}
      data-tip={blocker ?? undefined}
      onClick={(e) => {
        if (blocker) {
          e.preventDefault();
          return;
        }
        if (type === "button") onRun?.();
      }}
      className={`h-8 shrink-0 rounded-md bg-accent px-3 text-[12px] font-medium text-white ${
        blocker
          ? "cursor-not-allowed opacity-40"
          : "transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
      }`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={SECONDARY}>
      {children}
    </button>
  );
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, textarea, a[href]")).filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null,
  );
}

/** Al cerrar, el foco vuelve a quien abrió (o al botón «Insertar imagen» de la barra). */
export function returnAssetFocus(): void {
  const back = assetsOpener();
  const target = back?.isConnected ? back : document.querySelector<HTMLElement>("[data-jav-assets-trigger]");
  target?.focus();
}

/**
 * Fondo + caja modal: `role="dialog" aria-modal`, Tab atrapado, Esc en captura (cierra y no llega al canvas),
 * clic fuera cierra. El foco inicial lo pone cada diálogo en `initialFocus`.
 */
export function DialogShell({
  id,
  title,
  width = "w-[min(440px,100%)]",
  describedBy,
  initialFocus,
  openSeq,
  children,
}: {
  id: string;
  title: string;
  width?: string;
  describedBy?: string;
  initialFocus: RefObject<HTMLElement | null>;
  openSeq: number;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = initialFocus.current ?? (dialog.current ? focusables(dialog.current)[0] : null);
    el?.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
  }, [openSeq, initialFocus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Un popover abierto dentro del diálogo consume su propia Esc antes (pila de capas).
      e.preventDefault();
      e.stopPropagation();
      closeAssetDialog();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      // Desmontar = cerrar: el foco vuelve a quien abrió, salvo que haya ido a otro diálogo de assets.
      queueMicrotask(() => {
        if (!getAssets().dialog) returnAssetFocus();
      });
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeAssetDialog();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={describedBy}
        className={`@container flex max-h-[calc(100dvh-32px)] ${width} flex-col overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none`}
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
            {title}
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={closeAssetDialog}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

/**
 * Segmentado con opciones no disponibles (`aria-disabled` + motivo): mismo aspecto que `Segmented` de
 * `ui/fields.tsx`, que no admite deshabilitar una opción. Las flechas saltan a la siguiente disponible.
 */
export function ChoiceSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string; reason: string | null; tip?: string }[];
  onChange: (v: T) => void;
}) {
  const enabled = options.filter((o) => !o.reason);
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!step || enabled.length < 2) return;
        e.preventDefault();
        e.stopPropagation();
        const i = enabled.findIndex((o) => o.value === value);
        const next = enabled[(i + step + enabled.length) % enabled.length]!;
        onChange(next.value);
        const idx = options.indexOf(next);
        (e.currentTarget.children[idx] as HTMLElement | undefined)?.focus();
      }}
      className="flex h-7 rounded-md bg-field p-0.5"
    >
      {options.map((o, i) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-disabled={o.reason ? "true" : undefined}
            aria-description={o.reason ?? undefined}
            tabIndex={i === current ? 0 : -1}
            data-tip={o.reason ?? o.tip}
            onClick={() => !o.reason && onChange(o.value)}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 truncate rounded-[5px] px-1 text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
              o.reason ? "cursor-not-allowed text-muted opacity-50" : on ? "bg-panel-hi text-fg shadow-sm" : "text-muted hover:text-fg"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ── Generar imagen ────────────────────────────────────────────────────────────────────────────────────

const PROVIDER_LABEL: Record<AssetProviderId, string> = { local: "Local", openai: "OpenAI" };
const SIZE_LABEL: Record<AssetSize, string> = { square: "Cuadrado", landscape: "Horizontal", portrait: "Vertical" };

function EmptyProviders() {
  return (
    <div id="asset-image-help" className="flex flex-col gap-3 p-4 text-[12px] leading-relaxed text-muted-hi">
      <p>Para generar imágenes, añade un proveedor en Ajustes › Proveedores de imágenes. Se aplica sin reiniciar Jav:</p>
      <ul className="flex flex-col gap-2">
        <li>
          <strong className="font-semibold text-fg">Local</strong> (recomendado, gratis y privado): la URL de tu generador, como <code className={CODE}>http://127.0.0.1:1234</code>{" "}
          con sd-server de stable-diffusion.cpp u otra WebUI compatible.
        </li>
        <li>
          <strong className="font-semibold text-fg">OpenAI</strong>: tu propia clave de API.
        </li>
      </ul>
    </div>
  );
}

/** Botón «Abrir ajustes» de los estados vacíos (Generar imagen, Fotos de Unsplash). */
export function OpenSettingsButton({ buttonRef }: { buttonRef?: RefObject<HTMLButtonElement | null> }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => openProviderSettings(assetsOpener())}
      className="h-8 shrink-0 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
    >
      Abrir ajustes
    </button>
  );
}

/** «Insertar imagen» › «Generar imagen…» (§ Generar imagen). Montado en `InsertImageMenu`. */
export function GenerateImageDialog() {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const connected = useEditor((st) => st.connected);
  const imageId = useEditor((st) => selectedImageId(st.doc, st.selection));
  const prompt = useRef<HTMLTextAreaElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const view = imageDialogView(s.status, s.statusLoading);
  const provider = effectiveProvider(s.status, s.image.provider);
  const busy = busySlots(s.jobs, s.pending);
  const blocker = generateBlocker({ prompt: s.image.prompt, provider, status: s.status, busy, connected });
  const counter = promptCounter(s.image.prompt.length, ASSET_LIMITS.promptChars);
  const note = imageNote(provider, s.status);

  const submit = () => {
    if (!blocker) submitGenerateImage();
  };

  return (
    <DialogShell id="asset-image" title="Generar imagen" describedBy={view === "form" ? "asset-image-note" : "asset-image-help"} initialFocus={view === "form" ? prompt : close} openSeq={s.openSeq}>
      {view === "loading" ? (
        <p id="asset-image-help" role="status" className="flex items-center gap-1.5 p-4 text-[12px] text-muted-hi">
          <Loader2 size={14} aria-hidden className="shrink-0 animate-spin" />
          Comprobando los proveedores…
        </p>
      ) : view === "empty" ? (
        <>
          <EmptyProviders />
          <footer className="flex items-center justify-end gap-2 border-t border-line p-3">
            <SecondaryButton onClick={closeAssetDialog}>Cerrar</SecondaryButton>
            <OpenSettingsButton buttonRef={close} />
          </footer>
        </>
      ) : (
        <form
          noValidate
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="asset-image-prompt" className={LABEL}>
                Describe la imagen
              </label>
              <textarea
                ref={prompt}
                id="asset-image-prompt"
                rows={3}
                maxLength={ASSET_LIMITS.promptChars}
                placeholder={IMAGE_PROMPT_PLACEHOLDER}
                value={s.image.prompt}
                aria-describedby={counter ? "asset-image-counter" : undefined}
                onChange={(e) => setImageField({ prompt: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    submit();
                  }
                }}
                className={`${FIELD} h-auto max-h-[calc(6lh+14px)] min-h-[calc(3lh+14px)] resize-none overflow-y-auto py-1.5 leading-snug [field-sizing:content]`}
              />
              {counter && (
                <span id="asset-image-counter" className="self-end text-[11px] text-muted tabular-nums">
                  {counter}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <span className={LABEL}>Proveedor</span>
              <ChoiceSegmented
                label="Proveedor"
                value={provider}
                onChange={(p) => setImageField({ provider: p })}
                options={ASSET_PROVIDER_IDS.map((id) => ({ value: id, label: PROVIDER_LABEL[id], reason: providerReason(s.status, id) }))}
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className={LABEL}>Formato</span>
              <Segmented
                label="Formato"
                value={s.image.size}
                onChange={(size) => setImageField({ size })}
                options={ASSET_SIZE_IDS.map((id) => ({ value: id, label: SIZE_LABEL[id], title: sizeTip(id, provider) }))}
              />
            </div>
            {imageId && <Switch label="Sustituir la imagen seleccionada" checked={s.image.replace} onChange={(replace) => setImageField({ replace })} />}
            {note && (
              <p id="asset-image-note" className={NOTE}>
                {note}
              </p>
            )}
          </fieldset>
          <footer className="flex items-center justify-end gap-2 border-t border-line p-3">
            <SecondaryButton onClick={closeAssetDialog}>Cancelar</SecondaryButton>
            <PrimaryButton blocker={blocker} keys="Meta+Enter">
              Generar
            </PrimaryButton>
          </footer>
        </form>
      )}
    </DialogShell>
  );
}
