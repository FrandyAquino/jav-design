import { randomUUID } from "node:crypto";
import { z } from "zod";
import { signatureOf } from "../../core/agents/signature.ts";
import { CommentAnchorInputSchema, CommentBodySchema, CommentsSchema, CommentThreadSchema, MAX_COMMENTS, MAX_COMMENT_MESSAGES, commentIsOrphaned, commentPage, type CommentAnchor, type CommentThread } from "../../core/model/comments.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { isDescendant, locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";
import { createGuards, type Guards } from "./guards.ts";

type Params = Record<string, unknown>;
interface Deps { store: DocStore; docId: (params: Params) => string; exclusive: Exclusive; guards?: Guards }
const RevisionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);

export function createCommentsRpc({ store, docId, exclusive, guards = createGuards(store) }: Deps) {
  function allowed(doc: JavDocument, anchor: CommentAnchor, agent: string, id: string): boolean {
    const zone = guards.zoneFor(agent, id);
    if (!zone) return true;
    if (anchor.kind !== "node" || anchor.orphaned) return false;
    const root = locate(doc, zone.zoneId)?.node;
    return !!root && isDescendant(root, anchor.nodeId);
  }
  async function mutate(params: Params, action: "reply" | "resolve") {
    guards.refuseReadOnly(params);
    const id = docId(params), agent = signatureOf(params);
    await guards.assertGroupDoc(agent, id);
    const expected = RevisionSchema.parse(params.expectedRevision);
    const expectedVersion = z.string().uuid().parse(params.expectedVersion);
    const body = action === "reply" ? CommentBodySchema.parse(params.body) : null;
    const resolved = action === "resolve" ? z.boolean().parse(params.resolved) : null;
    return exclusive(id, async () => {
      const source = await store.get(id);
      const original = source.comments?.find(comment => comment.id === params.id);
      if (!original) throw new Error("El comentario ya no existe.");
      if (!allowed(source, original.anchor, agent, id)) throw new Error("El comentario está fuera de la zona del agente.");
      if (original.revision !== expected || original.version !== expectedVersion) throw new Error("El comentario cambió. Conserva el borrador y revisa las respuestas nuevas.");
      if (action === "reply" && original.messages.length >= MAX_COMMENT_MESSAGES) throw new Error("Este comentario alcanzó el límite de respuestas.");
      if (action === "resolve" && original.resolved === resolved) return { comment: cloneDocumentData(original), unchanged: true };
      const at = new Date().toISOString();
      const comment = CommentThreadSchema.parse({ ...original, version: randomUUID(), revision: original.revision + 1, updatedAt: at,
        ...(action === "reply" ? { messages: [...original.messages, { id: randomUUID(), author: agent, body, at }] } : { resolved }),
      });
      const doc = { ...source, comments: source.comments!.map(value => value.id === comment.id ? comment : value) };
      CommentsSchema.parse(doc.comments);
      await store.commit(id, doc, { agent, summary: action === "reply" ? "Responder comentario" : resolved ? "Resolver comentario" : "Reabrir comentario", nodeIds: comment.anchor.kind === "node" && !commentIsOrphaned(doc, comment) ? [comment.anchor.nodeId] : [] });
      return { comment: cloneDocumentData(comment) };
    });
  }
  return {
    async listComments(params: Params) {
      const id = docId(params), agent = signatureOf(params);
      await guards.assertGroupDoc(agent, id);
      if (params.resolved !== undefined) z.boolean().parse(params.resolved);
      if (params.page !== undefined) z.string().min(1).max(100).parse(params.page);
      return exclusive(id, async () => {
        const doc = await store.get(id);
        const comments = (doc.comments ?? []).filter(comment => allowed(doc, comment.anchor, agent, id)
          && (params.resolved === undefined || comment.resolved === params.resolved)
          && (params.page === undefined || commentPage(doc, comment) === params.page));
        return { comments: comments.map(comment => ({ ...cloneDocumentData(comment), orphaned: commentIsOrphaned(doc, comment), page: commentPage(doc, comment) })), total: comments.length };
      });
    },
    async createComment(params: Params) {
      guards.refuseReadOnly(params);
      const id = docId(params), agent = signatureOf(params);
      await guards.assertGroupDoc(agent, id);
      const input = CommentAnchorInputSchema.parse(params.anchor), body = CommentBodySchema.parse(params.body);
      return exclusive(id, async () => {
        const source = await store.get(id);
        if ((source.comments?.length ?? 0) >= MAX_COMMENTS) throw new Error("El documento alcanzó el límite de comentarios.");
        let anchor: CommentAnchor;
        if (input.kind === "node") {
          const found = locate(source, input.nodeId);
          if (!found) throw new Error("La capa del comentario ya no existe.");
          anchor = { ...input, pageId: found.page.id, label: (found.node.name || found.node.text || found.node.id).slice(0, 200) };
        } else {
          const page = source.pages.find(page => page.id === input.pageId);
          if (!page) throw new Error("La página del comentario ya no existe.");
          anchor = { ...input, label: page.name.slice(0, 200) };
        }
        if (!allowed(source, anchor, agent, id)) throw new Error("El comentario está fuera de la zona del agente.");
        const at = new Date().toISOString();
        const comment: CommentThread = CommentThreadSchema.parse({ id: randomUUID(), version: randomUUID(), anchor, resolved: false, revision: 1,
          messages: [{ id: randomUUID(), author: agent, body, at }], createdAt: at, updatedAt: at });
        const comments = [...(source.comments ?? []), comment];
        CommentsSchema.parse(comments);
        await store.commit(id, { ...source, comments }, { agent, summary: "Añadir comentario", nodeIds: anchor.kind === "node" ? [anchor.nodeId] : [] });
        return { comment: cloneDocumentData(comment) };
      });
    },
    replyComment: (params: Params) => mutate(params, "reply"),
    setCommentResolved: (params: Params) => mutate(params, "resolve"),
  };
}
