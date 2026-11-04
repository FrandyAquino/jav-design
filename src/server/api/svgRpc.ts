import { BATCH_GUARD } from "./batchGuard.ts";
import { oneLine } from "../../core/agents/variants.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { SVG_LIMITS } from "../../core/model/svgXml.ts";
import { ASSET_BATCH_LABEL, ASSET_JOB_ID_RE, type AssetErrorCode, type AssetJobView } from "../../core/assets/assets.ts";
import { SvgImportError, svgImportOp, type SvgImportOptions } from "../../core/operations/svgImport.ts";

/**
 * RPC `importSvg` (spec 023 · D5, `jav_import_svg`). No añade capacidad: convierte el SVG en **una** op
 * `insert` y la pasa por el `batch` del RPC, así que zod, zonas (`zoneOf`), documento del grupo, Crítico de
 * variantes (`readOnlyOf`), firma, feed e historial se aplican igual que a cualquier lote. El texto del SVG es
 * dato: los nombres salen con `oneLine` y nunca se interpretan.
 */

type Params = Record<string, unknown>;

/**
 * Encargos de icono (spec 034 · D7, S10): los da `assetsRpc.iconJobs`. Sin ellos, un `jobId` siempre se rechaza.
 * La firma que entrega tiene que ser la del hilo encargado (`threadIdOf`); la posición, página, padre y documento
 * salen del trabajo, nunca del agente.
 */
export interface SvgIconJobs {
  peek(jobId: string, agent: string): AssetJobView | null;
  claim(jobId: string, agent: string): (AssetJobView & { signal: AbortSignal }) | null;
  place(job: AssetJobView): Promise<{ parentId: string | null; x: number; y: number; warnings: string[] }>;
  release(jobId: string): void;
  done(jobId: string, nodeId?: string): void;
  fail(jobId: string, code: AssetErrorCode): void;
}

export interface SvgRpcDeps {
  /** El `batch` de `createRpc` (mismos controles y un solo commit). */
  batch: (p: Params) => Promise<unknown>;
  /** Spec 034: encargos de icono (main.ts lo conecta con `assetsRpc.iconJobs`). */
  iconJobs?: SvgIconJobs | null;
}

export interface ImportSvgResult {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Capas creadas, frame raíz incluido. */
  nodes: number;
  warnings: string[];
}

/** Etiqueta del lote en el feed y en el historial. */
export const IMPORT_SVG_LABEL = "Importar SVG";
export const MAX_SVG_TEXT = SVG_LIMITS.maxBytes;
export const MAX_SVG_NAME = 60;
/** Mismo formato que los ids de nodo de `parseLaunchSpec` (sin «/»: no se inserta dentro de una instancia). */
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
/** Alias interno del lote para leer el id del frame en `bindings`. */
const ALIAS = "svg";

export const ICON_JOB_MISSING = "Ese encargo de icono no existe o ya terminó.";

export const importSvgErrorMessage = (cause: string) => `No se pudo importar el SVG: ${cause}`;

function svgParam(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw new Error('falta el parámetro "svg"');
  if (v.length > MAX_SVG_TEXT) throw new Error(importSvgErrorMessage("pesa más de 1 MB"));
  return v;
}

function parentParam(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !NODE_ID.test(v) || RESERVED.has(v)) throw new Error('"parentId" no es un id de nodo válido');
  return v;
}

function coordParam(v: unknown, name: "x" | "y"): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`"${name}" debe ser un número finito`);
  return v;
}

function nameParam(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error('"name" debe ser texto');
  if (v.length > MAX_SVG_NAME) throw new Error(`"name" admite como mucho ${MAX_SVG_NAME} caracteres`);
  return oneLine(v, MAX_SVG_NAME) || undefined;
}

function jobIdParam(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !ASSET_JOB_ID_RE.test(v)) throw new Error(ICON_JOB_MISSING);
  return v;
}

function countInput(node: NodeInput): number {
  return 1 + (node.children ?? []).reduce((sum, child) => sum + countInput(child), 0);
}

export function createSvgRpc({ batch, iconJobs }: SvgRpcDeps) {
  /**
   * Entrega de un icono: se reclama justo antes del lote (una sola vez); si el lote falla se devuelve el encargo
   * para que el agente pueda reintentar en el mismo turno (R7). Lote «Generar icono» en la página del trabajo.
   */
  async function deliverIcon(
    jobId: string,
    job: AssetJobView,
    op: Extract<ReturnType<typeof svgImportOp>["op"], { op: "insert" }>,
    node: NodeInput,
    warnings: string[],
    extra: string[],
    agent: string,
  ): Promise<ImportSvgResult> {
    const claimed = iconJobs!.claim(jobId, agent);
    if (!claimed) throw new Error(ICON_JOB_MISSING);
    if (claimed.signal.aborted) throw new Error(ICON_JOB_MISSING);
    let result: { bindings?: Record<string, string>; warnings?: string[] };
    try {
      result = (await batch({ ops: [{ ...op, page: job.pageId, as: ALIAS }], intent: ASSET_BATCH_LABEL.icon, agent, docId: job.docId, [BATCH_GUARD]: () => claimed.signal.throwIfAborted() })) as typeof result;
    } catch (e) {
      iconJobs!.release(jobId);
      throw e;
    }
    const id = result?.bindings?.[ALIAS];
    if (typeof id !== "string") {
      iconJobs!.release(jobId);
      throw new Error("el lote no devolvió el id del frame importado");
    }
    iconJobs!.done(jobId, id);
    return {
      id,
      name: typeof node.name === "string" ? node.name : "SVG",
      width: typeof node.width === "number" ? node.width : 0,
      height: typeof node.height === "number" ? node.height : 0,
      nodes: countInput(node),
      warnings: [...warnings, ...extra, ...(result.warnings ?? [])],
    };
  }

  return {
    async importSvg(p: Params): Promise<ImportSvgResult> {
      const svg = svgParam(p.svg);
      const jobId = jobIdParam(p.jobId);
      const agent = typeof p.agent === "string" ? p.agent : "";
      // D7: con `jobId`, solo el hilo encargado; posición, padre, página y documento salen del trabajo.
      const job = jobId ? (iconJobs?.peek(jobId, agent) ?? null) : null;
      if (jobId && !job) throw new Error(ICON_JOB_MISSING);
      const placed = job && iconJobs ? await iconJobs.place(job) : null;
      const parent = placed ? placed.parentId : parentParam(p.parentId);
      const options: SvgImportOptions = {};
      const x = placed ? placed.x : coordParam(p.x, "x");
      const y = placed ? placed.y : coordParam(p.y, "y");
      const name = nameParam(p.name);
      if (x !== undefined) options.x = x;
      if (y !== undefined) options.y = y;
      if (name !== undefined) options.name = name;

      let converted: ReturnType<typeof svgImportOp>;
      try {
        converted = svgImportOp(svg, options, parent);
      } catch (e) {
        if (e instanceof SvgImportError) throw new Error(importSvgErrorMessage(e.message));
        throw e;
      }
      const { op, warnings } = converted;
      if (op.op !== "insert") throw new Error("svgImportOp no devolvió un insert");
      const node = op.node as NodeInput;

      // Solo lo que el lote entiende: firma, documento y la etiqueta. Nada del SVG viaja fuera de `ops`.
      if (job && iconJobs && jobId) return deliverIcon(jobId, job, op, node, warnings, [...(placed?.warnings ?? [])], agent);
      const params: Params = { ops: [{ ...op, as: ALIAS }], intent: IMPORT_SVG_LABEL };
      if (typeof p.agent === "string") params.agent = p.agent;
      if (typeof p.docId === "string" && p.docId) params.docId = p.docId;
      const result = (await batch(params)) as { bindings?: Record<string, string>; warnings?: string[] };

      const id = result.bindings?.[ALIAS];
      if (typeof id !== "string") throw new Error("el lote no devolvió el id del frame importado");
      return {
        id,
        name: typeof node.name === "string" ? node.name : "SVG",
        width: typeof node.width === "number" ? node.width : 0,
        height: typeof node.height === "number" ? node.height : 0,
        nodes: countInput(node),
        warnings: [...warnings, ...(result.warnings ?? [])],
      };
    },
  };
}
