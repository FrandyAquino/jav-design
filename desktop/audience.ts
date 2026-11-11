/**
 * Ventana del público de «Presentar» en escritorio (spec 036 · D2, S1). Decisión pura, sin Electron, probada en
 * tests/desktop/audience.test.ts.
 *
 * El editor abre la ventana con `window.open("", "jav-audience", …)` y la pinta con un portal de React: la ventana no
 * carga URL ni código propio. Por eso la regla es exacta y todo lo demás se deniega:
 * - `url === "about:blank"` (ni fragmento, ni `data:`, ni `javascript:`, ni otra ruta) y `frameName === "jav-audience"`;
 * - pedida desde la ventana principal del editor, cargada en su origen exacto y fuera de un snapshot;
 * - sin cuerpo POST (un formulario con `target`) y sin otra ventana del público abierta.
 */
import { classifyUrl } from "./navigation.ts";

export const AUDIENCE_FRAME = "jav-audience";
export const AUDIENCE_URL = "about:blank";
export const AUDIENCE_TITLE = "Presentación · Jav Design";
export const AUDIENCE_BACKGROUND = "#000000";

export interface AudienceOpenRequest {
  /** `HandlerDetails.url`: la URL ya resuelta que pide `window.open`. */
  url: string;
  frameName: string;
  /** La pide el `webContents` de la ventana principal del editor (comparado por id en el proceso principal). */
  fromEditorWindow: boolean;
  /** URL actual de quien la pide (`webContents.getURL()`). */
  openerUrl: string;
  /** Hay una ventana del público viva. */
  audienceOpen: boolean;
  /** `HandlerDetails.postBody` presente. */
  hasPostBody?: boolean;
}

export function allowAudienceWindow(req: AudienceOpenRequest, editorOrigin: string): boolean {
  if (req.url !== AUDIENCE_URL || req.frameName !== AUDIENCE_FRAME) return false;
  if (!req.fromEditorWindow || req.audienceOpen || req.hasPostBody) return false;
  return classifyUrl(req.openerUrl, editorOrigin).kind === "editor";
}

/**
 * Registro de la ventana del público viva, por `webContents.id`. `about:blank` hereda el origen del editor y no se
 * puede distinguir por URL de otra ventana en blanco: el permiso de pantalla completa se decide por este id.
 */
export interface AudienceRegistry {
  readonly open: boolean;
  register(id: number): void;
  unregister(id: number): void;
  has(id: number | undefined | null): boolean;
}

export function createAudienceRegistry(): AudienceRegistry {
  let current: number | null = null;
  return {
    get open() {
      return current !== null;
    },
    register(id) {
      current = id;
    },
    unregister(id) {
      // Solo la ventana registrada se borra a sí misma: un cierre tardío de otra no libera el hueco.
      if (current === id) current = null;
    },
    has(id) {
      return current !== null && id === current;
    },
  };
}

/**
 * Opciones de la ventana hija fijadas por el proceso principal (`overrideBrowserWindowOptions`): las `features` de
 * `window.open` no deciden tamaño, título ni `webPreferences`. Mismo endurecimiento que la ventana del editor.
 */
export function audienceWindowOptions() {
  return {
    width: 1280,
    height: 720,
    minWidth: 480,
    minHeight: 270,
    title: AUDIENCE_TITLE,
    backgroundColor: AUDIENCE_BACKGROUND,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      navigateOnDragDrop: false,
    },
  } as const;
}
