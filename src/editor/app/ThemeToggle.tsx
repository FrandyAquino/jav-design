import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { getPreferences, setPreferences, subscribePreferences } from "../state/editorPreferences.ts";

const ICON = "absolute transition-[opacity,transform] duration-[var(--duration-fast)] ease-[var(--ease-standard)]";

/**
 * Tema del editor en la cabecera: un clic alterna Claro y Oscuro. Es la misma preferencia que Ajustes generales ›
 * Tema del editor (se guarda y se sincroniza entre pestañas); solo cambia el chrome, no los diseños ni las exportaciones.
 * Muestra el tema activo: sol en Claro y luna en Oscuro.
 */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribePreferences, () => getPreferences().prefs.theme);
  const dark = theme === "dark";
  const label = dark ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      data-jav-theme-toggle=""
      onClick={() => setPreferences({ theme: dark ? "light" : "dark" })}
      className="jav-raised relative grid size-[34px] flex-none place-items-center overflow-hidden rounded-[10px]"
    >
      <Sun size={15} aria-hidden className={`${ICON} ${dark ? "scale-50 -rotate-90 opacity-0" : "scale-100 rotate-0 opacity-100"}`} />
      <Moon size={15} aria-hidden className={`${ICON} ${dark ? "scale-100 rotate-0 opacity-100" : "scale-50 rotate-90 opacity-0"}`} />
    </button>
  );
}
