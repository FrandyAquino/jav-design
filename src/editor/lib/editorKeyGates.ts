import { keyboardCommand, type CommandId } from "../../core/keyboard/commands.ts";
import { scopesOf } from "../../core/keyboard/resolve.ts";

/**
 * Puertas de los atajos del editor (`app/EditorHotkeys.tsx`) que no son teclas: qué comandos compiten con cada
 * herramienta y qué teclas son de un control enfocado. Puras para probarlas sin montar la app.
 */

/**
 * Con Interactuar la selección sigue pero no se ve: solo compiten los comandos con `interact` entre sus ámbitos
 * (navegación, historial, zoom, herramientas) y las flechas desplazan (`interact.scroll`) en vez de mover capas
 * (spec 017 · D4). Fuera de Interactuar, los comandos propios de `interact` no compiten.
 */
export function enabledWithTool(id: CommandId, tool: string): boolean {
  const cmd = keyboardCommand(id);
  return tool === "interact" ? scopesOf(cmd).includes("interact") : cmd.scope !== "interact";
}

const CONTROLS = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=checkbox], [role=slider], [role=combobox]";
const CONTROL_KEYS: ReadonlySet<string> = new Set(["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

/**
 * Sobre un botón u opción enfocados, Retroceso/Supr/Enter/flechas sin ⌘/Ctrl son del control: no borran ni mueven
 * capas. Las filas de Capas (treeitem) no cuentan: ahí Supr borra la capa, como en el canvas.
 */
export function controlOwnsKey(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "target">): boolean {
  return CONTROL_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && e.target instanceof Element && !!e.target.closest(CONTROLS);
}
