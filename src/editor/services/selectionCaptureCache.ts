import { stylesheetSources, type SheetSource } from "./selectionRaster.ts";
import type { CaptureBlob } from "./screenshot.ts";

const TTL_MS = 10_000;

/** La revisión del documento no cubre estilos del editor, fuentes cargadas ni la geometría de los vecinos. */
export interface SelectionVisual {
  snapshot: object;
  world: HTMLElement;
  key: string;
}

// Las imágenes pueden cambiar de fotograma sin una mutación. El contenido
// vivo y el que necesita el rasterizador de reserva nunca entran en la caché.
const VOLATILE = [
  "img", "image", "canvas", "video", "audio", "iframe", "input", "select", "textarea", "object", "embed",
  "animate", "animateTransform", "set", "[contenteditable]", "[data-jav-code-runtime]", '[style*="url(" i]',
].join(",");

function appearance(world: HTMLElement) {
  const doc = world.ownerDocument;
  const view = doc.defaultView;
  if (!view || !world.isConnected || doc.fonts?.status !== "loaded" || doc.adoptedStyleSheets.length ||
      world.getAnimations({ subtree: true }).length || world.querySelector(VOLATILE)) return null;
  // WebKit puede recrear el objeto JS de una fuente si se libera la última
  // referencia. Conservarlo durante la entrada permite detectar reemplazos reales.
  const faces = Array.from(doc.fonts);
  const fonts = [];
  for (const face of faces) {
    if (face.status === "error" || face.status === "loading") return null;
    fonts.push([face.status, face.family, face.style, face.weight, face.stretch, face.unicodeRange,
      face.featureSettings, face.display, face.ascentOverride, face.descentOverride, face.lineGapOverride]);
  }
  const style = view.getComputedStyle(world);
  const stamp = JSON.stringify([view.innerWidth, view.innerHeight, view.devicePixelRatio, style.color, style.fontFamily,
    style.transform, fonts]);
  return { faces, stamp, ready: doc.fonts.ready };
}

function unchanged(entry: Entry) {
  const current = appearance(entry.world);
  return current?.stamp === entry.visual.stamp && current.ready === entry.visual.ready &&
    current.faces.length === entry.visual.faces.length && current.faces.every((face, i) => face === entry.visual.faces[i]);
}

// El culling restaura este atributo al soltar la región y lo quita antes de
// medirla de nuevo. No se copia a la imagen ni altera el contenido del clon.
function changed(records: MutationRecord[], world: HTMLElement) {
  return records.some(r => r.type !== "attributes" || r.target !== world || r.attributeName !== "data-jav-containment");
}

function sameStyles(saved: readonly SheetSource[], doc: Document) {
  const current = stylesheetSources(doc);
  return current.length === saved.length && current.every((sheet, i) =>
    sheet.href === saved[i]!.href && sheet.text === saved[i]!.text);
}

interface Entry {
  snapshot: WeakRef<object>;
  world: HTMLElement;
  key: string;
  visual: NonNullable<ReturnType<typeof appearance>>;
  shot?: CaptureBlob;
  styles?: readonly SheetSource[];
  expires: number;
  observer: MutationObserver;
  dispose: () => void;
}

/** Un único PNG por editor. El observador se arma antes de clonar para no
 * asociar un PNG antiguo al estado que exista cuando termine toBlob. */
export class SelectionCaptureCache {
  private entry?: Entry;

  clear() {
    this.entry?.dispose();
    this.entry = undefined;
  }

  read(visual: SelectionVisual): CaptureBlob | undefined {
    const entry = this.entry;
    if (!entry?.shot) return;
    if (entry.snapshot.deref() === visual.snapshot && entry.world === visual.world &&
        entry.key === visual.key && this.valid(entry)) return { ...entry.shot };
    this.clear();
  }

  private valid(entry: Entry) {
    try {
      return this.entry === entry && performance.now() < entry.expires &&
        !changed(entry.observer.takeRecords(), entry.world) && unchanged(entry) &&
        (!entry.styles || sameStyles(entry.styles, entry.world.ownerDocument));
    } catch { return false; }
  }

  begin(visual: SelectionVisual) {
    this.clear();
    const { world, key } = visual;
    const doc = world.ownerDocument;
    try {
      if (key.length > 32_768) return;
      const stamp = appearance(world);
      if (!stamp) return;
      const snapshot = new WeakRef(visual.snapshot);
      const invalidate = () => { if (this.entry === entry) this.clear(); };
      // fonts.load puede haber resuelto antes de entregar loading/loadingdone.
      // Un ciclo posterior sustituye ready aunque termine antes del próximo envío.
      const fontEvent = () => {
        if (!stamp.ready || doc.fonts.status !== "loaded" || doc.fonts.ready !== stamp.ready) invalidate();
      };
      const observer = new MutationObserver(records => { if (changed(records, world)) invalidate(); });
      const timer = setTimeout(invalidate, TTL_MS);
      const dispose = () => {
        clearTimeout(timer);
        observer.disconnect();
        world.removeEventListener("scroll", invalidate, { capture: true });
        doc.fonts.removeEventListener("loading", fontEvent);
        doc.fonts.removeEventListener("loadingdone", fontEvent);
        doc.fonts.removeEventListener("loadingerror", invalidate);
      };
      const entry: Entry = { snapshot, world, key, visual: stamp, observer, dispose, expires: performance.now() + TTL_MS };
      this.entry = entry;
      observer.observe(world, { childList: true, attributes: true, characterData: true, subtree: true });
      observer.observe(doc.head, { childList: true, attributes: true, characterData: true, subtree: true });
      for (let el = world.parentElement; el; el = el.parentElement) observer.observe(el, { attributes: true });
      world.addEventListener("scroll", invalidate, true);
      doc.fonts.addEventListener("loading", fontEvent);
      doc.fonts.addEventListener("loadingdone", fontEvent);
      doc.fonts.addEventListener("loadingerror", invalidate);
      return (shot?: CaptureBlob, styles?: readonly SheetSource[]) => {
        if (this.entry !== entry) return;
        if (shot && styles && shot.blob.type === "image/png" && shot.blob.size > 0 && shot.blob.size <= 5 * 1024 * 1024 && this.valid(entry)) {
          // Reutiliza el CSS efectivo que ya leyó el serializador. Solo se vuelve a leer en un posible acierto.
          entry.styles = styles;
          entry.shot = { ...shot };
        } else this.clear();
      };
    } catch {
      // Documento incompleto, hoja opaca o API no disponible: capturar sin reutilización.
      this.clear();
    }
  }
}
