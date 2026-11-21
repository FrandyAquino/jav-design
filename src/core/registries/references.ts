import { classifyIp, hostClass, isLocalhostName, portProblem } from '../web/urlPolicy.ts';
import { REGISTRY_LIMITS, RegistryError } from './limits.ts';
import type { RegistryOrigin } from './types.ts';

export const OFFICIAL_REGISTRY_TEMPLATE = 'https://ui.shadcn.com/r/styles/new-york-v4/{name}.json';
export const REGISTRY_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
export const REGISTRY_NAMESPACE = /^@[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export function canonicalRegistryUrl(raw: string): string {
  if (typeof raw !== 'string' || raw.length > REGISTRY_LIMITS.url || /[\s\x00-\x1f\\]/.test(raw)) throw new RegistryError('URL de registry inválida');
  let u: URL;
  try { u = new URL(raw); } catch { throw new RegistryError('URL de registry inválida'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || isLocalhostName(host) || (hostClass(host) !== null && classifyIp(host) !== 'public') || portProblem(Number(u.port || 443), 'public', new Set())) throw new RegistryError('El registry debe usar HTTPS público sin credenciales en la URL');
  for (const key of u.searchParams.keys()) if (/token|secret|password|authorization|api[-_]?key|signature|credential/i.test(key)) throw new RegistryError('Guarda las credenciales del registry en Ajustes, no en la URL');
  return u.href;
}
export function validateRegistryTemplate(template: string): string {
  if (typeof template !== 'string' || (template.match(/\{name\}/g)?.length ?? 0) !== 1 || /\$|\{(?!name\})|\}(?![^{}]*$)/.test(template.replace('{name}', ''))) throw new RegistryError('La plantilla debe contener solamente {name}');
  canonicalRegistryUrl(template.replace('{name}', 'sample'));
  return template;
}
export function resolveRegistryReference(reference: string, origins: readonly RegistryOrigin[]): string {
  if (typeof reference !== 'string' || reference.length > REGISTRY_LIMITS.url) throw new RegistryError('Referencia de registry inválida');
  if (reference.startsWith('https://')) return canonicalRegistryUrl(reference);
  if (REGISTRY_NAME.test(reference) && !reference.includes('..')) return canonicalRegistryUrl(OFFICIAL_REGISTRY_TEMPLATE.replace('{name}', encodeURIComponent(reference)));
  const match = /^(@[a-zA-Z0-9][a-zA-Z0-9_-]{0,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})$/.exec(reference);
  if (!match || match[2]!.includes('..')) throw new RegistryError('Referencia de registry inválida');
  const found = origins.filter(o => o.namespace === match[1]);
  if (found.length !== 1 || !found[0]!.template) throw new RegistryError('Namespace sin una plantilla registrada');
  return canonicalRegistryUrl(validateRegistryTemplate(found[0]!.template!).replace('{name}', encodeURIComponent(match[2]!)));
}
/** Rutas de módulos virtuales; jamás se utilizan como rutas del equipo. */
export function registryVirtualPath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw || raw.length > 512 || /[\\\x00-\x1f%?#:]/.test(raw) || raw.startsWith('/') || raw.split('/').some(p => !p || p === '.' || p === '..')) throw new RegistryError('Ruta virtual de registry inválida');
  if (raw.startsWith('@') && !/^@(components|ui|lib|hooks)\//.test(raw)) throw new RegistryError('Alias de destino de registry no compatible');
  return raw;
}
