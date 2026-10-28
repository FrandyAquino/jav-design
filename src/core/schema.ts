import { z } from "zod";
import { isSafeColor, isSafeFont, isSafeIdent, isSafeSrc, isSafeText } from "./safe.ts";
import type { JavDocument, JavNode, NodeType, Variable } from "./types.ts";

const varRef = z.string().regex(/^\$[\w.-]+$/, "referencia de variable inválida, usa $nombre");
const num = z.union([z.number(), varRef]);
const color = z.string().refine(isSafeColor, "color inválido: usa $variable, #hex, rgb()/hsl()/oklch() o un degradado (sin url(), comillas ni ;)");
const ident = (what: string) => z.string().refine(isSafeIdent, `${what} inválido: solo letras, números, espacios, _ y -`);
const size = z.union([z.number().nonnegative(), z.literal("fill"), z.literal("hug")]);

export const NODE_TYPES = ["frame", "rect", "ellipse", "text", "image", "icon", "instance"] as const;

export const propsShape = {
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: size,
  height: size,
  visible: z.boolean(),
  opacity: z.number().min(0).max(1),
  fill: color,
  stroke: z.object({ color, width: num }).strict(),
  radius: z.union([num, z.tuple([num, num, num, num])]),
  shadow: z
    .object({ x: z.number(), y: z.number(), blur: z.number().min(0), spread: z.number().optional(), color })
    .strict(),
  clip: z.boolean(),
  layout: z.enum(["none", "horizontal", "vertical"]),
  gap: num,
  padding: z.union([num, z.tuple([num, num]), z.tuple([num, num, num, num])]),
  align: z.enum(["start", "center", "end", "stretch"]),
  justify: z.enum(["start", "center", "end", "between"]),
  wrap: z.boolean(),
  text: z.string(),
  fontSize: num,
  fontWeight: num,
  fontFamily: z.string().refine(isSafeFont, "fontFamily inválido: solo letras, números, espacios, puntos, _ y -"),
  color,
  lineHeight: z.number().positive(),
  letterSpacing: z.number(),
  textAlign: z.enum(["left", "center", "right"]),
  src: z.string().refine(isSafeSrc, "src inválido: usa https://…, data:image/…;base64 o una ruta relativa"),
  fit: z.enum(["cover", "contain"]),
  icon: ident("icono"),
  reusable: z.boolean(),
  ref: z.string().regex(/^[\w-]+$/, "ref inválido"),
  // Los overrides se validan con las mismas reglas que las props (ver OverridePatchSchema).
  overrides: z.record(z.string().regex(/^[\w/-]+$/), z.record(z.string(), z.unknown())),
};

type PropKey = keyof typeof propsShape;
export const PROP_KEYS = Object.keys(propsShape) as PropKey[];

const optionalShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].optional()])) as {
  [K in PropKey]: z.ZodOptional<(typeof propsShape)[K]>;
};
const nullableShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].nullable().optional()])) as {
  [K in PropKey]: z.ZodOptional<z.ZodNullable<(typeof propsShape)[K]>>;
};

/** Cambios de un hijo dentro de una instancia: mismas props y reglas que un nodo (sin anidar overrides). */
const { overrides: _overrides, ...overridableShape } = optionalShape;
const OverridePatchSchema = z.object(overridableShape).strict();
const OverridesSchema = z.record(z.string().regex(/^[\w/-]+$/, "id de hijo inválido"), OverridePatchSchema);

/** Props para `update`: `null` borra la propiedad. */
export const UpdatePropsSchema = z.object({ ...nullableShape, overrides: OverridesSchema.nullable().optional() }).strict();

const NodeHeadSchema = z
  .object({
    ...optionalShape,
    overrides: OverridesSchema.optional(),
    type: z.enum(NODE_TYPES),
    id: z.string().regex(/^[\w-]+$/, "id solo admite letras, números, _ y -").optional(),
    as: z.string().optional(),
    children: z.array(z.unknown()).optional(),
  })
  .strict();

/** Nodo de entrada (desde agentes o el editor): sin id obligatorio y con alias `as`. */
export type NodeInput = Omit<JavNode, "id" | "children"> & {
  id?: string;
  as?: string;
  children?: NodeInput[];
};

export class JavValidationError extends Error {}

function formatIssues(error: z.ZodError, where: string): string {
  return error.issues
    .map((i) => `${where}${i.path.length ? "." + i.path.join(".") : ""}: ${i.message}`)
    .join("; ");
}

export function parseNodeInput(raw: unknown, where = "node"): NodeInput {
  const head = NodeHeadSchema.safeParse(raw);
  if (!head.success) throw new JavValidationError(formatIssues(head.error, where));
  const { children, ...rest } = head.data;
  const type = rest.type as NodeType;
  if (children && type !== "frame") {
    throw new JavValidationError(`${where}: solo los frames pueden tener children (tipo "${type}")`);
  }
  if (type === "instance" && !rest.ref) {
    throw new JavValidationError(`${where}: una instancia necesita "ref" con el id del componente`);
  }
  const node = rest as NodeInput;
  if (children) node.children = children.map((c, i) => parseNodeInput(c, `${where}.children[${i}]`));
  return node;
}

export function parseUpdateProps(raw: unknown, where = "props"): Record<string, unknown> {
  if (raw && typeof raw === "object" && ("type" in raw || "id" in raw || "children" in raw)) {
    throw new JavValidationError(`${where}: no se puede cambiar type, id ni children con update; usa replace o insert`);
  }
  const parsed = UpdatePropsSchema.safeParse(raw);
  if (!parsed.success) throw new JavValidationError(formatIssues(parsed.error, where));
  return parsed.data;
}

export const VariableSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("color"), value: z.string().refine(isSafeColor, "color inválido"), description: z.string().max(200).optional() }),
    z.object({ type: z.literal("number"), value: z.number().finite(), description: z.string().max(200).optional() }),
    z.object({ type: z.literal("string"), value: z.string().refine(isSafeText, "texto inválido (sin { } < > ` \\ ;)"), description: z.string().max(200).optional() }),
  ])
  .transform((v) => v as Variable);

export const VARIABLE_NAME = /^[\w.-]+$/;

export function parseVariable(raw: unknown, name: string): Variable {
  if (!VARIABLE_NAME.test(name)) throw new JavValidationError(`nombre de variable inválido: "${name}"`);
  const parsed = VariableSchema.safeParse(raw);
  if (!parsed.success) throw new JavValidationError(formatIssues(parsed.error, `$${name}`));
  return parsed.data;
}

/**
 * Repara un documento guardado con valores que ya no son válidos (versiones anteriores o editado a mano):
 * descarta solo las props, overrides y variables que no pasan la validación, en vez de impedir abrirlo.
 * Devuelve la lista de lo descartado ("nodo.prop") para avisar al usuario.
 */
export function repairDocument(doc: JavDocument): string[] {
  const dropped: string[] = [];
  for (const [name, v] of Object.entries(doc.variables ?? {})) {
    if (!VARIABLE_NAME.test(name) || !VariableSchema.safeParse(v).success) {
      delete doc.variables[name];
      dropped.push(`$${name}`);
    }
  }
  const shape = propsShape as Record<string, z.ZodType>;
  const clean = (target: Record<string, unknown>, where: string) => {
    for (const [key, value] of Object.entries(target)) {
      if (key === "id" || key === "type" || key === "children" || key === "overrides") continue;
      const schema = shape[key];
      if (schema && !schema.safeParse(value).success) {
        delete target[key];
        dropped.push(`${where}.${key}`);
      }
    }
  };
  const visit = (node: JavNode) => {
    clean(node as unknown as Record<string, unknown>, node.id);
    for (const [child, patch] of Object.entries(node.overrides ?? {})) clean(patch, `${node.id}/${child}`);
    node.children?.forEach(visit);
  };
  doc.children.forEach(visit);
  return dropped;
}

/**
 * Valida un documento completo (al cargarlo del disco o importarlo): mismas reglas que las ops.
 * Devuelve el documento tal cual; lanza JavValidationError con la ruta del primer problema.
 */
export function validateDocument(raw: unknown, where = "documento"): JavDocument {
  const doc = raw as JavDocument;
  if (!doc || typeof doc !== "object" || doc.format !== "jav" || !Array.isArray(doc.children)) {
    throw new JavValidationError(`${where}: no es un documento Jav válido`);
  }
  for (const [name, v] of Object.entries(doc.variables ?? {})) parseVariable(v, name);
  const check = (node: unknown, path: string) => {
    const { children, id, ...rest } = node as JavNode;
    if (typeof id !== "string" || !/^[\w-]+$/.test(id)) throw new JavValidationError(`${path}: id inválido`);
    parseNodeInput({ ...rest, id }, path);
    children?.forEach((c, i) => check(c, `${path}.children[${i}]`));
  };
  doc.children.forEach((n, i) => check(n, `${where}.children[${i}]`));
  return doc;
}
