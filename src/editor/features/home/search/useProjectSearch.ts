import { useEffect, useMemo, useState } from "react";
import { withRequestDeadline } from "../../../services/requestDeadline.ts";
import { useEditor } from "../../../state/store.ts";
import { locate } from "../../../../core/model/tree.ts";
import { calendarDay, timelineWindow, type Range, type TimelineItem } from "../timelineModel.ts";
import type { HomeDocument } from "../homeModel.ts";
import { addHistory, buildSearch, findProjects, HISTORY_KEY, readHistory, SCOPES, suggestions, type Destination, type Scope, type SearchIndex } from "./searchModel.ts";

async function loadIndex(owner: AbortSignal): Promise<SearchIndex> {
  return withRequestDeadline(async signal => {
    const response = await fetch("/api/rpc", {
      method: "POST", headers: { "content-type": "application/json", "x-jav-client": "editor" },
      body: JSON.stringify({ method: "getHomeSearchIndex", params: {} }), signal,
    });
    const { ok, result } = await response.json() as { ok: boolean; result?: SearchIndex };
    if (!response.ok || !ok || !Array.isArray(result?.projects) || !result.projects.every(project => Array.isArray(project.entries))) {
      throw new Error("No se pudo consultar el índice de búsqueda.");
    }
    return result;
  }, owner);
}

export function revealMatch(id: string, target?: Destination) {
  if (!target || !("pageId" in target)) return;
  const state = useEditor.getState();
  if (!state.doc || state.docId !== id) return;
  const { pageId, nodeId } = target;
  const page = state.doc.pages.find(page => page.id === pageId);
  if (!page) return;
  const found = nodeId ? locate(state.doc, nodeId) : null;
  if (nodeId && found?.page.id !== pageId) return;
  state.setPage(pageId);
  if (nodeId) {
    useEditor.getState().setSelection([nodeId]);
    useEditor.getState().requestFit([nodeId]);
  }
}

function readLocalHistory() {
  try { return readHistory(localStorage.getItem(HISTORY_KEY)); } catch { return []; }
}

export function useProjectSearch(documents: readonly HomeDocument[], today: number, enabled: boolean, query: string, typing: boolean, items: TimelineItem[], range: Range) {
  const [palette, setPalette] = useState(false);
  const [scope, setScope] = useState<Scope>("all");
  const [history, setHistory] = useState(readLocalHistory);
  const [position, setPosition] = useState(0);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [interval, setIntervalFilter] = useState<Range | null>(null);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ docs: readonly HomeDocument[]; catalog: SearchIndex | null; revision: number }>();
  const active = enabled && (palette || typing || !!query);
  const current = useMemo(() => {
    if (loaded?.revision !== revision || loaded.docs.length !== documents.length) return null;
    return documents.every((doc, i) => loaded.docs[i]?.id === doc.id && loaded.docs[i]?.updatedAt === doc.updatedAt) ? loaded : null;
  }, [documents, loaded, revision]);
  const needsIndex = active && !current;
  useEffect(() => {
    if (!needsIndex) return;
    const owner = new AbortController();
    const timer = setTimeout(() => {
      void loadIndex(owner.signal).then(catalog => {
        if (!owner.signal.aborted) setLoaded({ docs: documents, catalog, revision });
      }).catch(() => {
        if (!owner.signal.aborted) setLoaded({ docs: documents, catalog: null, revision });
      });
    }, loaded ? 100 : 0);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [needsIndex, documents, revision, loaded]);

  const model = useMemo(() => buildSearch(active ? documents : [], loaded?.catalog ?? null, today), [documents, loaded, today, active]);
  const matches = useMemo(() => findProjects(model, query, scope), [model, query, scope]);
  const activeRange = interval ?? (range !== "all" && matches.some(hit => {
    const day = calendarDay(new Date(hit.doc.updatedAt));
    return day < today - range;
  }) ? "all" : range);
  const searchWindow = useMemo(() => query ? timelineWindow(items, today, activeRange) : null, [items, today, activeRange, query]);
  const hits = useMemo(() => {
    if (!interval || interval === "all" || !searchWindow) return matches;
    const ids = new Set(searchWindow.visible.map(doc => doc.id));
    return matches.filter(hit => ids.has(hit.doc.id)).map((hit, index) => ({ ...hit, rank: index + 1 }));
  }, [matches, interval, searchWindow]);
  const empty = !!query && active && !palette && !needsIndex && !hits.length;
  const alternatives = useMemo(() => empty ? suggestions(model, history, scope) : [], [empty, model, history, scope]);
  const save = (next: string[]) => {
    setHistory(next);
    try {
      if (next.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      else localStorage.removeItem(HISTORY_KEY);
    } catch { /* Con almacenamiento bloqueado se conserva solo en memoria. */ }
  };
  const cursor = Math.max(0, cursorId ? hits.findIndex(hit => hit.doc.id === cursorId) : 0);
  const rewind = () => { setPosition(0); setCursorId(null); };
  const chooseScope = (value: Scope) => { setScope(value); rewind(); };
  const reset = () => { setIntervalFilter(null); setPalette(false); chooseScope("all"); };
  return {
    activeRange, searchWindow, filterRange: (value: Range) => { setIntervalFilter(value); rewind(); },
    palette, setPalette, scope, chooseScope, position: !palette && hits.length ? cursor : position, rewind, reset,
    history, clearHistory: () => save([]), remember: () => { if (hits.length) save(addHistory(history, query)); },
    cycle: (step: number) => chooseScope(SCOPES[(SCOPES.findIndex(item => item.id === scope) + step + SCOPES.length) % SCOPES.length]!.id),
    move: (count: number, step: number) => {
      if (palette || !hits.length) { if (count) setPosition(value => (value + step + count) % count); }
      else setCursorId(hits[(cursor + step + hits.length) % hits.length]!.doc.id);
    },
    outsideRange: empty && !!matches.length, hits, model, empty, query, alternatives, loading: needsIndex && !loaded?.catalog, failed: current?.catalog === null, retry: () => setRevision(value => value + 1),
  };
}

export type ProjectSearch = ReturnType<typeof useProjectSearch>;
