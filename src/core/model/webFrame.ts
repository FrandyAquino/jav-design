import { z } from "zod";
import { isWebDevice, WEB_DEVICE_IDS, WEB_DEVICES, type WebDevice } from "../web/devices.ts";
import { JAV_FIXED_PORTS, MAX_URL_CHARS, normalizeUrlInput, parseWebUrl, WebUrlError } from "../web/urlPolicy.ts";
import { isLoginHost, privateUrlPart } from "../web/urlPrivacy.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode, NodeType } from "./types.ts";

/**
 * Frame web: un frame raíz que representa una web en el lienzo (URL y dispositivo). En el documento solo hay datos
 * inertes: la dirección (origen + ruta, sin credenciales, consulta ni fragmento) y el dispositivo. Abrir un documento
 * nunca carga la dirección: solo la persona, con un gesto explícito en el editor, vuelve viva la web. La última
 * captura es el relleno de imagen del frame (`fill`), así las exportaciones y las miniaturas la enseñan sin red.
 *
 * Es dato hostil (un `.jav` importado, una librería): `WebFrameSchema` exige la forma canónica de `webFrameUrl` y
 * el RPC rechaza escribirla a cualquier firma que no sea la del editor (`webFrameAgentProblem`).
 */
export interface WebFrame {
  url: string;
  device: WebDevice;
}

/** Fondo de un frame web sin captura: el hueco se lee sobre cualquier lienzo. */
export const WEB_FRAME_PLACEHOLDER_FILL = "#e4e4e7";

export const WEB_FRAME_TYPE_MESSAGE = "web: solo un frame puede ser un frame web";
export const WEB_FRAME_URL_MESSAGE = "web.url: dirección no válida (solo http(s) con origen y ruta, sin credenciales, consulta, fragmento ni rutas privadas)";
export const WEB_FRAME_AGENT_MESSAGE = "web: solo la persona puede crear o cambiar la dirección de un frame web, desde el editor";

/** Dirección lista para el documento y si se le quitó la ruta por parecer privada. */
export interface WebFrameAddress {
  url: string;
  /** La ruta parecía un enlace privado (invitación, recuperación, acceso, token…): se guarda solo el origen. */
  redacted: boolean;
}

/**
 * Forma canónica de una dirección para guardarla en el documento, o null. Misma política sin red que importar una
 * web (025): http(s), sin credenciales, sin 0.0.0.0 ni los puertos fijos de Jav. Quita consulta y fragmento: pueden
 * llevar tokens de sesión y el documento se comparte. Por lo mismo, una ruta privada (política de `urlPrivacy`:
 * enlaces de invitación, recuperación o acceso, términos de credenciales, formas de token) se reduce al origen, y
 * un host con forma de secreto no se guarda.
 */
export function webFrameAddress(raw: unknown): WebFrameAddress | null {
  if (typeof raw !== "string" || raw.length > MAX_URL_CHARS) return null;
  try {
    const target = parseWebUrl(normalizeUrlInput(raw), new Set(JAV_FIXED_PORTS));
    const url = new URL(target.href);
    if (privateUrlPart(url.hostname, { access: false })) return null;
    const redacted = url.pathname !== "/" && (isLoginHost(url.hostname) || privateUrlPart(url.pathname));
    const canonical = `${url.origin}${redacted ? "/" : url.pathname}`;
    return canonical.length <= MAX_URL_CHARS ? { url: canonical, redacted } : null;
  } catch (err) {
    if (err instanceof WebUrlError || err instanceof TypeError) return null;
    throw err;
  }
}

export function webFrameUrl(raw: unknown): string | null {
  return webFrameAddress(raw)?.url ?? null;
}

export const WebFrameSchema = z
  .object({
    url: z.string({ error: "web.url: debe ser texto" }).max(MAX_URL_CHARS).refine((v) => webFrameUrl(v) === v, { error: WEB_FRAME_URL_MESSAGE }),
    device: z.enum(WEB_DEVICE_IDS as [WebDevice, ...WebDevice[]], { error: "web.device: dispositivo desconocido" }),
  })
  .strict();

export function webFramePropProblem(type: NodeType | string, props: object): string | null {
  const v = (props as Record<string, unknown>).web;
  return v !== undefined && v !== null && type !== "frame" ? WEB_FRAME_TYPE_MESSAGE : null;
}

/** Claves que `webFramePropProblem` rechazaría (para `repairDocument`). */
export function disallowedWebFrameKeys(type: NodeType | string, props: object): string[] {
  return webFramePropProblem(type, props) ? ["web"] : [];
}

/** Datos del frame web, o null si el nodo no lo es (o el valor no es válido). */
export function webFrameOf(node: Pick<JavNode, "type"> & { web?: unknown } | undefined | null): WebFrame | null {
  if (!node || node.type !== "frame" || !node.web || typeof node.web !== "object") return null;
  const { url, device } = node.web as Partial<WebFrame>;
  return webFrameUrl(url) === url && isWebDevice(device) ? { url: url!, device } : null;
}

/** Tamaño inicial del frame para un dispositivo (el ancho del viewport y el alto de su ventana). */
export function webFrameSize(device: WebDevice): { width: number; height: number } {
  const d = WEB_DEVICES[device];
  return { width: d.width, height: d.height };
}

/** Nombre de la capa: el host de la dirección («ejemplo.com»). */
export function webFrameName(url: string): string {
  try {
    return new URL(url).host || "Web";
  } catch {
    return "Web";
  }
}

/**
 * ¿El nombre de la capa es el host de una dirección que se va a quitar porque ese host no se puede guardar (con forma
 * de secreto, puertos de Jav…)? Al reparar, quitar `web` no basta: el nombre automático seguiría publicando el host.
 */
export function namesRejectedWebHost(props: object): boolean {
  const { web, name } = props as { web?: { url?: unknown } | null; name?: unknown };
  if (typeof name !== "string" || typeof web?.url !== "string") return false;
  let url: URL;
  try {
    url = new URL(web.url);
  } catch {
    return false;
  }
  return !!url.host && (name === url.host || name === url.hostname) && webFrameUrl(`${url.protocol}//${url.host}/`) === null;
}

const sameWeb = (a: unknown, b: unknown) =>
  !!a && !!b && typeof a === "object" && typeof b === "object" &&
  (a as WebFrame).url === (b as WebFrame).url && (a as WebFrame).device === (b as WebFrame).device;

/**
 * Ids de nodos cuyo `web` es nuevo o distinto entre `before` y `after` (quitarlo no cuenta). Lo usa el RPC para que
 * ningún agente ponga ni cambie una dirección: tampoco duplicando un frame web (el duplicado tiene id nuevo).
 */
export function webFrameWrites(before: Pick<JavDocument, "pages">, after: Pick<JavDocument, "pages">): string[] {
  const prev = new Map<string, unknown>();
  for (const page of before.pages) walk(page.children, (n) => { if (n.web !== undefined) prev.set(n.id, n.web); });
  const out: string[] = [];
  for (const page of after.pages) walk(page.children, (n) => {
    if (n.web === undefined || n.web === null) return;
    if (!sameWeb(prev.get(n.id), n.web)) out.push(n.id);
  });
  return out;
}

/**
 * Quita `web` de cada nodo (en sitio). Lo usan las vías que escriben un documento entero sin pasar por `rpc.batch`
 * (importar un `.jav` fuera del editor): una dirección solo entra al documento por un gesto de la persona. Devuelve
 * `id.web` de cada frame tocado, para la lista `dropped` (nunca se calla una pérdida).
 */
export function stripWebFrames(doc: Pick<JavDocument, "pages">): string[] {
  const out: string[] = [];
  for (const page of doc.pages) walk(page.children, (n) => {
    if (n.web === undefined) return;
    delete n.web;
    out.push(`${n.id}.web`);
  });
  return out;
}
