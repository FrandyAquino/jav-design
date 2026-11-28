export interface AgentReplyFocus { docId: string; threadId: string | null; intent?: number }
/** El recibo confirma datos; solo conserva el destino visual si la persona no cambió de contexto. */
export function mayFocusAgentReply(owner: AgentReplyFocus | null, current: AgentReplyFocus): boolean {
  return !!owner && owner.docId === current.docId && owner.threadId === current.threadId && (owner.intent === undefined || owner.intent === current.intent);
}
