import { Image, ImagePlus, Settings, Shapes, Sparkles } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { busySlots, closeAssetDialog, ensureAssetStatus, getAssets, openGenerateImage, openIconDialog, openProviderSettings, openStockPhotos, subscribeAssets } from "../../state/assets.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { insertMenuOptions, type InsertOption } from "./assetsModel.ts";
import { SETTINGS_MENU_LABEL } from "./providerSettingsModel.ts";
import { AssetDialogPresence, useAssetDialogPresence } from "./assetDialogPresence.tsx";

function LoadError() {
  const presence = useRef(useAssetDialogPresence());
  useEffect(() => {
    closeAssetDialog();
    // Sin diálogo no hay salida animada que lo avise: se libera ya, o reabrirlo no enseñaría nada.
    presence.current?.onExitComplete();
    showError("No se pudo abrir el diálogo. Recarga el editor e inténtalo de nuevo.");
  }, []);
  return null;
}

/** Los diálogos se descargan al abrir el primero: no pesan en el arranque. */
const AssetDialogs = lazy<ComponentType<{ kind: ModalSession["kind"] | "vectorize" }>>(() => import("./AssetDialogs.tsx").catch(() => ({ default: LoadError })));

type ModalSession = { kind: "image" | "stock" | "icon" | "settings"; seq: number };

const ITEMS: { id: InsertOption; icon: typeof Image; label: string; open: (from?: HTMLElement | null) => void }[] = [
  { id: "image", icon: Sparkles, label: "Generar imagen…", open: openGenerateImage },
  { id: "stock", icon: Image, label: "Fotos de Unsplash…", open: openStockPhotos },
  { id: "icon", icon: Shapes, label: "Generar icono…", open: openIconDialog },
];

const trigger = () => document.querySelector<HTMLElement>("[data-jav-assets-trigger]");

/**
 * Botón «Insertar imagen» de la barra (§ Entradas) y montaje de los diálogos de assets: la barra está siempre
 * montada, así que no hace falta tocar `App.tsx`. También la región viva que anuncia «Imagen generada»…
 */
export function InsertImageMenu({ side = "top" }: { side?: "top" | "right" }) {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const connected = useEditor((st) => st.connected);
  const agentsInstalled = useEditor((st) => st.providers.some((p) => p.available));
  const options = insertMenuOptions({ status: s.status, connected, busy: busySlots(s.jobs, s.pending), agentsInstalled });
  const dialog = s.dialog?.kind;
  const [retained, setRetained] = useState<ModalSession | null>(null);
  const modal = dialog && dialog !== "vectorize" ? { kind: dialog, seq: s.openSeq } : null;
  if (modal && (retained?.kind !== modal.kind || retained.seq !== modal.seq)) setRetained(modal);
  if (dialog === "vectorize" && retained) setRetained(null);
  const visible = modal ?? (dialog === "vectorize" ? null : retained);
  const finish = () => setRetained(current => current?.seq === visible?.seq && current?.kind === visible?.kind && !getAssets().dialog ? null : current);

  return (
    <>
      <Popover
        side={side}
        align="left"
        label="Insertar imagen"
        className="w-[220px] max-w-[calc(100vw-16px)]"
        trigger={(open) => (
          <button
            data-jav-assets-trigger=""
            data-tip="Insertar imagen"
            aria-label="Insertar imagen"
            // El estado se pide al acercarse (antes del clic, que es del Popover) para que los motivos ya estén.
            onPointerEnter={() => ensureAssetStatus()}
            onFocus={() => ensureAssetStatus()}
            className={`jav-icon-button grid size-7 place-items-center rounded ${
              open || dialog ? "bg-field text-fg" : "text-muted hover:bg-field hover:text-fg"
            }`}
          >
            <ImagePlus size={16} />
          </button>
        )}
      >
        {(close) => [
          ...ITEMS.map((item) => {
            const o = options[item.id];
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-disabled={o.blocked ? "true" : undefined}
                data-tip={o.blocked ?? o.hint ?? undefined}
                onClick={() => {
                  if (o.blocked) return;
                  close();
                  item.open(trigger());
                }}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg outline-none focus-visible:bg-field focus-visible:outline-offset-[-2px] ${
                  o.blocked ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"
                }`}
              >
                <item.icon size={14} aria-hidden className="shrink-0 text-muted-hi" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            );
          }),
          <div key="sep" role="separator" className="my-1 h-px bg-line" />,
          <button
            key="settings"
            type="button"
            role="menuitem"
            aria-disabled={!connected ? "true" : undefined}
            data-tip={!connected ? options.image.blocked ?? undefined : "Claves de OpenAI y Unsplash y URL del generador local"}
            onClick={() => {
              if (!connected) return;
              close();
              openProviderSettings(trigger());
            }}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg outline-none focus-visible:bg-field focus-visible:outline-offset-[-2px] ${
              !connected ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"
            }`}
          >
            <Settings size={14} aria-hidden className="shrink-0 text-muted-hi" />
            <span className="min-w-0 flex-1 truncate">{SETTINGS_MENU_LABEL}</span>
          </button>,
        ]}
      </Popover>
      {/* Fuera de la barra: su `backdrop-blur` y su `@container` harían de bloque contenedor de lo `fixed`. */}
      {visible &&
        typeof document !== "undefined" &&
        createPortal(
          <AssetDialogPresence.Provider key={visible.kind} value={{ open: modal !== null, onExitComplete: finish }}>
            <Suspense fallback={null}><AssetDialogs kind={visible.kind} /></Suspense>
          </AssetDialogPresence.Provider>,
          document.body,
        )}
      {dialog === "vectorize" && typeof document !== "undefined" && createPortal(<Suspense fallback={null}><AssetDialogs kind="vectorize" /></Suspense>, document.body)}
      {/* Un carácter invisible alterno para que el mismo texto dos veces seguidas se vuelva a anunciar. */}
      <span role="status" aria-live="polite" className="sr-only">
        {s.announce ? `${s.announce.text}${s.announce.seq % 2 ? "\u200b" : ""}` : ""}
      </span>
    </>
  );
}
