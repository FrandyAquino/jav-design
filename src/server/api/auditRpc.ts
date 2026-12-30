import { z } from "zod";
import { auditDesign, type DesignAudit } from "../../core/agents/designAudit.ts";
import type { DocStore } from "../storage/documents.ts";
import { DELIVERY_REPLAY, type DeliveryReplay } from "./deliveryCall.ts";

const ScopeSchema = z.object({
  page: z.string().min(1).max(200).optional(),
  ids: z.array(z.string().min(1).max(200)).min(1).max(500).optional(),
});

/** Audit has no write capability; critics and ordinary readers share the exact analysis. */
export function createAuditRpc({ store, docId }: {
  store: Pick<DocStore, "getVersioned">;
  docId: (params: Record<string, unknown>) => string;
}) {
  return {
    async auditDesign(params: Record<string, unknown> & { [DELIVERY_REPLAY]?: DeliveryReplay }): Promise<DesignAudit & { revision?: string }> {
      const scope = ScopeSchema.parse({ page: params.page, ids: params.ids });
      // Documento y revisión del mismo instante: el editor solo acredita «actual» si coincide con la que confirmó.
      const { doc, revision } = await store.getVersioned(docId(params));
      const reused = params[DELIVERY_REPLAY]?.() as DesignAudit | undefined;
      return reused ?? { ...auditDesign(doc, scope), revision };
    },
  };
}
