import {
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyVisitOf,
  isSearchResultsPage,
} from "../../core/web/captureSearch.ts";
import { ACCESS_ROUTE as ACCESS, decodedUrlText as decoded, isLoginHost, sensitiveUrlText as sensitive } from "../../core/web/urlPrivacy.ts";

const LOCAL_PATH = /(?:^|\s)(?:\/\S|~\/|[a-z]:[\\/]|\\\\)|\b(?:file|jav-local):/i;
const PERSONAL_SEARCH = /(?:\b(?:\d[ .-]?){9,}\b|\b(?:c[eé]dula|pasaporte|social[-_ ]security|(?:tarjeta|card)[-_ ](?:de[-_ ])?(?:cr[eé]dito|d[eé]bito|number|cvv)|(?:mi|my)[-_ ](?:historial[-_ ]m[eé]dico|diagn[oó]stico|medical[-_ ]record|diagnosis))\b)/iu;

export function desktopVisitOf(raw: unknown): string | null {
  const visit = historyVisitOf(raw);
  if (!visit || isSearchResultsPage(visit)) return null;
  const url = new URL(raw as string);
  const hostAndPath = decoded(`${url.hostname}${url.pathname}`);
  const parameters = decoded(`${url.search}${url.hash}`.replace(/\+/g, " "));
  if (hostAndPath === null || parameters === null || /[\p{Cc}\p{Cf}]/u.test(hostAndPath + parameters)) return null;
  if (sensitive(hostAndPath) || sensitive(parameters) || ACCESS.test(hostAndPath) || ACCESS.test(parameters)) return null;
  if (isLoginHost(url.hostname)) return null;
  return visit;
}

export function desktopSearchOf(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > CAPTURE_SEARCH_LIMITS.inputChars) return null;
  const normalized = decoded(raw);
  if (normalized === null) return null;
  // Revisar todo lo recibido antes de truncar el texto que se mostrará en el historial.
  const text = normalized.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ");
  if (sensitive(text) || LOCAL_PATH.test(text) || PERSONAL_SEARCH.test(text) || /\bhttps?:\/\//i.test(text) ||
      (ACCESS.test(text) && /[:=/]/.test(text))) return null;
  return cleanQuery(raw) || null;
}
