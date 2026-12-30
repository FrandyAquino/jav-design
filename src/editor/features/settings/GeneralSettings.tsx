import { lazy, useSyncExternalStore } from "react";
import { isGeneralSettingsOpen, subscribeGeneralSettings } from "../../state/editorPreferences.ts";
import { LazyOnce } from "../../ui/LazyOnce.tsx";

const Dialog = lazy(() => import("./GeneralSettingsDialog.tsx").then((m) => ({ default: m.GeneralSettingsDialog })));

export function GeneralSettings() {
  return <LazyOnce open={useSyncExternalStore(subscribeGeneralSettings, isGeneralSettingsOpen)}><Dialog /></LazyOnce>;
}
