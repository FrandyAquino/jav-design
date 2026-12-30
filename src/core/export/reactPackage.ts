import { assessExport, type ExportAssessment } from "./capabilities.ts";
import { exportReact } from "./exportReact.ts";
import { documentFontUsage, googleEntries, googleHref as css2Href, isDocumentFamily } from "./fonts.ts";
import { isSafeSrc } from "../model/safe.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";
import type { IconResolver } from "../render/iconSets.ts";
import { withSrcMapper, type SrcMapper } from "../render/srcMapper.ts";

/**
 * Paquete React ejecutable (U1): una raíz → carpeta Vite + React + Tailwind v4 con el componente visual generado,
 * el tema completo, las imágenes locales que usa, un manifiesto versionado y un README. Todo puro: el servidor solo
 * congela el documento, comprueba la revisión y empaqueta en ZIP. No instala, no ejecuta, no publica y no pide nada
 * a la red. A diferencia del `.tsx` suelto, el paquete es autónomo: Code Connect no importa módulos del repositorio
 * (se usa el componente generado) y las imágenes viajan como archivos en `public/assets/`.
 */

export const REACT_PACKAGE_FORMAT = "jav-react-package";
export const REACT_PACKAGE_VERSION = 1;
/** Topes medidos ANTES de comprimir: número de archivos, imágenes y bytes totales sin comprimir. */
export const REACT_PACKAGE_MAX_FILES = 200;
export const REACT_PACKAGE_MAX_ASSETS = 150;
export const REACT_PACKAGE_MAX_BYTES = 24 * 1024 * 1024;
/** Referencias no incluidas que se listan como máximo (con aviso de corte). */
export const REACT_PACKAGE_MAX_MISSING = 50;
/** PNG RGBA de 1×1 con alfa 0 (comprobado decodificando en las pruebas): sustituye cada imagen que no se incluye (nunca `src` vacío, que pediría la página). */
const PLACEHOLDER_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
const PLACEHOLDER_NAME = "jav-sin-recurso.png";
/**
 * Marcadores internos de la copia (nunca salen: el colector los convierte en la ruta del marcador) para lo que el render
 * descartaría, con su categoría. Son `data:image` para que el render los pase al colector.
 */
const MARKERS: Record<Exclude<MissingCategory, "variable">, string> = {
  remote: "data:image/png;base64,amF2LXJlbW90ZQ==",
  attachment: "data:image/png;base64,amF2LWFkanVudG8=",
  local: "data:image/png;base64,amF2LWxvY2Fs",
  other: "data:image/png;base64,amF2LW90cm8=",
};
const MARKER_CATEGORY = new Map(Object.entries(MARKERS).map(([category, data]) => [data, category as MissingCategory]));
const PLACEHOLDER_FILE = `public/assets/${PLACEHOLDER_NAME}`;
/** Ruta que el documento copiado usa para un recurso: relativa a la página (los archivos van en `public/assets/`). */
const assetRef = (file: string) => `./assets/${file}`;
const IMAGE_EXT: Record<string, string> = { png: "png", jpeg: "jpg", jpg: "jpg", gif: "gif", webp: "webp", avif: "avif", "svg+xml": "svg", bmp: "bmp" };

/** Versiones verificadas con `scripts/check-react-export.ts` (compilación real sin red con el node_modules del repo). */
export const REACT_PACKAGE_DEPENDENCIES = {
  react: "^19.3.1",
  "react-dom": "^19.3.1",
} as const;
export const REACT_PACKAGE_OPTIONAL_DEPENDENCIES = {
  "lucide-react": "^1.62.0",
  "@phosphor-icons/react": "^2.1.10",
} as const;
export const REACT_PACKAGE_DEV_DEPENDENCIES = {
  "@tailwindcss/vite": "^4.3.3",
  "@types/react": "^19.3.0",
  "@types/react-dom": "^19.3.0",
  "@vitejs/plugin-react": "^6.1.2",
  tailwindcss: "^4.3.3",
  typescript: "^6.0.2",
  vite: "^8.3.5",
} as const;

export interface ReactPackageIdentity { docId: string; revision: string }

export interface ReactPackageFile { path: string; data: string | Uint8Array }

export interface ReactPackageFonts {
  /** Familias de Google usadas: el paquete no las incluye; se cargan con el `<link>` de index.html y necesitan red. */
  google: string[];
  /** Familias propias del documento: van incrustadas en el tema. */
  embedded: string[];
  /** Inter (predeterminada) o familias sin origen conocido: tu proyecto debe cargarlas. */
  missing: string[];
}

/**
 * Categoría de un recurso que el paquete no incluye. Solo la categoría y el id de la capa (o `$variable`): nunca la
 * URL, el host ni la ruta, que pueden llevar credenciales o datos privados.
 */
export type MissingCategory = "remote" | "attachment" | "local" | "other" | "variable";
export interface ReactPackageAssets {
  /** Imágenes `data:` alcanzables, copiadas como archivos. */
  included: string[];
  /** Marcador transparente que sustituye a las que no se incluyen, o `null` si no hace falta. */
  placeholder: string | null;
  missing: { category: MissingCategory; layer: string }[];
  missingTruncated: boolean;
  /**
   * Variables con imágenes `data:` que la raíz no usa como recurso: el tema conserva su clave, pero su valor pasa al
   * marcador para no entregar bytes ajenos a la selección.
   */
  omittedTokens: string[];
}

export interface ReactPackageManifest {
  format: typeof REACT_PACKAGE_FORMAT;
  version: typeof REACT_PACKAGE_VERSION;
  document: { id: string; name: string; revision: string };
  root: { id: string; name: string };
  component: string;
  entry: string;
  theme: string;
  files: { path: string; bytes: number }[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  fonts: ReactPackageFonts;
  assets: ReactPackageAssets;
  /** Funciones usadas que el paquete no conserva completas (catálogo U7, salida `react-package`). */
  limits: { feature: string; label: string; support: string; note: string }[];
  limitsTruncated: boolean;
  warnings: string[];
}

export interface ReactPackage {
  /** Carpeta raíz dentro del ZIP (`<slug>-react`). */
  folder: string;
  /** Nombre de la descarga. */
  fileName: string;
  files: ReactPackageFile[];
  manifest: ReactPackageManifest;
  /** Bytes sin comprimir de todos los archivos. */
  bytes: number;
}

/** Resumen de la revisión previa: lo que se va a descargar, sin el contenido. */
export interface ReactPackagePreflight {
  docId: string;
  revision: string;
  root: { id: string; name: string };
  fileName: string;
  bytes: number;
  files: { path: string; bytes: number }[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  fonts: ReactPackageFonts;
  assets: ReactPackageAssets;
  limits: ReactPackageManifest["limits"];
  limitsTruncated: boolean;
  warnings: string[];
}

export class ReactPackageError extends Error {}

const slug = (name: string) => name.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 48);
/** Bytes UTF-8 de `s` contados sin codificar el texto entero. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
const sizeOf = (data: string | Uint8Array) => (typeof data === "string" ? utf8Length(data) : data.length);
/** Ruta interna permitida: segmentos `[a-zA-Z0-9._-]`, sin `..`, sin absolutas ni barras invertidas. */
const SAFE_PATH = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[a-zA-Z0-9_-][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/;
export const isSafePackagePath = (path: string) => path.length <= 160 && SAFE_PATH.test(path);

/** Copia del documento sin Code Connect: el paquete es autónomo y nunca importa módulos de tu repositorio (KTD8). */
function withoutCodeConnect(doc: JavDocument): { doc: JavDocument; connected: number } {
  let connected = 0;
  const strip = (nodes: JavNode[] | undefined, depth: number): JavNode[] | undefined => {
    if (!nodes || depth > 256) return nodes;
    return nodes.map((n) => {
      if (!n.codeConnect && !n.children) return n;
      const { codeConnect, ...rest } = n;
      if (codeConnect) connected++;
      return rest.children ? { ...rest, children: strip(rest.children, depth + 1) } : rest;
    });
  };
  return { doc: { ...doc, pages: doc.pages.map((p) => ({ ...p, children: strip(p.children, 0) ?? [] })) }, connected };
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Bytes que dará un base64 válido (longitud múltiplo de 4, relleno solo al final), o `null` si no lo es. */
function base64Bytes(b64: string): number | null {
  if (b64.length % 4 !== 0 || !BASE64.test(b64)) return null;
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return (b64.length / 4) * 3 - pad;
}

const isLocalImage = (s: string) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(s);
function categoryOf(src: string): Exclude<MissingCategory, "variable"> {
  if (/^(?:https?:)?\/\//i.test(src)) return "remote";
  if (/^attachment:/i.test(src)) return "attachment";
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return /^file:/i.test(src) ? "local" : "other";
  return "local";
}
const aliasOf = (x: unknown) => (typeof x === "string" && x.startsWith("$") ? x.slice(1) : null);

/**
 * Valores finales posibles de `$name` en cualquier modo, siguiendo alias como `resolveVariable` (máx. 8 saltos,
 * sin ciclos, mismo tipo). `null` si la variable falta o la cadena está rota en algún modo.
 */
function variableCandidates(vars: JavDocument["variables"], name: string): { values: string[]; chain: Set<string> } | null {
  const values: string[] = [], chain = new Set<string>();
  const visit = (n: string, path: string[], type: string | undefined): boolean => {
    if (path.includes(n) || path.length > 8 || !Object.hasOwn(vars, n)) return false;
    const v = vars[n]!;
    if (type !== undefined && v.type !== type) return false;
    chain.add(n);
    for (const raw of [v.value, ...Object.values(v.values ?? {})]) {
      const target = aliasOf(raw);
      if (target !== null) { if (!visit(target, [...path, n], v.type)) return false; }
      else if (typeof raw === "string") values.push(raw);
      else return false;
    }
    return true;
  };
  return visit(name, [], undefined) ? { values, chain } : null;
}

/**
 * Variables alcanzadas desde un uso que NO es `src` (texto, color, cualquier otra propiedad) y las que estas
 * referencian por alias: conservan su valor tal cual aunque una imagen también las use.
 */
function nonResourceVariables(doc: JavDocument): Set<string> {
  const direct = new Set<string>();
  const scan = (value: unknown, key: string, depth: number) => {
    if (depth > 256) return;
    if (typeof value === "string") { const n = aliasOf(value); if (n !== null && key !== "src") direct.add(n); return; }
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const v of value) scan(v, key, depth + 1); return; }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) scan(v, k, depth + 1);
  };
  for (const p of doc.pages) scan(p.children, "children", 0);
  const out = new Set<string>(), stack = [...direct];
  while (stack.length) {
    const n = stack.pop()!;
    if (out.has(n) || !Object.hasOwn(doc.variables, n)) continue;
    out.add(n);
    const v = doc.variables[n]!;
    for (const raw of [v.value, ...Object.values(v.values ?? {})]) { const t = aliasOf(raw); if (t !== null) stack.push(t); }
  }
  return out;
}

/** Copia sin `href` en ninguna capa ni override; cada `src` que el render descartaría (variable rota, literal no seguro) pasa al marcador. */
function prepareDocument(doc: JavDocument): JavDocument {
  const copy = (value: unknown, depth: number): unknown => {
    if (depth > 256 || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((v) => copy(v, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "href") continue;
      if (k === "src" && typeof v === "string") {
        const name = aliasOf(v);
        // Lo que el render descartaría (src vacío) va al marcador: variable rota o literal no seguro (`blob:`…).
        out[k] = name !== null ? (variableCandidates(doc.variables, name) ? v : MARKERS.other) : isSafeSrc(v) ? v : MARKERS[categoryOf(v)];
        continue;
      }
      out[k] = copy(v, depth + 1);
    }
    return out;
  };
  return { ...doc, pages: doc.pages.map((p) => ({ ...p, children: copy(p.children, 0) as JavNode[] })) };
}

interface Collected {
  files: Map<string, string>;
  placeholderUsed: boolean;
  missing: ReactPackageAssets["missing"];
  omittedTokens: string[];
  fonts: Set<string>;
  warnings: string[];
}

/**
 * Colector estructurado (U1 · `core/render/srcMapper.ts`): recibe cada fuente de imagen que el render resuelve al
 * emitir —con variables, modos, overrides, herencia y variantes ya aplicados— y cada literal de texto del tema. Las
 * imágenes `data:` emitidas pasan a `./assets/<archivo>` (solo esas se entregan); las demás, al marcador. Del tema:
 * las imágenes `data:` nunca se emiten (el código generado no las lee), y una dirección solo se sustituye si su
 * variable se usó como imagen y no también como texto. Nada se reescribe después en el texto generado.
 */
function collector(doc: JavDocument): { mapper: SrcMapper; result: Collected } {
  const textUsed = nonResourceVariables(doc);
  const result: Collected = { files: new Map(), placeholderUsed: false, missing: [], omittedTokens: [], fonts: new Set(), warnings: [] };
  const byData = new Map<string, string>(), reported = new Set<string>(), resourceVars = new Set<string>(), mixed = new Set<string>(), omitted = new Set<string>();
  const placeholder = () => { result.placeholderUsed = true; return assetRef(PLACEHOLDER_NAME); };
  const report = (layer: string | null, category: MissingCategory) => {
    const key = layer?.split("/")[0] ?? "";
    if (reported.has(key)) return;
    reported.add(key);
    result.missing.push({ category, layer: key || "?" });
  };
  const fileFor = (data: string, hint: string): string => {
    const known = byData.get(data);
    if (known) return assetRef(known);
    if (result.files.size >= REACT_PACKAGE_MAX_ASSETS) throw new ReactPackageError(`El paquete usa más de ${REACT_PACKAGE_MAX_ASSETS} imágenes; el máximo es ${REACT_PACKAGE_MAX_ASSETS}.`);
    const mime = /^data:image\/([a-z0-9.+-]+);/i.exec(data)![1]!.toLowerCase();
    const ext = IMAGE_EXT[mime] ?? "img";
    const base = slug(hint).slice(0, 40) || "imagen";
    let file = `${base}.${ext}`;
    for (let i = 2; result.files.has(file) || file === PLACEHOLDER_NAME; i++) file = `${base}-${i}.${ext}`;
    result.files.set(file, data);
    byData.set(data, file);
    return assetRef(file);
  };
  const mapper: SrcMapper = {
    image(value, raw, layer) {
      const name = aliasOf(raw);
      const marked = MARKER_CATEGORY.get(raw);
      if (marked) { report(layer, marked); return placeholder(); }
      if (name !== null) for (const n of variableCandidates(doc.variables, name)?.chain ?? []) resourceVars.add(n);
      if (isLocalImage(value)) {
        const leaf = layer?.split("/").pop() ?? "";
        return fileFor(value, name ?? (leaf ? String(locate(doc, leaf)?.node.name ?? leaf) : "imagen"));
      }
      report(layer, name !== null ? "variable" : categoryOf(value));
      if (name !== null && [...(variableCandidates(doc.variables, name)?.chain ?? [])].some((n) => textUsed.has(n))) mixed.add(name);
      return placeholder();
    },
    token(name, value) {
      if (isLocalImage(value)) { omitted.add(name); return placeholder(); }
      if (resourceVars.has(name) && !textUsed.has(name) && !isLocalImage(value) && value !== "") return placeholder();
      return value;
    },
    font(family) { result.fonts.add(family); },
  };
  return {
    mapper,
    get result() {
      result.omittedTokens = [...omitted].sort().map((n) => `$${n}`);
      result.warnings = [...mixed].sort().map((n) => `La variable $${n} se usa como imagen y como texto: su valor se conserva en el tema como texto del documento; las imágenes que la usan llevan el marcador transparente.`);
      return result;
    },
  };
}

const TSCONFIG = {
  compilerOptions: {
    target: "ES2023",
    lib: ["ES2023", "DOM", "DOM.Iterable"],
    module: "ESNext",
    moduleResolution: "bundler",
    jsx: "react-jsx",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    verbatimModuleSyntax: true,
    isolatedModules: true,
    types: ["vite/client"],
  },
  include: ["src"],
};

const htmlEscape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const mdLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/[`<>]/g, "");

const MISSING_LABEL: Record<MissingCategory, string> = {
  remote: "Imagen remota",
  attachment: "Adjunto no incorporado",
  local: "Ruta local",
  other: "Otra dirección",
  variable: "Imagen de una variable con una dirección no incluida",
};

function readme(m: ReactPackageManifest): string {
  const deps = (r: Record<string, string>) => Object.entries(r).map(([k, v]) => `- \`${k}\` ${v}`).join("\n");
  const list = (items: string[], empty: string) => (items.length ? items.map((i) => `- ${mdLine(i)}`).join("\n") : `- ${empty}`);
  return `# ${mdLine(m.root.name)} · paquete React

Generado por Jav Design desde «${mdLine(m.document.name)}» (revisión ${mdLine(m.document.revision)}, raíz \`${mdLine(m.root.id)}\`).

Es un componente **visual**: reproduce el diseño, no el comportamiento. Jav no ha instalado ni ejecutado nada.

## Uso

\`\`\`sh
npm install
npm run dev
\`\`\`

- \`${m.entry}\`: el componente \`${m.component}\`. Cópialo a tu proyecto junto con \`${m.theme}\`.
- \`${m.theme}\`: tema Tailwind v4 completo del documento (\`@theme\`). Impórtalo después de \`@import "tailwindcss";\`.
- \`src/main.tsx\`, \`src/index.css\`, \`vite.config.ts\`: ejemplo mínimo de integración con Vite y Tailwind v4.
- \`public/assets/\`: imágenes locales que usa la raíz.
- \`jav-package.json\`: manifiesto (formato ${m.format}, versión ${m.version}).

## Diferencias con «React + Tailwind (.tsx)»

- El \`.tsx\` suelto es solo el componente; aquí van también el tema, las imágenes y un proyecto que compila.
- Code Connect no se aplica: el paquete usa siempre el componente generado y no importa módulos de tu repositorio.
- Las imágenes van como archivos en \`public/assets/\` en lugar de \`data:\` dentro del código.
- Los enlaces web de las capas se omiten y las imágenes externas se sustituyen por un marcador: no se copia ninguna dirección.

## Dependencias

${deps(m.dependencies)}

Desarrollo:

${deps(m.devDependencies)}

## Fuentes

${m.fonts.google.length ? `- Google (necesitan red; enlazadas en index.html, no incluidas): ${m.fonts.google.map(mdLine).join(", ")}` : "- Sin fuentes de Google."}
${m.fonts.embedded.length ? `- Propias, incrustadas en el tema: ${m.fonts.embedded.map(mdLine).join(", ")}` : "- Sin fuentes propias."}
${m.fonts.missing.length ? `- No incluidas, cárgalas en tu proyecto: ${m.fonts.missing.map(mdLine).join(", ")}` : ""}

## Recursos que faltan

${m.assets.missing.length ? `Se sustituyen por \`${m.assets.placeholder ?? "un marcador transparente"}\`. Por seguridad no se guarda su dirección: vuelve a enlazarlas en tu proyecto.\n\n` : ""}${list(m.assets.missing.map((x) => `${MISSING_LABEL[x.category]}: ${x.layer}`), "Ninguno: todas las imágenes locales están en public/assets/.")}${m.assets.missingTruncated ? "\n- La lista se cortó: hay más referencias sin incluir." : ""}${m.assets.omittedTokens.length ? `\n\nVariables del tema con imágenes que esta raíz no usa (se conserva la clave con el marcador): ${m.assets.omittedTokens.map(mdLine).join(", ")}` : ""}

## Lo que no se conserva

${list(m.limits.map((l) => `${l.label}: ${l.note}`), "Nada de lo que usa esta raíz queda fuera.")}
${m.limitsTruncated ? "\n- La revisión se cortó por tamaño: puede haber más funciones sin conservar.\n" : ""}
## Avisos del generador

${list(m.warnings, "Sin avisos.")}
`;
}

/**
 * Construye el paquete de `rootId` (un único frame raíz o capa) a partir de un documento congelado. Lanza
 * `ReactPackageError` con un mensaje en español si la raíz no existe o se pasan los topes.
 */
export interface ReactPackageOptions {
  /** Solo pruebas: otro tope de bytes y un decodificador observable. */
  maxBytes?: number;
  decode?: (b64: string) => Uint8Array;
}

export function buildReactPackage(frozen: JavDocument, rootId: string, identity: ReactPackageIdentity, icons?: IconResolver, options: ReactPackageOptions = {}): ReactPackage {
  const maxBytes = options.maxBytes ?? REACT_PACKAGE_MAX_BYTES;
  const decode = options.decode ?? decodeBase64;
  const found = locate(frozen, rootId);
  if (!found || rootId.includes("/")) throw new ReactPackageError("La capa elegida ya no existe. Vuelve a seleccionarla.");
  const rootNode = found.node;
  const { doc: standalone, connected } = withoutCodeConnect(frozen);
  const prepared = prepareDocument(standalone);
  const collect = collector(prepared);
  const exp = withSrcMapper(collect.mapper, () => exportReact(prepared, rootId, undefined, icons));
  const mapped = collect.result;
  // La salida del exportador se entrega tal cual: las rutas las escribió el colector al emitir.
  const tsx = exp.tsx;
  const css = exp.css;
  const usedAssets = [...mapped.files].map(([file, data]) => ({ path: `public/assets/${file}`, data }));
  if (mapped.placeholderUsed) usedAssets.push({ path: PLACEHOLDER_FILE, data: PLACEHOLDER_PNG });

  // Fuentes efectivas que el exportador emitió (pesos de todo el documento para esas familias).
  const usage = new Map([...documentFontUsage(frozen)].filter(([family]) => [...mapped.fonts].some((f) => f.toLowerCase() === family.toLowerCase())));
  for (const f of mapped.fonts) if (![...usage.keys()].some((k) => k.toLowerCase() === f.toLowerCase())) usage.set(f, { normal: new Set([400]), italic: new Set() });
  const entries = googleEntries(frozen, usage, { skipDefault: true });
  const googleHref = css2Href(entries);
  const google = new Set(entries.map((e) => e.font.family.toLowerCase()));
  const fonts: ReactPackageFonts = { google: [], embedded: [], missing: [] };
  for (const family of [...usage.keys()].sort()) {
    if (isDocumentFamily(frozen, family)) fonts.embedded.push(family);
    else if (google.has(family.toLowerCase())) fonts.google.push(family);
    else fonts.missing.push(family);
  }

  const usesLucide = /from "lucide-react"/.test(tsx);
  const usesPhosphor = /from "@phosphor-icons\/react"/.test(tsx);
  const dependencies: Record<string, string> = { ...REACT_PACKAGE_DEPENDENCIES };
  if (usesLucide) dependencies["lucide-react"] = REACT_PACKAGE_OPTIONAL_DEPENDENCIES["lucide-react"];
  if (usesPhosphor) dependencies["@phosphor-icons/react"] = REACT_PACKAGE_OPTIONAL_DEPENDENCIES["@phosphor-icons/react"];
  const devDependencies: Record<string, string> = { ...REACT_PACKAGE_DEV_DEPENDENCIES };

  const assessment: ExportAssessment = assessExport(frozen, "react-package", [rootNode]);
  const warnings = [...exp.warnings, ...mapped.warnings];
  if (connected) warnings.push("Code Connect: el paquete usa el componente generado; no importa módulos de tu repositorio.");
  const missing = mapped.missing.slice(0, REACT_PACKAGE_MAX_MISSING);
  const placeholder = mapped.placeholderUsed ? PLACEHOLDER_FILE : null;

  // Tope de bytes ANTES de decodificar: tamaño exacto del base64 validado.
  const assetSizes = usedAssets.map((a) => {
    const b64 = a.data.slice(a.data.indexOf(",") + 1);
    const size = base64Bytes(b64);
    if (size === null) throw new ReactPackageError("Una imagen del paquete no es un base64 válido.");
    return { ...a, b64, size };
  });

  const rootName = rootNode.name ?? rootNode.id;
  const base = slug(rootName) || slug(exp.name) || "componente";
  const folder = `${base}-react`;
  const entry = `src/${exp.name}.tsx`;
  const theme = `src/${exp.themeFile}`;
  const pkgName = `${base}-jav`.replace(/^[._-]+/, "");
  const files: ReactPackageFile[] = [
    { path: entry, data: tsx },
    { path: theme, data: css },
    { path: "src/index.css", data: `@import "tailwindcss";\n@import "./${exp.themeFile}";\n\nbody {\n  margin: 0;\n}\n` },
    { path: "src/main.tsx", data: `import { StrictMode } from "react";\nimport { createRoot } from "react-dom/client";\nimport "./index.css";\nimport { ${exp.name} } from "./${exp.name}";\n\ncreateRoot(document.getElementById("root")!).render(\n  <StrictMode>\n    <${exp.name} />\n  </StrictMode>,\n);\n` },
    { path: "index.html", data: `<!doctype html>\n<html lang="es">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${htmlEscape(rootName)}</title>\n${googleHref ? `    <link rel="stylesheet" href="${htmlEscape(googleHref)}" />\n` : ""}  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n` },
    { path: "vite.config.ts", data: `import tailwindcss from "@tailwindcss/vite";\nimport react from "@vitejs/plugin-react";\nimport { defineConfig } from "vite";\n\nexport default defineConfig({ plugins: [react(), tailwindcss()] });\n` },
    { path: "tsconfig.json", data: `${JSON.stringify(TSCONFIG, null, 2)}\n` },
    { path: "package.json", data: `${JSON.stringify({ name: pkgName, private: true, version: "0.0.0", type: "module", scripts: { dev: "vite", build: "tsc -p tsconfig.json && vite build", preview: "vite preview" }, dependencies, devDependencies }, null, 2)}\n` },
  ];
  const manifest: ReactPackageManifest = {
    format: REACT_PACKAGE_FORMAT,
    version: REACT_PACKAGE_VERSION,
    document: { id: identity.docId, name: frozen.name, revision: identity.revision },
    root: { id: rootNode.id, name: rootName },
    component: exp.name,
    entry,
    theme,
    files: [],
    dependencies,
    devDependencies,
    fonts,
    assets: { included: usedAssets.filter((a) => a.path !== PLACEHOLDER_FILE).map((a) => a.path), placeholder, missing, missingTruncated: mapped.missing.length > missing.length, omittedTokens: mapped.omittedTokens },
    limits: assessment.limits.map(({ feature, label, support, note }) => ({ feature, label, support, note })),
    limitsTruncated: assessment.truncated,
    warnings,
  };
  const tooBig = () => new ReactPackageError("El paquete supera 24 MiB sin comprimir. Reduce sus imágenes o fuentes propias.");
  let bytes = 0;
  const charge = (n: number) => { bytes += n; if (bytes > maxBytes) throw tooBig(); };
  for (const f of files) charge(sizeOf(f.data));
  for (const a of assetSizes) charge(a.size);
  manifest.files = [...files.map((f) => ({ path: f.path, bytes: sizeOf(f.data) })), ...assetSizes.map((a) => ({ path: a.path, bytes: a.size }))];
  const readmeText = readme(manifest);
  charge(utf8Length(readmeText));
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  charge(utf8Length(manifestText));
  const total = files.length + assetSizes.length + 2;
  if (total > REACT_PACKAGE_MAX_FILES) throw new ReactPackageError(`El paquete tendría ${total} archivos; el máximo es ${REACT_PACKAGE_MAX_FILES}.`);
  const paths = [...files.map((f) => f.path), ...assetSizes.map((a) => a.path), "README.md", "jav-package.json"];
  if (new Set(paths).size !== paths.length || !paths.every(isSafePackagePath)) throw new ReactPackageError("El paquete tiene un nombre de archivo no permitido.");
  // Solo ahora, con el presupuesto ya consumido, se decodifican las imágenes.
  for (const a of assetSizes) files.push({ path: a.path, data: decode(a.b64) });
  files.push({ path: "README.md", data: readmeText }, { path: "jav-package.json", data: manifestText });
  return { folder, fileName: `${folder}.zip`, files, manifest, bytes };
}

/** Resumen para la revisión previa del editor: sin contenidos, solo nombres, tamaños y límites. */
export function reactPackagePreflight(pkg: ReactPackage): ReactPackagePreflight {
  const m = pkg.manifest;
  return {
    docId: m.document.id,
    revision: m.document.revision,
    root: m.root,
    fileName: pkg.fileName,
    bytes: pkg.bytes,
    files: pkg.files.map((f) => ({ path: f.path, bytes: sizeOf(f.data) })),
    dependencies: m.dependencies,
    devDependencies: m.devDependencies,
    fonts: m.fonts,
    assets: m.assets,
    limits: m.limits,
    limitsTruncated: m.limitsTruncated,
    warnings: m.warnings,
  };
}
