/**
 * Canal de la app de escritorio: «Jav Design» (producción) y «Jav Design Nightly» conviven en el mismo equipo.
 *
 * El canal se elige al compilar (`build-desktop.ts --channel`), queda fijado en `main.cjs` (`define`) y en
 * `build-identity.json`, y nunca se lee del entorno en tiempo de ejecución. Todo lo que distingue a una instalación de
 * otra sale de `channelIdentity`: nombre, appId, puerto, carpetas, perfil privado y nombre del servidor MCP. Producción
 * conserva exactamente los valores de siempre.
 */
import { posix, win32 } from "node:path";

export const DESKTOP_CHANNELS = ["production", "nightly"] as const;
export type DesktopChannel = (typeof DESKTOP_CHANNELS)[number];

export interface ChannelIdentity {
  channel: DesktopChannel;
  /** Nombre visible, del ejecutable de macOS/Windows, de `userData` y del menú. */
  productName: string;
  /** `appId` de electron-builder y AppUserModelID de Windows. */
  appId: string;
  /** Ejecutable de Linux (sin espacios). */
  executableName: string;
  /** Puerto preferido del servidor; si está ocupado se usa uno libre. */
  defaultPort: number;
  /** Carpeta dentro de Documentos del sistema. */
  documentsFolder: string;
  /** Carpeta privada relativa a la carpeta personal; `null` = la predeterminada del servidor (`~/.jav-design/private`). */
  privateDir: readonly string[] | null;
  /**
   * Carpeta de datos escribibles propia del canal (exportaciones de agentes y carpeta de trabajo), relativa a la
   * personal; `null` = las de siempre bajo `~/.jav-design`.
   */
  dataDir: readonly string[] | null;
  /** Nombre de la entrada en la configuración MCP de Claude Code, Codex y T3. */
  mcpServerName: string;
  /** Carpeta intermedia del build (relativa al repositorio). */
  buildDir: string;
  /** Carpeta de salida de electron-builder (relativa al repositorio). */
  releaseDir: string;
  /** Icono de Icon Composer (macOS 26) y PNG del resto de plataformas, relativos a `desktop/`. */
  macIcon: string;
  pngIcon: string;
}

const IDENTITIES: Record<DesktopChannel, ChannelIdentity> = {
  production: {
    channel: "production",
    productName: "Jav Design",
    appId: "studio.jav.design",
    executableName: "jav-design",
    defaultPort: 4573,
    documentsFolder: "Jav Design",
    privateDir: null,
    dataDir: null,
    mcpServerName: "jav-design",
    buildDir: "build/desktop",
    releaseDir: "release",
    macIcon: "AppIcon.icon",
    pngIcon: "icon.png",
  },
  nightly: {
    channel: "nightly",
    productName: "Jav Design Nightly",
    appId: "studio.jav.design.nightly",
    executableName: "jav-design-nightly",
    defaultPort: 4583,
    documentsFolder: "Jav Design Nightly",
    privateDir: [".jav-design-nightly", "private"],
    dataDir: [".jav-design-nightly"],
    mcpServerName: "jav-design-nightly",
    buildDir: "build/desktop-nightly",
    releaseDir: "release-nightly",
    macIcon: "nightly/AppIcon.icon",
    pngIcon: "nightly/icon.png",
  },
};

export const isDesktopChannel = (value: unknown): value is DesktopChannel =>
  typeof value === "string" && (DESKTOP_CHANNELS as readonly string[]).includes(value);

export function channelIdentity(channel: DesktopChannel): ChannelIdentity {
  return IDENTITIES[channel];
}

/** Puertos preferidos de todos los canales: ninguno abre el servidor de otro ni lo usa en una importación web. */
export const CHANNEL_PORTS: readonly number[] = DESKTOP_CHANNELS.map((c) => IDENTITIES[c].defaultPort);

/** `--channel <nombre>` de los scripts; sin la opción, producción. */
export function channelFromArgs(args: readonly string[]): DesktopChannel {
  const i = args.indexOf("--channel");
  if (i < 0) return "production";
  const value = args[i + 1];
  if (!isDesktopChannel(value)) throw new Error(`--channel debe ser ${DESKTOP_CHANNELS.join(" o ")}`);
  if (args.indexOf("--channel", i + 1) >= 0) throw new Error("Opción repetida: --channel");
  return value;
}

/** Quita `--channel <valor>` de una lista de argumentos para los scripts con opciones estrictas. */
export function withoutChannel(args: readonly string[]): string[] {
  const i = args.indexOf("--channel");
  return i < 0 ? [...args] : [...args.slice(0, i), ...args.slice(i + 2)];
}

/**
 * Carpetas efectivas de una instalación. Las variables `JAV_DOCS_DIR`/`JAV_PRIVATE_DIR` (pruebas aisladas) siguen
 * mandando, como siempre; sin ellas cada canal tiene las suyas.
 */
export function channelPaths(identity: ChannelIdentity, opts: {
  platform: NodeJS.Platform; home: string; documents: string; appData: string;
  env: { JAV_DOCS_DIR?: string; JAV_PRIVATE_DIR?: string; JAV_EXPORT_ROOT?: string; JAV_AGENT_WORKDIR?: string };
}) {
  const p = opts.platform === "win32" ? win32 : posix;
  const data = identity.dataDir ? p.join(opts.home, ...identity.dataDir) : undefined;
  return {
    /** `undefined` = las del servidor (`~/.jav-design/exports` y `~/.jav-design/agent`), producción sin cambios. */
    exports: opts.env.JAV_EXPORT_ROOT?.trim() || (data ? p.join(data, "exports") : undefined),
    agentWorkdir: opts.env.JAV_AGENT_WORKDIR?.trim() || (data ? p.join(data, "agent") : undefined),
    userData: p.join(opts.appData, identity.productName),
    documents: opts.env.JAV_DOCS_DIR || p.join(opts.documents, identity.documentsFolder),
    /** `undefined` = el servidor usa su predeterminada (producción, sin cambios). */
    privateDir: opts.env.JAV_PRIVATE_DIR?.trim() || (identity.privateDir ? p.join(opts.home, ...identity.privateDir) : undefined),
  };
}

/** Texto de «Acerca de»: canal, commit corto y fecha del build (solo fuera de producción). */
export function aboutVersion(identity: ChannelIdentity, version: string, build: { commit?: string; builtAt?: string }): string {
  if (identity.channel === "production") return version;
  const commit = build.commit && /^[a-f0-9]{7,40}$/.test(build.commit) ? build.commit.slice(0, 7) : "desconocido";
  const date = build.builtAt && !Number.isNaN(Date.parse(build.builtAt)) ? build.builtAt.slice(0, 10) : "desconocida";
  return `${version} · Nightly · ${commit} · ${date}`;
}

/** Título de ventana de un canal no productivo: sustituye «Jav Design» por su nombre o lo añade al final. */
export function nightlyTitle(title: string, productName: string): string {
  const clean = title.trim();
  if (!clean) return productName;
  if (clean.includes(productName)) return clean;
  return /\bJav Design\b/.test(clean) ? clean.replace(/\bJav Design\b/, productName) : `${clean} · ${productName}`;
}

/**
 * Carpetas que «Abrir carpeta…» nunca puede servir, de **los dos** canales: perfil privado (claves, perfil de
 * captura, índice, MCP), documentos, `userData` (perfil de Chromium con las cookies de la vista) y datos de agentes.
 * Se calculan las rutas predeterminadas de ambos más las efectivas de esta app (que pueden venir de variables de
 * prueba).
 */
export function protectedFolders(opts: {
  platform: NodeJS.Platform; home: string; documents: string; appData: string;
  current: { userData: string; documents: string; privateDir: string; exports?: string; agentWorkdir?: string };
}): string[] {
  const p = opts.platform === "win32" ? win32 : posix;
  const out = new Set<string>(Object.values(opts.current).filter((v): v is string => !!v));
  for (const channel of DESKTOP_CHANNELS) {
    const paths = channelPaths(IDENTITIES[channel], { ...opts, env: {} });
    out.add(paths.userData);
    out.add(paths.documents);
    out.add(paths.privateDir ?? p.join(opts.home, ".jav-design", "private"));
    for (const extra of [paths.exports, paths.agentWorkdir]) if (extra) out.add(extra);
  }
  return [...out];
}
