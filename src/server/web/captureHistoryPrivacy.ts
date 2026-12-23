import {
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyVisitOf,
  isSearchResultsPage,
} from "../../core/web/captureSearch.ts";

const ACCESS_ROUTES = [
  "auth(?:entication|orization|enticate|orize)?|oauth2?|oidc|saml2?|sso|acs|idp|callback|session",
  "log[-_ ]?(?:in|out)|sign[-_ ]?(?:in|out|up)|(?:iniciar|cerrar)[-_ ]?sesi[oó]n",
  "reset|recover|recovery|invite|invitation|verify|activate|confirm",
].join("|");
const AUTH_TERMS = [
  "contrase[nñ]a|password|passwd|passphrase|passcode|credentials?|credenciales",
  "tokens?|jwt|api[-_ ]?key|secret(?:s|o|os)?|private[-_ ]?key|clave[-_ ]?(?:privada|secreta)",
  "magic[-_ ]?link|verify[-_ ]?email|mfa|2fa|otp|bearer",
].join("|");
const AUTH = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${AUTH_TERMS})(?:$|[^\\p{L}\\p{N}])`, "iu");
const ACCESS = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${ACCESS_ROUTES})(?:$|[^\\p{L}\\p{N}])`, "iu");
const URL_KEYS = /(?:^|[?&#;\s])(?:access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|session[-_]?id|state|code|ticket|assertion|samlresponse|relaystate|jwt|sig|signature|key[-_]?pair[-_]?id|x[-_]amz[-_][\w-]+|x[-_]goog[-_][\w-]+|awsaccesskeyid|googleaccessid|sharedaccesssignature)\s*=/i;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/iu;
const TOKEN_FORMAT = /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-f0-9]{24,})\b/i;
const LOCAL_PATH = /(?:^|\s)(?:\/\S|~\/|[a-z]:[\\/]|\\\\)|\b(?:file|jav-local):/i;
const PERSONAL_SEARCH = /(?:\b(?:\d[ .-]?){9,}\b|\b(?:c[eé]dula|pasaporte|social[-_ ]security|(?:tarjeta|card)[-_ ](?:de[-_ ])?(?:cr[eé]dito|d[eé]bito|number|cvv)|(?:mi|my)[-_ ](?:historial[-_ ]m[eé]dico|diagn[oó]stico|medical[-_ ]record|diagnosis))\b)/iu;

/** Revisa también nombres de rutas codificados. En caso de codificación ambigua, se descarta la entrada. */
function decoded(input: string): string | null {
  try {
    let text = input;
    for (let layer = 0; /%[\da-f]{2}/i.test(text); layer++) {
      if (layer === 3) return null;
      text = decodeURIComponent(text);
    }
    return text.normalize("NFKC");
  } catch {
    return null;
  }
}

function sensitive(text: string): boolean {
  return AUTH.test(text) || URL_KEYS.test(text) || EMAIL.test(text) || TOKEN_FORMAT.test(text) ||
    (text.match(/[\w-]{24,}/g) ?? []).some((word) => /[a-z]/i.test(word) && /\d/.test(word));
}

export function desktopVisitOf(raw: unknown): string | null {
  const visit = historyVisitOf(raw);
  if (!visit || isSearchResultsPage(visit)) return null;
  const url = new URL(raw as string);
  const hostAndPath = decoded(`${url.hostname}${url.pathname}`);
  const parameters = decoded(`${url.search}${url.hash}`.replace(/\+/g, " "));
  if (hostAndPath === null || parameters === null || /[\p{Cc}\p{Cf}]/u.test(hostAndPath + parameters)) return null;
  if (sensitive(hostAndPath) || sensitive(parameters) || ACCESS.test(hostAndPath) || ACCESS.test(parameters)) return null;
  // Proveedores que inician sesión desde la raíz de un subdominio.
  if (/^(?:accounts|login|id)\./i.test(url.hostname) || /(?:^|\.)(?:authkit\.app|auth0\.com|okta\.com|login\.microsoftonline\.com)\.?$/i.test(url.hostname)) return null;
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
