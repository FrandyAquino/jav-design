import { groupPropProblem } from "../../core/model/group.ts";
import { locate } from "../../core/model/tree.ts";
import { simpleFill } from "../../core/render/cssPrimitives.ts";
import { expandInstance } from "../../core/render/resolve.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { vectorPropProblem } from "../../core/model/vector.ts";
import type { targetsOf } from "../../core/operations/flip.ts";
import type { Op } from "../../core/operations/ops.ts";

const EFFECTS = ["shadow", "opacity", "blur", "backdropBlur", "blendMode"] as const;
const PAINT = ["fill", "stroke", "radius"] as const;
const TEXT = ["color", "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "textAlign", "textDecoration", "textTransform"] as const;
type StyleKey = (typeof EFFECTS)[number] | (typeof PAINT)[number] | (typeof TEXT)[number];

/** Propiedades de aspecto que tienen sentido en una capa. El relleno de un texto es su fondo: solo pasa entre textos. */
function styleKeys(node: JavNode): readonly StyleKey[] {
  if (node.type === "text") return [...EFFECTS, ...PAINT, ...TEXT];
  if (node.type === "icon") return [...EFFECTS, "color"];
  if (node.type === "group") return EFFECTS;
  return [...EFFECTS, ...PAINT];
}

/** Variables `$nombre` que usa un valor, a cualquier profundidad. */
function usesMissingVariable(doc: JavDocument, value: unknown): boolean {
  if (typeof value === "string") return value.startsWith("$") && !Object.hasOwn(doc.variables ?? {}, value.slice(1));
  return !!value && typeof value === "object" && Object.values(value).some((v) => usesMissingVariable(doc, v));
}

/** Valor que anula lo que hereda una instancia: quitar su cambio (`null`) devolvería el del componente. */
const NEUTRAL: Partial<Record<StyleKey, unknown>> = {
  opacity: 1, blur: 0, backdropBlur: 0, blendMode: "normal", radius: 0, fill: "transparent",
  shadow: { x: 0, y: 0, blur: 0, color: "transparent" }, stroke: { color: "transparent", width: 0 },
  fontFamily: "Inter", fontSize: 16, fontWeight: 400, fontStyle: "normal", lineHeight: 1.4, letterSpacing: 0, textAlign: "left", textDecoration: "none", textTransform: "none",
};
/** Lo que hereda la capa sin sus propios cambios. */
function inherited(doc: JavDocument, id: string, node: JavNode): JavNode | null {
  const slash = id.indexOf("/");
  if (slash < 0) return node.type === "instance" ? (locate(doc, node.ref ?? "")?.node ?? null) : null;
  const inst = locate(doc, id.slice(0, slash))?.node;
  if (!inst) return null;
  const { [id.slice(slash + 1)]: _own, ...overrides } = inst.overrides ?? {};
  const find = (n: JavNode): JavNode | null => { if (n.id === id) return n; for (const c of n.children ?? []) { const hit = find(c); if (hit) return hit; } return null; };
  const root = expandInstance(doc, { ...inst, overrides });
  return root && find(root);
}

/**
 * «Pegar estilo»: el aspecto de `source` en cada capa, sin tocar contenido, tamaño ni posición. Lo que la copiada no
 * tiene se quita. Se dejan como están las propiedades que no comparten ambas capas o que usan variables que aquí no existen.
 */
export function pasteStyleOps(doc: JavDocument, source: JavNode, targets: ReturnType<typeof targetsOf>): Op[] {
  const text = source.type === "text";
  // La tinta de la copiada sale de una variable que aquí no existe: cada capa conserva la suya.
  const inkMissing = text && source.color === undefined && usesMissingVariable(doc, simpleFill(source));
  const from = new Set(styleKeys(source).filter((key) => !inkMissing || (key !== "color" && key !== "fill")));
  return targets.flatMap(({ id, node }): Op[] => {
    const props: Record<string, unknown> = {};
    const base = inherited(doc, id, node);
    for (const key of styleKeys(node)) {
      if (!from.has(key)) continue;
      if ((PAINT as readonly string[]).includes(key) && text !== (node.type === "text")) continue;
      // El relleno de un frame web es su captura.
      if (key === "fill" && (node.web || source.web)) continue;
      let value: unknown = source[key] ?? null;
      if (value === null && base && base[key] !== undefined) value = NEUTRAL[key] ?? null;
      if (value === null && node[key] === undefined) continue;
      if (usesMissingVariable(doc, value)) continue;
      const patch = { [key]: value };
      if (vectorPropProblem(node.type, patch) || (node.type === "group" && groupPropProblem(patch))) continue;
      props[key] = value;
    }
    if (text && base && source.color === undefined && (base.color !== undefined || base.fill !== undefined)) {
      // Sin color propio, la tinta de la copiada es su relleno simple o la de fábrica; escrita como color, el relleno sobra.
      const ink = simpleFill(source);
      const color = ink ?? "#111111";
      if (node.type === "text" && !inkMissing) {
        props.color = color;
        if (ink !== undefined) { if (base.fill !== undefined) props.fill = "transparent"; else if (node.fill !== undefined) props.fill = null; else delete props.fill; }
      }
    }
    return Object.keys(props).length ? [{ op: "update", id, props }] : [];
  });
}
