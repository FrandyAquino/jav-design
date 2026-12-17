import { useEffect, useState } from "react";
import type { HomeDocument } from "./homeModel.ts";
import { withRequestDeadline } from "../../services/requestDeadline.ts";

export interface ProjectSummary {
  id: string; updatedAt: string; pages: number | null; screens: number | null; kits: string[] | null; width?: number; height?: number;
}
export interface SystemSummary {
  id: string; name: string; components: number; usedBy: number | null; updatedAt?: string;
}
export interface Summary { projects: ProjectSummary[]; systems: SystemSummary[]; folder: string }

async function loadSummary(signal: AbortSignal) {
  return withRequestDeadline(async deadline => {
    const response = await fetch("/api/rpc", {
      method: "POST", headers: { "content-type": "application/json", "x-jav-client": "editor" },
      body: JSON.stringify({ method: "getHomeSummary", params: {} }), signal: deadline,
    });
    if (!response.ok) throw new Error("No se pudo consultar el índice.");
    const { ok, result } = await response.json() as { ok: boolean; result?: Summary };
    if (!ok || !Array.isArray(result?.projects) || !Array.isArray(result.systems) || typeof result.folder !== "string") throw new Error("Índice no disponible.");
    return result;
  }, signal);
}

export function useHomeSummary(documents: readonly HomeDocument[], enabled: boolean) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    // Una ráfaga de revisiones del WS solo necesita la última lectura.
    let attempt = 0;
    const refresh = () => {
      void loadSummary(controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setSummary(result);
        setError(false);
        if (result.projects.some(project => project.pages === null) && attempt < 2) {
          timer = setTimeout(refresh, ++attempt * 1000);
        }
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    };
    let timer = setTimeout(refresh, 80);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [documents, enabled, revision]);
  return { summary, error, retry: () => setRevision(value => value + 1) };
}
