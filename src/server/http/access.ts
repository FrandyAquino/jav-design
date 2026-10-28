// ── Quién puede hablar con el servidor ───────────────────────────────
// Host: contra DNS rebinding (una web que apunta su dominio a 127.0.0.1 tendría Host "evil.com").
// Origin: solo el propio editor (no cualquier app de localhost en otro puerto).
const LOCAL_NAMES = ["localhost", "127.0.0.1", "[::1]"];

export interface AccessPolicy {
  isAllowedHost(host: string | undefined): boolean;
  isAllowedOrigin(origin: string | undefined): boolean;
}

/**
 * `devPort`: puerto del editor en desarrollo (Vite hace de proxy y conserva Host/Origin del navegador).
 * Solo se pasa con `npm run dev` (JAV_DEV=1): con `npm start` otra app en :5173 no puede entrar.
 */
export function createAccessPolicy(port: number, devPort: number | null): AccessPolicy {
  const hosts = new Set(LOCAL_NAMES.flatMap((h) => [`${h}:${port}`, ...(devPort ? [`${h}:${devPort}`] : [])]));
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  return {
    isAllowedHost: (host) => !!host && hosts.has(host.toLowerCase()),
    isAllowedOrigin: (origin) => !!origin && origins.has(origin.toLowerCase()),
  };
}
