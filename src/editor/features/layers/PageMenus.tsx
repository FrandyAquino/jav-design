import { ArrowDown, ArrowUp, Copy, PencilLine, Trash2 } from "lucide-react";
import { useId, type ReactNode } from "react";
import { MAX_PAGES } from "../../../core/model/pages.ts";
import type { JavPage } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";

import { usePagesUi, rowEl, duplicatePage, movePage, deletePage, requestDelete, type Floating } from "./pageActions.ts";
import { FloatingLayer } from "./PageFloatingLayer.tsx";
const MENU_ITEM = "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] focus-visible:outline-offset-[-2px]";

function MenuItem({ icon, label, hint, disabledTitle, danger, onSelect }: { icon: ReactNode; label: string; hint?: string; disabledTitle?: string | null; danger?: boolean; onSelect: () => void }) {
  const disabled = !!disabledTitle;
  return (
    <button
      role="menuitem"
      aria-disabled={disabled || undefined}
      data-tip={disabledTitle ?? undefined}
      onClick={(e) => {
        e.preventDefault();
        if (!disabled) onSelect();
      }}
      className={`${MENU_ITEM} ${disabled ? "cursor-not-allowed opacity-50" : danger ? "text-danger hover:bg-danger/15" : "text-fg hover:bg-field"}`}
    >
      <span className={`shrink-0 ${danger ? "" : "text-muted"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[11px] text-muted">{hint}</span>}
    </button>
  );
}

export function PageMenu({ page, floating }: { page: JavPage; floating: Floating }) {
  const doc = useEditor((s) => s.doc);
  if (!doc) return null;
  const shown = visiblePages(doc);
  const i = shown.findIndex((p) => p.id === page.id);
  const close = (restore: boolean) => {
    usePagesUi.setState({ floating: null });
    if (restore) queueMicrotask(() => rowEl(page.id)?.focus());
  };
  const full = doc.pages.length >= MAX_PAGES ? `Máximo ${MAX_PAGES} páginas por documento` : null;
  return (
    <FloatingLayer anchor={floating.anchor} role="menu" label={`Página «${page.name}»`} keyboard={floating.keyboard} onClose={close} className="w-[220px]">
      <MenuItem
        icon={<PencilLine size={14} />}
        label="Renombrar"
        hint="F2"
        onSelect={() => {
          usePagesUi.setState({ floating: null, renaming: page.id });
        }}
      />
      <MenuItem
        icon={<Copy size={14} />}
        label="Duplicar"
        disabledTitle={full}
        onSelect={() => {
          close(false);
          duplicatePage(page);
        }}
      />
      <MenuItem
        icon={<ArrowUp size={14} />}
        label="Subir"
        hint="⌥↑"
        disabledTitle={i <= 0 ? "Ya es la primera" : null}
        onSelect={() => {
          close(floating.keyboard);
          movePage(page.id, i - 1, floating.keyboard);
        }}
      />
      <MenuItem
        icon={<ArrowDown size={14} />}
        label="Bajar"
        hint="⌥↓"
        disabledTitle={i >= shown.length - 1 ? "Ya es la última" : null}
        onSelect={() => {
          close(floating.keyboard);
          movePage(page.id, i + 1, floating.keyboard);
        }}
      />
      <div role="separator" className="mx-2 my-1 h-px bg-line" />
      <MenuItem
        icon={<Trash2 size={14} />}
        label="Borrar página"
        danger
        disabledTitle={shown.length <= 1 ? "Un documento necesita al menos una página" : null}
        onSelect={() => requestDelete(page, floating.anchor, floating.keyboard)}
      />
    </FloatingLayer>
  );
}

export function DeleteDialog({ page, floating }: { page: JavPage; floating: Floating }) {
  const titleId = useId();
  const bodyId = useId();
  // Mismo criterio que la cabecera de «Capas»: capas raíz de la página.
  const n = page.children.length;
  const close = (restore: boolean) => {
    usePagesUi.setState({ floating: null });
    if (restore) queueMicrotask(() => rowEl(page.id)?.focus());
  };
  return (
    <FloatingLayer anchor={floating.anchor} role="dialog" labelledBy={titleId} describedBy={bodyId} keyboard={floating.keyboard} onClose={close} className="w-[280px] p-3">
      <h3 id={titleId} className="text-[12.5px] font-semibold break-words text-fg">
        ¿Borrar la página «{page.name}»?
      </h3>
      <p id={bodyId} className="mt-1 text-[12px] leading-snug text-muted">
        Tiene {n} {n === 1 ? "capa" : "capas"}. Puedes deshacerlo <span className="whitespace-nowrap">con ⌘Z.</span>
      </p>
      <div className="mt-3 flex justify-end gap-1.5">
        <button data-autofocus onClick={() => close(true)} className="h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi">
          Cancelar
        </button>
        <button
          onClick={() => {
            usePagesUi.setState({ floating: null });
            deletePage(page.id, true);
          }}
          className="h-7 rounded-md bg-danger/15 px-2.5 text-[12px] font-medium text-danger hover:bg-danger/25"
        >
          Borrar página
        </button>
      </div>
    </FloatingLayer>
  );
}

// ——— Filas ———

// Campo de renombrado: misma piel que los campos de fields.tsx, pero con borde de foco/error propio.
// `-ml-[9px]` compensa borde + px-2 para que el texto quede en el eje del nombre de la fila (pl-4).
