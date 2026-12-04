/**
 * Sandbox de las comprobaciones. Las pruebas y el build ejecutan código que escribió un agente; en macOS
 * corren bajo `sandbox-exec` con un perfil de lista blanca: de ~ solo se lee el repositorio y las herramientas
 * del PATH (nunca credenciales), se escribe solo en el repositorio (sin `.git` ni `.factory`) y en temporales,
 * y no hay red salvo localhost. En otros sistemas, o para `ui-shots` (Chrome no arranca dentro), no hay
 * sandbox y el recibo lo dice: nunca se finge un aislamiento.
 */
import { JAV_FIXED_PORTS } from "../../src/core/web/urlPolicy.ts";
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export type SandboxMode = "macos-seatbelt" | "none";

/**
 * Credenciales de ~: vetadas aunque caigan dentro de algo permitido (p. ej. ~/.cargo o ~/.claude, que
 * aparecen por el PATH). Las reglas posteriores mandan en SBPL, así que van después de los permisos.
 */
const SECRET_DIRS = [".ssh", ".aws", ".gnupg", ".config", ".kube", ".docker", ".claude", ".codex", ".azure", ".gem", "Library/Keychains", "Library/Cookies", "Library/Application Support"];
const SECRET_FILES = [".netrc", ".npmrc", ".pypirc", ".git-credentials", ".zsh_history", ".bash_history", ".cargo/credentials", ".cargo/credentials.toml"];
/** Puertos locales de Jav Design (servidor, Vite, pruebas del chat): el código probado no habla con la app viva. */
const JAV_PORTS = JAV_FIXED_PORTS;

/** Los fijos más los que la persona haya configurado (JAV_PORT, JAV_DEV_PORT). */
export function javPorts(env: NodeJS.ProcessEnv = process.env): number[] {
  const extra = [env.JAV_PORT, env.JAV_DEV_PORT].map(Number).filter((p) => Number.isInteger(p) && p > 0 && p < 65536);
  return [...new Set([...JAV_PORTS, ...extra])];
}
/** Salidas que no son red (abrir URLs, AppleEvents) y clientes de red, por si acaso. */
// La red ya se veta en el perfil (vale para cualquier binario); esta lista cierra canales que no son red.
const BLOCKED_EXEC = ["/usr/bin/open", "/usr/bin/osascript", "/usr/bin/security", "/usr/bin/curl", "/usr/bin/nc", "/usr/bin/ssh", "/usr/bin/scp"];
/** Servicios del sistema que serían una salida o un acceso a secretos: LaunchServices, AppleEvents, llavero y DNS. */
const BLOCKED_MACH = [
  "com.apple.coreservices.launchservicesd",
  "com.apple.coreservices.appleevents",
  "com.apple.SecurityServer",
  "com.apple.securityd",
  "com.apple.security.agent",
  "com.apple.dnssd.service",
  "com.apple.mDNSResponder",
];

/** Ruta para el perfil SBPL: absoluta y sin caracteres que rompan la cadena. */
function quote(path: string): string {
  if (!path.startsWith("/") || /["\\\n\r]/.test(path)) throw new Error(`Ruta no admitida en el perfil del sandbox: ${path}`);
  return `"${path}"`;
}

/** La ruta tal cual y su ruta real (en macOS /tmp y /var son enlaces; las herramientas de mise también). */
function both(path: string): string[] {
  let real = path;
  try {
    // Dentro de un sandbox (o sin permiso) realpath puede dar EPERM: entonces vale la ruta tal cual.
    if (existsSync(path)) real = realpathSync(path);
  } catch {}
  return [...new Set([path, real])];
}

/**
 * Instalaciones de herramientas bajo ~ que están en el PATH (node, npm…): el prefijo de cada carpeta bin, salvo
 * que ese prefijo sea ~ o algo genérico justo debajo (~/bin → ~, ~/.local/bin → ~/.local): entonces solo la
 * carpeta bin, para no abrir media carpeta personal.
 */
export function toolPrefixes(home: string, path = process.env.PATH ?? ""): string[] {
  return [
    ...new Set(
      path
        .split(delimiter)
        .filter((d) => d.startsWith(`${home}/`))
        .flatMap((d) => {
          const prefix = dirname(d);
          const depth = prefix.slice(home.length).split("/").filter(Boolean).length;
          return both(depth >= 2 ? prefix : d);
        }),
    ),
  ];
}

/** Carpetas intermedias entre `home` y cada ruta permitida (sin incluir `home` ni la ruta); con "" hasta la raíz. */
export function ancestors(paths: string[], home: string): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    if (!p.startsWith(`${home}/`)) continue;
    for (let d = dirname(p); d.startsWith(`${home}/`) && d !== "/"; d = dirname(d)) out.add(d);
  }
  return [...out];
}

/** `node_modules` y `package.json` de cada carpeta por encima de las raíces (hasta /, sin incluirla). */
export function probeLiterals(roots: string[]): string[] {
  return [...new Set(ancestors(roots, "").flatMap((d) => [join(d, "node_modules"), join(d, "package.json")]))];
}

export type ProfileOptions = { home?: string; tmp?: string; path?: string; ports?: number[] };

/**
 * Perfil SBPL de lista blanca. `tmp` es la carpeta temporal propia de esta comprobación (va en TMPDIR): ni
 * los temporales de la sesión ni /tmp, donde hay diffs e informes de otras ejecuciones.
 */
export function seatbeltProfile(root: string, opts: ProfileOptions = {}): string {
  const home = opts.home ?? homedir();
  const tmps = both(opts.tmp ?? tmpdir());
  const roots = both(root);
  const sub = (paths: string[]) => paths.map((p) => `(subpath ${quote(p)})`).join(" ");
  const inRoot = (dirs: string[]) => roots.flatMap((r) => dirs.map((d) => join(r, d)));
  const tools = toolPrefixes(home, opts.path);
  return [
    "(version 1)",
    "(allow default)",
    // Lectura: nada de otros usuarios ni volúmenes; de ~, solo el repositorio, el temporal y las herramientas.
    `(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/root") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath ${quote(home)}))`,
    `(allow file-read* (literal "/Users") (literal ${quote(home)}) ${sub(roots)} ${sub(tmps)} ${sub(tools)})`,
    // realpath hace lstat de cada carpeta intermedia (~/.local, ~/.local/share…): solo sus metadatos.
    literalRule("allow file-read-metadata", [...ancestors([...roots, ...tools], home), ...ancestors(tmps, "")]),
    // Los resolvedores (esbuild, Node) sondean node_modules y package.json de cada ancestro del repositorio y
    // con EPERM fallan en vez de seguir (ENOENT sí lo toleran): solo esas rutas literales; del node_modules ajeno se
    // ve el listado, nunca lo que hay dentro.
    literalRule("allow file-read*", probeLiterals(roots)),
    `(deny file-read* ${sub(SECRET_DIRS.map((d) => join(home, d)))} ${SECRET_FILES.map((f) => `(literal ${quote(join(home, f))})`).join(" ")} ${sub(inRoot([".factory"]))} ${inRoot([".git/config"]).map((p) => `(literal ${quote(p)})`).join(" ")} ${roots.map((r) => `(regex #"^${r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(.*/)?\\.env(\\..*)?$")`).join(" ")})`,
    // Escritura: repositorio y temporal propio, pero ni .git (hooks que correrían fuera), ni .factory (el
    // registro), ni node_modules (código que luego corre sin sandbox en ui-shots o en tu día a día).
    "(deny file-write*)",
    `(allow file-write* ${sub(roots)} ${sub(tmps)} (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty"))`,
    `(deny file-write* ${sub(inRoot([".git", ".factory", "node_modules"]))})`,
    // Salvo la configuración empaquetada de Vite: se regenera con marca de tiempo en cada ejecución.
    `(allow file-write* ${sub(inRoot(["node_modules/.vite-temp"]))})`,
    // Red: solo localhost (sin los puertos de la app de Jav) y sockets en el temporal propio.
    "(deny network-outbound)",
    `(allow network-outbound (remote ip "localhost:*") ${sub(tmps)})`,
    `(deny network-outbound ${(opts.ports ?? javPorts()).map((p) => `(remote ip "localhost:${p}")`).join(" ")})`,
    `(deny process-exec ${BLOCKED_EXEC.map((b) => `(literal ${quote(b)})`).join(" ")})`,
    `(deny mach-lookup ${BLOCKED_MACH.map((n) => `(global-name "${n}")`).join(" ")})`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Regla con filtros literales, o nada. En SBPL una regla sin filtros vale para TODO: `(allow file-read* )` con
 * una lista vacía (repo en `/repo`, sin ancestros) devolvería la lectura que se vetó antes.
 */
function literalRule(head: string, paths: string[]): string {
  return paths.length === 0 ? "" : `(${head} ${paths.map((p) => `(literal ${quote(p)})`).join(" ")})`;
}

/** ¿Funciona sandbox-exec aquí? Dentro de otro sandbox no (no se anidan): entonces no se finge. */
let usable: boolean | undefined;
export function sandboxUsable(): boolean {
  if (usable === undefined) usable = existsSync(SANDBOX_EXEC) && spawnSync(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;
  return usable;
}

/** Lo que el sandbox deja sin probar, para el recibo: nunca se finge una cobertura que no hubo. */
export const SANDBOX_CHROME_NOTE =
  "pruebas con Chrome real saltadas (JAV_FACTORY_SANDBOX=1: Chrome no arranca dentro de sandbox-exec); se ejecutan en el paso «Pruebas con Chrome real» de performance.yml, que falla si alguna se salta";

export type Sandboxed = { bin: string; args: string[]; mode: SandboxMode; reason?: string; note?: string; env?: Record<string, string> };

/**
 * Cómo lanzar una comprobación: dentro del sandbox si se puede y se quiere; si no, sin él y con el motivo.
 * `tmp` es una carpeta temporal propia (TMPDIR y caché de npm): la caché real de npm no se puede envenenar.
 */
export function sandboxed(
  bin: string,
  args: string[],
  opts: { root: string; want: boolean; reason?: string; tmp: string; ports?: number[]; platform?: NodeJS.Platform; available?: boolean },
): Sandboxed {
  const platform = opts.platform ?? process.platform;
  if (!opts.want) return { bin, args, mode: "none", reason: opts.reason ?? "sin sandbox" };
  if (platform !== "darwin" || !(opts.available ?? sandboxUsable())) return { bin, args, mode: "none", reason: `sin sandbox disponible en ${platform}` };
  return {
    bin: SANDBOX_EXEC,
    args: ["-p", seatbeltProfile(opts.root, { tmp: opts.tmp, ...(opts.ports ? { ports: opts.ports } : {}) }), bin, ...args],
    mode: "macos-seatbelt",
    // HOME, temporal y caché de npm propios (lo que se prueba crea ~/.jav-design en su HOME, no en el tuyo);
    // git sin tu configuración global (está vetada). JAV_FACTORY_SANDBOX=1 declara a las pruebas que Chrome no
    // puede arrancar aquí (aborta con LaunchServices vetado): las de Chrome real se saltan con ese motivo.
    env: { HOME: opts.tmp, TMPDIR: opts.tmp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", npm_config_cache: join(opts.tmp, "npm-cache"), JAV_FACTORY_SANDBOX: "1" },
    note: SANDBOX_CHROME_NOTE,
  };
}
