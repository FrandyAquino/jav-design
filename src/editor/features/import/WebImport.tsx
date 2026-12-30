import { lazy, useSyncExternalStore } from "react";
import { getWebImport, subscribeWebImport } from "../../state/webImport.ts";
import { LazyOnce } from "../../ui/LazyOnce.tsx";

const Dialog = lazy(() => import("./WebImportDialog.tsx").then((m) => ({ default: m.WebImportDialog })));

export function WebImport() {
  return <LazyOnce open={useSyncExternalStore(subscribeWebImport, () => getWebImport().open)}><Dialog /></LazyOnce>;
}
