import { pathBounds, pathD } from "./path.ts";
import type { JavDocument, JavNode, NodeProps, NodeType, SubPath } from "./types.ts";

/** Límites de los vectores (spec 020 · D1). Los aplican el esquema, las booleanas y el parser de `d`. */
export const MAX_SUBPATHS = 100;
export const MAX_PATH_POINTS = 5000;
export const MAX_COORD = 100_000;
export const MAX_PATH_DATA = 200_000;
export const MIN_POINT_COUNT = 3;
export const MAX_POINT_COUNT = 60;
export const MIN_INNER_RADIUS = 0.01;
export const MAX_BOOLEAN_OPERANDS = 32;
export const MAX_FLATTEN_VERTICES = 50_000;

/** Valores por defecto de las props ausentes. */
export const DEFAULT_POLYGON_POINTS = 3;
export const DEFAULT_STAR_POINTS = 5;
export const DEFAULT_INNER_RADIUS = 0.382;

export const VECTOR_TYPES = ["path", "polygon", "star"] as const satisfies readonly NodeType[];
export type VectorType = (typeof VECTOR_TYPES)[number];

export const isVectorType = (type: unknown): type is VectorType =>
  type === "path" || type === "polygon" || type === "star";

export const isVector = <T extends { type?: unknown }>(node: T | null | undefined): node is T & { type: VectorType } =>
  !!node && isVectorType(node.type);

/** Props que admiten los tres tipos de vector. */
export const VECTOR_COMMON_KEYS = [
  "name", "x", "y", "width", "height", "absolute", "constraintX", "constraintY",
  "minWidth", "maxWidth", "minHeight", "maxHeight", "visible", "locked", "opacity",
  "fill", "stroke", "shadow", "blur", "backdropBlur", "blendMode", "rotation", "flipX", "flipY",
  "strokeCap", "strokeJoin", "export", "bind", "prototype", "devAnnotation",
] as const satisfies readonly (keyof NodeProps)[];

export const PATH_KEYS = [...VECTOR_COMMON_KEYS, "pathText", "paths", "fillRule", "viewBox", "startArrow", "endArrow"] as const satisfies readonly (keyof NodeProps)[];
export const POLYGON_KEYS = [...VECTOR_COMMON_KEYS, "pointCount", "radius"] as const satisfies readonly (keyof NodeProps)[];
export const STAR_KEYS = [...VECTOR_COMMON_KEYS, "pointCount", "innerRadius", "radius"] as const satisfies readonly (keyof NodeProps)[];

const ALLOWED: Record<VectorType, ReadonlySet<string>> = {
  path: new Set(PATH_KEYS),
  polygon: new Set(POLYGON_KEYS),
  star: new Set(STAR_KEYS),
};

/** Claves que solo existen en vectores y los tipos que las admiten. */
export const VECTOR_ONLY_KEYS: Readonly<Record<string, readonly VectorType[]>> = {
  pathText: ["path"],
  paths: ["path"],
  fillRule: ["path"],
  viewBox: ["path"],
  startArrow: ["path"],
  endArrow: ["path"],
  pointCount: ["polygon", "star"],
  innerRadius: ["star"],
  strokeCap: ["path", "polygon", "star"],
  strokeJoin: ["path", "polygon", "star"],
};

/** Claves de estructura de un nodo de entrada: no son props y no se comprueban. */
// `slotOf` (spec 030): un vector puede ser contenido del slot de una instancia.
const STRUCTURAL: ReadonlySet<string> = new Set(["id", "type", "children", "as", "slotOf"]);

const LAYOUT = new Set(["layout", "gap", "padding", "align", "justify", "wrap", "clip", "overflow"]);
const TEXT = new Set([
  "text", "fontSize", "fontWeight", "fontFamily", "color", "lineHeight", "letterSpacing", "textAlign",
  "fontStyle", "textDecoration", "textTransform", "verticalAlign", "maxLines",
]);

function reason(key: string): string {
  if (LAYOUT.has(key)) return "los vectores no tienen auto layout ni hijos";
  if (TEXT.has(key)) return "los vectores no tienen texto; usa un nodo text";
  if (key === "src" || key === "fit") return "para una imagen usa un relleno de imagen en fill";
  if (key === "icon") return "usa un nodo icon";
  if (key === "reusable" || key === "ref" || key === "overrides") return "los vectores no son componentes ni instancias; envuélvelo en un frame";
  if (key === "radius") return "un trazado libre no tiene radio de esquina";
  if (key === "href") return "los enlaces van en textos y frames";
  if (key === "theme") return "el tema va en el frame que lo contiene";
  return "no es una propiedad de los vectores";
}

const joinTypes = (types: readonly string[]) =>
  types.length === 1 ? types[0] : `${types.slice(0, -1).join(", ")} y ${types[types.length - 1]}`;

/** Mensaje de una clave exclusiva de vectores en un tipo que no la admite. */
export const vectorOnlyMessage = (key: string) => `"${key}" solo vale en nodos ${joinTypes(VECTOR_ONLY_KEYS[key] ?? [])}`;

/** Problema de una sola clave (sin prefijo de ruta) o `null`. `undefined`/`null` siempre valen (limpiar es inocuo). */
function keyProblem(type: NodeType | string, key: string, value: unknown): string | null {
  if (value === undefined || value === null || STRUCTURAL.has(key)) return null;
  if (!isVectorType(type)) return Object.hasOwn(VECTOR_ONLY_KEYS, key) ? vectorOnlyMessage(key) : null;
  if (!ALLOWED[type].has(key)) {
    return Object.hasOwn(VECTOR_ONLY_KEYS, key) ? vectorOnlyMessage(key) : `un ${type} no admite "${key}": ${reason(key)}`;
  }
  if ((key === "width" || key === "height") && typeof value !== "number") {
    return `${key}: un ${type} necesita un número (no "fill" ni "hug")`;
  }
  if (key === "radius" && Array.isArray(value)) return `un ${type} admite un solo radio`;
  return null;
}

/**
 * Primera clave de `props` (en su orden) que el tipo no admite por ser o no ser un vector (spec 020 · D1),
 * como mensaje sin prefijo; `null` si todas valen. Comprueba también W/H numéricos y el radio único de
 * polygon/star. Ignora `id`, `type`, `children`, `as` y los valores `undefined`/`null`.
 * La usan `parseNodeInput`, `update`, overrides y `repairDocument` (vía `disallowedVectorKeys`).
 */
export function vectorPropProblem(type: NodeType | string, props: object): string | null {
  for (const [key, value] of Object.entries(props)) {
    const problem = keyProblem(type, key, value);
    if (problem) return problem;
  }
  return null;
}

/** Claves de `props` que `vectorPropProblem` rechazaría, en su orden (para `repairDocument`). */
export function disallowedVectorKeys(type: NodeType | string, props: object): string[] {
  return Object.entries(props).filter(([key, value]) => keyProblem(type, key, value) !== null).map(([key]) => key);
}

export const pathPointTotal = (paths: readonly SubPath[]): number =>
  paths.reduce((sum, sub) => sum + (Array.isArray(sub?.points) ? sub.points.length : 0), 0);

/** Tamaño de un polygon/star sin `width`/`height`. */
export const DEFAULT_VECTOR_SIZE = 100;

/** Error de `normalizeVectors` en un nodo concreto: `applyOps` lo atribuye a la op que lo tocó. */
export class VectorNormalizeError extends Error {
  constructor(
    public nodeId: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Forma canónica de los vectores tocados por un lote (spec 020 · D5), al final del lote y antes de
 * `normalizeGroups`: quita subtrayectos de un solo punto (con aviso; sin ninguno válido lanza
 * `VectorNormalizeError`), completa `viewBox` (`[0, 0, w, h]` con W/H numéricos; si no, los límites de
 * `paths`) y W/H (los del `viewBox`; polygon/star, 100). Solo los nodos de `changed`; los de otros
 * tipos y los documentos sin vectores no cambian.
 */
export function normalizeVectors(doc: JavDocument, changed: ReadonlySet<string>, warnings: string[]): void {
  if (changed.size === 0) return;
  const visit = (list: JavNode[]) => {
    for (const node of list) {
      if (node.children) visit(node.children);
      else if (isVectorType(node.type) && changed.has(node.id)) normalizeVector(node, warnings);
    }
  };
  for (const page of doc.pages) visit(page.children);
}

function normalizeVector(node: JavNode, warnings: string[]) {
  if (node.type !== "path") {
    if (typeof node.width !== "number") node.width = DEFAULT_VECTOR_SIZE;
    if (typeof node.height !== "number") node.height = DEFAULT_VECTOR_SIZE;
    return;
  }
  // Un path guardado sin `paths` (repairDocument borró uno inválido) se pinta vacío: no se toca.
  if (!Array.isArray(node.paths)) return;
  const kept = node.paths.filter((sub) => sub.points.length >= 2);
  const dropped = node.paths.length - kept.length;
  if (dropped > 0) {
    const label = node.name ?? node.id;
    if (kept.length === 0) throw new VectorNormalizeError(node.id, `path "${label}": un path necesita al menos un subtrayecto con 2 puntos`);
    node.paths = kept;
    warnings.push(
      dropped === 1
        ? `path "${label}": se quitó un subtrayecto de un solo punto`
        : `path "${label}": se quitaron ${dropped} subtrayectos de un solo punto`,
    );
  }
  if (!node.viewBox) {
    if (typeof node.width === "number" && typeof node.height === "number") node.viewBox = [0, 0, node.width, node.height];
    else {
      const b = pathBounds(node.paths)!;
      node.viewBox = [b.x, b.y, b.w, b.h];
    }
  }
  if (typeof node.width !== "number") node.width = node.viewBox[2];
  if (typeof node.height !== "number") node.height = node.viewBox[3];
}

/** Puntos a partir de los cuales `getNodes` devuelve `paths` como un `d` de SVG (spec 020 · D5). */
export const AGENT_PATHS_AS_D = 200;

/**
 * Vista para agentes de una copia de nodo (`truncate`): un `path` con más de `AGENT_PATHS_AS_D` puntos
 * lleva `paths` como su `d` (mismas coordenadas, las de `viewBox`) y `pathsFormat: "d"`; un agente puede
 * devolverlo tal cual en `update`. Muta la copia y sus hijos (copias también); nunca el documento.
 */
export function compactPathsView<T extends JavNode>(node: T): T {
  if (node.type === "path" && Array.isArray(node.paths) && pathPointTotal(node.paths) > AGENT_PATHS_AS_D) {
    (node as Record<string, unknown>).paths = pathD(node.paths);
    (node as Record<string, unknown>).pathsFormat = "d";
  }
  node.children?.forEach((c) => compactPathsView(c));
  return node;
}
