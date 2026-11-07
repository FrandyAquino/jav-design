// Contrato de errores y códigos de salida de `jav` (Sprint 7 · R4). Cada fallo tiene un `code` estable para CI
// y un código de salida fijo; el texto es para personas (en español) y nunca lleva secretos ni contenido del documento.

export const EXIT = {
  ok: 0,
  /** Error inesperado del propio CLI. */
  internal: 1,
  /** Argumentos inválidos o incompatibles. */
  usage: 2,
  /** Entrada que falta, no es un archivo regular, es demasiado grande o no es un `.jav` válido. */
  input: 3,
  /** Salida que ya existe sin `--force`, es la entrada, es un enlace simbólico o no se pudo escribir. */
  output: 4,
  /** No hay proveedor de agentes utilizable (CLI no instalado, perfil por API ausente o sin clave). */
  provider: 5,
  /** El agente terminó con error, o `--require-change` y el documento no cambió. */
  agent: 6,
  /** No se pudo renderizar o exportar la imagen (sin Chrome, editor sin conectar, imagen inválida). */
  render: 7,
  /** Se agotó `--timeout`. */
  timeout: 8,
  /** No se pudo arrancar el runtime aislado (servidor, puertos, compilación del editor). */
  runtime: 9,
  /** Interrumpido por SIGINT. */
  sigint: 130,
  /** Interrumpido por SIGTERM. */
  sigterm: 143,
} as const;

export type CliErrorCode = Exclude<keyof typeof EXIT, "ok">;

export class CliError extends Error {
  constructor(
    readonly code: CliErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CliError";
  }

  get exitCode(): number {
    return EXIT[this.code];
  }
}

export const isCliError = (e: unknown): e is CliError => e instanceof CliError;

/** Texto de un error cualquiera, acotado (los errores ajenos pueden ser enormes). */
export function errorText(err: unknown, max = 600): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
