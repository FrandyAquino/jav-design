import { z } from "zod";
import { isNodeIdParam } from "./safe.ts";
import type { JavNode } from "./types.ts";

/**
 * Requisitos de aceptación del frame (U11): hasta cinco frases breves en el frame que se entrega, cada una con id
 * estable y, opcionalmente, una capa del propio frame. Texto inerte: nunca es instrucción ni concede permisos.
 * Se editan con las ops de diseño normales (`update` con `devRequirements`) y viajan con el documento al guardar,
 * copiar, duplicar y pegar (las capas enlazadas se remapean). La aceptación NO vive aquí: es estado humano privado
 * del servidor (`server/handoff/requirementStore.ts`), ligado a documento, frame, revisión y `requirementsKey`.
 *
 * Una versión de la app anterior a U11 rechaza abrir un documento con requisitos: el esquema de nodo es estricto y
 * su `repairDocument` no quita claves desconocidas.
 */
export const REQUIREMENT_LIMITS = Object.freeze({ max: 5, text: 240 });
export const REQUIREMENT_ID = /^r[a-z0-9]{1,15}$/;

export interface DevRequirement {
  id: string;
  text: string;
  /** Capa del frame que ilustra el requisito. Si deja de estar dentro del frame, el requisito queda huérfano. */
  layer?: string;
}

export function requirementTextProblem(text: string): string | null {
  if (!text.trim()) return "devRequirements: el texto no puede estar vacío";
  if (text.length > REQUIREMENT_LIMITS.text) return `devRequirements: máximo ${REQUIREMENT_LIMITS.text} caracteres`;
  if (/[\p{Cc}\p{Cf}]/u.test(text)) return "devRequirements: una sola línea sin caracteres de control";
  return null;
}

export const DevRequirementsSchema = z
  .array(
    z.strictObject({
      id: z.string().regex(REQUIREMENT_ID, { error: "devRequirements: id inválido" }),
      text: z.string().max(REQUIREMENT_LIMITS.text).refine((t) => requirementTextProblem(t) === null, { error: "devRequirements: texto inválido (1–240 caracteres, una línea)" }),
      layer: z.string().refine(isNodeIdParam, { error: "devRequirements: id de capa inválido" }).optional(),
    }),
  )
  .min(1)
  .max(REQUIREMENT_LIMITS.max, { error: `devRequirements: máximo ${REQUIREMENT_LIMITS.max} requisitos` })
  .refine((list) => new Set(list.map((r) => r.id)).size === list.length, { error: "devRequirements: ids repetidos" });

export function devRequirementsPropProblem(type: string, props: object): string | null {
  const v = (props as Record<string, unknown>).devRequirements;
  return v !== undefined && v !== null && type !== "frame" ? "devRequirements: solo un frame lleva requisitos" : null;
}

/** Huella exacta del conjunto (orden, ids, textos y capas): la aceptación solo vale para esta misma lista. */
export function requirementsKey(node: JavNode | undefined): string {
  return JSON.stringify(node?.devRequirements ?? null);
}

/** Duplicar/pegar: las capas copiadas se remapean; las que no venían en la copia se conservan y quedan huérfanas. */
export function remapRequirements(list: DevRequirement[], map: ReadonlyMap<string, string>): DevRequirement[] {
  return list.map((r) => (r.layer && map.has(r.layer) ? { ...r, layer: map.get(r.layer)! } : r));
}

export type RequirementLink = "none" | "linked" | "orphaned";

/** Estado del enlace contra el frame vigente: solo cuenta una capa que siga dentro del frame. */
export function requirementLinks(root: JavNode): Map<string, { state: RequirementLink; node?: JavNode }> {
  const want = new Set((root.devRequirements ?? []).flatMap((r) => (r.layer ? [r.layer] : [])));
  const inside = new Map<string, JavNode>();
  const stack = [...(root.children ?? [])];
  while (stack.length && inside.size < want.size) {
    const node = stack.pop()!;
    if (want.has(node.id)) inside.set(node.id, node);
    if (node.children) stack.push(...node.children);
  }
  return new Map(
    (root.devRequirements ?? []).map((r): [string, { state: RequirementLink; node?: JavNode }] => {
      const node = r.layer ? inside.get(r.layer) : undefined;
      return [r.id, { state: !r.layer ? "none" : node ? "linked" : "orphaned", ...(node && { node }) }];
    }),
  );
}

/** Id nuevo, estable y libre dentro del frame. */
export function nextRequirementId(list: readonly DevRequirement[]): string {
  const taken = new Set(list.map((r) => r.id));
  for (let i = 1; ; i++) if (!taken.has(`r${i}`)) return `r${i}`;
}
