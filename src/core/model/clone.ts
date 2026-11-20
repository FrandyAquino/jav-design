/** Clone validated .jav data: independent mutable containers, shared immutable primitives.
 * Unlike structuredClone, this does not copy large data-URL strings for every undo snapshot.
 * This is for the JSON-shaped document model, not Dates, Maps, class instances or cycles.
 */
export function cloneDocumentData<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(cloneDocumentData) as T;
  const copy: Record<string, unknown> = {};
  // Evita dos arreglos de entradas por objeto en cada edición, sin invocar el setter de __proto__.
  for (const key of Object.keys(value)) {
    const child = cloneDocumentData((value as Record<string, unknown>)[key]);
    if (key === "__proto__") Object.defineProperty(copy, key, { value: child, enumerable: true, configurable: true, writable: true });
    else copy[key] = child;
  }
  return copy as T;
}
