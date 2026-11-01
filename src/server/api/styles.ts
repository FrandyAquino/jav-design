import {
  listStyles,
  MAX_STYLE_QUERY,
  styleById,
  styleDetail,
  styleSummary,
  tagCounts,
  unknownStyleMessage,
  type StyleDetail,
  type StyleSummary,
} from "../../core/library/styles/index.ts";
import type { StyleTag } from "../../core/library/styles/types.ts";
import { appliedStyleId, planStyleApply, styleVariables } from "../../core/library/styles/variables.ts";
import type { Zone } from "../../core/agents/zones.ts";
import { clip } from "../../core/operations/batchReport.ts";
import { applyVariablesPatch } from "../../core/model/themes.ts";
import type { Variable } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";

/**
 * RPC de estilos predefinidos (spec 018, D6). Módulo propio con dependencias explícitas: `createRpc` solo
 * lo compone y le pasa su `docId` y su cola `exclusive`, así aplicar un estilo no se pisa con un `batch`.
 */

type Params = Record<string, unknown>;

export interface StyleRpcDeps {
  store: DocStore;
  docId: (p: Params) => string;
  exclusive: <T>(id: string, fn: () => Promise<T> | T) => Promise<T>;
  /** Zona de un agente de grupo en un documento (spec 021 · D4). Sin él, nadie tiene zona. */
  zoneOf?: (agent: string, docId: string) => Zone | null;
  /** Lanza si la firma es de un agente de grupo y `docId` no es el de su grupo (D4). Sin él, no se comprueba. */
  assertGroupDoc?: (agent: string, docId: string) => Promise<void>;
  /** `true` si la firma es de un Crítico de variantes (spec 019 · V6): no muta nada. Sin él, nadie es de solo lectura. */
  readOnlyOf?: (agent: string) => boolean;
}

/** Rechazo de cualquier mutación firmada por un Crítico de variantes (spec 019 · V6, defensa en profundidad). */
export const READ_ONLY_MESSAGE = "El Crítico de variantes solo puede mirar: no cambia el documento.";

/**
 * Rechazo de `applyStyle` con zona (spec 021 · D4, defensa en profundidad): el estilo escribe variables
 * `style.*` y ejes de tema que comparten todos los agentes del documento.
 */
export function styleZoneMessage(agent: string): string {
  const name = clip(agent.split(" · ")[0]) || "El agente";
  return `Mientras trabaja en paralelo, ${name} no puede aplicar estilos: las variables style.* y los temas los comparten los demás agentes.`;
}

export interface ApplyStyleResult {
  ok: true;
  style: string;
  added: string[];
  replaced: string[];
  skipped: string[];
  addedThemes: string[];
  warnings: string[];
  unchanged?: true;
  next: string;
}

const NEXT =
  'Usa $style.* en los nodos (fontFamily "$style.font.display", fill "$style.bg"…) y las recipes de jav_get_style. ' +
  'Pon theme {"modo":"oscuro"} en las pantallas si defaultMode es oscuro.';

const styleParam = (v: unknown): string => {
  if (typeof v !== "string" || !v) throw new Error('falta el parámetro "style"');
  const style = styleById(v);
  if (!style) throw new Error(unknownStyleMessage(v));
  return style.id;
};

const optionalString = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`"${name}" debe ser texto`);
  return v;
};

/** `style.id` es dato del usuario: en el feed, una sola línea y como mucho 64 caracteres. */
const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, " ").slice(0, 64);

export function createStyleRpc({ store, docId, exclusive, zoneOf, assertGroupDoc, readOnlyOf }: StyleRpcDeps) {
  return {
    async listStyles(p: Params): Promise<{ styles: StyleSummary[]; total: number; tags: { tag: StyleTag; count: number }[]; applied: string | null }> {
      const tag = optionalString(p.tag, "tag");
      const query = optionalString(p.query, "query")?.slice(0, MAX_STYLE_QUERY);
      const styles = listStyles(tag, query).map(styleSummary);
      const applied = appliedStyleId(await store.get(docId(p)));
      return { styles, total: styles.length, tags: tagCounts(), applied };
    },

    async getStyle(p: Params): Promise<StyleDetail & { variables: Record<string, Variable> }> {
      const style = styleById(styleParam(p.style))!;
      const variables = styleVariables(style);
      return { ...styleDetail(style, variables), variables };
    },

    async applyStyle(p: Params): Promise<ApplyStyleResult> {
      const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
      // Antes que nada (también que validar parámetros): el juez no muta, se equivoque o no.
      if (readOnlyOf?.(agent)) throw new Error(READ_ONLY_MESSAGE);
      const style = styleById(styleParam(p.style))!;
      const overwrite = p.overwrite === true;
      const id = docId(p);
      await assertGroupDoc?.(agent, id);
      return exclusive(id, async () => {
        if (zoneOf?.(agent, id)) throw new Error(styleZoneMessage(agent));
        const doc = await store.get(id);
        const plan = planStyleApply(doc, style, { overwrite, previousName: (prev) => styleById(prev)?.name });
        const base = {
          ok: true as const,
          style: style.id,
          added: plan.added,
          replaced: plan.replaced,
          skipped: plan.skipped,
          addedThemes: plan.addedThemes,
          next: NEXT,
        };
        // Nada que escribir: sin commit, para no dejar un paso de deshacer vacío.
        if (plan.unchanged) return { ...base, warnings: plan.warnings, unchanged: true };
        const result = applyVariablesPatch(doc, plan.patch);
        const previousName = plan.previous !== null && plan.previous !== style.id ? (styleById(plan.previous)?.name ?? oneLine(plan.previous)) : null;
        const summary = overwrite && plan.replaced.length && previousName ? `Estilo «${style.name}» (reemplaza «${previousName}»)` : `Estilo «${style.name}»`;
        await store.commit(id, result.doc, { agent, summary, nodeIds: result.changedNodes });
        return { ...base, warnings: [...plan.warnings, ...result.warnings] };
      });
    },
  };
}
