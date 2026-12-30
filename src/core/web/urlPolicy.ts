// Política de URL para importar una web (spec 025 · D4). Pura: decide sin red. Importar una web es SSRF por
// diseño, así que todo lo que no sea claramente seguro se rechaza (ante la duda, «reserved»).

export type AddressClass = "loopback" | "private" | "linkLocal" | "unspecified" | "reserved" | "public";
export type WebUrlProblem =
  | "empty" | "invalid" | "tooLong" | "scheme" | "credentials" | "port" | "badPort" | "javPort"
  | "unspecified" | "private" | "forbidden" | "escalation";

/**
 * Puertos de Jav aunque el servidor corra en otro: 4573 (servidor y app de producción), 4583 (app Nightly,
 * `desktop/channel.ts`), 4574 (pruebas del chat), 5173 (Vite).
 */
export const JAV_APP_PORTS: readonly number[] = [4573, 4583];
export const JAV_FIXED_PORTS: readonly number[] = [...JAV_APP_PORTS, 4574, 5173];

/** «Bad ports» del estándar Fetch: servicios que no son HTTP (protocolo cruzado contra SMTP, IRC, X11…). */
export const BAD_PORTS: ReadonlySet<number> = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109,
  110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190,
  5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

export const MAX_URL_CHARS = 2048;

const MESSAGES: Record<WebUrlProblem, string> = {
  empty: "escribe la dirección de una página",
  invalid: "esa dirección no es válida",
  tooLong: `la dirección es demasiado larga (máx. ${MAX_URL_CHARS} caracteres)`,
  scheme: "solo se pueden importar páginas http o https",
  credentials: "la dirección no puede llevar usuario ni contraseña",
  port: "el puerto no es válido",
  badPort: "ese puerto no se usa para páginas web",
  javPort: "esa dirección es la del propio Jav Design; abre tu web en otro puerto",
  unspecified: "usa localhost o 127.0.0.1 en lugar de 0.0.0.0",
  private:
    "esa dirección es de tu red local; Jav solo importa localhost o Internet (para permitirla, arranca Jav con JAV_WEB_IMPORT_PRIVATE=1)",
  forbidden: "esa dirección no está permitida",
  // Solo subrecursos: no llega a la persona, pero el texto existe por si se registra.
  escalation: "una página de Internet no puede pedir recursos de localhost ni de tu red local",
};

/** Copy de § Experiencia, en minúscula (va tras «No se pudo importar la web: »). */
export function webUrlMessage(problem: WebUrlProblem): string {
  return MESSAGES[problem];
}

export class WebUrlError extends Error {
  readonly problem: WebUrlProblem;
  constructor(problem: WebUrlProblem) {
    super(webUrlMessage(problem));
    this.name = "WebUrlError";
    this.problem = problem;
  }
}

/** IPv4 de 4 partes decimales canónicas. Ceros a la izquierda se rechazan: «0177» sería octal para otros parsers. */
function parseIpv4(s: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map((p) => (p.length > 1 && p.startsWith("0") ? NaN : Number(p)));
  if (parts.some((n) => !(n >= 0 && n <= 255))) return null;
  return parts as [number, number, number, number];
}

/** IPv6 en 8 grupos de 16 bits (con `::` e IPv4 final). La zona (`%en0`) se ignora. */
function parseIpv6(raw: string): number[] | null {
  let s = raw;
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (!/^[0-9a-f:.]+$/i.test(s) || !s.includes(":")) return null;
  const tail: number[] = [];
  if (s.includes(".")) {
    const cut = s.lastIndexOf(":");
    const v4 = parseIpv4(s.slice(cut + 1));
    if (!v4) return null;
    tail.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    s = s.slice(0, cut + 1);
    if (!s.endsWith("::")) s = s.slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const group = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = group(halves[0]!);
  const rest = halves.length === 2 ? group(halves[1]!) : [];
  if (!head || !rest) return null;
  const known = head.length + rest.length + tail.length;
  if (halves.length === 2) {
    if (known > 7) return null;
    return [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail];
  }
  return known === 8 ? [...head, ...tail] : null;
}

function classifyV4(a: number, b: number, c: number): AddressClass {
  if (a === 0) return "unspecified";
  if (a === 127) return "loopback";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return "private";
  if (a === 169 && b === 254) return "linkLocal";
  if (a >= 224) return "reserved"; // multicast 224/4, 240/4 y 255.255.255.255
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return "reserved";
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return "reserved";
  if (a === 198 && (b === 18 || b === 19)) return "reserved";
  return "public";
}

const v4From = (hi: number, lo: number): AddressClass => classifyV4(hi >> 8, hi & 0xff, lo >> 8);

/**
 * Clase de una IP literal (IPv4 o IPv6, con o sin corchetes). Las IPv4 incrustadas en IPv6 se clasifican por su
 * IPv4: así `[::ffff:7f00:1]` es loopback. Lo que no se entiende es «reserved» (nunca se permite).
 */
export function classifyIp(ip: string): AddressClass {
  let s = ip.trim();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const v4 = parseIpv4(s);
  if (v4) return classifyV4(v4[0], v4[1], v4[2]);
  const g = parseIpv6(s);
  if (!g) return "reserved";
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8)) return "unspecified";
  if (zeros(0, 7) && g[7] === 1) return "loopback";
  if (zeros(0, 5) && g[5] === 0xffff) return v4From(g[6]!, g[7]!); // ::ffff:0:0/96 (mapeada)
  if (zeros(0, 6)) return v4From(g[6]!, g[7]!); // ::/96 (compatible, obsoleta)
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return v4From(g[6]!, g[7]!); // ::ffff:0:0:0/96 (SIIT)
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return v4From(g[6]!, g[7]!); // NAT64
  if (g[0] === 0x2002) return v4From(g[1]!, g[2]!); // 6to4
  // 2001::/23 son asignaciones de protocolo de la IETF (Teredo esconde una IPv4 ofuscada, 2001:2::/48 es de pruebas,
  // ORCHID…); 2001:db8::/32 y 3fff::/20, documentación. Ninguna es un destino web. NAT64 local, tampoco.
  if (g[0] === 0x2001 && (g[1]! < 0x200 || g[1] === 0xdb8)) return "reserved";
  if (g[0] === 0x3fff && g[1]! < 0x1000) return "reserved";
  if (g[0] === 0x64 && g[1] === 0xff9b) return "reserved";
  const top = g[0]!;
  if ((top & 0xffc0) === 0xfe80) return "linkLocal";
  if ((top & 0xffc0) === 0xfec0 || (top & 0xfe00) === 0xfc00) return "private";
  if ((top & 0xff00) === 0xff00) return "reserved";
  // Fuera de 2000::/3 no hay unicast global asignado.
  if ((top & 0xe000) !== 0x2000) return "reserved";
  return "public";
}

/** Forma canónica para comparar IPs (las del sistema con las resueltas); null si no es una IP. */
export function canonicalIp(ip: string): string | null {
  let s = ip.trim();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const v4 = parseIpv4(s);
  if (v4) return v4.join(".");
  const g = parseIpv6(s);
  if (!g) return null;
  // Una IPv4 mapeada es la misma máquina que su IPv4.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff].join(".");
  return g.map((x) => x.toString(16)).join(":");
}

/** ¿Es `host` una IP literal (con o sin corchetes)? */
export function isIpLiteral(host: string): boolean {
  return canonicalIp(host) !== null;
}

/** localhost, *.localhost (y con punto final) → loopback; IP literal → classifyIp; nombre → null (hay que resolverlo). */
export function hostClass(host: string): AddressClass | null {
  let h = host.trim().toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) return classifyIp(h);
  if (h.includes(":")) return classifyIp(h);
  // El parser WHATWG convierte 127.1, 2130706433, 0x7f000001 o 0177.0.0.1 en su IPv4; si algo parece un número
  // y no lo entiende, lo rechaza (y aquí cuenta como reservado).
  try {
    h = new URL(`http://${h}/`).hostname;
  } catch {
    return "reserved";
  }
  h = h.replace(/\.+$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return "loopback";
  if (parseIpv4(h)) return classifyIp(h);
  if (h.startsWith("[")) return classifyIp(h);
  return null;
}

/** ¿Es un nombre de localhost (no se resuelve por DNS: siempre 127.0.0.1 / ::1)? */
export function isLocalhostName(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.+$/, "");
  return h === "localhost" || h.endsWith(".localhost");
}

/**
 * ¿Se puede usar una dirección de clase `cls` en una importación cuyo destino es de clase `target`? Para el
 * destino mismo, `classAllowed(c, c, …)`. Las direcciones propias de la máquina llegan ya como loopback.
 */
export function classAllowed(cls: AddressClass, target: AddressClass, allowPrivate: boolean): boolean {
  if (cls === "public") return true;
  if (cls === "loopback") return target === "loopback";
  if (cls === "private") return allowPrivate && (target === "private" || target === "loopback");
  return false;
}

export function classProblem(cls: AddressClass): WebUrlProblem | null {
  if (cls === "unspecified") return "unspecified";
  if (cls === "private") return "private";
  if (cls === "linkLocal" || cls === "reserved") return "forbidden";
  return null;
}

export function portProblem(port: number, cls: AddressClass, javPorts: ReadonlySet<number>): WebUrlProblem | null {
  return checkPort(port, cls, javPorts, "import");
}

function checkPort(port: number, cls: AddressClass, javPorts: ReadonlySet<number>, mode: "import" | "navigation"): WebUrlProblem | null {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "port";
  if (BAD_PORTS.has(port)) return "badPort";
  // La importación automática reserva siempre los puertos fijos. La barra conoce el puerto de su ventana.
  if (cls !== "public" && (javPorts.has(port) || (mode === "import" && JAV_FIXED_PORTS.includes(port)))) return "javPort";
  return null;
}

/** «localhost:3000» → «http://localhost:3000/»; «ejemplo.com» → «https://ejemplo.com/»; recorta espacios. No valida. */
export function normalizeUrlInput(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  let out: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) out = s;
  else {
    const host = /^(\[[^\]]*\]|[^/:?#]*)/.exec(s)![1]!;
    const local = isLocalhostName(host) || /^[\d.]+$/.test(host) || host.startsWith("[");
    // «javascript:…» o «mailto:…» se dejan tal cual para que parseWebUrl diga que el esquema no vale;
    // «ejemplo.com:8080» no es un esquema (detrás de «:» va un puerto).
    if (!local && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return s;
    out = `${local ? "http" : "https"}://${s}`;
  }
  if (!/^https?:/i.test(out)) return out;
  try {
    return new URL(out).href;
  } catch {
    return out;
  }
}

export interface WebTarget {
  href: string;
  origin: string;
  scheme: "http:" | "https:";
  /** Nombre o IP sin corchetes, en minúsculas y ASCII (punycode). */
  host: string;
  port: number;
  literal: AddressClass | null;
}

/**
 * Sintaxis con el parser WHATWG (normaliza 2130706433, 0x7f.1, 0177.0.0.1, 127.1, [::ffff:7f00:1], mayúsculas,
 * punto final). No resuelve nombres ni decide la red privada: eso es del servidor (`netPolicy`). Sí rechaza lo
 * que se sabe sin red: esquema, credenciales, puertos y 0.0.0.0.
 */
function parseTarget(raw: string, javPorts: ReadonlySet<number>, mode: "import" | "navigation"): WebTarget {
  const s = raw.trim();
  if (!s) throw new WebUrlError("empty");
  if (s.length > MAX_URL_CHARS) throw new WebUrlError("tooLong");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (scheme && !/^https?$/i.test(scheme[1]!)) throw new WebUrlError("scheme");
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    const port = /^https?:\/\/(?:\[[^\]]*\]|[^/?#:]*):(\d+)/i.exec(s);
    throw new WebUrlError(port && Number(port[1]) > 65535 ? "port" : "invalid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new WebUrlError("scheme");
  if (url.username || url.password) throw new WebUrlError("credentials");
  if (!url.hostname) throw new WebUrlError("invalid");
  if (url.href.length > MAX_URL_CHARS) throw new WebUrlError("tooLong");
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  const literal = hostClass(url.hostname);
  if (literal === "unspecified") throw new WebUrlError("unspecified");
  const problem = checkPort(port, literal ?? "public", javPorts, mode);
  if (problem) throw new WebUrlError(problem);
  return { href: url.href, origin: url.origin, scheme: url.protocol as WebTarget["scheme"], host, port, literal };
}

export function parseWebUrl(raw: string, javPorts: ReadonlySet<number>): WebTarget {
  return parseTarget(raw, javPorts, "import");
}

/** Solo para la dirección escrita en el navegador. El servidor y Electron validan la navegación real. */
export function parseCaptureAddress(raw: string, editorPorts: ReadonlySet<number>): WebTarget {
  return parseTarget(raw, editorPorts, "navigation");
}

/**
 * Abrir una dirección del documento en una pestaña del navegador de la persona (frame web sin vista integrada). El
 * documento es dato hostil y esa pestaña no pasa por `netPolicy`: además de la sintaxis y los puertos, un literal
 * solo vale si es público o loopback (fuera de los puertos de Jav). Link-local, reservadas, red privada y 0.0.0.0
 * nunca: sin DNS no se sabe más, y un nombre se deja al navegador como cualquier enlace.
 */
export function browserTabProblem(raw: string, javPorts: ReadonlySet<number>): WebUrlProblem | null {
  let target: WebTarget;
  try {
    target = parseWebUrl(normalizeUrlInput(raw), javPorts);
  } catch (err) {
    if (err instanceof WebUrlError) return err.problem;
    throw err;
  }
  const cls = target.literal;
  if (cls === null || cls === "public" || cls === "loopback") return null;
  return cls === "unspecified" ? "unspecified" : "forbidden";
}
