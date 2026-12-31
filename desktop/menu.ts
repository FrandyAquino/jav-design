/**
 * Menú de la app por plataforma (sin Electron en tiempo de ejecución: solo tipos; probado en tests/desktop).
 *
 * macOS: menú de la app (Acerca de, Ocultar…, Salir) y «Ventana» del sistema. Windows y Linux no tienen menú de
 * app ni los roles `hide`/`hideOthers`/`unhide`: «Salir» va en Archivo y «Acerca de» en Ayuda.
 */
import type { MenuItemConstructorOptions } from "electron";
import { revealFolderLabel } from "./platform.ts";

export interface MenuActions {
  newDocument: () => void;
  open: () => void;
  importWeb: () => void;
  /** Archivo › «Capturar web…» (spec 066). Opcional para no romper a quien construye el menú sin ella. */
  captureWeb?: () => void;
  revealDocuments: () => void;
  exportReact: () => void;
  exportHtml: () => void;
  undo: () => void;
  redo: () => void;
  /** ⌘W: cierra el documento a la vista si hay otros en las pestañas; con uno solo, la ventana. */
  closeTab: () => void;
  /** Solo Nightly: Archivo › «Importar desde Jav Design…» (lee la carpeta de producción, nunca escribe en ella). */
  importFromProduction?: () => void;
  importFromDevelopment?: () => void;
}

/** `appName`: nombre del canal (`desktop/channel.ts`) en el menú de la app y «Acerca de». */
export function menuTemplate(platform: NodeJS.Platform, dev: boolean, actions: MenuActions, appName = "Jav Design"): MenuItemConstructorOptions[] {
  const mac = platform === "darwin";
  const appMenu: MenuItemConstructorOptions[] = mac
    ? [
        {
          label: appName,
          submenu: [
            { role: "about", label: `Acerca de ${appName}` },
            { type: "separator" },
            { role: "hide", label: `Ocultar ${appName}` },
            { role: "hideOthers", label: "Ocultar otros" },
            { role: "unhide", label: "Mostrar todo" },
            { type: "separator" },
            { role: "quit", label: `Salir de ${appName}` },
          ],
        },
      ]
    : [];
  const closing: MenuItemConstructorOptions[] = [
    { label: "Cerrar pestaña", accelerator: "CmdOrCtrl+W", click: actions.closeTab },
    { role: "close", label: "Cerrar ventana", accelerator: "Shift+CmdOrCtrl+W" },
  ];
  const fileEnd: MenuItemConstructorOptions[] = mac
    ? closing
    : [...closing, { role: "quit", label: "Salir", accelerator: "Ctrl+Q" }];
  return [
    ...appMenu,
    {
      label: "Archivo",
      submenu: [
        { label: "Nuevo documento", accelerator: "CmdOrCtrl+N", click: actions.newDocument },
        { label: "Abrir…", accelerator: "CmdOrCtrl+O", click: actions.open },
        ...(actions.importFromProduction ? [{ label: "Importar desde Jav Design…", click: actions.importFromProduction }] : []),
        ...(actions.importFromDevelopment ? [{ label: "Importar desde desarrollo…", click: actions.importFromDevelopment }] : []),
        { label: "Importar web…", click: actions.importWeb },
        // Sin acción, sin entrada: nunca un elemento de menú que no hace nada.
        ...(actions.captureWeb ? [{ label: "Capturar web…", click: actions.captureWeb }] : []),
        { label: revealFolderLabel(platform), click: actions.revealDocuments },
        { type: "separator" },
        { label: "Exportar selección a React…", accelerator: "Shift+CmdOrCtrl+E", click: actions.exportReact },
        { label: "Exportar como HTML…", click: actions.exportHtml },
        { type: "separator" },
        ...fileEnd,
      ],
    },
    {
      label: "Edición",
      submenu: [
        { label: "Deshacer", accelerator: "CmdOrCtrl+Z", click: actions.undo },
        // Windows y Linux usan también Ctrl+Y para rehacer; el editor ya lo trata en el canvas.
        { label: "Rehacer", accelerator: mac ? "Shift+CmdOrCtrl+Z" : "Ctrl+Shift+Z", click: actions.redo },
        { type: "separator" },
        // Roles nativos: disparan los eventos copy/cut/paste que maneja el editor.
        { role: "cut", label: "Cortar" },
        { role: "copy", label: "Copiar" },
        { role: "paste", label: "Pegar" },
        // Sin este rol, en macOS ⌘A no hace nada en campos de texto. Fuera de ellos el editor se queda la tecla
        // (seleccionar capas) y el menú no llega a dispararse.
        { role: "selectAll", label: "Seleccionar todo" },
      ],
    },
    {
      label: "Visualización",
      submenu: [
        ...(dev ? ([{ role: "reload", label: "Recargar" }, { role: "toggleDevTools", label: "Herramientas de desarrollo" }, { type: "separator" }] as MenuItemConstructorOptions[]) : []),
        { role: "togglefullscreen", label: "Pantalla completa" },
      ],
    },
    mac ? { role: "windowMenu", label: "Ventana" } : { label: "Ventana", submenu: [{ role: "minimize", label: "Minimizar" }] },
    ...(mac ? [] : [{ label: "Ayuda", submenu: [{ role: "about", label: `Acerca de ${appName}` }] } as MenuItemConstructorOptions]),
  ];
}
