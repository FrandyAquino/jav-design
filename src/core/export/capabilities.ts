import { walk } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/**
 * Catálogo puro de lo que conserva cada salida (U7). Lo comparten el panel Prototipo, el paquete React (U1) y la
 * semántica de exportación (U12): una sola fuente para que los avisos no se contradigan. Cada afirmación está
 * anclada a una prueba sobre el exportador real (`tests/core/export/capabilities.test.ts`); si un exportador
 * cambia, cambia aquí y en esa prueba en el mismo commit. Nunca se deduce soporte de nombres de capas.
 */
export const EXPORT_OUTPUTS = ["react", "html", "prototype-html", "site"] as const;
export type ExportOutput = (typeof EXPORT_OUTPUTS)[number];
export const EXPORT_FEATURES = ["links", "states", "motion", "fonts", "code", "hrefs"] as const;
export type ExportFeature = (typeof EXPORT_FEATURES)[number];
/** `full`: se conserva y funciona; `partial`: llega con una condición explícita; `none`: no llega a la salida. */
export type ExportSupport = "full" | "partial" | "none";
export interface ExportCapability { support: ExportSupport; note: string }
export interface ExportOutputInfo { label: string; summary: string; features: Record<ExportFeature, ExportCapability> }

export const EXPORT_FEATURE_LABELS: Record<ExportFeature, string> = {
  links: "Enlaces del prototipo",
  states: "Estados hover, pressed y focus",
  motion: "Motion",
  fonts: "Fuentes",
  code: "Capas de código",
  hrefs: "Enlaces web de capas",
};

const STATIC_CODE = "Se exporta lo que se ve en el lienzo; la configuración de código no se ejecuta ni se incluye.";

export const EXPORT_CAPABILITIES: Readonly<Record<ExportOutput, ExportOutputInfo>> = {
  react: {
    label: "React + Tailwind",
    summary: "Componente visual estático: reproduce el diseño, no el comportamiento.",
    features: {
      links: { support: "none", note: "No incluye navegación ni overlays del prototipo." },
      states: { support: "partial", note: "Cada estado llega como un valor de la propiedad de variante; el componente no cambia solo con hover, pressed ni focus: conecta tú esa lógica." },
      motion: { support: "none", note: "Las animaciones no se exportan; usa la exportación de Motion (vídeo, GIF o Lottie)." },
      fonts: { support: "partial", note: "Las fuentes propias van incrustadas en el CSS; las de Google necesitan el <link> que indica la cabecera de la hoja de tema." },
      code: { support: "partial", note: STATIC_CODE },
      hrefs: { support: "full", note: "Los enlaces web válidos de textos y frames se conservan." },
    },
  },
  html: {
    label: "HTML (código)",
    summary: "Marcado estático de la selección o la página, con CSS o Tailwind.",
    features: {
      links: { support: "none", note: "No incluye navegación ni overlays del prototipo; usa «Descargar HTML interactivo»." },
      states: { support: "none", note: "Exporta la variante base de cada instancia." },
      motion: { support: "none", note: "Las animaciones no se exportan." },
      fonts: { support: "partial", note: "Las fuentes propias van incrustadas; las de Google se cargan desde su servicio y necesitan red." },
      code: { support: "partial", note: STATIC_CODE },
      hrefs: { support: "full", note: "Los enlaces web válidos de textos y frames se conservan." },
    },
  },
  "prototype-html": {
    label: "HTML interactivo",
    summary: "Todos los frames raíz visibles con su navegación, en un solo archivo que funciona sin el servidor Jav.",
    features: {
      links: { support: "full", note: "Clic, entrada del puntero y tiempo; navegar, overlay y volver. Los enlaces rotos no hacen nada." },
      states: { support: "none", note: "Solo «Jugar» en el editor reproduce hover, pressed y focus; el archivo conserva la variante base." },
      motion: { support: "none", note: "Las animaciones no se reproducen en el archivo." },
      fonts: { support: "partial", note: "Las fuentes propias van incrustadas; las de Google, imágenes e iconos externos pueden necesitar red." },
      code: { support: "partial", note: STATIC_CODE },
      hrefs: { support: "none", note: "Los enlaces web de las capas se quitan para que solo navegue el prototipo." },
    },
  },
  site: {
    label: "Sitio estático",
    summary: "Copia fija de un frame raíz con imágenes, fuentes, iconos y breakpoints. No se publica en Internet.",
    features: {
      links: { support: "none", note: "No incluye prototipos: es una sola página fija." },
      states: { support: "none", note: "Sin estados interactivos." },
      motion: { support: "none", note: "Sin motion." },
      fonts: { support: "full", note: "Las fuentes usadas se incorporan al archivo antes de descargar; sin ellas en caché la descarga se detiene y lo explica." },
      code: { support: "partial", note: STATIC_CODE },
      hrefs: { support: "partial", note: "Solo enlaces http(s), mailto, tel y anclas internas; el resto se quita." },
    },
  },
};

/** Tope de nodos visitados: la evaluación es un aviso, no un recorrido completo garantizado. */
export const EXPORT_ASSESS_MAX_NODES = 20_000;

export interface ExportAssessment {
  output: ExportOutput;
  /** Funciones que el alcance usa de verdad, en el orden de `EXPORT_FEATURES`. */
  used: ExportFeature[];
  /** Solo las usadas que no llegan completas, para avisar antes de exportar. */
  limits: (ExportCapability & { feature: ExportFeature; label: string })[];
  truncated: boolean;
}

/** Fuentes: solo cuenta la familia declarada en un texto distinta de Inter, la predeterminada. */
const usesFonts = (node: JavNode): boolean =>
  node.type === "text" && typeof node.fontFamily === "string" && node.fontFamily !== "Inter";

/**
 * Qué funciones usa `roots` (o el documento entero) y qué limitaciones aplica `output`. Recorre como mucho
 * `EXPORT_ASSESS_MAX_NODES`; los estados se detectan por los conjuntos de variantes con `states` del documento.
 */
export function assessExport(doc: JavDocument, output: ExportOutput, roots?: readonly JavNode[]): ExportAssessment {
  const scope = roots ?? doc.pages.flatMap((p) => p.children);
  const stateful = new Set<string>();
  let budget = EXPORT_ASSESS_MAX_NODES, truncated = false;
  const visit = (nodes: readonly JavNode[], fn: (n: JavNode) => void) => walk([...nodes], (n) => {
    if (budget <= 0) { truncated = true; return false; }
    budget--; fn(n);
  });
  visit(doc.pages.flatMap((p) => p.children), (n) => {
    if (n.variantSet?.states) for (const c of n.children ?? []) stateful.add(c.id);
  });
  budget = EXPORT_ASSESS_MAX_NODES;
  const found = new Set<ExportFeature>();
  visit(scope, (n) => {
    if (n.prototype?.length) found.add("links");
    if (n.motion) found.add("motion");
    if (n.code) found.add("code");
    if (typeof n.href === "string" && n.href) found.add("hrefs");
    if (n.variantSet?.states || (n.type === "instance" && typeof n.ref === "string" && stateful.has(n.ref))) found.add("states");
    if (usesFonts(n)) found.add("fonts");
  });
  const used = EXPORT_FEATURES.filter((f) => found.has(f)), info = EXPORT_CAPABILITIES[output];
  const limits = used.filter((f) => info.features[f].support !== "full").map((f) => ({ feature: f, label: EXPORT_FEATURE_LABELS[f], ...info.features[f] }));
  return { output, used, limits, truncated };
}
