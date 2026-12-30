import { File, MoreHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { PAGE_NAME_MAX } from "../../../core/model/pages.ts";
import type { JavPage } from "../../../core/model/types.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { sendOps } from "../../services/net.ts";
import { commandKeyHandler } from "../../state/appHotkeys.ts";
import { claimPress } from "../../state/modeHotkeys.ts";
import { useEditor } from "../../state/store.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { movePage } from "./pageActions.ts";
import { rectOf, rowEl, uiNameError, usePagesUi, type Anchor } from "./pagesUi.ts";

const platform = keyPlatform();

// ——— Filas ———

// Campo de renombrado: misma piel que los campos de fields.tsx, pero con borde de foco/error propio.
// `-ml-[9px]` compensa borde + px-2 para que el texto quede en el eje del nombre de la fila (pl-4).
const RENAME_INPUT = "-ml-[9px] h-7 w-[calc(100%+9px)] min-w-0 rounded-md border bg-field px-2 text-[12px] text-fg outline-none";

function RenameField({ page, onDone: done }: { page: JavPage; onDone: (byKeyboard: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // Al desmontarse el campo el navegador puede disparar un blur tardío: solo se termina una vez.
  const ended = useRef(false);
  const onDone = (byKeyboard: boolean) => {
    if (ended.current) return;
    ended.current = true;
    done(byKeyboard);
  };
  const [value, setValue] = useState(page.name);
  const [before] = useState(page.name);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = (byKeyboard: boolean) => {
    if (ended.current) return;
    const doc = useEditor.getState().doc;
    const next = value.trim();
    // Vacío o sin cambios: vuelve al nombre anterior sin error.
    if (!doc || !next || next === before || next === page.name) return onDone(byKeyboard);
    const err = uiNameError(next, doc, page.id);
    if (err) {
      setError(err);
      if (byKeyboard) ref.current?.select();
      return;
    }
    sendOps([{ op: "renamePage", page: page.id, name: next }], "Renombrar página");
    onDone(byKeyboard);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
      <input
        ref={ref}
        value={value}
        maxLength={PAGE_NAME_MAX}
        aria-label="Nombre de la página"
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        className={`${RENAME_INPUT} ${error ? "border-danger" : "border-focus"}`}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onBlur={() => commit(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            claimPress(e.nativeEvent);
            commit(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            // Mantener Esc cancela el nombre y nada más: sus repeticiones no suben al lienzo desde la fila.
            claimPress(e.nativeEvent);
            onDone(true);
          }
        }}
      />
      {error && (
        <p id={errorId} role="alert" className="text-[11px] leading-snug text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function PageRow({ page, index, total, active, tabbable, agents }: { page: JavPage; index: number; total: number; active: boolean; tabbable: boolean; agents: string[] }) {
  const renaming = usePagesUi((u) => u.renaming === page.id);
  const over = usePagesUi((u) => (u.dnd.over?.id === page.id ? u.dnd.over.pos : null));
  const menuOpen = usePagesUi((u) => u.floating?.pageId === page.id);

  const activate = () => useEditor.getState().setPage(page.id);
  const openMenu = (anchor: Anchor, keyboard: boolean) => usePagesUi.setState({ floating: { kind: "menu", pageId: page.id, anchor, keyboard } });
  const endRename = (byKeyboard: boolean) => {
    usePagesUi.setState({ renaming: null });
    if (byKeyboard) queueMicrotask(() => rowEl(page.id)?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    // Comandos de la página enfocada (registro `pageRow`): solo aquí, no en todo el lienzo.
    const row = e.currentTarget;
    const used = commandKeyHandler({
      "pageRow.rename": () => usePagesUi.setState({ renaming: page.id }),
      "pageRow.contextMenu": () => openMenu(rectOf(row), true),
      "pageRow.moveUp": () => movePage(page.id, index - 1, true),
      "pageRow.moveDown": () => movePage(page.id, index + 1, true),
    }, platform)(e.nativeEvent);
    if (used) {
      // También la repetición (una página se mueve un puesto por pulsación) y sin llegar al lienzo.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Navegación de la lista (ARIA): sigue siendo local.
    const rows = Array.from(row.closest('[role="listbox"]')?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const i = rows.indexOf(row);
    let target: HTMLElement | undefined;
    switch (e.key) {
      case "ArrowDown":
        target = rows[i + 1];
        break;
      case "ArrowUp":
        target = rows[i - 1];
        break;
      case "Home":
        target = rows[0];
        break;
      case "End":
        target = rows[rows.length - 1];
        break;
      case "Enter":
      case " ":
        activate();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    target?.focus();
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    const { dragging, over: cur } = usePagesUi.getState().dnd;
    if (!dragging || dragging === page.id) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const pos = e.clientY - r.top < r.height / 2 ? "before" : "after";
    if (cur?.id !== page.id || cur.pos !== pos) usePagesUi.setState({ dnd: { dragging, over: { id: page.id, pos } } });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const { dragging, over: target } = usePagesUi.getState().dnd;
    usePagesUi.setState({ dnd: { dragging: null, over: null } });
    const doc = useEditor.getState().doc;
    if (!doc || !dragging || !target) return;
    const shown = visiblePages(doc);
    const from = shown.findIndex((p) => p.id === dragging);
    const slot = shown.findIndex((p) => p.id === target.id) + (target.pos === "after" ? 1 : 0);
    movePage(dragging, from < slot ? slot - 1 : slot, false);
  };

  const agentTitle = agents.length ? `${agents.join(", ")} ${agents.length === 1 ? "está" : "están"} trabajando aquí` : undefined;

  return (
    <div
      role="option"
      data-page-id={page.id}
      aria-selected={active}
      aria-setsize={total}
      aria-posinset={index + 1}
      aria-keyshortcuts="F2 Alt+ArrowUp Alt+ArrowDown Shift+F10"
      tabIndex={tabbable ? 0 : -1}
      data-tip={renaming ? undefined : page.name}
      draggable={!renaming}
      onFocus={(e) => e.target === e.currentTarget && usePagesUi.setState({ focusId: page.id })}
      onKeyDown={onKeyDown}
      onClick={() => !renaming && activate()}
      onDoubleClick={() => {
        activate();
        usePagesUi.setState({ renaming: page.id });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, false);
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/x-jav-page", page.id);
        usePagesUi.setState({ dnd: { dragging: page.id, over: null } });
      }}
      onDragOver={onDragOver}
      onDragLeave={() => usePagesUi.getState().dnd.over?.id === page.id && usePagesUi.setState((u) => ({ dnd: { ...u.dnd, over: null } }))}
      onDrop={onDrop}
      onDragEnd={() => usePagesUi.setState({ dnd: { dragging: null, over: null } })}
      className={`group relative flex min-h-[34px] flex-none cursor-default items-center gap-2 rounded-[10px] pr-1.5 pl-2.5 text-[13px] animate-fade-in transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:animate-none motion-reduce:transition-none ${
        active ? "bg-[var(--shell-pressed)] text-[var(--shell-ink)] shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)]" : menuOpen ? "bg-[var(--shell-active)] text-[var(--shell-ink)]" : "text-[var(--shell-muted)] hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)]"
      }`}
    >
      {!renaming && <File size={14} aria-hidden className={`shrink-0 ${active ? "text-[var(--shell-accent)]" : "text-[var(--shell-faint)]"}`} />}
      {over === "before" && <span className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded bg-accent" />}
      {over === "after" && <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
      {renaming ? (
        <RenameField page={page} onDone={endRename} />
      ) : (
        <span className={`min-w-0 flex-1 truncate ${active ? "font-medium" : ""}`}>{page.name}</span>
      )}
      {agents.length > 0 && !renaming && <span role="img" aria-label={agentTitle} data-tip={agentTitle} className="size-1.5 shrink-0 rounded-full bg-agent" />}
      {!renaming && (
        <button
          tabIndex={tabbable ? 0 : -1}
          aria-label={`Opciones de «${page.name}»`}
          data-page-menu-trigger
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-tip="Opciones de la página"
          className={`-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${menuOpen ? "opacity-100" : "opacity-0"}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (menuOpen) usePagesUi.setState({ floating: null });
            else openMenu(rectOf(e.currentTarget), e.detail === 0);
          }}
        >
          <MoreHorizontal size={13} />
        </button>
      )}
    </div>
  );
}
