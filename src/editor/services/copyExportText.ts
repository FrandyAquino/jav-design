/** Conserva el gesto para navegadores que admiten promesas en ClipboardItem. */
export async function writeExportText(source: Promise<string>, types: readonly string[] = ["text/plain"]) {
  void source.catch(() => {});
  const clipboard = navigator.clipboard;
  if (!clipboard) throw new Error("El navegador no permite acceder al portapapeles");
  if (typeof ClipboardItem !== "undefined" && clipboard.write) {
    const parts = Object.fromEntries(types.map(type => {
      const part = source.then(text => new Blob([text], { type }));
      void part.catch(() => {});
      return [type, part];
    }));
    try {
      await clipboard.write([new ClipboardItem(parts)]);
      await source;
      return;
    } catch { /* Si el tipo no se admite, se conserva el texto. */ }
  }
  await clipboard.writeText(await source);
}
