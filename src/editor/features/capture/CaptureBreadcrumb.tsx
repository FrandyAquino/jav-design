import { Fragment, useLayoutEffect, useRef } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { pickCaptureParent, type CaptureState } from "../../state/capture.ts";
import { BREADCRUMB_EMPTY_TEXT, BREADCRUMB_LABEL, crumbItems, crumbTip, parentBlocker, pickedSize, PICK_HINT_TEXT } from "./captureBarModel.ts";

type CrumbState = Pick<CaptureState, "picked" | "hoverLabel" | "hoverKey" | "pickedKeys" | "pickedPath" | "picking" | "parenting" | "phase" | "devtools">;

/**
 * Ruta de jerarquía del elemento elegido (`Página › Contenido principal › Sección › Botón`). Cada paso anterior al
 * elegido lo sustituye (sube esos niveles); el último es el elegido, con su tamaño. Solo nombres de etiqueta: la ruta
 * nunca lleva clases, ids ni texto de la página. Sin elegido, explica qué hacer; eligiendo, cómo leer el recuadro.
 */
export function CaptureBreadcrumb({ s }: { s: CrumbState }) {
  const scroller = useRef<HTMLOListElement>(null);
  const items = crumbItems(s.pickedPath);
  const blocker = parentBlocker(s);
  const size = pickedSize(s.picked);

  // El elegido siempre a la vista: la ruta se desplaza hasta el final al cambiar.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [s.pickedPath]);

  if (s.picking || items.length === 0) {
    return (
      <p data-inspection-key={s.picking ? s.hoverKey ?? undefined : undefined} className="min-w-20 flex-1 truncate px-1 text-[12px] text-muted" data-tip={s.picking ? s.hoverLabel ?? PICK_HINT_TEXT : BREADCRUMB_EMPTY_TEXT} role={s.picking ? "status" : undefined}>
        {s.picking ? s.hoverLabel ?? PICK_HINT_TEXT : BREADCRUMB_EMPTY_TEXT}
      </p>
    );
  }

  return (
    <nav aria-label={BREADCRUMB_LABEL} aria-busy={s.parenting || undefined} className="flex min-w-20 flex-1 items-center gap-1">
      <ol ref={scroller} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item, i) => {
          const last = item.levels === 0;
          return (
            <Fragment key={`${i}-${item.tag}`}>
              {i > 0 && (
                <li aria-hidden className="flex shrink-0 text-muted">
                  <ChevronRight size={11} />
                </li>
              )}
              <li className="flex shrink-0">
                {last ? (
                  <span
                    data-inspection-key={s.pickedKeys[i]}
                    aria-current="location"
                    data-tip={crumbTip(item, null)}
                    className="flex h-6 items-center gap-1.5 rounded-md bg-accent/15 px-1.5 text-[12px] font-medium whitespace-nowrap text-accent-soft"
                  >
                    {item.name}
                    {size && <span className="text-[11px] font-normal tabular-nums opacity-80">{size}</span>}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-inspection-key={s.pickedKeys[i]}
                    aria-label={`${item.name}, etiqueta ${item.tag}`}
                    aria-disabled={blocker ? true : undefined}
                    data-tip={crumbTip(item, blocker)}
                    onClick={() => {
                      if (!blocker) pickCaptureParent(item.levels);
                    }}
                    className="flex h-6 cursor-pointer items-center rounded-md px-1.5 text-[12px] whitespace-nowrap text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted motion-reduce:transition-none"
                  >
                    {item.name}
                  </button>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {s.parenting && <Loader2 size={12} aria-hidden className="shrink-0 animate-spin text-muted" />}
    </nav>
  );
}
