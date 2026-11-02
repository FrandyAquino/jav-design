import { normalizeCodePrefs, type CodePrefs } from "./codeModel.ts";

// Formato y opciones del panel Código (spec 028 · D3): del editor, nunca del documento.
const KEY = "jav.code.prefs";

export function loadCodePrefs(): CodePrefs {
  try {
    return normalizeCodePrefs(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    // Sin almacenamiento (privado, bloqueado) o JSON roto: los predeterminados.
    return normalizeCodePrefs(null);
  }
}

export function saveCodePrefs(prefs: CodePrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // No recordar no es un error: el panel sigue funcionando con lo elegido en esta sesión.
  }
}
