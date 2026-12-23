import type { AgentProvider, ProviderInfo } from "../../../core/agents/chat.ts";
import { criticProviderFor, otherFamily, type AgentSettings, type CriticProviderPref } from "../../../core/agents/settings.ts";

const names = { codex: "Codex", claude: "Claude", api: "API" };

/** Ruta del próximo mensaje. La revisión solo se ejecutará si el turno deja cambios que revisar. */
export function reviewRoute(
  provider: AgentProvider,
  settings: AgentSettings,
  providers: readonly ProviderInfo[],
  review: number,
  { grouped = false, critic = false } = {},
) {
  const info = providers.find(p => p.id === provider);
  let destination = names[provider];
  if (provider === "api") {
    // La etiqueta es libre. El servidor ya publica modelo y destino sin credenciales en hint.
    const profile = info?.models.find(m => settings.model ? m.id === settings.model : !m.needsKey);
    if (!profile || profile.needsKey || !info?.available) {
      return { summary: profile?.needsKey ? "Perfil API sin clave" : "Perfil API no disponible", available: false, settings };
    }
    if (settings.apiTarget && settings.apiTarget !== profile.apiTarget) {
      return { summary: "El destino o modelo de la API cambió", available: false, settings };
    }
    destination = `API · ${profile.hint}`;
    // Fija el primer perfil utilizable en este envío sin modificar la preferencia guardada.
    settings = { ...settings, model: profile.id, ...(profile.apiTarget && { apiTarget: profile.apiTarget }) };
  } else if (!info?.available) {
    return { summary: `${destination} no disponible`, available: false, settings };
  }

  let summary: string;
  if (critic) summary = `Solo revisión · ${destination}`;
  else if (settings.permissions.level === "read") summary = `Solo lectura · ${destination} · Sin revisión automática`;
  else if (review < 1) summary = `Diseña ${destination} · Sin revisión automática`;
  else if (provider === "api") summary = `Diseño y revisión · ${destination}`;
  else {
    const reviewer = grouped ? provider : criticProviderFor(provider, settings, id => providers.some(p => p.id === id && p.available));
    summary = `Diseña ${destination} · Revisa ${names[reviewer]}`;
  }
  return { summary, available: true, settings };
}

export function reviewChoices(provider: AgentProvider): { value: CriticProviderPref; label: string; hint: string }[] {
  const other = otherFamily(provider);
  if (!other) return [];
  return [
    { value: "same", label: `Revisar solo con ${names[provider]}`, hint: "Usar siempre el proveedor del diseño" },
    { value: "other", label: `Preferir ${names[other]}`, hint: `Si no está disponible, revisa ${names[provider]}` },
  ];
}

/** El hilo abierto puede tener un proveedor distinto del preferido para conversaciones nuevas. */
export function withReviewer(settings: Record<AgentProvider, AgentSettings>, provider: AgentProvider, criticProvider: CriticProviderPref) {
  return { ...settings, [provider]: { ...settings[provider], criticProvider } };
}
