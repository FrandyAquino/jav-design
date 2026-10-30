/**
 * Pila de capas abiertas (popovers anidados): Esc cierra solo la más reciente. Cada capa entra al abrirse y sale al
 * cerrarse; `isTop` dice si una capa es la última abierta. Sin DOM: se prueba en `tests/editor/ui/layerStack.test.ts`.
 */
export function createLayerStack<T>() {
  const items: T[] = [];
  return {
    /** Abre una capa; devuelve la función que la saca (aunque ya no sea la última). */
    push(item: T): () => void {
      items.push(item);
      return () => {
        const i = items.lastIndexOf(item);
        if (i >= 0) items.splice(i, 1);
      };
    },
    isTop: (item: T) => items.length > 0 && items[items.length - 1] === item,
    get size() {
      return items.length;
    },
  };
}
