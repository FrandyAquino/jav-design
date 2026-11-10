/**
 * Peticiones al servidor que esperan una respuesta con el mismo `ref` (importar, gestionar documentos, fuentes,
 * librerías, variantes, historial, compartir, importar webs). Un solo registro: perder el socket las rechaza todas
 * desde aquí, así un tipo de petición nuevo no puede quedarse esperando a su temporizador sin conexión.
 */

export type Settlement = { ok: true; value: unknown } | { ok: false; error: Error };

export interface RequestOptions {
  /** Familia de la petición; `settle` con `kind` solo cierra las de esa familia (una respuesta de otro tipo no cuenta). */
  kind: string;
  timeoutMs: number;
  /** Error al pasar `timeoutMs` sin respuesta. */
  late: () => Error;
  /** Error al perder o cerrar la conexión (o si el envío falla). */
  lost: () => Error;
  /** Al vencer el tiempo, antes de rechazar (p. ej. avisar al servidor de que ya no se espera). */
  onTimeout?: () => void;
  /** Lo que la respuesta necesita para interpretarse (la librería pedida, el aviso de progreso…). */
  data?: unknown;
}

interface Entry {
  kind: string;
  data: unknown;
  lost: () => Error;
  timer: ReturnType<typeof setTimeout>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export function createPendingRequests(newRef: () => string = () => crypto.randomUUID()) {
  const entries = new Map<string, Entry>();

  const settle = (ref: string, result: Settlement, kind?: string): boolean => {
    const entry = entries.get(ref);
    if (!entry || (kind !== undefined && entry.kind !== kind)) return false;
    entries.delete(ref);
    clearTimeout(entry.timer);
    if (result.ok) entry.resolve(result.value);
    else entry.reject(result.error);
    return true;
  };

  return {
    /** Registra la petición y la manda con `send(ref)`; la promesa se cierra con `settle`, el tiempo o `rejectAll`. */
    start<T>(options: RequestOptions, send: (ref: string) => void): { ref: string; promise: Promise<T> } {
      const ref = newRef();
      const promise = new Promise<T>((resolve, reject) => {
        entries.set(ref, {
          kind: options.kind,
          data: options.data,
          lost: options.lost,
          resolve: resolve as (value: unknown) => void,
          reject,
          timer: setTimeout(() => {
            if (!entries.has(ref)) return;
            options.onTimeout?.();
            settle(ref, { ok: false, error: options.late() });
          }, options.timeoutMs),
        });
      });
      try {
        send(ref);
      } catch {
        settle(ref, { ok: false, error: options.lost() });
      }
      return { ref, promise };
    },
    settle,
    /** Datos de una petición pendiente de esa familia, o `undefined` si ya no espera. */
    data<T>(ref: string, kind: string): T | undefined {
      const entry = entries.get(ref);
      return entry && entry.kind === kind ? (entry.data as T) : undefined;
    },
    /** ¿Espera respuesta? Con `kind`, solo si es de esa familia. */
    has: (ref: string, kind?: string): boolean => {
      const entry = entries.get(ref);
      return !!entry && (kind === undefined || entry.kind === kind);
    },
    /** La conexión se perdió o se cerró: ninguna respuesta pendiente puede llegar ya. */
    rejectAll(): void {
      for (const [ref, entry] of [...entries]) settle(ref, { ok: false, error: entry.lost() });
    },
    get size(): number {
      return entries.size;
    },
  };
}

export type PendingRequests = ReturnType<typeof createPendingRequests>;
