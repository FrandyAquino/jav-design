import { isFreeChild } from "./layout.ts";
import { nodeMatrix } from "./transform.ts";
import type { JavDocument, JavNode, NodeProps } from "./types.ts";

/**
 * Props que admite un `group` (spec 016 · D1). Un grupo no tiene caja propia: su tamaño es la unión de
 * sus hijos, así que nada de tamaño, pintura, recorte, auto layout, texto, imagen, icono ni componente.
 */
export const GROUP_KEYS = [
  "name", "x", "y", "absolute", "constraintX", "constraintY", "visible", "locked",
  "breakpoints", "opacity", "blendMode", "rotation", "flipX", "flipY", "theme", "export", "bind", "prototype", "devAnnotation",
] as const satisfies readonly (keyof NodeProps)[];

export type GroupKey = (typeof GROUP_KEYS)[number];

const ALLOWED: ReadonlySet<string> = new Set(GROUP_KEYS);
/**
 * Claves de estructura de un nodo de entrada: no son props y no se comprueban. `slotOf` (spec 030) dice en qué
 * slot de su instancia va un grupo de contenido.
 */
const STRUCTURAL: ReadonlySet<string> = new Set(["id", "type", "children", "as", "slotOf"]);

export const isGroup = (node: { type?: unknown } | null | undefined): node is JavNode & { type: "group" } =>
  !!node && node.type === "group";

/** Texto del error de una clave no admitida en un grupo (sin prefijo de ruta). */
export const groupPropMessage = (key: string) =>
  // Mismo texto que `checkSlots` para un slot en algo que no es frame (spec 030 · D2).
  key === "slot" ? 'slot: solo un frame puede ser slot (tipo "group")' :
  `un grupo no admite "${key}": su caja es la de sus hijos; usa un frame si necesitas fondo, borde, tamaño o auto layout`;

/**
 * Primera clave de `props` (en su orden) que un grupo no admite, como mensaje; `null` si todas valen.
 * Ignora `id`, `type`, `children`, `as` y los valores `undefined`/`null` (limpiar una prop es inocuo).
 */
export function groupPropProblem(props: object): string | null {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || STRUCTURAL.has(key) || ALLOWED.has(key)) continue;
    return groupPropMessage(key);
  }
  return null;
}

/** Claves no admitidas de un grupo (para `repairDocument`), en su orden. */
export function disallowedGroupKeys(props: object): string[] {
  return Object.keys(props).filter((key) => !STRUCTURAL.has(key) && !ALLOWED.has(key));
}

const round2 = (v: number) => Math.round(v * 100) / 100 || 0;

/**
 * Recalcula la caja de los grupos del documento (spec 016 · D1), en post-orden (el más profundo primero).
 * - Sin hijos: se borra el grupo, su id va a `changed` y se avisa en `warnings`.
 * - Con hijos visibles: `d` = (mín x, mín y) de esos hijos. Si ≠ (0,0), todos los hijos (también los ocultos)
 *   se desplazan −d y, si el grupo es libre, se desplaza para que nada se mueva en pantalla: `+d` sin
 *   transformación; girado o volteado, `+(M + I)·d / 2` (el giro va alrededor del centro de la caja
 *   `[0, máx]` que pinta CSS, que se mueve −d/2 al normalizar). En el flujo de un auto layout solo se
 *   desplazan los hijos.
 * Muta `doc`. Sin grupos no toca nada.
 */
export function normalizeGroups(doc: JavDocument, changed: Set<string>, warnings: string[]): void {
  for (const page of doc.pages) normalizeList(page.children, null, changed, warnings);
}

/** ¿Cambiaría algo `normalizeGroups` en estas raíces? Mismas condiciones, sin mutar (copia en escritura, fase 4). */
export function groupsNeedNormalize(list: readonly JavNode[]): boolean {
  for (const node of list) {
    if (node.type === "group") {
      if (!node.children || node.children.length === 0) return true;
      let dx = Infinity;
      let dy = Infinity;
      for (const c of node.children) {
        if (c.visible === false) continue;
        const x = c.x ?? 0;
        const y = c.y ?? 0;
        if (x < dx) dx = x;
        if (y < dy) dy = y;
      }
      if (dx !== Infinity && (dx !== 0 || dy !== 0)) return true;
    }
    if (node.children && groupsNeedNormalize(node.children)) return true;
  }
  return false;
}

function normalizeList(list: JavNode[], parent: JavNode | null, changed: Set<string>, warnings: string[]) {
  // Una pasada que compacta en sitio: borrar grupos vacíos con `splice` sería O(n²).
  let write = 0;
  for (let read = 0; read < list.length; read++) {
    const node = list[read];
    if (node.children) normalizeList(node.children, node, changed, warnings);
    if (node.type === "group") {
      if (!node.children || node.children.length === 0) {
        changed.add(node.id);
        warnings.push(`grupo "${node.name ?? node.id}" vacío: se borró`);
        continue;
      }
      normalizeGroup(node, parent, changed);
    }
    list[write++] = node;
  }
  list.length = write;
}

function normalizeGroup(group: JavNode, parent: JavNode | null, changed: Set<string>) {
  const children = group.children ?? [];
  // Bucle y no `Math.min(...)`: con muchos hijos el spread agota la pila (RangeError).
  let dx = Infinity;
  let dy = Infinity;
  for (const c of children) {
    if (c.visible === false) continue;
    const x = c.x ?? 0;
    const y = c.y ?? 0;
    if (x < dx) dx = x;
    if (y < dy) dy = y;
  }
  if (dx === Infinity) return;
  if (dx === 0 && dy === 0) return;
  for (const child of children) {
    if (dx !== 0) child.x = round2((child.x ?? 0) - dx);
    if (dy !== 0) child.y = round2((child.y ?? 0) - dy);
    changed.add(child.id);
  }
  if (!isFreeChild(group, parent)) return;
  const [a, b, c, d] = nodeMatrix(group);
  // M·d + (M − I)·(c′ − c) con c′ − c = −d/2  ⇒  (M + I)·d / 2. Sin transformación, d.
  const mx = ((a + 1) * dx + c * dy) / 2;
  const my = (b * dx + (d + 1) * dy) / 2;
  if (mx !== 0) group.x = round2((group.x ?? 0) + mx);
  if (my !== 0) group.y = round2((group.y ?? 0) + my);
  changed.add(group.id);
}
