/**
 * Vista viva de un conjunto de puertos (spec 066 · fase 2): cada miembro (`has`, `size`, iteración…) se resuelve
 * contra un `Set` recién leído de `read()`, así ninguno queda desfasado del resto (una subclase de `Set` que solo
 * cambiara `has` sí lo estaría). Los puertos de Jav se conocen al escuchar y pueden cambiar; quien decide lee siempre
 * los actuales.
 */
export function livePorts(read: () => Iterable<number>): ReadonlySet<number> {
  return new Proxy(new Set<number>(), {
    get(_target, key) {
      const now = new Set(read());
      const value: unknown = Reflect.get(now, key, now);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(now) : value;
    },
  });
}
