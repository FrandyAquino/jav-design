import type { TextRun } from "./textRuns.ts";
/** Tamaño de un nodo: píxeles fijos, llenar el padre o ajustarse al contenido. */
export type Size = number | "fill" | "hug";

/** Número literal o referencia a variable (`$jav.space.md`). */
export type NumValue = number | string;

/** Spec 033 · familias de iconos. */
export type IconSetId = "lucide" | "material" | "phosphor";

export type NodeType = "table" | "frame" | "group" | "rect" | "ellipse" | "text" | "image" | "icon" | "instance" | "path" | "polygon" | "star";

/** Punto de un subtrayecto, en las coordenadas de `viewBox`. Manejadores relativos al punto. */
export interface PathPoint {
  x: number;
  y: number;
  /** Manejador de entrada (hacia el punto anterior), relativo. Ausente o [0,0] = sin manejador. */
  in?: [number, number];
  /** Manejador de salida (hacia el siguiente), relativo. */
  out?: [number, number];
  /** "smooth": los dos manejadores son colineales (al mover uno, el otro gira). Ausente = "corner". */
  type?: "corner" | "smooth";
}
export interface SubPath {
  /** ≥ 2 puntos (1 se acepta al entrar y se descarta al normalizar). */
  points: PathPoint[];
  /** Cerrado: segmento del último al primero. Ausente = abierto. */
  closed?: boolean;
}
export type FillRule = "nonzero" | "evenodd";
export type StrokeCap = "butt" | "round" | "square";
export type StrokeJoin = "miter" | "round" | "bevel";
/** Remate de los extremos de un subtrayecto abierto. */
export type ArrowHead = "none" | "line" | "triangle" | "circle" | "diamond" | "bar";

export type Layout = "none" | "horizontal" | "vertical";
export type Align = "start" | "center" | "end" | "stretch" | "baseline";
export type Justify = "start" | "center" | "end" | "between" | "around";
/** Qué hace una capa libre en horizontal al redimensionar su frame desde el editor. */
export type ConstraintX = "left" | "right" | "center" | "stretch" | "scale";
/** Qué hace una capa libre en vertical al redimensionar su frame desde el editor. */
export type ConstraintY = "top" | "bottom" | "center" | "stretch" | "scale";
/**
 * Qué pasa con el contenido que sobresale de un frame. `"scroll"` = los dos ejes; `"visible"` solo sirve para
 * anular el recorte o el scroll que llega del componente en una instancia. Spec 017 · D1.
 */
export type Overflow = "visible" | "hidden" | "scroll-x" | "scroll-y" | "scroll";
export type Padding = NumValue | [NumValue, NumValue] | [NumValue, NumValue, NumValue, NumValue];

export type StrokeSide = "top" | "right" | "bottom" | "left";

export const BLEND_MODES = [
  "normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
  "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity",
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export const STATIC_SEMANTICS = [
  "header", "nav", "main", "footer", "section", "article", "aside", "ul", "ol", "li", "p", "h1", "h2", "h3", "h4", "h5", "h6",
] as const;
export type StaticSemantic = (typeof STATIC_SEMANTICS)[number];
export type ImageFit = "cover" | "contain" | "stretch";
/** Parte visible de la imagen en fracción de la imagen original (0–1). w, h ≥ 0.01; x + w ≤ 1; y + h ≤ 1. Spec 023 · D6. */
export interface ImageCrop { x: number; y: number; w: number; h: number }

interface PaintBase {
  /** 0–1. Ausente = 1. */
  opacity?: number;
  /** Ausente = "normal". */
  blendMode?: BlendMode;
  /** false = oculto (el ojo del Inspector). Ausente = visible. */
  visible?: boolean;
}
export interface SolidPaint extends PaintBase {
  type: "solid";
  color: string;
}
/** Parada: color (`$variable`, hex, rgb…; nunca un degradado) en `position` 0–1. */
export interface GradientStop {
  color: string;
  position: number;
}
export const GRADIENT_COLOR_SPACES = ["srgb", "srgb-linear", "oklab", "oklch"] as const;
export interface GradientPaint extends PaintBase {
  type: "linear" | "radial" | "angular";
  /** 2–16. Un string es una parada sin posición: las de la lista se reparten a partes iguales (forma compacta). */
  stops: (string | GradientStop)[];
  /** Grados CSS (0 = hacia arriba, 90 = hacia la derecha). Lineal: dirección; angular: inicio. Ausente = 180 (lineal) / 0 (angular). */
  angle?: number;
  /** Centro en fracción de la caja (0–1). Radial y angular. Ausente = [0.5, 0.5]. */
  center?: [number, number];
  /** Radios de la elipse en fracción de la caja o celda (0–4). Solo radial. Ausente = [0.5, 0.5]. */
  size?: [number, number];
  /** Tamaño de la celda en px CSS, repetida desde la esquina superior izquierda. */
  tile?: [number, number];
  /** Espacio de interpolación. Ausente = comportamiento CSS de los colores de las paradas. */
  colorSpace?: (typeof GRADIENT_COLOR_SPACES)[number];
}
export interface ImagePaint extends PaintBase {
  type: "image";
  /** Como `src` de un nodo image (isSafeSrc): data:image en base64, http(s) o ruta relativa; agentes: data: o attachment:. */
  src: string;
  /** cover = Rellenar, contain = Ajustar, stretch = Estirar. Ausente = cover. */
  fit?: ImageFit;
  /** Punto de alineación del ajuste, en fracciones de la caja. */
  position?: [number, number];
}
export const TEXTURES = ["grain", "dots", "grid", "lines", "checker", "rays", "rings"] as const;
export type Texture = (typeof TEXTURES)[number];
/** Trama generada (sin imagen): deja ver lo que hay debajo entre sus marcas. Medidas en px CSS; en `rays`, en grados. */
export interface TexturePaint extends PaintBase {
  type: "texture";
  texture: Texture;
  /** Color de las marcas. `$variable` vale en todas menos en `grain` (va dentro de un SVG). Ausente = negro. */
  color?: string;
  /** Paso de la repetición (en `grain`, tamaño del grano). Ausente = `TEXTURE_DEFAULTS`. */
  size?: number;
  /** Grosor de la línea, el rayo o el anillo, o diámetro del punto. `grain` y `checker` no lo usan. */
  weight?: number;
  /** Grados: dirección de `lines`, giro de `rays`. */
  angle?: number;
  /** Centro de `rays` y `rings` en fracción de la caja. Ausente = [0.5, 0.5]. */
  center?: [number, number];
}
export const SHADERS = ["mesh", "aurora", "smoke", "marble", "liquid", "silk", "waves", "contour", "caustics", "ink", "halftone", "holo"] as const;
export type Shader = (typeof SHADERS)[number];
/** Superficie generada (`core/render/shader.ts`): cubre la caja y, con el mismo `seed`, sale siempre igual. */
export interface ShaderPaint extends PaintBase {
  type: "shader";
  shader: Shader;
  /** De 2 a 6 colores `#rrggbb` (van dentro de un SVG: sin `$variable`). Ausente = `SHADER_DEFAULTS`. */
  colors?: string[];
  /** Tamaño del dibujo, de 0,25 a 4. Ausente = 1. */
  scale?: number;
  /** De 0 a 1: contraste, deformación o número de líneas, según cuál sea. Ausente = 0,5. */
  intensity?: number;
  /** Grados. En `halftone`, el de la trama. */
  angle?: number;
  /** Variante, de 0 a 9999. Ausente = 1. */
  seed?: number;
}
export type Paint = SolidPaint | GradientPaint | ImagePaint | TexturePaint | ShaderPaint;
/** Forma simple (color / degradado CSS / $variable), una capa o una lista. En listas, el índice 0 es la capa de ARRIBA. */
export type Fill = string | Paint | (string | Paint)[];

export type StrokeAlign = "inside" | "center" | "outside";
export type StrokeStyle = "solid" | "dashed" | "dotted";

/** Borde (no ocupa espacio). Sin `sides`, los cuatro lados. */
export interface Stroke {
  color: string;
  width: NumValue;
  sides?: StrokeSide[];
  /** Ausente = "inside" (todos los bordes anteriores). */
  align?: StrokeAlign;
  /** Ausente = "solid". dashed/dotted usa los cuatro lados, salvo en bordes CSS de caja. */
  style?: StrokeStyle;
  /** Borde CSS recortado al contorno de la caja, sin participar en el layout. */
  boxEdge?: true;
  visible?: boolean;
}

export interface Shadow {
  x: number;
  y: number;
  blur: number;
  spread?: number;
  color: string;
  /** Sombra interior. Ausente = exterior. */
  inset?: boolean;
  visible?: boolean;
}

/**
 * Formas reales de `fill`, `stroke` y `shadow` (simple o lista; la primera, arriba). `NodeProps` las declara
 * todavía con su tipo heredado para no romper a quien aún lee la forma simple; los lectores nuevos
 * (paints.ts, paint.ts) aceptan estas.
 */
export interface PaintProps {
  fill?: Fill;
  stroke?: Stroke | Stroke[];
  shadow?: Shadow | Shadow[];
}

export interface NodeProps {
  pathText?: { text: string; size: number; font: string; color: string; offset: number };
  chart?: import("./chart.ts").ChartData;
  table?: import("./table.ts").TableData;
  responsive?: { enabled: true };
  breakpoints?: import("./responsiveProps.ts").BreakpointPatches;
  name?: string;
  x?: number;
  y?: number;
  width?: Size;
  height?: Size;
  /** Fuera del flujo del auto layout del padre: se coloca con x/y como en un frame libre. Solo cuenta si el padre tiene auto layout. Ausente = en el flujo. */
  absolute?: boolean;
  /** Qué hace la capa al redimensionar su frame desde el editor. Solo cuenta si es libre (padre frame sin layout, o `absolute`). Ausente = "left". */
  constraintX?: ConstraintX;
  /** Ídem en vertical. Ausente = "top". */
  constraintY?: ConstraintY;
  /** Límites de tamaño en px (número ≥ 0). Ausente = sin límite. Con min > max gana el mínimo (como CSS). */
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  visible?: boolean;
  /** Bloqueado: el canvas no lo selecciona ni lo mueve (se sigue eligiendo desde Capas). Solo editor. */
  locked?: boolean;
  opacity?: number;
  /**
   * Tipo heredado: en ejecución puede valer cualquier forma de `PaintProps["fill"]` (capas). Léelo siempre
   * con `paintsOf` (core/model/paints.ts). Se ensancha aquí cuando editor y exportación lean con paints.ts.
   */
  fill?: string;
  /** Tipo heredado: en ejecución puede ser una lista (`PaintProps["stroke"]`). Léelo con `strokesOf`. */
  stroke?: Stroke;
  radius?: NumValue | [NumValue, NumValue, NumValue, NumValue];
  /** Tipo heredado: en ejecución puede ser una lista (`PaintProps["shadow"]`). Léelo con `shadowsOf`. */
  shadow?: Shadow;
  /** Desenfoque de capa en px (0–250), o `$variable`. */
  blur?: NumValue;
  /** Desenfoque de fondo en px (0–250), o `$variable`: desenfoca lo que hay detrás (vidrio). */
  backdropBlur?: NumValue;
  /** Modo de fusión del nodo con lo que tiene debajo dentro de su página. Ausente = "normal". */
  blendMode?: BlendMode;
  /** Grados en el sentido de las agujas del reloj (convención CSS), alrededor del centro de la caja. Ausente = 0. */
  rotation?: number;
  /** Volteo horizontal (espejo respecto al eje vertical de la caja). Ausente = false. */
  flipX?: boolean;
  /** Volteo vertical. Ausente = false. */
  flipY?: boolean;
  /** Forma canónica de recortar (sin scroll). Léelo con `overflowOf` (core/model/overflow.ts). */
  clip?: boolean;
  /** Recorte por la caja de borde, con radios en px (sup. izq., sup. der., inf. der., inf. izq.). */
  insetClip?: [number, number, number, number];
  /**
   * Qué pasa con el contenido que sobresale de un frame. Si está, manda sobre `clip`. Ausente =
   * `clip ? "hidden" : "visible"`. Léelo con `overflowOf` y escríbelo con `overflowPatch`.
   */
  overflow?: Overflow;
  layout?: Layout;
  gap?: NumValue;
  padding?: Padding;
  align?: Align;
  justify?: Justify;
  wrap?: boolean;
  text?: string;
  /** U9 · tramos con negrita/cursiva/enlace sobre `text` (índices UTF-16). Léelos con `core/model/textRuns.ts`. */
  textRuns?: TextRun[];
  fontSize?: NumValue;
  fontWeight?: NumValue;
  fontFamily?: string;
  color?: string;
  /** Multiplicador del tamaño de letra, o `$variable`. */
  lineHeight?: NumValue;
  /** Px, o `$variable`. */
  letterSpacing?: NumValue;
  textAlign?: "left" | "center" | "right" | "justify";
  fontStyle?: "normal" | "italic";
  textDecoration?: "none" | "underline" | "line-through";
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
  /** Alineación vertical dentro de un texto con alto fijo o `fill`. Con alto `hug` no tiene efecto. */
  verticalAlign?: "top" | "middle" | "bottom";
  /** Máximo de líneas visibles (1–20); el resto se corta con «…». */
  maxLines?: number;
  /** Enlace al exportar (texto y frame). En el canvas no navega. */
  href?: string;
  /** Estructura descriptiva para HTML estático. */
  semantic?: StaticSemantic;
  /** Alternativa textual de una imagen o de su marcador. Vacía = decorativa. */
  alt?: string;
  src?: string;
  fit?: ImageFit;
  icon?: string;
  /** Spec 033 · familia del icono. Ausente = "lucide". */
  iconSet?: IconSetId;
  reusable?: boolean;
  ref?: string;
  overrides?: Record<string, Partial<NodeProps>>;
  /** Solo frames dentro de un componente (spec 030): el frame es un hueco que rellena cada instancia. */
  slot?: SlotDef;
  /** Solo hijos directos de una instancia: id del frame slot (del componente) donde se pinta. */
  slotOf?: string;
  /** Solo frames que no son componentes ni están dentro de uno (spec 031): agrupa variantes. */
  variantSet?: VariantSetDef;
  /** Solo componentes hijos directos de un conjunto: valor por eje (id de eje → valor). */
  variant?: Record<string, string>;
  /** Solo componentes sueltos o conjuntos: propiedades que configuran sus instancias. */
  componentProps?: ComponentPropDef[];
  /** Solo descendientes estrictos de un componente: campos controlados por una propiedad. */
  bind?: PropBinding;
  /** Solo instancias: valor por id de propiedad. Ausente = el `default` de la propiedad. */
  propValues?: Record<string, PropValue>;
  /** Formato y escala con que se descarga la capa (spec 027). No va en overrides. */
  export?: ExportSetting;
  /** Solo frame (Sprint 6): rejilla de columnas de ayuda. No se pinta ni se exporta; no va en overrides. */
  layoutGrid?: LayoutGrid;
  /**
   * Solo frame (Sprint 6 · pizarra): nota adhesiva. El lienzo la trata como una pieza (clic la elige entera, doble
   * clic o Enter escriben en su texto) y no le pinta etiqueta. No cambia el render ni la exportación; no va en overrides.
   */
  note?: boolean;
  /** Solo frame (spec 036): notas del presentador, texto plano ≤ 5000. No se pinta ni se exporta; no va en overrides. */
  motion?: import("./motion.ts").Motion;
  /** Configuración inerte; solo frames raíz visibles fuera de componentes y páginas de librería. */
  code?: import("./codeLayer.ts").CodeLayer;
  prototype?: import("./prototype.ts").PrototypeLink[];
  speakerNotes?: string;
  /** Solo frame: frame web (URL canónica y dispositivo). Dato inerte: nunca se carga solo; no va en overrides. */
  web?: import("./webFrame.ts").WebFrame;
  /** Solo frame raíz de «Importar web» (U10): recibo acotado, dato inerte. No se pinta, no se exporta, no va en overrides. */
  importReceipt?: import("./importReceipt.ts").ImportReceipt;
  /** Instrucciones de implementación, sin conversación ni efectos en el render. */
  devAnnotation?: string;
  /** Estado de entrega del frame; no se hereda en instancias. */
  devReady?: boolean;
  /** Solo frame (U11): hasta 5 requisitos de aceptación inertes. La aceptación es estado humano privado, no va aquí. */
  devRequirements?: import('./devRequirements.ts').DevRequirement[];
  codeConnect?: import('./codeConnect.ts').CodeConnectDef;
  slideTransition?: import("./slideTransition.ts").SlideTransition;
  /** Modo por eje para este nodo y su subárbol (`{ modo: "oscuro" }`). Los ejes que no da se heredan. */
  theme?: Record<string, string>;
  /** Solo path. Geometría en coordenadas de `viewBox`. */
  paths?: SubPath[];
  /** Solo path. Ausente = "nonzero". */
  fillRule?: FillRule;
  /** Solo path: [minX, minY, ancho, alto] del sistema de `paths`; se estira a width × height. */
  viewBox?: [number, number, number, number];
  /** polygon: lados (3–60, ausente = 3) · star: puntas (3–60, ausente = 5). */
  pointCount?: number;
  /** Solo star: radio interior como fracción del exterior (0.01–1). Ausente = 0.382. */
  innerRadius?: number;
  /** path, polygon, star. Ausente = "butt". */
  strokeCap?: StrokeCap;
  /** path, polygon, star. Ausente = "miter". */
  strokeJoin?: StrokeJoin;
  /** Solo path: remates del primer y del último punto de cada subtrayecto abierto. Ausente = "none". */
  startArrow?: ArrowHead;
  endArrow?: ArrowHead;
  /** Solo image: parte de la imagen que se ve, estirada a la caja. Con crop, `fit` no se aplica. Ausente = sin recorte. */
  crop?: ImageCrop;
  imagePosition?: [number, number];
  /** Solo rect, ellipse, path, polygon, star e image, y solo como primer hijo (el de ABAJO) de un group: recorta a sus hermanos. */
  mask?: boolean;
  /** Spec 032 · solo raíces de una página de librería: de dónde viene la copia. No va en overrides. */
  libraryRef?: LibraryRef;
}

/** Formatos y escalas de exportación de imagen (spec 027 · D1). */
export const EXPORT_FORMATS = ["png", "jpeg", "webp", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** Formatos que rasteriza el editor; el PDF es un JPEG envuelto (en el editor o en el servidor). */
export type RasterFormat = Exclude<ExportFormat, "pdf">;
/** Única tabla de MIME: editor (captura y descarga) y servidor (comprobación de la respuesta) leen esta. */
export const EXPORT_MIME: Record<ExportFormat, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };
export const EXPORT_SCALES = [1, 2, 3] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];
/** Ajuste de exportación guardado en la capa. Ausente = `DEFAULT_EXPORT`. */
export interface ExportSetting {
  format: ExportFormat;
  scale: ExportScale;
}
export const DEFAULT_EXPORT: ExportSetting = { format: "png", scale: 1 };

export interface SlotDef {
  /** Ids de componentes (reusable) que el editor ofrece para insertar; máx. 8, sin repetir, nunca el propio. */
  suggested?: string[];
}

/** Spec 031 · eje de un conjunto de variantes («Tamaño»). `id` es identificador (también nombre de la prop React). */
export interface VariantSetAxis { id: string; name: string; values: string[] }
export type InteractiveState = "hover" | "pressed" | "focus";
export type InteractiveStates = Partial<Record<InteractiveState, Record<string, string>>>;
export interface VariantSetDef { axes: VariantSetAxis[]; states?: InteractiveStates }
export type ComponentPropType = "boolean" | "text" | "swap";
interface ComponentPropBase { id: string; name: string }
export interface BooleanPropDef extends ComponentPropBase { type: "boolean"; default: boolean }
export interface TextPropDef extends ComponentPropBase { type: "text"; default: string }
/** `default`: id del componente que pinta por defecto; `preferred`: los que el editor ofrece primero (máx. 8). */
export interface SwapPropDef extends ComponentPropBase { type: "swap"; default: string; preferred?: string[] }
export type ComponentPropDef = BooleanPropDef | TextPropDef | SwapPropDef;
/** Qué campo de la capa controla qué propiedad (id) del componente dueño. */
export interface PropBinding { visible?: string; text?: string; ref?: string }
export type PropValue = boolean | string;

export interface JavNode extends NodeProps {
  id: string;
  type: NodeType;
  children?: JavNode[];
}

export interface ThemeMode {
  id: string;
  name: string;
}

/** Eje de tema («Modo», «Dispositivo»). El primer modo es el predeterminado. */
export interface ThemeAxis {
  id: string;
  name: string;
  modes: ThemeMode[];
}

/** Modo activo por eje (id de eje → id de modo), completo para todos los ejes del documento. */
export type ThemeModes = Readonly<Record<string, string>>;

/** Literal o alias (`"$otra"`). */
export type VariableValue = string | number;

export interface Variable {
  type: "color" | "number" | "string";
  /** Valor (o alias) del primer modo de su eje; sin eje, el único valor. */
  value: VariableValue;
  description?: string;
  /** Id del eje. Sin eje la variable vale lo mismo en todos los temas. */
  axis?: string;
  /** Valores de los demás modos del eje (por id de modo). Un modo que falta hereda `value`. */
  values?: Record<string, VariableValue>;
}

/** Guía manual de una página (Sprint 6): `axis: "x"` es una línea vertical en x = `at` (mundo); `"y"`, horizontal. */
export interface PageGuide {
  axis: "x" | "y";
  at: number;
}

/** Rejilla de columnas de un frame (Sprint 6): `count` columnas con `gutter` entre ellas y `margin` a cada lado. */
export interface LayoutGrid {
  count: number;
  gutter: number;
  margin: number;
  /** `false` la oculta sin perder la configuración; ausente = visible. */
  visible?: boolean;
}

/** Página del documento: canvas propio (hijos raíz). Su id comparte espacio con los ids de nodo. */
export interface JavPage {
  id: string;
  name: string;
  /** Color del lienzo de la página ($variable o color). Lo usan el editor, las capturas y la exportación HTML. */
  background?: string;
  /** Spec 032 · id de la librería cuyas copias guarda esta página (oculta en el panel Páginas). */
  library?: string;
  /** Guías manuales (≤ 100). Solo para editar: ni capturas ni exportaciones las pintan. Ausente = ninguna. */
  guides?: PageGuide[];
  children: JavNode[];
}

export type FontFormat = "ttf" | "otf" | "woff" | "woff2";
export type FontWeightRange = [min: number, max: number];

/** Archivo de fuente propio guardado dentro del documento. */
export interface DocumentFont {
  /** isSafeFont, sin "$". */
  family: string;
  /** Peso fijo entero 1–1000, o referencia para lectores que solo muestran un peso. */
  weight: number;
  /** Extremos CSS de la cara variable, si la hoja de origen declara un rango. */
  weightRange?: FontWeightRange;
  style: "normal" | "italic";
  /** Detectado por magic bytes, nunca el que diga el cliente. */
  format: FontFormat;
  /** Base64 sin prefijo data:. */
  data: string;
  /** Nombre original saneado (≤ 80, sin / \\ ni control). */
  file?: string;
}

export interface JavDocument {
  /** Conversaciones ancladas; metadatos privados del diseño, no nodos exportables. */
  comments?: import("./comments.ts").CommentThread[];
  format: "jav";
  version: 2;
  name: string;
  variables: Record<string, Variable>;
  /** De 1 a 50 páginas. Variables y componentes se comparten entre todas. */
  pages: JavPage[];
  /** Ejes de tema (0–4). Ausente = documento sin temas (todos los documentos anteriores). */
  themes?: ThemeAxis[];
  /** Archivos de fuente propios por id (`f-<12 hex>`). Ausente = ninguno. */
  fonts?: Record<string, DocumentFont>;
  /** Spec 032 · el documento está publicado como librería. */
  library?: LibraryInfo;
  /** Spec 032 · librerías que usa este documento (≤ 10). */
  libraries?: LibraryLink[];
  meta: {
    createdWith: "Jav Design";
    createdAt: string;
    updatedAt: string;
  };
}

/** Spec 032 · el documento está publicado como librería. */
export interface LibraryInfo { id: string; name: string; publishedAt: string }
/** Spec 032 · qué hacer con una variable que ya existe con otro valor. */
export type VariableConflictMode = "keep" | "replace" | "rename";
/** Spec 032 · librería que usa este documento. */
export interface LibraryLink {
  /** `LibraryInfo.id` del origen: identidad estable (reconectar = encontrarlo por este id). */
  id: string;
  /** Documento donde se encontró la última vez (pista; si cambia, se reconecta). */
  docId: string;
  /** Nombre del origen al último sync (para pintarlo sin leer el origen). */
  name: string;
  /** Prefijo de los ids de las copias, elegido libre al vincular: /^l[a-z0-9]{4}_$/. */
  prefix: string;
  /** Página oculta con las copias. */
  page: string;
  /** Política para variables que chocan (D9). */
  variables: VariableConflictMode;
  /** Variables que trajo esta librería (se actualizan con ella). ≤ 500. */
  owned?: string[];
  /** Con "rename": nombre en el origen → nombre aquí. ≤ 500. */
  renamed?: Record<string, string>;
  /** Huella de la fuente efectiva de registry; la base privada conserva personalizaciones. */
  registryBase?: string;
  syncedAt: string;
}
/** Spec 032 · solo en las raíces de una página de librería: de dónde viene la copia. */
export interface LibraryRef { lib: string; id: string; hash: string }

/** Forma antigua (una sola lista de hijos raíz), solo para migrar. */
export interface JavDocumentV1 extends Omit<JavDocument, "version" | "pages"> {
  version: 1;
  children: JavNode[];
}

/** Contexto de layout del padre: el canvas raíz, un frame libre, un frame con auto-layout o un grupo (spec 016). */
export type ParentLayout = "root" | Layout | "group";
