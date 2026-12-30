import type { FileFormat } from "../../core/export/batch.ts";
import type { ExportFormat } from "../state/downloadExport.ts";

export type DialogFormat = FileFormat | ExportFormat;
export type ExportScope = "selection" | "page" | "frames" | "document" | "document-frames";
export interface ExportDialogRequest {
  scope?: ExportScope;
  format?: DialogFormat;
  ids?: readonly string[];
  scale?: number;
  opener: HTMLElement | null;
}

let request: ExportDialogRequest | null = null;
const listeners = new Set<() => void>();
const publish = () => { for (const listener of listeners) listener(); };

export function openExportDialog(options: Omit<ExportDialogRequest, "opener"> = {}) {
  if (request) return;
  request = { ...options, opener: document.activeElement instanceof HTMLElement ? document.activeElement : null };
  publish();
}

export function closeExportDialog() {
  request = null;
  publish();
}

export const getExportDialog = () => request;
export function subscribeExportDialog(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
