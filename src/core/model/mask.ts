import type { JavDocument, JavNode, NodeType } from "./types.ts";

/**
 * Máscaras (spec 023 · D8): la máscara es el primer hijo (el de ABAJO) de un `group` con `mask: true` y
 * recorta a todos sus hermanos. Aquí viven los tipos válidos, la comprobación de `crop`/`mask` por tipo y la
 * normalización del final de cada lote. Sin dependencias de `operations/` (las usa el esquema).
 */

export const MASK_TYPES = ["rect", "ellipse", "path", "polygon", "star", "image"] as const satisfies readonly NodeType[];
export type MaskType = (typeof MASK_TYPES)[number];

const MASKABLE: ReadonlySet<string> = new Set(MASK_TYPES);

export const isMaskType = (type: unknown): type is MaskType => typeof type === "string" && MASKABLE.has(type);

/** El tipo del nodo admite `mask` (no dice si ahora mismo lo es: ver `maskOf`). */
export function isMaskable(node: { type?: unknown } | null | undefined): boolean {
  return !!node && isMaskType(node.type);
}

export const CROP_TYPE_MESSAGE = '"crop" solo vale en nodos image';
export const MASK_TYPE_MESSAGE = '"mask" solo vale en rect, ellipse, path, polygon, star e image';
/** Texto del rango de `crop` (el esquema lo prefija con la ruta: «props.crop: x, y, …»). */
export const CROP_RANGE_MESSAGE = "x, y, w y h van de 0 a 1, con w y h ≥ 0.01 y x + w ≤ 1, y + h ≤ 1";
export const MASK_OVERRIDE_WARNING = "mask no se puede cambiar dentro de una instancia";
export const lostMaskWarning = (name: string) => `La máscara «${name}» dejó de serlo: ya no es la capa de abajo de un grupo`;

/**
 * `crop` o `mask` en un tipo que no los admite, como mensaje sin prefijo; `null` si valen. `undefined`/`null`
 * siempre valen (limpiar es inocuo). La usan `parseNode`, `update`, `duplicate` y la comprobación de overrides.
 */
export function cropMaskPropProblem(type: NodeType | string, props: object): string | null {
  const p = props as Record<string, unknown>;
  if (Object.hasOwn(p, "crop") && p.crop !== undefined && p.crop !== null && type !== "image") return CROP_TYPE_MESSAGE;
  if (Object.hasOwn(p, "mask") && p.mask !== undefined && p.mask !== null && !isMaskType(type)) return MASK_TYPE_MESSAGE;
  return null;
}

/** Claves que `cropMaskPropProblem` rechazaría (para `repairDocument`). */
export function disallowedCropMaskKeys(type: NodeType | string, props: object): string[] {
  const p = props as Record<string, unknown>;
  const out: string[] = [];
  if (p.crop !== undefined && type !== "image") out.push("crop");
  if (p.mask !== undefined && !isMaskType(type)) out.push("mask");
  return out;
}

/**
 * `props` sin `mask`, para pasarlas a `vectorPropProblem` (que no conoce la clave y la rechazaría en path,
 * polygon y star). Sin `mask` devuelve el mismo objeto: no copia en el caso común.
 */
export function withoutMask<T extends object>(props: T): T {
  if (!Object.hasOwn(props, "mask")) return props;
  const { mask: _mask, ...rest } = props as T & { mask?: unknown };
  return rest as T;
}

/** Hijo máscara de un grupo (su primer hijo con `mask: true`, aunque esté oculto) o null. */
export function maskOf(group: JavNode | null | undefined): JavNode | null {
  if (!group || group.type !== "group") return null;
  const first = group.children?.[0];
  return first && first.mask === true && isMaskType(first.type) ? first : null;
}

const TYPE_NAMES: Readonly<Record<MaskType, string>> = {
  rect: "Rectángulo",
  ellipse: "Elipse",
  path: "Trazado",
  polygon: "Polígono",
  star: "Estrella",
  image: "Imagen",
};

/** Nombre visible de una capa máscara: el suyo o el de su tipo en español. */
export const maskName = (node: JavNode): string => node.name || (isMaskType(node.type) ? TYPE_NAMES[node.type] : node.type);

/**
 * Final de cada lote (antes de `normalizeGroups`): quita `mask` de todo nodo que no sea el primer hijo de un
 * `group` (con el aviso de `lostMaskWarning`) y de los `overrides` de las instancias (`MASK_OVERRIDE_WARNING`,
 * una vez por lote). Solo toca nodos con `mask`: un documento sin máscaras no cambia. Muta `doc`.
 */
export function normalizeMasks(doc: JavDocument, changed: Set<string>, warnings: string[]): void {
  let overrideWarned = false;
  const visit = (list: JavNode[], parent: JavNode | null) => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i];
      if (Object.hasOwn(node, "mask")) {
        const valid = parent?.type === "group" && i === 0 && isMaskType(node.type);
        if (!valid) {
          // `mask: false` no recortaba nada: se limpia sin aviso.
          if (node.mask === true) warnings.push(lostMaskWarning(maskName(node)));
          delete node.mask;
          changed.add(node.id);
        }
      }
      if (node.overrides && stripOverrideMasks(node)) {
        changed.add(node.id);
        if (!overrideWarned) warnings.push(MASK_OVERRIDE_WARNING);
        overrideWarned = true;
      }
      if (node.children) visit(node.children, node);
    }
  };
  for (const page of doc.pages) visit(page.children, null);
}

/** ¿Cambiaría algo `normalizeMasks` en estas raíces? Mismas condiciones, sin mutar (copia en escritura, fase 4). */
export function masksNeedNormalize(list: readonly JavNode[], parent: JavNode | null = null): boolean {
  for (let i = 0; i < list.length; i++) {
    const node = list[i]!;
    if (Object.hasOwn(node, "mask") && !(parent?.type === "group" && i === 0 && isMaskType(node.type))) return true;
    if (node.overrides && Object.values(node.overrides).some((patch) => patch && Object.hasOwn(patch, "mask"))) return true;
    if (node.children && masksNeedNormalize(node.children, node)) return true;
  }
  return false;
}

/** Quita `mask` de cada parche de overrides (y los parches y el registro que queden vacíos). ¿Quitó algo? */
function stripOverrideMasks(node: JavNode): boolean {
  const overrides = node.overrides!;
  let removed = false;
  for (const key of Object.keys(overrides)) {
    const patch = overrides[key];
    if (!patch || !Object.hasOwn(patch, "mask")) continue;
    delete patch.mask;
    removed = true;
    if (Object.keys(patch).length === 0) delete overrides[key];
  }
  if (removed && Object.keys(overrides).length === 0) delete node.overrides;
  return removed;
}
