import type { ChatThread } from "../../../core/agents/chat.ts";

const LABELS = { verified: "Evidencia actual", unverified: "Comprobación pendiente", stale: "Comprobación desactualizada", "not-required": "Sin cambios que comprobar" } as const;

/** La evidencia del servidor no sustituye el juicio visual ni la revisión del usuario. */
export function DeliveryStatus({ thread }: { thread: ChatThread }) {
  const verification = thread.deliveryVerification;
  if (!verification || thread.status === "running" || thread.team || verification.status === "not-required") return null;
  const roots = verification.roots.filter(root => !root.removed);
  return <details className="border-t border-line px-3 py-2 text-xs" data-jav-delivery-status="">
    <summary className="cursor-pointer text-muted-hi focus-visible:outline-offset-2">{LABELS[verification.status]}</summary>
    <div className="mt-2 space-y-1 text-muted">
      <p>{verification.reason}</p>
      {roots.length > 0 && <p>Capturas: {roots.filter(root => root.captured).length} de {roots.length} · Auditorías: {roots.filter(root => root.audited).length} de {roots.length}</p>}
      {verification.status === "verified" && <p>La evidencia corresponde al diseño actual; la valoración visual sigue requiriendo revisión.</p>}
    </div>
  </details>;
}
