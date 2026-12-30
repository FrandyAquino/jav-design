import { assessExport, type ExportAssessment } from "./capabilities.ts";
import { externalizeImages } from "./exportHtml.ts";
import { exportReact } from "./exportReact.ts";
import { fontUsage, googleEntries, googleHref as css2Href, isDocumentFamily } from "./fonts.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode } from "../model/types.ts";
import type { IconResolver } from "../render/iconSets.ts";
import { defaultModes } from "../render/theme.ts";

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
  assets: { included: string[]; missing: string[] };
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
  assets: { included: string[]; missing: string[] };
  limits: ReactPackageManifest["limits"];
  limitsTruncated: boolean;
  warnings: string[];
}

export class ReactPackageError extends Error {}

const slug = (name: string) => name.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 48);
const text = new TextEncoder();
const sizeOf = (data: string | Uint8Array) => (typeof data === "string" ? text.encode(data).length : data.length);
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

function decodeBase64(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Referencias a recursos que el paquete NO puede incluir: remotas, adjuntos sin resolver o rutas locales. */
function missingAssets(code: string): string[] {
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:src=\{?["'`]|url\(["']?)((?:https?:|attachment:|file:|blob:)[^"'`)\s]{0,300})/g)) {
    const ref = m[1]!;
    if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(ref)) continue;
    // Sin query ni fragmento: pueden llevar firmas o tokens.
    found.add(ref.replace(/[?#].*$/, ""));
    if (found.size >= 20) break;
  }
  return [...found].sort();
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

## Dependencias

${deps(m.dependencies)}

Desarrollo:

${deps(m.devDependencies)}

## Fuentes

${m.fonts.google.length ? `- Google (necesitan red; enlazadas en index.html, no incluidas): ${m.fonts.google.map(mdLine).join(", ")}` : "- Sin fuentes de Google."}
${m.fonts.embedded.length ? `- Propias, incrustadas en el tema: ${m.fonts.embedded.map(mdLine).join(", ")}` : "- Sin fuentes propias."}
${m.fonts.missing.length ? `- No incluidas, cárgalas en tu proyecto: ${m.fonts.missing.map(mdLine).join(", ")}` : ""}

## Recursos que faltan

${list(m.assets.missing, "Ninguno: todas las imágenes locales están en public/assets/.")}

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
export function buildReactPackage(frozen: JavDocument, rootId: string, identity: ReactPackageIdentity, icons?: IconResolver): ReactPackage {
  const found = locate(frozen, rootId);
  if (!found || rootId.includes("/")) throw new ReactPackageError("La capa elegida ya no existe. Vuelve a seleccionarla.");
  const rootNode = found.node;
  const { doc: standalone, connected } = withoutCodeConnect(frozen);
  const assets: { file: string; data: string }[] = [];
  const external = externalizeImages(standalone, (file, data) => assets.push({ file, data }));
  const exp = exportReact(external.doc, rootId, undefined, icons);
  // Rutas públicas: `/assets/…` vale igual desde el JSX y desde el CSS del tema.
  const tsx = exp.tsx.replaceAll("./assets/", "/assets/");
  const css = exp.css.replaceAll("./assets/", "/assets/");
  const usedAssets = assets.filter((a) => tsx.includes(`/assets/${a.file}`) || css.includes(`/assets/${a.file}`));
  if (usedAssets.length > REACT_PACKAGE_MAX_ASSETS) throw new ReactPackageError(`El paquete usa ${usedAssets.length} imágenes; el máximo es ${REACT_PACKAGE_MAX_ASSETS}.`);

  const usage = fontUsage(frozen, [{ node: rootNode, modes: defaultModes(frozen) }]);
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
  const warnings = [...exp.warnings];
  if (connected) warnings.push("Code Connect: el paquete usa el componente generado; no importa módulos de tu repositorio.");
  const missing = missingAssets(`${tsx}\n${css}`);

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
    ...usedAssets.map((a) => ({ path: `public/assets/${a.file}`, data: decodeBase64(a.data) })),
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
    assets: { included: usedAssets.map((a) => `public/assets/${a.file}`), missing },
    limits: assessment.limits.map(({ feature, label, support, note }) => ({ feature, label, support, note })),
    limitsTruncated: assessment.truncated,
    warnings,
  };
  manifest.files = files.map((f) => ({ path: f.path, bytes: sizeOf(f.data) }));
  files.push({ path: "README.md", data: readme(manifest) });
  files.push({ path: "jav-package.json", data: `${JSON.stringify(manifest, null, 2)}\n` });

  if (files.length > REACT_PACKAGE_MAX_FILES) throw new ReactPackageError(`El paquete tendría ${files.length} archivos; el máximo es ${REACT_PACKAGE_MAX_FILES}.`);
  const seen = new Set<string>();
  for (const f of files) {
    if (!isSafePackagePath(f.path) || seen.has(f.path)) throw new ReactPackageError("El paquete tiene un nombre de archivo no permitido.");
    seen.add(f.path);
  }
  const bytes = files.reduce((sum, f) => sum + sizeOf(f.data), 0);
  if (bytes > REACT_PACKAGE_MAX_BYTES) throw new ReactPackageError("El paquete supera 24 MiB sin comprimir. Reduce sus imágenes o fuentes propias.");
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
