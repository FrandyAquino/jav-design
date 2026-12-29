// Argumentos de `jav` (Sprint 7 · R4): análisis puro, sin E/S. Cualquier combinación inválida es `CliError("usage")`
// antes de tocar el disco o lanzar nada. Las rutas se devuelven tal cual (las resuelve `files.ts`).
import { CliError } from "./errors.ts";

export type ImageFormat = "png" | "jpeg" | "webp" | "pdf";
export type CliProviderChoice = "claude" | "codex" | "api";

export const IMAGE_FORMATS: readonly ImageFormat[] = ["png", "jpeg", "webp", "pdf"];
export const DEFAULT_TIMEOUT_S = 900;
export const MIN_TIMEOUT_S = 5;
export const MAX_TIMEOUT_S = 7200;
/** Mismo tope que el chat del editor (`MAX_PROMPT` de `turnInput.ts`). */
export const MAX_PROMPT_CHARS = 500_000;
const EFFORTS = new Set(["low", "medium", "high"]);

export interface CliOptions {
  input: string;
  output?: string;
  /** Texto del encargo (`-p`), `-` = stdin (lo resuelve `main.ts`), o `promptFile`. */
  prompt?: string;
  promptFile?: string;
  image?: string;
  format?: ImageFormat;
  scale?: number;
  node?: string;
  page?: string;
  provider?: CliProviderChoice;
  model?: string;
  effort?: string;
  budgetUsd?: number;
  providersFile?: string;
  timeoutMs: number;
  force: boolean;
  json: boolean;
  quiet: boolean;
  requireChange: boolean;
  browser: boolean;
  chrome?: string;
  offlineFonts: boolean;
  chromeNoSandbox: boolean;
}

export type ParsedArgs = { kind: "help" } | { kind: "version" } | { kind: "run"; options: CliOptions };

export const USAGE = `Uso:
  jav check <archivo.jav> [--json]                        Valida y audita sin modificar (jav check --help)
  jav handoff --help                                      Componentes, recursos y comparación visual
  jav -i entrada.jav -o salida.jav -p "encargo"          Un agente edita una copia y la guarda
  jav -i entrada.jav --image salida.png                    Solo renderiza (sin agente)
  jav -i entrada.jav -o salida.jav -p "…" --image out.webp Edita y exporta

Entrada y salida:
  -i, --input <ruta>         Documento .jav de entrada (nunca se modifica)
  -o, --output <ruta.jav>    Documento resultante (escritura atómica)
      --image <ruta>         Imagen de la página (o del nodo): .png, .jpg, .webp o .pdf
      --format <f>           png | jpeg | webp | pdf (por defecto, la extensión de --image)
      --scale <n>            Escala de la imagen, 0.25–3 (por defecto 1)
      --node <id>            Exporta solo ese nodo
      --page <id>            Exporta esa página (por defecto la activa del documento)
  -f, --force                Permite reemplazar salidas existentes (nunca la entrada)

Agente:
  -p, --prompt <texto|->     Encargo para el agente (- = leer de stdin)
      --prompt-file <ruta>   Encargo desde un archivo UTF-8
      --provider <p>         claude | codex | api (por defecto: el primer CLI instalado)
      --model <id>           Modelo (claude/codex) o perfil p-… (api)
      --effort <e>           low | medium | high (por defecto medium; no aplica a api)
      --max-budget-usd <n>   Gasto máximo del turno (solo claude)
      --providers-file <ruta> agent-providers.json para --provider api (por defecto el privado de Jav)
      --require-change       Falla (código 6) si el agente no cambió el documento

Ejecución:
  -t, --timeout <s>          Tiempo máximo total en segundos (${MIN_TIMEOUT_S}–${MAX_TIMEOUT_S}, por defecto ${DEFAULT_TIMEOUT_S})
      --json                 Solo un objeto JSON en stdout; diagnósticos en stderr
  -q, --quiet                Sin diagnósticos en stderr
      --no-browser           Sin editor headless (solo sin --image; el agente no podrá capturar)
      --chrome <ruta>        Ejecutable de Chrome/Chromium (o CHROME_PATH)
      --offline-fonts        No descarga Google Fonts (usa las del sistema)
      --unsafe-chrome-no-sandbox  Solo contenedores sin namespaces; desactiva el sandbox de Chrome
  -h, --help | -v, --version

Códigos de salida: 0 bien · 2 uso · 3 entrada · 4 salida · 5 proveedor · 6 agente · 7 render · 8 tiempo · 9 runtime · 1 interno · 130/143 señal`;

const VALUE_FLAGS: Record<string, keyof CliOptions | "timeout"> = {
  "-i": "input",
  "--input": "input",
  "-o": "output",
  "--output": "output",
  "-p": "prompt",
  "--prompt": "prompt",
  "--prompt-file": "promptFile",
  "--image": "image",
  "--format": "format",
  "--scale": "scale",
  "--node": "node",
  "--page": "page",
  "--provider": "provider",
  "--model": "model",
  "--effort": "effort",
  "--max-budget-usd": "budgetUsd",
  "--providers-file": "providersFile",
  "-t": "timeout",
  "--timeout": "timeout",
  "--chrome": "chrome",
};

const BOOL_FLAGS: Record<string, "force" | "json" | "quiet" | "requireChange" | "noBrowser" | "offlineFonts" | "chromeNoSandbox"> = {
  "-f": "force",
  "--force": "force",
  "--json": "json",
  "-q": "quiet",
  "--quiet": "quiet",
  "--require-change": "requireChange",
  "--no-browser": "noBrowser",
  "--offline-fonts": "offlineFonts",
  "--unsafe-chrome-no-sandbox": "chromeNoSandbox",
};

const usage = (message: string) => new CliError("usage", message);

/** Extensión → formato. `null` si no es una de las admitidas. */
export function formatOfPath(path: string): ImageFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  if (ext === "png") return "png";
  if (ext === "jpg" || ext === "jpeg") return "jpeg";
  if (ext === "webp") return "webp";
  if (ext === "pdf") return "pdf";
  return null;
}

/** Valor de una ruta: no vacío, sin NUL ni saltos de línea (nunca acaban en un nombre de archivo raro). */
function pathValue(flag: string, raw: string): string {
  if (!raw.trim() || /[\0\r\n]/.test(raw)) throw usage(`${flag}: ruta no válida`);
  return raw;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const raw: Partial<Record<string, string>> = {};
  const bools = new Set<string>();
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]!;
    if (arg === "-h" || arg === "--help") return { kind: "help" };
    if (arg === "-v" || arg === "--version") return { kind: "version" };
    let inline: string | undefined;
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    if (eq > 0) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const key = VALUE_FLAGS[arg];
    if (key) {
      if (seen.has(key)) throw usage(`${arg} aparece más de una vez`);
      seen.add(key);
      const value = inline ?? argv[++i];
      if (value === undefined) throw usage(`${arg} necesita un valor`);
      // `-p -` es stdin; cualquier otro valor que empiece por "-" casi siempre es una bandera olvidada.
      if (inline === undefined && value.startsWith("-") && !(key === "prompt" && value === "-") && !(key === "scale" || key === "budgetUsd")) {
        throw usage(`${arg} necesita un valor (recibió la bandera ${value.slice(0, 40)})`);
      }
      raw[key] = value;
      continue;
    }
    const flag = BOOL_FLAGS[arg];
    if (flag && inline === undefined) {
      bools.add(flag);
      continue;
    }
    throw usage(arg.startsWith("-") ? `opción desconocida: ${arg.slice(0, 60)}` : `argumento inesperado: ${arg.slice(0, 60)}`);
  }

  if (raw.input === undefined) throw usage("falta -i/--input");
  const options: CliOptions = {
    input: pathValue("--input", raw.input),
    timeoutMs: DEFAULT_TIMEOUT_S * 1000,
    force: bools.has("force"),
    json: bools.has("json"),
    quiet: bools.has("quiet"),
    requireChange: bools.has("requireChange"),
    browser: !bools.has("noBrowser"),
    offlineFonts: bools.has("offlineFonts"),
    chromeNoSandbox: bools.has("chromeNoSandbox"),
  };
  if (raw.output !== undefined) {
    options.output = pathValue("--output", raw.output);
    if (!/\.jav$/i.test(options.output)) throw usage("--output debe terminar en .jav");
  }
  if (raw.prompt !== undefined && raw.promptFile !== undefined) throw usage("usa -p o --prompt-file, no los dos");
  if (raw.prompt !== undefined) {
    if (raw.prompt !== "-" && !raw.prompt.trim()) throw usage("-p: el encargo está vacío");
    if (raw.prompt.length > MAX_PROMPT_CHARS) throw usage(`-p: el encargo pasa de ${MAX_PROMPT_CHARS} caracteres`);
    options.prompt = raw.prompt;
  }
  if (raw.promptFile !== undefined) options.promptFile = pathValue("--prompt-file", raw.promptFile);
  const agentMode = options.prompt !== undefined || options.promptFile !== undefined;

  if (raw.image !== undefined) options.image = pathValue("--image", raw.image);
  if (raw.format !== undefined) {
    const f = raw.format.toLowerCase() === "jpg" ? "jpeg" : raw.format.toLowerCase();
    if (!(IMAGE_FORMATS as readonly string[]).includes(f)) throw usage(`--format: usa ${IMAGE_FORMATS.join(", ")}`);
    if (options.image === undefined) throw usage("--format necesita --image");
    options.format = f as ImageFormat;
  }
  if (options.image !== undefined) {
    const byExt = formatOfPath(options.image);
    if (options.format && byExt && byExt !== options.format) throw usage(`--format ${options.format} no coincide con la extensión de --image`);
    options.format ??= byExt ?? undefined;
    if (!options.format) throw usage("--image: extensión no admitida (.png, .jpg, .jpeg, .webp o .pdf) y sin --format");
  }
  for (const [flag, key] of [["--scale", "scale"], ["--node", "node"], ["--page", "page"]] as const) {
    if (raw[key] !== undefined && options.image === undefined) throw usage(`${flag} necesita --image`);
  }
  if (raw.scale !== undefined) {
    const n = Number(raw.scale);
    if (!Number.isFinite(n) || n < 0.25 || n > 3) throw usage("--scale debe estar entre 0.25 y 3");
    options.scale = n;
  }
  for (const key of ["node", "page"] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (!/^[A-Za-z0-9_:/.-]{1,200}$/.test(v)) throw usage(`--${key}: id no válido`);
    options[key] = v;
  }

  if (raw.provider !== undefined) {
    if (!["claude", "codex", "api"].includes(raw.provider)) throw usage("--provider: usa claude, codex o api");
    options.provider = raw.provider as CliProviderChoice;
  }
  if (raw.model !== undefined) {
    if (!/^[A-Za-z0-9._:-]{0,80}$/.test(raw.model)) throw usage("--model: id no válido");
    options.model = raw.model;
  }
  if (raw.effort !== undefined) {
    if (!EFFORTS.has(raw.effort)) throw usage("--effort: usa low, medium o high");
    options.effort = raw.effort;
  }
  if (raw.budgetUsd !== undefined) {
    const n = Number(raw.budgetUsd);
    if (!Number.isFinite(n) || n < 0.05 || n > 100) throw usage("--max-budget-usd debe estar entre 0.05 y 100");
    options.budgetUsd = n;
  }
  if (raw.providersFile !== undefined) options.providersFile = pathValue("--providers-file", raw.providersFile);
  for (const [flag, set] of [
    ["--provider", raw.provider],
    ["--model", raw.model],
    ["--effort", raw.effort],
    ["--max-budget-usd", raw.budgetUsd],
    ["--providers-file", raw.providersFile],
    ["--require-change", bools.has("requireChange") ? "1" : undefined],
  ] as const) {
    if (set !== undefined && !agentMode) throw usage(`${flag} necesita -p o --prompt-file`);
  }
  if (options.effort && options.provider === "api") throw usage("--effort no aplica a --provider api");
  if (options.budgetUsd !== undefined && options.provider !== undefined && options.provider !== "claude") throw usage("--max-budget-usd solo vale con --provider claude");
  if (options.providersFile && options.provider !== "api") throw usage("--providers-file solo vale con --provider api");
  if (options.provider === "api" && options.model !== undefined && options.model !== "" && !/^p-[a-z0-9]{10}$/.test(options.model)) {
    throw usage("--model con --provider api debe ser un id de perfil p-…");
  }

  if (raw.timeout !== undefined) {
    const s = Number(raw.timeout);
    if (!Number.isFinite(s) || s < MIN_TIMEOUT_S || s > MAX_TIMEOUT_S) throw usage(`--timeout debe estar entre ${MIN_TIMEOUT_S} y ${MAX_TIMEOUT_S} segundos`);
    options.timeoutMs = Math.round(s * 1000);
  }
  if (raw.chrome !== undefined) options.chrome = pathValue("--chrome", raw.chrome);

  if (options.output === undefined && options.image === undefined) {
    throw usage(agentMode ? "falta -o/--output (o --image) para guardar el resultado" : "falta -o/--output o --image: no hay nada que hacer");
  }
  if (!options.browser && options.image !== undefined) throw usage("--no-browser no admite --image: la imagen la pinta el editor");
  if (options.chromeNoSandbox && !options.browser) throw usage("--unsafe-chrome-no-sandbox no tiene sentido con --no-browser");
  if (options.output !== undefined && options.image !== undefined && options.output === options.image) throw usage("-o y --image no pueden ser el mismo archivo");
  return { kind: "run", options };
}
