/** Agregados anónimos de una vista consentida; no representan visitantes únicos. */
export interface ShareAnalyticsView {
  views: number;
  frames: { name: string; milliseconds: number }[];
}
export interface ShareAnalyticsFrame { name: string; html: string }
export const ANALYTICS_LIMITS = { frames: 100, bytes: 40 * 1024 * 1024, sessions: 512, sessionMs: 30 * 60_000, pulseMs: 5000 } as const;
export function parseShareAnalytics(raw: unknown): ShareAnalyticsView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  if (!count(r.views) || !Array.isArray(r.frames) || r.frames.length > ANALYTICS_LIMITS.frames) return null;
  const frames: ShareAnalyticsView["frames"] = [];
  for (const frame of r.frames) {
    if (!frame || typeof frame !== "object" || typeof frame.name !== "string" || frame.name.length > 200 || !count(frame.milliseconds)) return null;
    frames.push({ name: frame.name, milliseconds: frame.milliseconds });
  }
  return { views: r.views, frames };
}
