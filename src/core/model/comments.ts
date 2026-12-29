import { z } from "zod";
import { locate, walk } from "./tree.ts";
import { RESERVED_KEYS } from "./safe.ts";
import type { JavDocument } from "./types.ts";

export const MAX_COMMENTS = 500;
export const MAX_COMMENT_MESSAGES = 100;
export const MAX_COMMENT_BODY = 4000;
export const MAX_DOCUMENT_COMMENT_MESSAGES = 5000;
export const MAX_COMMENT_TEXT = 1_000_000;
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).refine(v => !RESERVED_KEYS.has(v));
const timestamp = z.string().datetime();
export const CommentBodySchema = z.string().trim().min(1).max(MAX_COMMENT_BODY);
export const CommentAnchorInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("node"), nodeId: id }).strict(),
  z.object({ kind: z.literal("point"), pageId: id, x: z.number().finite().min(-1e7).max(1e7), y: z.number().finite().min(-1e7).max(1e7) }).strict(),
]);
const common = { pageId: id, label: z.string().max(200), orphaned: z.literal(true).optional() };
export const CommentAnchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("node"), nodeId: id, ...common }).strict(),
  z.object({ kind: z.literal("point"), x: z.number().finite().min(-1e7).max(1e7), y: z.number().finite().min(-1e7).max(1e7), ...common }).strict(),
]);
export const CommentMessageSchema = z.object({ id, author: z.string().min(1).max(200), body: CommentBodySchema, at: timestamp }).strict();
export const CommentThreadSchema = z.object({
  id, version: z.string().uuid(), anchor: CommentAnchorSchema, resolved: z.boolean(), revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  messages: z.array(CommentMessageSchema).min(1).max(MAX_COMMENT_MESSAGES).refine(values => new Set(values.map(v => v.id)).size === values.length, "ids de mensaje repetidos"),
  createdAt: timestamp, updatedAt: timestamp,
}).strict();
export const CommentsSchema = z.array(CommentThreadSchema).max(MAX_COMMENTS)
  .refine(values => new Set(values.map(v => v.id)).size === values.length, "ids de comentario repetidos")
  .refine(values => values.reduce((total, thread) => total + thread.messages.length, 0) <= MAX_DOCUMENT_COMMENT_MESSAGES, "máximo 5000 mensajes de comentarios por documento")
  .refine(values => values.reduce((total, thread) => total + thread.anchor.label.length + thread.messages.reduce((size, message) => size + message.body.length + message.author.length, 0), 0) <= MAX_COMMENT_TEXT, "los comentarios alcanzaron el límite de texto del documento");
export type CommentAnchorInput = z.infer<typeof CommentAnchorInputSchema>;
export type CommentAnchor = z.infer<typeof CommentAnchorSchema>;
export type CommentMessage = z.infer<typeof CommentMessageSchema>;
export type CommentThread = z.infer<typeof CommentThreadSchema>;

/** Capas visitadas al reubicar anclas de nodo; las pruebas lo leen para comprobar que las de punto no recorren nada. */
export const commentLayerVisits = { count: 0 };

/** A deleted anchor never attaches to a later node reusing its old id. Undo restores the original snapshot. */
export function detachLostComments(doc: JavDocument): void {
  if (!doc.comments?.length) return;
  const pages = new Set(doc.pages.map(page => page.id));
  // Solo las anclas de nodo vivas necesitan saber en qué página está cada capa: las de punto se resuelven con las páginas.
  const wanted = new Set<string>();
  for (const comment of doc.comments) if (comment.anchor.kind === "node" && !comment.anchor.orphaned) wanted.add(comment.anchor.nodeId);
  const nodePages = new Map<string, string>();
  if (wanted.size > 0) {
    for (const page of doc.pages) walk(page.children, node => {
      commentLayerVisits.count++;
      if (wanted.has(node.id)) nodePages.set(node.id, page.id);
    });
  }
  for (const comment of doc.comments) {
    const anchor = comment.anchor;
    if (anchor.orphaned) continue;
    if (anchor.kind === "node") {
      const pageId = nodePages.get(anchor.nodeId);
      if (!pageId) anchor.orphaned = true;
      else anchor.pageId = pageId;
    } else if (!pages.has(anchor.pageId)) anchor.orphaned = true;
  }
}

export function commentIsOrphaned(doc: JavDocument, comment: CommentThread): boolean {
  return comment.anchor.orphaned === true || (comment.anchor.kind === "node"
    ? !locate(doc, comment.anchor.nodeId)
    : !doc.pages.some(page => page.id === comment.anchor.pageId));
}

export function commentPage(doc: JavDocument, comment: CommentThread): string {
  return comment.anchor.kind === "node" && !comment.anchor.orphaned
    ? locate(doc, comment.anchor.nodeId)?.page.id ?? comment.anchor.pageId
    : comment.anchor.pageId;
}
