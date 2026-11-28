import { useRef, useSyncExternalStore } from "react";
import { closeGeneralSettings, generalSettingsOpener, isGeneralSettingsOpen, subscribeGeneralSettings } from "../../state/editorPreferences.ts";
import { Dialog, DialogContent } from "../../ui/arc/dialog/dialog.tsx";
import { GeneralSettingsBody } from "./GeneralSettingsBody.tsx";
import { GENERAL_SETTINGS_TITLE } from "./generalSettingsModel.ts";
import styles from "./GeneralSettings.module.css";

/** Arc gestiona capas y foco; la preferencia conserva su contrato inmediato y su disparador original. */
export function GeneralSettingsDialog() {
  const open = useSyncExternalStore(subscribeGeneralSettings, isGeneralSettingsOpen);
  const returnFocus = useRef<HTMLElement | null>(null);
  if (open) returnFocus.current = generalSettingsOpener();
  return <Dialog open={open} onOpenChange={value => { if (!value) closeGeneralSettings(); }}>
    <DialogContent title={GENERAL_SETTINGS_TITLE} closeLabel="Cerrar" description="Preferencias de este equipo. Los cambios se aplican al momento." aria-modal="true" data-jav-general-settings="" className={styles.dialog} onCloseAutoFocus={event => {
      event.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('[aria-modal="true"]')) return;
      returnFocus.current?.focus();
    }}>
      <GeneralSettingsBody />
    </DialogContent>
  </Dialog>;
}
