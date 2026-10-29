/** Tamaño de un nodo: píxeles fijos, llenar el padre o ajustarse al contenido. */
export type Size = number | "fill" | "hug";

/** Número literal o referencia a variable (`$jav.space.md`). */
export type NumValue = number | string;

export type NodeType = "frame" | "rect" | "ellipse" | "text" | "image" | "icon" | "instance";

export type Layout = "none" | "horizontal" | "vertical";
export type Align = "start" | "center" | "end" | "stretch";
export type Justify = "start" | "center" | "end" | "between";
export type Padding = NumValue | [NumValue, NumValue] | [NumValue, NumValue, NumValue, NumValue];

/** Lado de un borde. */
export type StrokeSide = "top" | "right" | "bottom" | "left";

/** Borde interior (no ocupa espacio). Sin `sides`, los cuatro lados. */
export interface Stroke {
  color: string;
  width: NumValue;
  sides?: StrokeSide[];
}

export interface Shadow {
  x: number;
  y: number;
  blur: number;
  spread?: number;
  color: string;
}

export interface NodeProps {
  name?: string;
  x?: number;
  y?: number;
  width?: Size;
  height?: Size;
  visible?: boolean;
  /** Bloqueado: el canvas no lo selecciona ni lo mueve (se sigue eligiendo desde Capas). Solo editor. */
  locked?: boolean;
  opacity?: number;
  fill?: string;
  stroke?: Stroke;
  radius?: NumValue | [NumValue, NumValue, NumValue, NumValue];
  shadow?: Shadow;
  clip?: boolean;
  layout?: Layout;
  gap?: NumValue;
  padding?: Padding;
  align?: Align;
  justify?: Justify;
  wrap?: boolean;
  text?: string;
  fontSize?: NumValue;
  fontWeight?: NumValue;
  fontFamily?: string;
  color?: string;
  /** Multiplicador del tamaño de letra, o `$variable`. */
  lineHeight?: NumValue;
  /** Px, o `$variable`. */
  letterSpacing?: NumValue;
  textAlign?: "left" | "center" | "right";
  src?: string;
  fit?: "cover" | "contain";
  icon?: string;
  reusable?: boolean;
  ref?: string;
  overrides?: Record<string, Partial<NodeProps>>;
}

export interface JavNode extends NodeProps {
  id: string;
  type: NodeType;
  children?: JavNode[];
}

export interface Variable {
  type: "color" | "number" | "string";
  value: string | number;
  description?: string;
}

/** Página del documento: canvas propio (hijos raíz). Su id comparte espacio con los ids de nodo. */
export interface JavPage {
  id: string;
  name: string;
  /** Color del lienzo de la página ($variable o color). Lo usan el editor, las capturas y la exportación HTML. */
  background?: string;
  children: JavNode[];
}

export interface JavDocument {
  format: "jav";
  version: 2;
  name: string;
  variables: Record<string, Variable>;
  /** De 1 a 50 páginas. Variables y componentes se comparten entre todas. */
  pages: JavPage[];
  meta: {
    createdWith: "Jav Design";
    createdAt: string;
    updatedAt: string;
  };
}

/** Forma antigua (una sola lista de hijos raíz), solo para migrar. */
export interface JavDocumentV1 extends Omit<JavDocument, "version" | "pages"> {
  version: 1;
  children: JavNode[];
}

/** Contexto de layout del padre: el canvas raíz, un frame libre o un frame con auto-layout. */
export type ParentLayout = "root" | Layout;
