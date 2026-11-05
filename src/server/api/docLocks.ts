/**
 * Candado por documento: las mutaciones de un documento (leer → aplicar → commit) van en cola para que dos
 * (editor por WS, otro agente, gestionar documentos) no partan del mismo estado y se pisen. Uno para todo el
 * servidor (`main.ts`): el RPC y la gestión de documentos comparten la misma cola.
 */
export type Exclusive = <T>(id: string, fn: () => Promise<T> | T) => Promise<T>;

export function createDocLocks(): Exclusive {
  const queues = new Map<string, Promise<unknown>>();
  return <T>(id: string, fn: () => Promise<T> | T): Promise<T> => {
    const run = (queues.get(id) ?? Promise.resolve()).then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    queues.set(id, tail);
    void tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
    return run;
  };
}
