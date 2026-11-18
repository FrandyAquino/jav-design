import { z } from "zod";
import { DESIGN_FORMATS, planLocalization, planResizeDesign, textFitWarnings, type DesignVariantsPlan } from "../../core/agents/designVariants.ts";
import { planBrandStyle, readBrandStyle } from "../../core/library/brandStyle.ts";
import { applyVariablesPatch } from "../../core/model/themes.ts";
import { locate, walk } from "../../core/model/tree.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { signatureOf } from "../../core/agents/signature.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";
import type { Guards } from "./guards.ts";
import type { Rpc } from "./rpc.ts";
import { BATCH_GUARD } from "./batchGuard.ts";

type Params = Record<string, unknown>;
export interface CreativeRpcDeps {
  store: DocStore;
  docId: (p: Params) => string;
  exclusive: Exclusive;
  guards: Guards;
  batch: Rpc[string];
}

const targetsSchema = z.array(z.object({ name: z.string().trim().min(1).max(64), width: z.number().finite().min(1).max(8192), height: z.number().finite().min(1).max(8192) }).strict()).min(1).max(8);
const languagesSchema = z.array(z.string().max(40)).min(1).max(8);
function nodeId(p: Params): string {
  if (!isNodeIdParam(p.id)) throw new Error("Indica el id de un frame de diseño.");
  return p.id;
}

export function createCreativeRpc({ store, docId, exclusive, guards, batch }: CreativeRpcDeps): Rpc {
  async function copyDesign(p: Params, plan: (doc: JavDocument, id: string) => DesignVariantsPlan) {
    guards.refuseReadOnly(p);
    const documentId = docId(p);
    await guards.assertGroupDoc(signatureOf(p), documentId);
    const id = nodeId(p);
    const { doc, revision } = await store.getVersioned(documentId);
    const planned = plan(doc, id);
    const result = await batch({
      docId: documentId, agent: p.agent, ops: planned.ops,
      intent: planned.copies.some((copy) => copy.language) ? "Preparar idiomas" : "Crear formatos",
      [BATCH_GUARD]: () => {
        if (store.headRevision(documentId) !== revision) throw new Error("El documento cambió mientras se preparaban las copias. Vuelve a intentarlo.");
      },
    }) as { bindings: Record<string, string>; warnings: string[] };
    const current = await store.get(documentId);
    const copies = planned.copies.map(({ alias, ...copy }) => {
      const copyId = result.bindings[alias]!;
      const frame = locate(current, copyId)?.node;
      const texts: { id: string; text: string }[] = [];
      if (frame) walk([frame], (node) => { if (node.type === "text") texts.push({ id: node.id, text: node.text ?? "" }); });
      return { ...copy, id: copyId, texts };
    });
    return { copies, warnings: [...planned.warnings, ...result.warnings], revision: store.headRevision(documentId) };
  }

  return {
    async getBrandStyle(p) {
      const id = docId(p);
      const { doc, revision } = await store.getVersioned(id);
      return { style: readBrandStyle(doc), revision };
    },
    async saveBrandStyle(p) {
      guards.refuseReadOnly(p);
      if (p.overwrite !== undefined && typeof p.overwrite !== "boolean") throw new Error("overwrite debe ser booleano.");
      if (p.expected !== undefined && (typeof p.expected !== "string" || p.expected.length > 128)) throw new Error("expected debe ser la revisión que devuelve jav_get_brand_style.");
      const id = docId(p);
      const agent = signatureOf(p);
      await guards.assertGroupDoc(agent, id);
      return exclusive(id, async () => {
        if (guards.zoneFor(agent, id)) throw new Error("Un agente de grupo no puede reemplazar la guía ni las variables compartidas de marca.");
        if (p.expected !== undefined && p.expected !== store.headRevision(id)) throw new Error("El documento cambió. Lee de nuevo la guía antes de guardar.");
        const doc = await store.get(id);
        const plan = planBrandStyle(doc, p.style, p.overwrite === true);
        if (plan.unchanged) return { ok: true, unchanged: true, style: plan.style.id, revision: store.headRevision(id), warnings: plan.warnings };
        const applied = applyVariablesPatch(doc, plan.patch);
        await store.commit(id, applied.doc, { agent, summary: `Guía de marca «${plan.style.name}»`, nodeIds: applied.changedNodes });
        return { ok: true, style: plan.style.id, revision: store.headRevision(id), warnings: [...plan.warnings, ...applied.warnings] };
      });
    },
    async resizeDesign(p) {
      guards.refuseReadOnly(p);
      if ((p.formats === undefined) === (p.targets === undefined)) throw new Error("Indica formats o targets, no ambos.");
      const targets = p.targets !== undefined ? targetsSchema.parse(p.targets) : (() => {
        if (!Array.isArray(p.formats) || p.formats.length < 1 || p.formats.length > 8) throw new Error("Indica de 1 a 8 formatos.");
        const formats = p.formats;
        if (formats.some((format) => typeof format !== "string" || !Object.hasOwn(DESIGN_FORMATS, format))) throw new Error("Usa los formatos post, story o banner.");
        if (new Set(formats).size !== formats.length) throw new Error("No se permiten formatos repetidos.");
        return (formats as (keyof typeof DESIGN_FORMATS)[]).map((format) => DESIGN_FORMATS[format]);
      })();
      return copyDesign(p, (doc, id) => planResizeDesign(doc, id, targets));
    },
    async prepareLocalization(p) {
      guards.refuseReadOnly(p);
      const languages = languagesSchema.parse(p.languages);
      return copyDesign(p, (doc, id) => planLocalization(doc, id, languages));
    },
    async getTextFit(p) {
      const doc = await store.get(docId(p));
      return {
        warnings: textFitWarnings(doc, nodeId(p)),
        measurement: "estimated",
        limitations: ["Estimación por caracteres; no mide fuentes, kerning ni saltos reales del navegador.", "Las instancias y los tamaños hug/fill requieren revisión visual en el editor."],
      };
    },
  };
}
