/** Se ejecuta también en Chrome. Comparar ambos WebP con la misma referencia sin pérdida
 * permite detectar si los tramos empeoran el dibujo, incluso cuando también cambió su PNG. */
export function webpFidelity(reference: Uint8ClampedArray, single: Uint8ClampedArray, tiled: Uint8ClampedArray) {
  if (!reference.length || reference.length % 4 || reference.length !== single.length || single.length !== tiled.length)
    throw new Error("La referencia y los WebP deben tener el mismo número de píxeles RGBA.");
  let worse = 0, improvedOnly = 0, singleError = 0, tiledError = 0;
  for (let i = 0; i < reference.length; i += 4) {
    let degraded = false, changed = false, towardReference = true;
    for (let j = i; j < i + 4; j++) {
      const before = Math.abs(reference[j] - single[j]);
      const after = Math.abs(reference[j] - tiled[j]);
      if (after > before) degraded = true;
      if (single[j] !== tiled[j]) changed = true;
      // Solo se descuenta una mejora inequívoca. Cruzar el valor del PNG cuenta
      // como diferencia incluso si el error absoluto disminuye.
      if (tiled[j] < Math.min(reference[j], single[j]) || tiled[j] > Math.max(reference[j], single[j])) towardReference = false;
      singleError += before;
      tiledError += after;
    }
    if (degraded) worse++;
    if (changed && towardReference) improvedOnly++;
  }
  const pixels = reference.length / 4;
  return {
    pixels, improvedOnly, worse, worseFraction: worse / pixels,
    singleMeanError: singleError / reference.length, tiledMeanError: tiledError / reference.length,
  };
}

/** El 2 % admite solo las diferencias restantes. Una mejora nunca compensa otro píxel. */
export function webpWithinBudget(
  direct: { wa: number; ha: number; wb: number; hb: number; diff: number; maxDelta: number },
  fidelity: ReturnType<typeof webpFidelity>,
) {
  const remaining = direct.diff - fidelity.improvedOnly;
  return direct.wa === direct.wb && direct.ha === direct.hb && direct.wa * direct.ha === fidelity.pixels &&
    remaining >= fidelity.worse && remaining <= fidelity.pixels * 0.02 && direct.maxDelta <= 32 &&
    fidelity.tiledMeanError <= fidelity.singleMeanError;
}
