import type { ChatThread, ProviderInfo, QueuedMessage } from "../../../core/agents/chat.ts";
import { parseSettings } from "../../../core/agents/settings.ts";
import { reviewRoute } from "./reviewRoute.ts";

type SavedThread = Pick<ChatThread, "provider" | "group" | "judge">;

/** Aprobar no vuelve a enviar el borrador. El servidor conserva los ajustes del turno de planificación. */
export function planReviewRoute(
  thread: SavedThread & Pick<ChatThread, "settings" | "model" | "pendingPlan">,
  providers: readonly ProviderInfo[],
) {
  const plan = thread.pendingPlan;
  if (!plan?.ready) return null;
  if (thread.provider === "api" && !thread.settings?.apiTarget)
    return { summary: "No se puede verificar el destino. Descarta el plan y solicita uno nuevo.", available: false };
  let settings = thread.settings;
  if (!settings) {
    try {
      settings = parseSettings(thread.provider, undefined, thread.model);
    } catch {
      return { summary: "El modelo guardado ya no está disponible", available: false };
    }
  }
  return reviewRoute(thread.provider, settings, providers, plan.rounds, {
    grouped: !!thread.group, critic: !!thread.judge || plan.role === "critic",
  });
}

/** Cada elemento, incluso después de reiniciar, tiene su propia preferencia de revisión. */
export function queuedReviewRoute(thread: SavedThread, message: QueuedMessage, providers: readonly ProviderInfo[]) {
  if (thread.provider === "api" && !message.settings.apiTarget)
    return { summary: "Destino sin verificar. Quita el mensaje para recuperarlo y revisa el perfil antes de enviarlo.", available: false };
  return reviewRoute(thread.provider, message.settings, providers, message.review, {
    grouped: !!thread.group, critic: !!thread.judge || message.role === "critic",
  });
}
