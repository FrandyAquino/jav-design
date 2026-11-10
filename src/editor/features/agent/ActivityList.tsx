import { EDITOR_SIGNATURE } from "../../../core/agents/signature.ts";
import { pageById } from "../../../core/model/pages.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { useEditor } from "../../state/store.ts";

const PAGE_CHIP_MAX = 24;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function ActivityList() {
  const activity = useEditor((s) => s.activity);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const entries = [...activity].reverse();
  // Va a la página de la entrada (si es otra) y selecciona sus nodos que sigan existiendo.
  const open = (a: (typeof activity)[number]) => {
    const state = useEditor.getState();
    const target = a.pageId && state.doc && pageById(state.doc, a.pageId) ? a.pageId : null;
    if (target && target !== state.pageId) state.setPage(target);
    const doc = useEditor.getState().doc;
    const ids = doc ? a.nodeIds.filter((id) => !!findResolved(doc, id)).slice(0, 20) : [];
    if (ids.length) useEditor.getState().setSelection(ids);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {entries.length === 0 && <p className="px-2 py-6 text-center text-[12px] text-muted">Todavía no hay cambios en esta sesión.</p>}
      {entries.map((a) => {
        const page = a.pageId && a.pageId !== pageId && doc ? pageById(doc, a.pageId) : undefined;
        return (
          <button
            key={a.id}
            data-tip={page ? `Ir a la página «${page.name}»` : undefined}
            className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-field focus-visible:outline-offset-[-2px]"
            onClick={() => open(a)}
          >
            <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.agent === EDITOR_SIGNATURE ? "bg-muted" : "bg-agent"}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] text-fg">
                <b className="font-semibold">{a.agent}</b> · {a.summary}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                <span className="shrink-0">{new Date(a.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                {page && (
                  <span className="min-w-0 truncate rounded-md bg-accent/15 px-1.5 font-medium text-accent-soft">en «{clip(page.name, PAGE_CHIP_MAX)}»</span>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
