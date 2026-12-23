export type { TeamLaunchRequest, TeamWsRequest, TeamRevertResult, TeamResponse, TeamStateEvent } from "./teamProtocol.ts";
export { inferTeamTarget } from "./teamTarget.ts";
import { isNodeIdParam } from "../model/safe.ts";
import { z } from "zod";
import { locate, isDescendant, walk, components as documentComponents } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";
import type { AgentProvider } from "./chat.ts";

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/)
  .refine(isNodeIdParam);
const text = z.string().trim().min(1).max(4000);
export const TeamTargetSchema = z
  .object({ docId: id, pageId: id, frameId: id })
  .strict();
export type TeamTarget = z.infer<typeof TeamTargetSchema>;
export const TeamScopeSchema = z
  .object({
    roots: z.array(id).min(1).max(24),
    variables: z.array(z.string().min(1).max(128)).max(100).default([]),
    components: z.array(id).max(24).default([]),
    themes: z.boolean().default(false),
  })
  .strict();
export type TeamScope = z.infer<typeof TeamScopeSchema>;
export const TeamTaskSchema = z
  .object({
    id,
    title: text,
    brief: text,
    criteria: z.array(text).min(1).max(12),
    dependencies: z.array(id).max(24),
    scope: TeamScopeSchema,
  })
  .strict();
export type TeamTaskSpec = z.infer<typeof TeamTaskSchema>;
export const TeamPlanSchema = z
  .object({
    tasks: z.array(TeamTaskSchema).min(1).max(24),
    decisions: z.array(text).max(40),
  })
  .strict();
export type TeamPlan = z.infer<typeof TeamPlanSchema>;
export const TeamLaunchSchema = z
  .object({
    objective: text,
    target: TeamTargetSchema,
    options: z
      .object({
        maxWorkers: z.number().int().min(1).max(5).default(3),
        maxRounds: z.number().int().min(1).max(6).default(3),
        maxRetries: z.number().int().min(0).max(3).default(1),
        timeoutMs: z.number().int().min(1000).max(1200000).default(1200000),
        maxTokens: z.number().int().min(1000).max(2000000).default(300000),
        budgetUsd: z.number().min(0.05).max(25).optional(),
        providers: z
          .array(z.enum(["codex", "claude", "api"]))
          .min(1)
          .max(3)
          .default(["codex", "claude", "api"]),
        model: z.string().max(128).optional(),
        effort: z.string().max(32).optional(),
      })
      .strict()
      .default({
        maxWorkers: 3,
        maxRounds: 3,
        maxRetries: 1,
        timeoutMs: 1200000,
        maxTokens: 300000,
        providers: ["codex", "claude", "api"],
      }),
  })
  .strict();
export type TeamLaunch = z.infer<typeof TeamLaunchSchema>;
export type TeamLaunchInput = z.input<typeof TeamLaunchSchema>;
export type TeamPhase =
  | "planning"
  | "working"
  | "reviewing"
  | "completed"
  | "blocked"
  | "stopped"
  | "interrupted"
  | "failed";
export type TeamTaskState =
  | "pending"
  | "running"
  | "waiting"
  | "blocked"
  | "reviewing"
  | "completed"
  | "failed";
export interface TeamParticipant {
  id: string;
  name: string;
  color: number;
  role: "coordinator" | "worker" | "reviewer";
  threadId?: string;
  taskId?: string;
  activity: "working" | "reading" | "editing" | "waiting" | "idle";
  provider: AgentProvider;
}
export interface TeamTask extends TeamTaskSpec {
  state: TeamTaskState;
  attempts: number;
  participantId?: string;
  result?: string;
  error?: string;
}
export const TeamMessageSchema = z
  .object({
    kind: z.enum(["progress", "result", "decision", "request", "blocker"]),
    text,
    taskId: id.optional(),
    to: id.optional(),
  })
  .strict();
export type TeamMessageInput = z.infer<typeof TeamMessageSchema>;
export interface TeamMessage extends TeamMessageInput {
  id: number;
  from: string;
  at: string;
}
export interface TeamState {
  id: string;
  objective: string;
  target: TeamTarget;
  options: TeamLaunch["options"];
  phase: TeamPhase;
  generation: number;
  round: number;
  /** Ronda del último reparto validado, opcional en registros antiguos. */
  planRound?: number;
  tasks: TeamTask[];
  participants: TeamParticipant[];
  decisions: string[];
  messages: TeamMessage[];
  summary?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    costKnown: boolean;
  };
  checkpoint: { changed: number; reverted: boolean };
}
export type TeamAction =
  | "launch"
  | "status"
  | "correct"
  | "stop"
  | "resume"
  | "archive"
  | "revert";
export interface TeamRequest {
  action: TeamAction;
  spec?: TeamLaunchInput;
  teamId?: string;
  objective?: string;
  expectedGeneration?: number;
}
export interface TeamPresence {
  teamId: string;
  participantId: string;
  name: string;
  color: number;
  target: TeamTarget;
  taskId?: string;
  /** Indicaciones de posición efímeras. Nunca confieren permisos ni sustituyen al destino fijado. */
  scopeRoots?: string[];
  read?: { method: "getNodes" | "searchNodes" | "screenshot"; nodeIds: string[]; active: boolean };
  commit?: { nodeIds: string[]; revision: string };
  activity: TeamParticipant["activity"];
  expiresAt: number;
}

export function assertTeamTarget(doc: JavDocument, target: TeamTarget): void {
  const found = locate(doc, target.frameId);
  if (
    !found ||
    found.page.id !== target.pageId ||
    found.page.library ||
    found.node.type !== "frame" ||
    found.node.note ||
    found.node.visible === false ||
    found.node.reusable ||
    found.node.locked ||
    found.node.libraryRef ||
    found.node.code
  )
    throw new Error("El destino del equipo ya no es un frame editable.");
  for (let p = found.parent; p; p = locate(doc, p.id)?.parent ?? null)
    if (p.locked || p.libraryRef)
      throw new Error("El destino del equipo está bloqueado.");
}
const inside = (doc: JavDocument, root: string, node: string) => {
  if (root === node) return true;
  const found = locate(doc, root);
  return !!found && isDescendant(found.node, node);
};
export function teamTasksCompatible(
  a: TeamTaskSpec,
  b: TeamTaskSpec,
  doc: JavDocument,
): boolean {
  const ar = [...a.scope.roots, ...a.scope.components],
    br = [...b.scope.roots, ...b.scope.components];
  return (
    !ar.some((x) => br.some((y) => inside(doc, x, y) || inside(doc, y, x))) &&
    !a.scope.variables.some((x) => b.scope.variables.includes(x)) &&
    !(a.scope.themes || b.scope.themes)
  );
}
function assertLinkedComponents(doc: JavDocument, target: TeamTarget, scope: TeamScope): void {
  if (!scope.components.length) return;
  const linked = new Set<string>();
  const visitReference = (id: unknown) => {
    if (typeof id !== "string" || linked.has(id)) return;
    const found = locate(doc, id);
    if (!found?.node.reusable) return;
    linked.add(id);
    visitTree(found.node);
    if (found.parent?.variantSet) {
      for (const variant of found.parent.children ?? []) if (variant.reusable) visitReference(variant.id);
    }
  };
  const visitTree = (root: JavNode) => walk([root], node => {
    if (node.reusable) linked.add(node.id);
    visitReference(node.ref);
    for (const patch of Object.values(node.overrides ?? {})) visitReference(patch.ref);
    const definitions = node.componentProps ?? (node.ref ? locate(doc, node.ref)?.node.componentProps : undefined);
    for (const definition of definitions ?? []) {
      if (definition.type !== "swap") continue;
      visitReference(node.propValues?.[definition.id] ?? definition.default);
      for (const preferred of definition.preferred ?? []) visitReference(preferred);
    }
    for (const suggested of node.slot?.suggested ?? []) visitReference(suggested);
  });
  const root = locate(doc, target.frameId)?.node;
  if (root) visitTree(root);
  for (const id of scope.components) {
    const component = locate(doc, id)?.node;
    if (component && (!component.reusable || !linked.has(id))) throw new Error("El componente no está vinculado al frame objetivo: " + id);
  }
}
export function validateTeamPlan(
  raw: unknown,
  doc: JavDocument,
  target: TeamTarget,
): TeamPlan {
  assertTeamTarget(doc, target);
  const plan = TeamPlanSchema.parse(raw);
  const tasks = new Map(plan.tasks.map((t) => [t.id, t]));
  if (tasks.size !== plan.tasks.length)
    throw new Error("Ids de tareas repetidos.");
  const ancestry = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  const ancestors = (t: TeamTaskSpec): Set<string> => {
    if (visiting.has(t.id)) throw new Error("El plan contiene un ciclo.");
    const cached = ancestry.get(t.id);
    if (cached) return cached;
    visiting.add(t.id);
    const out = new Set<string>();
    for (const id of t.dependencies) {
      const dependency = tasks.get(id);
      if (!dependency) throw new Error("Dependencia inexistente.");
      out.add(id);
      for (const ancestor of ancestors(dependency)) out.add(ancestor);
    }
    visiting.delete(t.id);
    ancestry.set(t.id, out);
    return out;
  };
  for (const t of plan.tasks) {
    ancestors(t);
    assertLinkedComponents(doc, target, t.scope);
    for (const root of t.scope.roots)
      if (!inside(doc, target.frameId, root))
        throw new Error("Una tarea sale del ámbito del destino.");
    for (const c of t.scope.components)
      if (locate(doc, c) && !locate(doc, c)?.node.reusable)
        throw new Error("Propiedad de componente inexistente.");
  }
  for (let i = 0; i < plan.tasks.length; i++)
    for (let j = i + 1; j < plan.tasks.length; j++) {
      const a = plan.tasks[i],
        b = plan.tasks[j];
      if (
        !teamTasksCompatible(a, b, doc) &&
        !ancestors(a).has(b.id) &&
        !ancestors(b).has(a.id)
      )
        throw new Error("Propiedad compartida sin dependencia explícita.");
    }
  return plan;
}
function stable(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  return (
    "{" +
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => JSON.stringify(k) + ":" + stable(v))
      .join(",") +
    "}"
  );
}
export const sameTeamData = (a: unknown, b: unknown) => stable(a) === stable(b);
function own(n: JavNode) {
  const { children, ...props } = n;
  return { ...props, children: children?.map((c) => c.id) };
}
function dependencies(doc: JavDocument, scope: TeamScope, target: TeamTarget) {
  const roots = [...scope.roots, ...scope.components];
  const parents = new Map<string, unknown>();
  for (const root of roots)
    for (
      let p = locate(doc, root)?.parent;
      p;
      p = locate(doc, p.id)?.parent ?? null
    )
      if (!roots.some((r) => inside(doc, r, p!.id))) parents.set(p.id, own(p));
  const components = documentComponents(doc);
  const page = doc.pages.find((p) => p.id === target.pageId);
  const { children, ...pageProps } = page ?? { children: [] };
  return {
    roots: roots.map((r) => locate(doc, r)?.node),
    parents: [...parents],
    page: { ...pageProps, children: children.map((c) => c.id) },
    variables: doc.variables,
    themes: doc.themes,
    components,
    fonts: doc.fonts,
    libraries: doc.libraries,
  };
}
/** Compara lectura original bajo el candado; hermanos independientes no invalidan el lote. */
export function assertTeamFresh(
  base: JavDocument,
  current: JavDocument,
  target: TeamTarget,
  scope: TeamScope,
): void {
  assertTeamTarget(current, target);
  if (
    !sameTeamData(
      dependencies(base, scope, target),
      dependencies(current, scope, target),
    )
  )
    throw new Error(
      "Conflicto: cambió el ámbito leído, un ancestro o un recurso compartido. Releer y replantear.",
    );
}
/** Verifica el documento entero, incluidas consecuencias indirectas de las operaciones. */
export function assertTeamChanges(
  before: JavDocument,
  after: JavDocument,
  target: TeamTarget,
  scope: TeamScope,
): void {
  assertLinkedComponents(before, target, scope);
  assertTeamTarget(after, target);
  const roots = [...scope.roots, ...scope.components];
  const owned = (doc: JavDocument, id: string) =>
    roots.some((r) => inside(doc, r, id));
  const index = (doc: JavDocument) => {
    const map = new Map<string, JavNode>();
    for (const p of doc.pages)
      walk(p.children, (n) => {
        map.set(n.id, n);
      });
    return map;
  };
  const a = index(before),
    b = index(after);
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id),
      y = b.get(id);
    if (sameTeamData(x && own(x), y && own(y))) continue;
    if ((x && !owned(before, id)) || (y && !owned(after, id)))
      throw new Error("El lote sale del ámbito de la tarea: " + id);
    for (const doc of [before, after]) {
      for (
        let at = locate(doc, id);
        at;
        at = at.parent ? locate(doc, at.parent.id) : null
      ) {
        if (at.node.reusable && !scope.components.includes(at.node.id))
          throw new Error(
            "Un componente compartido requiere propiedad explícita: " +
              at.node.id,
          );
        if (at.node.locked || at.node.libraryRef)
          throw new Error(
            "Capa bloqueada fuera del ámbito editable: " + at.node.id,
          );
      }
    }
  }
  for (const r of roots) {
    const x = locate(before, r),
      y = locate(after, r);
    if (!x && scope.components.includes(r)) continue;
    if (!x || !y || x.parent?.id !== y.parent?.id || x.page.id !== y.page.id)
      throw new Error("No se puede borrar o mover la raíz del ámbito.");
  }
  const { pages: ap, variables: av, themes: at, meta: _am, ...arest } = before;
  const { pages: bp, variables: bv, themes: bt, meta: _bm, ...brest } = after;
  const pages = (ps: JavDocument["pages"]) =>
    ps.map(({ children, ...p }) => ({
      ...p,
      children: children.map((c) => c.id),
    }));
  if (!sameTeamData(pages(ap), pages(bp)) || !sameTeamData(arest, brest))
    throw new Error("Cambios de documento fuera del ámbito.");
  for (const v of new Set([...Object.keys(av), ...Object.keys(bv)]))
    if (!sameTeamData(av[v], bv[v]) && !scope.variables.includes(v))
      throw new Error("Variable fuera del ámbito: " + v);
  if (!sameTeamData(at, bt) && !scope.themes)
    throw new Error("Temas fuera del ámbito.");
}
