import { z } from "zod";
import type { JavNode, NodeType } from "./types.ts";

const varRef = z.string().regex(/^\$[\w.-]+$/, "referencia de variable inválida, usa $nombre");
const num = z.union([z.number(), varRef]);
const color = z.string().min(1);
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
  fontFamily: z.string(),
  color,
  lineHeight: z.number().positive(),
  letterSpacing: z.number(),
  textAlign: z.enum(["left", "center", "right"]),
  src: z.string(),
  fit: z.enum(["cover", "contain"]),
  icon: z.string(),
  reusable: z.boolean(),
  ref: z.string(),
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())),
};

type PropKey = keyof typeof propsShape;
export const PROP_KEYS = Object.keys(propsShape) as PropKey[];

const optionalShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].optional()])) as {
  [K in PropKey]: z.ZodOptional<(typeof propsShape)[K]>;
};
const nullableShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].nullable().optional()])) as {
  [K in PropKey]: z.ZodOptional<z.ZodNullable<(typeof propsShape)[K]>>;
};

/** Props para `update`: `null` borra la propiedad. */
export const UpdatePropsSchema = z.object(nullableShape).strict();

const NodeHeadSchema = z
  .object({
    ...optionalShape,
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
