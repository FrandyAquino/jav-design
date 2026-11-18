import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ANALYTICS_LIMITS, type ShareAnalyticsView } from "../../core/export/shareAnalytics.ts";

interface Session { share: string; started: number; last: number; seq: number }
/** In-memory capability sessions; persisted data consists only of aggregate counters. */
export class ShareAnalyticsSessions {
  private sessions = new Map<string, Session>();
  constructor(private now: () => number = () => performance.now()) {}
  start(share: string): string {
    const now = this.now();
    for (const [id, s] of this.sessions) if (now - s.started >= ANALYTICS_LIMITS.sessionMs) this.sessions.delete(id);
    if (this.sessions.size >= ANALYTICS_LIMITS.sessions) throw new Error("Hay demasiadas vistas activas; vuelve a intentarlo.");
    const id = randomBytes(32).toString("base64url");
    this.sessions.set(id, { share, started: now, last: now, seq: 0 });
    return id;
  }
  forget(share: string) {
    for (const [id, s] of this.sessions) if (s.share === share) this.sessions.delete(id);
  }
  pulse(share: string, raw: Record<string, unknown>, view: ShareAnalyticsView): ShareAnalyticsView | null {
    const s = typeof raw.session === "string" ? this.sessions.get(raw.session) : undefined;
    const now = this.now();
    if (!s || s.share !== share || now - s.started >= ANALYTICS_LIMITS.sessionMs) throw new Error("La sesión de estadísticas caducó.");
    if (!Number.isSafeInteger(raw.seq) || (raw.seq as number) < 1 || !Number.isInteger(raw.frame) || (raw.frame as number) < 0 || (raw.frame as number) >= view.frames.length || typeof raw.milliseconds !== "number" || !Number.isFinite(raw.milliseconds) || raw.milliseconds < 0 || raw.milliseconds > ANALYTICS_LIMITS.pulseMs) throw new Error("Evento de estadísticas inválido.");
    if ((raw.seq as number) <= s.seq) return null;
    const elapsed = Math.max(0, Math.min(raw.milliseconds, now - s.last, ANALYTICS_LIMITS.pulseMs));
    s.seq = raw.seq as number;
    s.last = now;
    if (elapsed < 1) return null;
    const frames = view.frames.map((f, i) => i === raw.frame ? { ...f, milliseconds: Math.min(Number.MAX_SAFE_INTEGER, f.milliseconds + Math.floor(elapsed)) } : f);
    return { views: view.views, frames };
  }
}
