import type { HomeIndex } from "../storage/homeIndex.ts";

/** El router añade esta marca después de comprobar el origen y el cliente del editor. */
export const HOME_SUMMARY_EDITOR = Symbol("home-summary-editor");

export const HOME_SEARCH_ABORT = Symbol("home-search-abort");

type EditorParams = Record<string, unknown> & { [HOME_SUMMARY_EDITOR]?: boolean; [HOME_SEARCH_ABORT]?: AbortSignal };

function check(params: EditorParams, operation: string) {
  if (params[HOME_SUMMARY_EDITOR] !== true) throw new Error("Inicio requiere el editor.");
  if (Object.keys(params).length) throw new Error(`${operation} no acepta argumentos.`);
}

export function createHomeSummaryRpc(index: Pick<HomeIndex, "summary" | "searchIndex">) {
  return {
    async getHomeSummary(params: EditorParams) {
      check(params, "El resumen de Inicio");
      try { return await index.summary(); }
      catch (cause) { throw new Error("No se pudo consultar la carpeta de proyectos.", { cause }); }
    },
    async getHomeSearchIndex(params: EditorParams) {
      check(params, "La búsqueda de Inicio");
      try { return await index.searchIndex(params[HOME_SEARCH_ABORT]); }
      catch (cause) { throw new Error("No se pudo consultar la carpeta de proyectos.", { cause }); }
    },
  };
}
