/**
 * Alias que cada conversación puso en sus lotes anteriores (`as: "hero"` → id real). Los modelos vuelven a escribir
 * `@hero` en el lote siguiente; sin esto el lote entero falla y hay que generarlo otra vez. Vive en memoria: tras
 * reiniciar, el agente usa los ids que devolvió cada lote.
 */
const MAX_AGENTS = 64;
const MAX_ALIASES = 400;

export function createAliasMemory() {
  const memory = new Map<string, Map<string, string>>();
  const keyOf = (docId: string, owner: string) => JSON.stringify([docId, owner]);
  return {
    /** Opción `earlier` de `applyOps`, o nada si no hay alias guardados. */
    of(docId: string, owner: string | null): { earlier?: Readonly<Record<string, string>> } {
      const known = owner === null ? undefined : memory.get(keyOf(docId, owner));
      return known?.size ? { earlier: Object.fromEntries(known) } : {};
    },
    /** El último uso de un alias gana; se olvidan primero los agentes y los alias más antiguos. */
    remember(docId: string, owner: string | null, bindings: Readonly<Record<string, string>>): void {
      const entries = Object.entries(bindings);
      if (!entries.length || owner === null) return;
      const key = keyOf(docId, owner);
      const known = memory.get(key) ?? new Map<string, string>();
      memory.delete(key);
      memory.set(key, known);
      // Un alias redefinido se lleva los de sus hijos (`card.titulo`): apuntarían a la copia anterior.
      const again = new Set(entries.map(([alias]) => alias));
      for (const alias of [...known.keys()]) {
        for (let dot = alias.indexOf("."); dot >= 0; dot = alias.indexOf(".", dot + 1)) if (again.has(alias.slice(0, dot))) known.delete(alias);
      }
      for (const [alias, id] of entries) {
        known.delete(alias);
        known.set(alias, id);
      }
      for (const alias of known.keys()) {
        if (known.size <= MAX_ALIASES) break;
        known.delete(alias);
      }
      for (const agentKey of memory.keys()) {
        if (memory.size <= MAX_AGENTS) break;
        memory.delete(agentKey);
      }
    },
  };
}
