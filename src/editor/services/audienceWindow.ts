// Ventana del público (spec 036 · D1.1, D1.2, S1). La pinta el mismo árbol de React del editor con un portal sobre
// `root`; este módulo solo la abre, le copia estilos y atributos de tema (con `audienceMirror.ts`, diferido) y avisa
// cuando se cierra. Sin store.
// Seguridad: nunca `document.write` ni `innerHTML`; todo lo que entra en la ventana son nodos importados del editor
// (`importNode`) o elementos vacíos creados con `createElement`.

import { openPopup } from "./audiencePopup.ts";

export { AUDIENCE_NAME } from "./audiencePopup.ts";
const TITLE = "Presentación · Jav Design";
const ROOT_ATTR = "data-jav-audience-root";

export interface AudienceHandle {
  win: Window;
  root: HTMLElement;
  close(): void;
  /**
   * Avisa una sola vez si la ventana se cierra por fuera (la persona, el navegador). `close()` no avisa. Si ya se
   * cerró por fuera antes de suscribirse (la sesión diferida llega tarde), avisa al momento.
   */
  onClosed(fn: () => void): () => void;
}

/** Lo que el servicio usa del entorno; en pruebas son dobles mínimos. */
export interface AudienceEnv {
  window: Window;
  MutationObserver: typeof MutationObserver;
}

interface Live extends AudienceHandle {
  /** Suelta observador y escuchas; `false` si ya estaba suelta. */
  dispose(): boolean;
  notify(): void;
}

type AudienceMirror = typeof import("./audienceMirror.ts");

/** `loadMirror` puede devolver el módulo ya cargado (pruebas) o su `import()` (editor). */
export function createAudienceService(
  env: () => AudienceEnv | null,
  loadMirror: () => AudienceMirror | Promise<AudienceMirror> = () => import("./audienceMirror.ts"),
) {
  let current: Live | null = null;

  function open(): AudienceHandle | null {
    const e = env();
    if (!e) return null;
    if (current && !current.win.closed) {
      current.win.focus();
      return current;
    }
    return adopt(openPopup(e.window));
  }

  /** Toma una ventana ya abierta con `openPopup` (dentro del gesto) y la prepara. `null` = bloqueada. */
  function adopt(win: Window | null): AudienceHandle | null {
    const e = env();
    if (!e || !win || win.closed) return null;
    if (current && current.win === win) return current;
    if (current) gone(current);
    let doc: Document;
    try {
      // El navegador reutiliza la ventana con este nombre: solo vale si sigue en blanco y es nuestra (mismo origen).
      if (win.location.href !== "about:blank") return null;
      doc = win.document;
    } catch {
      return null;
    }
    const handle = attach(e, win, doc);
    current = handle;
    return handle;
  }

  function attach(e: AudienceEnv, win: Window, doc: Document): Live {
    const host = e.window;
    const src = host.document;
    // Una ventana reutilizada puede traer lo de una sesión anterior del editor.
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.title = TITLE;
    // Negro desde el primer fotograma, antes de que lleguen las hojas y el portal.
    doc.documentElement.style.backgroundColor = "black";
    const root = doc.createElement("div");
    root.setAttribute(ROOT_ATTR, "");
    doc.body.appendChild(root);

    const listeners = new Set<() => void>();
    let done = false;
    let closedOutside = false;

    // La copia de estilos va en un módulo diferido (no pesa en el arranque). Hasta la primera copia, el contenido no se
    // ve: mejor negro que sin estilos.
    root.style.visibility = "hidden";
    let stopMirror: (() => void) | null = null;
    const startMirror = (m: AudienceMirror | null) => {
      if (done) return;
      if (m) stopMirror = m.mirrorInto(src, doc, e.MutationObserver);
      root.style.visibility = "";
    };
    const loaded = loadMirror();
    // Sin el módulo (fallo de red) se muestra igual: sin copia, pero no en negro para siempre.
    if (loaded instanceof Promise) loaded.then(startMirror, () => startMirror(null));
    else startMirror(loaded);

    const onPageHide = () => gone(handle);
    const onFocus = () => {
      if (win.closed) gone(handle);
    };
    const onHostPageHide = () => handle.close();
    win.addEventListener("pagehide", onPageHide);
    host.addEventListener("focus", onFocus);
    host.addEventListener("pagehide", onHostPageHide);

    const handle: Live = {
      win,
      root,
      dispose(): boolean {
        if (done) return false;
        done = true;
        stopMirror?.();
        stopMirror = null;
        win.removeEventListener("pagehide", onPageHide);
        host.removeEventListener("focus", onFocus);
        host.removeEventListener("pagehide", onHostPageHide);
        if (current === handle) current = null;
        return true;
      },
      close() {
        if (!handle.dispose()) return;
        listeners.clear();
        if (!win.closed) win.close();
      },
      onClosed(fn: () => void) {
        if (done) {
          if (closedOutside) fn();
          return () => {};
        }
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      notify() {
        closedOutside = true;
        const fns = [...listeners];
        listeners.clear();
        for (const fn of fns) fn();
      },
    };
    return handle;
  }

  function gone(handle: Live) {
    if (handle.dispose()) handle.notify();
  }

  return {
    open,
    adopt,
    current(): AudienceHandle | null {
      if (current && current.win.closed) gone(current);
      return current;
    },
    close() {
      current?.close();
    },
  };
}

const service = createAudienceService(() =>
  typeof window === "undefined" || typeof MutationObserver === "undefined" ? null : { window, MutationObserver },
);

/** Abre (o recupera) la ventana del público. Llamar dentro del gesto de la persona. `null` = bloqueada. */
export function openAudienceWindow(): AudienceHandle | null {
  return service.open();
}

/** La ventana que `presentation.ts` abrió en el gesto con `openAudiencePopup`, ya preparada. */
export function adoptAudienceWindow(win: Window | null): AudienceHandle | null {
  return service.adopt(win);
}

export function currentAudience(): AudienceHandle | null {
  return service.current();
}

/** Cierra la ventana sin avisar a `onClosed` (el cierre es nuestro, no de la persona). */
export function closeAudienceWindow(): void {
  service.close();
}
