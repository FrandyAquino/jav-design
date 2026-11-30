import { createHash } from "node:crypto";
import { z } from "zod";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { isDescendant, locate } from "../../core/model/tree.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { assertTeamChanges, assertTeamTarget, type TeamScope, type TeamTarget } from "../../core/agents/team.ts";
import { signatureOf } from "../../core/agents/signature.ts";
import { PROPOSAL_PREVIEW_LIMITS as LIMITS } from "../../core/agents/toolLimits.ts";
import { auditDesign } from "../../core/agents/designAudit.ts";
import { auditEvidence } from "../../core/agents/designEvidence.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { BatchResult } from "../../core/operations/ops.ts";
import { assertNoRemoteUrls } from "../storage/exports.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Guards } from "./guards.ts";
import type { Exclusive } from "./docLocks.ts";
import type { CacheOnlyFonts } from "../storage/fontCache.ts";
import { renderProposal, checkProposalSize } from "../export/proposalRenderer.ts";

/** Solo el router HTTP puede añadir la cancelación; no se acepta desde JSON. */
export const PROPOSAL_PREVIEW_ABORT = Symbol("proposal-preview-abort");
export interface ProposalIdentity { target: TeamTarget; scope: TeamScope; key: string; signal: AbortSignal }
export interface ProposalImage { data: string; width: number; height: number; limitations: string[] }
export type ProposalRenderer = (doc: JavDocument, id: string, signal: AbortSignal, fonts?: CacheOnlyFonts) => Promise<ProposalImage>;
export const proposalHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const Input = z.object({
  ops: z.array(z.unknown()).max(LIMITS.ops),
  variables: z.record(z.string(), z.unknown()).optional(),
  themes: z.record(z.string(), z.unknown()).optional(),
}).strict();
type Params = Record<string, unknown> & { [PROPOSAL_PREVIEW_ABORT]?: AbortSignal };

/** No posee commit/undo/activate ni un puente al editor: solo lee un snapshot y devuelve píxeles. */
export function createProposalPreviewRpc(deps: {
  store: Pick<DocStore, "getVersioned">; guards: Guards; exclusive: Exclusive;
  identityOf?: (agent: string) => ProposalIdentity;
  prepare: (before: JavDocument, params: Record<string, unknown>) => Promise<BatchResult>;
  render?: ProposalRenderer; fonts?: CacheOnlyFonts;
}) {
  let active = 0;
  return { async previewDesign(p: Params) {
    const agent = signatureOf(p);
    if (!deps.identityOf) throw new Error("La previsualización requiere un trabajador de equipo vigente.");
    const identity = deps.identityOf(agent);
    if (p.docId !== undefined && p.docId !== identity.target.docId || p.page !== undefined && p.page !== identity.target.pageId)
      throw new Error("La previsualización no puede cambiar el destino del equipo.");
    await deps.guards.assertGroupDoc(agent, identity.target.docId);
    const input = Input.parse({ ops: p.ops, ...(p.variables !== undefined ? { variables: p.variables } : {}), ...(p.themes !== undefined ? { themes: p.themes } : {}) });
    if (Buffer.byteLength(JSON.stringify(input)) > LIMITS.inputBytes) throw new Error("La propuesta supera el límite de bytes.");
    // El servidor aplica esta defensa también cuando se invoca directamente, sin MCP.
    assertNoRemoteUrls(input);
    for (const variable of Object.values(input.variables ?? {})) {
      if (variable && typeof variable === "object" && "values" in variable && variable.values && typeof variable.values === "object")
        assertNoRemoteUrls(Object.values(variable.values).map(value => ({ value })));
    }
    if (active >= LIMITS.concurrency) throw new Error("Hay una previsualización en curso; espera a que termine.");
    active++;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new Error("La previsualización agotó su tiempo.")), LIMITS.timeoutMs);
    const signal = AbortSignal.any([identity.signal, deadline.signal, ...(p[PROPOSAL_PREVIEW_ABORT] ? [p[PROPOSAL_PREVIEW_ABORT]!] : [])]);
    const currentIdentity = () => {
      signal.throwIfAborted();
      if (deps.identityOf!(agent).key !== identity.key) throw new Error("La tarea cambió durante la previsualización.");
    };
    try {
      currentIdentity();
      const source = await deps.exclusive(identity.target.docId, async () => {
        currentIdentity();
        const snapshot = await deps.store.getVersioned(identity.target.docId);
        checkProposalSize(snapshot.doc);
        return { doc: cloneDocumentData(snapshot.doc), revision: snapshot.revision };
      });
      assertTeamTarget(source.doc, identity.target);
      const sourceHash = proposalHash(source.doc);
      const result = await deps.prepare(cloneDocumentData(source.doc), { ...input, docId: identity.target.docId, page: identity.target.pageId, agent });
      currentIdentity();
      assertTeamChanges(source.doc, result.doc, identity.target, identity.scope);
      checkProposalSize(result.doc);
      const captureId = p.id === undefined ? identity.target.frameId : p.id;
      if (!isNodeIdParam(captureId) || !locate(result.doc, captureId) ||
          captureId !== identity.target.frameId && !isDescendant(locate(result.doc, identity.target.frameId)!.node, captureId))
        throw new Error("La captura debe pertenecer al frame destino de la propuesta.");
      const image = await (deps.render ?? renderProposal)(result.doc, captureId, signal, deps.fonts);
      currentIdentity();
      const audit = auditDesign(result.doc, { ids: [identity.target.frameId] });
      return { ...image, preview: true, applied: false, verification: "temporary-proposal-only", source: { docId: identity.target.docId, pageId: identity.target.pageId, frameId: identity.target.frameId, captureId, revision: source.revision, hash: sourceHash },
        proposalHash: proposalHash(input), resultHash: proposalHash(result.doc), bindings: result.bindings,
        changed: result.changed, warnings: result.warnings, audit, auditEvidence: auditEvidence(audit) };
    } finally { clearTimeout(timer); active--; }
  } };
}
