/** Clone validated .jav data: independent mutable containers, shared immutable primitives.
 * Unlike structuredClone, this does not copy large data-URL strings for every undo snapshot.
 * This is for the JSON-shaped document model, not Dates, Maps, class instances or cycles.
 */
export function cloneDocumentData<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(cloneDocumentData) as T;
  // fromEntries defines own data properties, including a literal __proto__ key.
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneDocumentData(child)])) as T;
}
