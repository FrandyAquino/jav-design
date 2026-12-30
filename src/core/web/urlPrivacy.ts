/**
 * Política pura de partes sensibles de una dirección: rutas de acceso (invitación, recuperación, inicio de sesión…),
 * términos de credenciales, claves de firma, correos y fragmentos con forma de token. La comparten el historial
 * privado de la vista integrada (`server/web/captureHistoryPrivacy.ts`) y la dirección que un frame web guarda en el
 * documento (`core/model/webFrame.ts`): un `.jav` se comparte, así que tampoco puede llevar un enlace con su secreto.
 */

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
/** Rutas de acceso: un enlace así suele llevar su secreto en la ruta o en la consulta. */
export const ACCESS_ROUTE = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${ACCESS_ROUTES})(?:$|[^\\p{L}\\p{N}])`, "iu");
const URL_KEYS = /(?:^|[?&#;\s])(?:access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|session[-_]?id|state|code|ticket|assertion|samlresponse|relaystate|jwt|sig|signature|key[-_]?pair[-_]?id|x[-_]amz[-_][\w-]+|x[-_]goog[-_][\w-]+|awsaccesskeyid|googleaccessid|sharedaccesssignature)\s*=/i;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/iu;
const TOKEN_FORMAT = /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-f0-9]{24,})\b/i;
const CONTROL = /[\p{Cc}\p{Cf}]/u;

/** Texto decodificado (hasta tres capas de `%xx`, NFKC) o null si la codificación es ambigua: se trata como sensible. */
export function decodedUrlText(input: string): string | null {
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

/** ¿Lleva el texto (ya decodificado) credenciales, firmas, un correo o algo con forma de token? */
export function sensitiveUrlText(text: string): boolean {
  return AUTH.test(text) || URL_KEYS.test(text) || EMAIL.test(text) || TOKEN_FORMAT.test(text) ||
    (text.match(/[\w-]{24,}/g) ?? []).some((word) => /[a-z]/i.test(word) && /\d/.test(word));
}

/** Proveedores que inician sesión desde la raíz de un subdominio. */
export function isLoginHost(hostname: string): boolean {
  return /^(?:accounts|login|id)\./i.test(hostname) || /(?:^|\.)(?:authkit\.app|auth0\.com|okta\.com|login\.microsoftonline\.com)\.?$/i.test(hostname);
}

/**
 * ¿Es privado el texto (sin decodificar) de una ruta? Codificación ambigua o caracteres de control: sí. Con
 * `access: false` (un host: «login.ejemplo.com» no es secreto) solo cuentan las credenciales y las formas de token.
 */
export function privateUrlPart(raw: string, { access = true }: { access?: boolean } = {}): boolean {
  const text = decodedUrlText(raw);
  return text === null || CONTROL.test(text) || sensitiveUrlText(text) || (access && ACCESS_ROUTE.test(text));
}
