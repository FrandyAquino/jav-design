/**
 * Medida sin aplanado (spec 066 · F3-T8): ganchos de carga de módulos que apagan `simplifyWebTree` en el decodificador
 * de v2 **solo** en el proceso o hilo que los carga. El producto no tiene interruptor (D7: v2 siempre aplana;
 * `simplify: false` solo lo pasan los bancos), y el servidor aislado de `render.ts` y su hilo de decodificación no
 * reciben opciones del arnés: la única forma de medir «sin aplanar» por el mismo camino que el editor, sin añadir
 * superficie al producto, es cambiar en carga la línea que decide el aplanado.
 *
 * Qué cambia: en `src/core/web/snapshot/snapshotDecode.ts`, la expresión `opts.simplify !== false` (la única que
 * decide aplanar, los topes previos al corte y la profundidad previa) pasa a `false`, como si el llamador pidiera
 * `simplify: false`. Si la expresión no aparece **exactamente** una vez, la carga falla con un error: el arnés nunca
 * mide en silencio un árbol que sí se aplanó.
 *
 * Cómo se usa: `--import <NO_SIMPLIFY_REGISTER>` en `execArgv` (después de `--import tsx`), en el servidor aislado
 * (`render.ts · serverExecArgv`) o en el hilo del decodificador (`runner.ts · noSimplifyPool`). Los hilos heredan
 * `execArgv`; `NODE_OPTIONS` no sirve porque el hilo arranca con `env: {}`.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { fileURLToPath } from "node:url";

/** Archivo cuyo código fuente se cambia (ruta desde la raíz del repositorio). */
export const NO_SIMPLIFY_TARGET = "/src/core/web/snapshot/snapshotDecode.ts";
/** La expresión que decide el aplanado en `snapshotDecode.ts` (`simplifies`). */
const SIMPLIFY_EXPR = /\bopts\.simplify\s*!==\s*false\b/g;

/** Ruta del módulo que registra estos ganchos (para `--import`). */
export const NO_SIMPLIFY_REGISTER = fileURLToPath(new URL("./noSimplifyRegister.ts", import.meta.url));

/** `execArgv` extra para un proceso o hilo que debe decodificar sin aplanar. */
export const noSimplifyExecArgv = (): string[] => ["--import", NO_SIMPLIFY_REGISTER];

export class NoSimplifyPatchError extends Error {}

/** Puro: `opts.simplify !== false` → `false`. Lanza si la expresión no aparece exactamente una vez. */
export function patchSimplifySource(source: string): string {
  const hits = source.match(SIMPLIFY_EXPR)?.length ?? 0;
  if (hits !== 1) {
    throw new NoSimplifyPatchError(`sin aplanar: se esperaba una vez «opts.simplify !== false» en snapshotDecode.ts y aparece ${hits}; actualiza scripts/web-capture/noSimplifyHooks.ts`);
  }
  return source.replace(SIMPLIFY_EXPR, "false");
}

/** ¿Es la URL del módulo que se cambia? (con o sin consulta; tsx puede añadirla). */
export function isSimplifyTarget(url: string): boolean {
  try {
    return new URL(url).pathname.endsWith(NO_SIMPLIFY_TARGET);
  } catch {
    return false;
  }
}

interface LoadResult {
  format?: string | null;
  source?: string | ArrayBuffer | ArrayBufferView | null;
  shortCircuit?: boolean;
}
type NextLoad = (url: string, context?: unknown) => LoadResult | Promise<LoadResult>;

const sourceText = (source: LoadResult["source"]): string | null => {
  if (typeof source === "string") return source;
  if (source instanceof ArrayBuffer) return Buffer.from(source).toString("utf8");
  if (source && ArrayBuffer.isView(source)) return Buffer.from(source.buffer, source.byteOffset, source.byteLength).toString("utf8");
  return null;
};

/** Gancho `load` (API de `node:module` · `register`). Solo toca `snapshotDecode.ts`. */
export async function load(url: string, context: unknown, nextLoad: NextLoad): Promise<LoadResult> {
  const result = await nextLoad(url, context);
  if (!isSimplifyTarget(url)) return result;
  const text = sourceText(result.source);
  if (text === null) throw new NoSimplifyPatchError("sin aplanar: snapshotDecode.ts llegó sin código fuente");
  return { ...result, source: patchSimplifySource(text) };
}
