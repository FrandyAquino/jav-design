import { codeConnectOf } from "../model/codeConnect.ts";
import { expandInstance } from "../render/resolve.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/**
 * Catálogo puro de lo que conserva cada salida (U7). Lo comparten el panel Prototipo, el paquete React (U1) y la
 * semántica de exportación (U12): una sola fuente para que los avisos no se contradigan. Cada afirmación está
 * anclada a una prueba sobre el exportador real (`tests/core/export/capabilities.test.ts`); si un exportador
 * cambia, cambia aquí y en esa prueba en el mismo commit. Nunca se deduce soporte de nombres de capas.
 */
export const EXPORT_OUTPUTS = ["react", "react-package", "html", "prototype-html", "site"] as const;
export type ExportOutput = (typeof EXPORT_OUTPUTS)[number];
export const EXPORT_FEATURES = ["links", "states", "motion", "fonts", "code", "codeConnect", "hrefs"] as const;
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
  code: "Capas de código en el lienzo",
  codeConnect: "Code Connect",
  hrefs: "Enlaces web de capas",
};

const NO_CONNECT: ExportCapability = { support: "none", note: "Code Connect no se aplica: se exporta el diseño de la instancia." };
const STATIC_CODE = "Se exporta lo que se ve en el lienzo; la configuración de código no se ejecuta ni se incluye.";

export const EXPORT_CAPABILITIES: Readonly<Record<ExportOutput, ExportOutputInfo>> = {
  react: {
    label: "React + Tailwind",
    summary: "Componente visual estático: reproduce el diseño, no el comportamiento. Con Code Connect importa componentes de tu repositorio.",
    features: {
      links: { support: "none", note: "No incluye navegación ni overlays del prototipo." },
      states: { support: "partial", note: "Cada estado llega como un valor de la propiedad de variante; el componente no cambia solo con hover, pressed ni focus: conecta tú esa lógica." },
      motion: { support: "none", note: "Las animaciones no se exportan; usa la exportación de Motion (vídeo, GIF o Lottie)." },
      fonts: { support: "partial", note: "Las fuentes propias van incrustadas en el CSS; las de Google necesitan el <link> que indica la cabecera de la hoja de tema. Inter, la predeterminada, no entra en ese enlace: tu proyecto debe cargarla." },
      code: { support: "partial", note: STATIC_CODE },
      codeConnect: { support: "partial", note: "Las instancias conectadas se importan del módulo de tu repositorio: ese código no se incluye y su comportamiento es el tuyo. Con overrides, temas o perfiles responsive no representables se usa el componente generado y el archivo lo avisa." },
      hrefs: { support: "full", note: "Los enlaces web válidos de textos y frames se conservan." },
    },
  },
  "react-package": {
    label: "Paquete React (.zip)",
    summary: "Proyecto Vite + React + Tailwind v4 autónomo: componente visual, tema completo, imágenes locales, manifiesto y README. No se instala ni se ejecuta.",
    features: {
      links: { support: "none", note: "No incluye navegación ni overlays del prototipo: los botones enlazados son visuales." },
      states: { support: "partial", note: "Cada estado llega como un valor de la propiedad de variante; el componente no cambia solo con hover, pressed ni focus: conecta tú esa lógica." },
      motion: { support: "none", note: "Las animaciones no se exportan; usa la exportación de Motion (vídeo, GIF o Lottie)." },
      fonts: { support: "partial", note: "Las fuentes propias van incrustadas en el tema; las de Google se enlazan en index.html y necesitan red; Inter y las demás no se incluyen: el manifiesto las lista." },
      code: { support: "partial", note: STATIC_CODE },
      codeConnect: { support: "partial", note: "No importa módulos de tu repositorio: las instancias conectadas usan el componente generado para que el paquete compile solo." },
      hrefs: { support: "none", note: "Los destinos de los enlaces web se omiten: el paquete es visual y no copia direcciones que puedan llevar datos privados." },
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
      codeConnect: NO_CONNECT,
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
      codeConnect: NO_CONNECT,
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
      codeConnect: NO_CONNECT,
      hrefs: { support: "partial", note: "Solo enlaces http(s), mailto, tel y anclas internas; el resto se quita." },
    },
  },
};

/**
 * Tope de nodos del árbol efectivo (instancias expandidas incluidas). Una expansión puede pasarse como mucho
 * `MAX_EXPANDED_NODES` antes de cortar, así que el trabajo total queda acotado por la suma de ambos.
 */
export const EXPORT_ASSESS_MAX_NODES = 20_000;

export interface ExportAssessment {
  output: ExportOutput;
  /** `roots`: solo las raíces pedidas; `document`: todas las páginas. Es una evaluación orientativa, no la exportación. */
  scope: "roots" | "document";
  /** Funciones que el alcance usa de verdad, en el orden de `EXPORT_FEATURES`. */
  used: ExportFeature[];
  /** Solo las usadas que no llegan completas, para avisar antes de exportar. */
  limits: (ExportCapability & { feature: ExportFeature; label: string })[];
  /** Se agotó el tope: puede haber funciones usadas que no aparecen. */
  truncated: boolean;
}

/** Nodos que pintan texto (y piden fuente): igual que `fontUsage`, también Inter predeterminada, tablas, gráficos y texto en trazado. */
const paintsText = (n: JavNode): boolean => n.visible !== false && (n.type === "text" || n.type === "table" || !!n.chart || !!n.pathText);

/**
 * Qué funciones usa `roots` (o el documento entero) y qué limitaciones aplica `output`. Recorre el árbol que
 * pintan los exportadores: expande instancias con overrides y slots (`expandInstance`) dentro de un único
 * presupuesto compartido. Los estados se detectan por conjuntos de variantes con `states`; nunca por nombres.
 */
export function assessExport(doc: JavDocument, output: ExportOutput, roots?: readonly JavNode[]): ExportAssessment {
  const scope = roots ?? doc.pages.flatMap((p) => p.children);
  const stateful = new Set<string>();
  let budget = EXPORT_ASSESS_MAX_NODES, truncated = false;
  // Conjuntos con estados: solo los componentes del documento, con su propio tope.
  let statesBudget = EXPORT_ASSESS_MAX_NODES;
  const findSets = (nodes: readonly JavNode[]) => { for (const n of nodes) {
    if (statesBudget-- <= 0) { truncated = true; return; }
    if (n.variantSet?.states) for (const c of n.children ?? []) stateful.add(c.id);
    if (n.children) findSets(n.children);
  } };
  findSets(doc.pages.flatMap((p) => p.children));
  const found = new Set<ExportFeature>();
  const visit = (n: JavNode, depth: number): void => {
    if (budget <= 0 || depth > 64) { truncated = true; return; }
    budget--;
    if (n.prototype?.length) found.add("links");
    if (n.motion) found.add("motion");
    if (n.code) found.add("code");
    if (typeof n.href === "string" && n.href) found.add("hrefs");
    if (paintsText(n)) found.add("fonts");
    if (n.variantSet?.states) found.add("states");
    // Exportar un componente conectado directamente también importa su módulo: React lo trata como instancia.
    if (n.reusable && codeConnectOf(doc, n.id)) found.add("codeConnect");
    if (n.type === "instance") {
      if (typeof n.ref === "string" && stateful.has(n.ref)) found.add("states");
      // Las anidadas pierden `ref` al expandirse: el aviso de cada expansión (también las anidadas) conserva el origen.
      const expanded = expandInstance(doc, n, 0, { expanded: (original) => {
        if (typeof original.ref !== "string") return;
        if (codeConnectOf(doc, original.ref)) found.add("codeConnect");
        if (stateful.has(original.ref)) found.add("states");
      } });
      if (expanded) { budget++; visit(expanded, depth + 1); }
      return;
    }
    for (const c of n.children ?? []) visit(c, depth + 1);
  };
  for (const r of scope) visit(r, 0);
  const used = EXPORT_FEATURES.filter((f) => found.has(f)), info = EXPORT_CAPABILITIES[output];
  const limits = used.filter((f) => info.features[f].support !== "full").map((f) => ({ feature: f, label: EXPORT_FEATURE_LABELS[f], ...info.features[f] }));
  return { output, scope: roots ? "roots" : "document", used, limits, truncated };
}
