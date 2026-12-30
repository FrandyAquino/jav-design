/**
 * Puerto vivo de cada canal de escritorio (producción y Nightly), para que ninguna app capture ni importe el editor
 * de la otra aunque haya caído a un puerto libre al azar.
 *
 * Cada app escribe `<canal>.json` (0600, carpeta 0700, escritura atómica) con su puerto e id de instancia. La otra lo
 * lee sin seguir enlaces, solo si es un archivo propio y privado, y solo bloquea ese puerto después de comprobar por
 * `/api/health` que allí responde Jav Design del canal y la instancia declarados. Un descriptor viejo o manipulado no
 * se usa. Los puertos preferidos (4573/4583, `JAV_APP_PORTS`) se bloquean siempre aparte, también frente a builds
 * antiguos de producción que no escriben descriptor.
 */
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/** Debe coincidir con `DESKTOP_CHANNELS` de `desktop/channel.ts` (lo comprueba tests/server/web/channelPorts.test.ts). */
export const CHANNEL_NAMES = ["production", "nightly"] as const;
export type ChannelName = (typeof CHANNEL_NAMES)[number];

export interface ChannelPort { channel: ChannelName; port: number; instance: string }

const MAX_BYTES = 1024;

/** `JAV_CHANNELS_DIR` (pruebas aisladas) o `~/.jav-design/channels`. */
export function channelsDirOf(env: NodeJS.ProcessEnv, home = homedir()): string {
  const dir = env.JAV_CHANNELS_DIR?.trim();
  return dir && isAbsolute(dir) ? dir : join(home, ".jav-design", "channels");
}

const isOwnPrivate = (mode: number, uid: number) =>
  process.platform === "win32" || ((mode & 0o077) === 0 && uid === process.getuid?.());

function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s = lstatSync(dir);
  if (s.isSymbolicLink() || !s.isDirectory() || !isOwnPrivate(s.mode, s.uid)) throw new Error("La carpeta de canales no es privada.");
}

export function writeChannelPort(dir: string, value: ChannelPort): void {
  ensureDir(dir);
  const file = join(dir, `${value.channel}.json`);
  const tmp = `${file}.${randomUUID()}`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeSync(fd, JSON.stringify(value)); } finally { closeSync(fd); }
  try { renameSync(tmp, file); } catch (error) { rmSync(tmp, { force: true }); throw error; }
}

/** Retira el descriptor solo si sigue siendo el de esta instancia. */
export function removeChannelPort(dir: string, channel: ChannelName, instance: string): void {
  const current = readChannelPort(dir, channel);
  if (current?.instance === instance) rmSync(join(dir, `${channel}.json`), { force: true });
}

export function readChannelPort(dir: string, channel: ChannelName): ChannelPort | null {
  try {
    const d = lstatSync(dir);
    if (d.isSymbolicLink() || !d.isDirectory() || !isOwnPrivate(d.mode, d.uid)) return null;
    const file = join(dir, `${channel}.json`);
    const s = lstatSync(file);
    if (s.isSymbolicLink() || !s.isFile() || s.size > MAX_BYTES || !isOwnPrivate(s.mode, s.uid)) return null;
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<ChannelPort>;
    if (raw.channel !== channel || !Number.isInteger(raw.port) || raw.port! < 1024 || raw.port! > 65535 ||
        typeof raw.instance !== "string" || !/^[\w-]{1,128}$/.test(raw.instance)) return null;
    return { channel, port: raw.port!, instance: raw.instance };
  } catch {
    return null;
  }
}

export type HealthProbe = (port: number) => Promise<{ app?: unknown; channel?: unknown; instance?: unknown } | null>;

export const fetchHealth: HealthProbe = async (port) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800), redirect: "error" });
    return res.ok ? (await res.json()) as Record<string, unknown> : null;
  } catch { return null; }
};

/** Fallos seguidos de salud antes de dejar de bloquear un puerto ya verificado con el mismo descriptor. */
export const PEER_MAX_FAILURES = 3;

/**
 * Puertos verificados de los otros canales. `ports()` es síncrono (lo leen las decisiones de red); `ready()` se
 * resuelve tras el primer descubrimiento (quien abre red hacia loopback lo espera antes). Un puerto verificado sigue
 * bloqueado mientras su descriptor no desaparezca ni cambie y no fallen `PEER_MAX_FAILURES` comprobaciones seguidas:
 * un fallo puntual de `/api/health` no lo libera.
 */
export function createPeerPorts(opts: { dir: string; self: ChannelName | null; probe?: HealthProbe; intervalMs?: number }) {
  const probe = opts.probe ?? fetchHealth;
  const known = new Map<ChannelName, { port: number; instance: string; verified: boolean; failures: number }>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let first: Promise<void> | undefined;
  async function refresh() {
    for (const channel of CHANNEL_NAMES) {
      if (channel === opts.self) continue;
      const d = readChannelPort(opts.dir, channel);
      if (!d) { known.delete(channel); continue; }
      let entry = known.get(channel);
      if (!entry || entry.port !== d.port || entry.instance !== d.instance) {
        entry = { port: d.port, instance: d.instance, verified: false, failures: 0 };
        known.set(channel, entry);
      }
      const h = await probe(d.port);
      if (h?.app === "Jav Design" && h.channel === channel && h.instance === d.instance) {
        entry.verified = true;
        entry.failures = 0;
      } else if (++entry.failures >= PEER_MAX_FAILURES) {
        entry.verified = false;
      }
    }
  }
  const ready = () => (first ??= refresh().catch(() => {}));
  return {
    ports: (): readonly number[] => [...known.values()].filter((e) => e.verified).map((e) => e.port),
    refresh,
    ready,
    start() {
      void ready();
      timer ??= setInterval(() => void refresh().catch(() => {}), opts.intervalMs ?? 2000);
      timer.unref?.();
    },
    stop() { if (timer) clearInterval(timer); timer = undefined; },
  };
}
