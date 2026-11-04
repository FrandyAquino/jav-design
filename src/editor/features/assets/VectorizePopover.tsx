import { useEffect, useRef, useSyncExternalStore } from "react";
import { VECTOR_DETAILS, type VectorDetail } from "../../../core/assets/assets.ts";
import { busySlots, closeAssetDialog, getAssets, setVectorizeField, submitVectorize, subscribeAssets } from "../../state/assets.ts";
import { useEditor } from "../../state/store.ts";
import { NumberInput, Segmented, Switch } from "../../ui/fields.tsx";
import { DETAIL_TIPS, clampColors, vectorizeBlocker } from "./assetsModel.ts";
import { PrimaryButton, returnAssetFocus } from "./GenerateImageDialog.tsx";

const DETAIL_LABEL: Record<VectorDetail, string> = { low: "Bajo", medium: "Medio", high: "Alto" };
const WIDTH = 240;
const MARGIN = 8;
/** Alto aproximado del panel para que no se salga por abajo (se recoloca si el ancla está cerca del borde). */
const HEIGHT = 200;

/** Posición fija junto al ancla (donde se abrió el menú contextual), dentro de la ventana; sin ancla, sobre la barra. */
function placement(anchor: { x: number; y: number } | null): { left: number; top: number } {
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
  const vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const x = anchor?.x ?? (vw - WIDTH) / 2;
  const y = anchor?.y ?? vh - HEIGHT - 72;
  return {
    left: Math.round(Math.min(Math.max(MARGIN, x), vw - WIDTH - MARGIN)),
    top: Math.round(Math.min(Math.max(MARGIN, y), vh - HEIGHT - MARGIN)),
  };
}

/**
 * «Vectorizar…» sobre una imagen (§ Vectorizar): panel `role="dialog"` con la forma de `Popover`, anclado al
 * punto del menú contextual que lo abre (T6 llama a `openVectorize(id, {x, y})`). Esc o clic fuera lo cierran.
 */
export function VectorizePopover() {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const doc = useEditor((st) => st.doc);
  const connected = useEditor((st) => st.connected);
  const panel = useRef<HTMLDivElement>(null);
  const d = s.dialog?.kind === "vectorize" ? s.dialog : null;
  const targetId = d?.targetId ?? "";
  const blocker = vectorizeBlocker({ doc, nodeId: targetId, status: s.status, busy: busySlots(s.jobs, s.pending), connected });

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("input")?.focus();
  }, [s.openSeq]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeAssetDialog();
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) closeAssetDialog();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      queueMicrotask(() => {
        if (!getAssets().dialog) returnAssetFocus();
      });
    };
  }, []);

  if (!d) return null;
  const pos = placement(d.anchor);

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Vectorizar"
      data-jav-ignore=""
      style={{ left: pos.left, top: pos.top }}
      onBlur={(e) => {
        if (e.relatedTarget && !panel.current?.contains(e.relatedTarget as Node)) closeAssetDialog();
      }}
      className="fixed z-50 flex w-[240px] max-w-[calc(100vw-16px)] origin-top-left flex-col gap-2 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
    >
      <h2 className="text-[12px] font-semibold text-fg">Vectorizar</h2>
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocker) submitVectorize();
        }}
      >
        <NumberInput
          label="Colores"
          title="Entre 2 y 16"
          value={s.vectorize.colors}
          onCommit={(v) => {
            const colors = clampColors(v);
            if (colors !== null) setVectorizeField({ colors });
          }}
        />
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-muted">Detalle</span>
          <Segmented
            label="Detalle"
            value={s.vectorize.detail}
            onChange={(detail) => setVectorizeField({ detail })}
            options={VECTOR_DETAILS.map((v) => ({ value: v, label: DETAIL_LABEL[v], title: DETAIL_TIPS[v] }))}
          />
        </div>
        <Switch label="Curvas suaves" checked={s.vectorize.smooth} onChange={(smooth) => setVectorizeField({ smooth })} />
        <div className="flex justify-end pt-1">
          <PrimaryButton blocker={blocker}>Vectorizar</PrimaryButton>
        </div>
      </form>
    </div>
  );
}
