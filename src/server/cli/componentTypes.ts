import { posix, resolve as resolvePath, sep } from "node:path";
import type ts from "typescript";
import { pascal } from "../../core/export/reactContract.ts";
import type { Candidate, ProjectExport, ProjectProp } from "../../core/handoff/componentMatch.ts";
import { codeConnectProblem } from "../../core/model/codeConnect.ts";
import { CliError } from "./errors.ts";

const TYPES = "/react.d.ts";
// Solo importan las formas que el adaptador envía. Un tipo ausente o desconocido nunca prueba compatibilidad.
const conventions = `
declare namespace React {
  interface ReactElement { readonly __element: unique symbol }
  type ReactNode = ReactElement | string | boolean | number | null | undefined;
  type ComponentType<P = {}> = (props: P) => ReactNode;
  type FC<P = {}> = ComponentType<P>;
}
declare module "react" { export = React; }
declare namespace JSX { type Element = React.ReactElement; }
type Slot = React.ReactNode;
type Swap = React.ComponentType<{ className?: string }>;
`;

function optionsFor(compiler: typeof ts, root: string, json: string | undefined): ts.CompilerOptions {
  const options: ts.CompilerOptions = {
    module: compiler.ModuleKind.ESNext, target: compiler.ScriptTarget.ESNext, moduleResolution: compiler.ModuleResolutionKind.Bundler,
    strict: true, noLib: true, noEmit: true, types: [], allowJs: true, jsx: compiler.JsxEmit.Preserve,
  };
  if (!json) return options;
  // No se sigue extends ni se entregan plugins, scripts o referencias del proyecto al compilador.
  const { config, error } = compiler.parseConfigFileTextToJson("tsconfig.json", json);
  if (error) throw new CliError("input", "No se pudieron interpretar los alias de tsconfig.json.");
  const { paths, baseUrl } = config?.compilerOptions ?? {};
  const base = typeof baseUrl === "string" ? resolvePath(root, baseUrl).split(sep).join("/") : root;
  if (typeof baseUrl === "string") options.baseUrl = base;
  if (paths && typeof paths === "object") {
    options.paths = Object.fromEntries(Object.entries(paths).flatMap(([key, targets]) =>
      Array.isArray(targets) && targets.every(t => typeof t === "string")
        ? [[key, targets.map(t => resolvePath(base, t).split(sep).join("/"))]] : []));
  }
  return options;
}

function virtualHost(compiler: typeof ts, root: string, files: ReadonlyMap<string, string>, checkTime: () => void): ts.CompilerHost {
  return {
    fileExists: path => files.has(path),
    readFile: path => files.get(path),
    getSourceFile(path, language) {
      checkTime();
      const text = files.get(path);
      return text === undefined ? undefined : compiler.createSourceFile(path, text, language, true);
    },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: () => "",
    getCanonicalFileName: file => file,
    getNewLine: () => "\n",
    useCaseSensitiveFileNames: () => true,
    writeFile: () => { throw new Error("El inventario no emite archivos."); },
  };
}

/** getAliasedSymbol atraviesa también `export type`. Un import de ejecución necesita una cadena de valores. */
function runtimeSymbol(compiler: typeof ts, checker: ts.TypeChecker, file: ts.SourceFile, entry: ts.Symbol) {
  let symbol: ts.Symbol | undefined = entry;
  for (let depth = 0; symbol && depth < 64; depth++) {
    const declaration: ts.Declaration | undefined = symbol.declarations?.[0];
    if (!declaration || compiler.isTypeOnlyImportOrExportDeclaration(declaration)) return;
    if (declaration.getSourceFile() !== file) {
      // Las reexportaciones con * no dejan un alias intermedio en el comprobador.
      const star = file.statements.filter(compiler.isExportDeclaration).find(d => {
        if (d.isTypeOnly || d.exportClause || !d.moduleSpecifier) return false;
        const target = checker.getSymbolAtLocation(d.moduleSpecifier);
        return target && checker.getExportsOfModule(target).includes(symbol!);
      });
      const target = star && checker.getSymbolAtLocation(star.moduleSpecifier!)?.valueDeclaration;
      if (!target || !compiler.isSourceFile(target)) return;
      file = target;
      continue;
    }
    if (!(symbol.flags & compiler.SymbolFlags.Alias)) {
      const decl = symbol.valueDeclaration;
      if (!decl || file.isDeclarationFile || (compiler.getCombinedModifierFlags(decl) & compiler.ModifierFlags.Ambient)) return;
      return symbol;
    }
    const from = compiler.isExportSpecifier(declaration) ? declaration.parent.parent.moduleSpecifier
      : compiler.isImportSpecifier(declaration) ? declaration.parent.parent.parent.moduleSpecifier
      : compiler.isImportClause(declaration) ? declaration.parent.moduleSpecifier : undefined;
    if (from) {
      const target = checker.getSymbolAtLocation(from)?.valueDeclaration;
      if (!target || !compiler.isSourceFile(target)) return;
      file = target;
    }
    symbol = checker.getImmediateAliasedSymbol(symbol);
  }
}

function readSignatures(compiler: typeof ts, program: ts.Program) {
  const checker = program.getTypeChecker();
  const aliases = program.getSourceFile(TYPES)!.statements.filter(compiler.isTypeAliasDeclaration);
  const [slot, swap] = aliases.map(alias => checker.getTypeFromTypeNode(alias.type));
  const unknown = compiler.TypeFlags.Any | compiler.TypeFlags.Unknown | compiler.TypeFlags.Never;
  const accepted = [
    ["text", checker.getStringType()], ["boolean", checker.getBooleanType()], ["slot", slot], ["swap", swap],
  ] as const;
  return (symbol: ts.Symbol): ProjectProp[] | undefined => {
    const signatures = checker.getTypeOfSymbol(symbol).getCallSignatures();
    if (signatures.length !== 1) return;
    const signature = signatures[0];
    const returns = signature.getReturnType();
    if (!checker.isTypeAssignableTo(returns, slot) || !(returns.isUnion() ? returns.types : [returns]).some(t => t.getProperty("__element"))) return;
    if (signature.parameters.length !== 1) return;
    const props = checker.getTypeOfSymbol(signature.parameters[0]);
    if (props.isUnion() || (props.flags & unknown)) return;
    for (const declaration of props.symbol?.declarations ?? []) {
      if (!compiler.isInterfaceDeclaration(declaration)) continue;
      for (const clause of declaration.heritageClauses ?? []) {
        if (clause.types.some(t => checker.getTypeAtLocation(t).flags & unknown)) return;
      }
    }
    const members = props.getProperties();
    if (!members.length || members.length > 512) return;
    if (members.some(m => !/^[\w$-]{1,128}$/.test(m.name))) return;
    return members.map(member => {
      const type = checker.getTypeOfSymbol(member);
      const allowed = type.flags & unknown ? [] : accepted.filter(([, value]) => checker.isTypeAssignableTo(value, type));
      const literals = (type.isUnion() ? type.types : [type]).flatMap(t => t.isStringLiteral() ? [t.value] : []);
      return { name: member.name, required: !(member.flags & compiler.SymbolFlags.Optional), accepts: allowed.map(([kind]) => kind), literals };
    });
  };
}

/** Lee solo símbolos solicitados y sus tipos. La resolución de módulos ocurre en el mismo mapa acotado. */
export async function projectExports(
  sources: ReadonlyMap<string, string>, root: string, output: string, candidates: Candidate[], checkTime: () => void,
): Promise<ProjectExport[]> {
  const { default: compiler } = await import("typescript");
  const options = optionsFor(compiler, root, sources.get("tsconfig.json"));
  const files = new Map([[TYPES, conventions]]);
  for (const [name, text] of sources) if (name !== "tsconfig.json") files.set(posix.join(root, name), text);
  const host = virtualHost(compiler, root, files, checkTime);
  const program = compiler.createProgram([...files.keys()].sort(), options, host);
  const checker = program.getTypeChecker();
  const readProps = readSignatures(compiler, program);
  const target = posix.join(root, output);
  const resolve = (name: string) => compiler.resolveModuleName(name, target, options, host).resolvedModule?.resolvedFileName;
  const requested = new Set(candidates.map(c => pascal(c.name).toLowerCase()));
  const links = new Map<string, Set<string>>();
  for (const { codeConnect: link } of candidates) {
    if (!link) continue;
    const file = resolve(link.module);
    if (!file) continue;
    const key = file + "\n" + link.export;
    if (!links.has(key)) links.set(key, new Set());
    links.get(key)!.add(link.module);
  }
  const out: ProjectExport[] = [];
  for (const file of program.getSourceFiles()) {
    checkTime();
    if (file.isDeclarationFile || !compiler.isExternalModule(file) || program.getSyntacticDiagnostics(file).length) continue;
    const moduleSymbol = checker.getSymbolAtLocation(file);
    if (!moduleSymbol) continue;
    const path = posix.relative(posix.dirname(target), file.fileName).replace(/\.[jt]sx?$/, "");
    const relative = path.startsWith("../") ? path : "./" + path;
    for (const entry of checker.getExportsOfModule(moduleSymbol)) {
      const key = file.fileName + "\n" + entry.name;
      if (entry.name !== "default" && !requested.has(entry.name.toLowerCase()) && !links.has(key)) continue;
      const symbol = runtimeSymbol(compiler, checker, file, entry);
      if (!symbol?.valueDeclaration) continue;
      const decl = symbol.valueDeclaration;
      if (program.getSyntacticDiagnostics(decl.getSourceFile()).length) continue;
      const modules = new Set(links.get(key));
      const name = entry.name !== "default" ? entry.name
        : compiler.isFunctionDeclaration(decl) && decl.name ? decl.name.text
        : symbol.name !== "default" ? symbol.name : posix.basename(path);
      if (requested.has(name.toLowerCase()) && resolve(relative) === file.fileName) modules.add(relative);
      if (!modules.size) continue;
      const identity = decl.getSourceFile().fileName + "#" + decl.pos;
      const props = readProps(symbol);
      for (const module of modules) {
        if (codeConnectProblem({ module, export: entry.name })) continue;
        out.push({ module, export: entry.name, name, identity, props, explicitOnly: module !== relative });
      }
      if (out.length > 1024) throw new CliError("input", "Demasiados símbolos coincidentes para comprobar los componentes.");
    }
  }
  return out;
}
