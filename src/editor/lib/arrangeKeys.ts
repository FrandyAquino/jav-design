import type { KeyPlatform } from "../../core/keyboard/types.ts";
import { keyPlatform } from "./keyboardScope.ts";

/**
 * «Traer al frente» y «Enviar al fondo» en formato `aria-keyshortcuts` (Meta = ⌘, y Ctrl en PC al pintarlo), como el
 * registro (`editor.front`/`editor.back`): ⌥⌘] y ⌥⌘[ en Mac y Linux; en Windows Ctrl+Mayús+] y Ctrl+Mayús+[, porque
 * Ctrl+Alt es AltGr y en teclados como el español AltGr+] escribe «]».
 */
export const frontKeys = (platform: KeyPlatform = keyPlatform()): string => (platform === "windows" ? "Shift+Meta+]" : "Alt+Meta+]");
export const backKeys = (platform: KeyPlatform = keyPlatform()): string => (platform === "windows" ? "Shift+Meta+[" : "Alt+Meta+[");
