import { z } from "zod";
import { auditDesign } from "../../core/agents/designAudit.ts";
import type { DocStore } from "../storage/documents.ts";

const ScopeSchema = z.object({
  page: z.string().min(1).max(200).optional(),
  ids: z.array(z.string().min(1).max(200)).min(1).max(500).optional(),
});

/** Audit has no write capability; critics and ordinary readers share the exact analysis. */
export function createAuditRpc({ store, docId }: {
  store: Pick<DocStore, "get">;
  docId: (params: Record<string, unknown>) => string;
}) {
  return {
    async auditDesign(params: Record<string, unknown>) {
      const scope = ScopeSchema.parse({ page: params.page, ids: params.ids });
      return auditDesign(await store.get(docId(params)), scope);
    },
  };
}
