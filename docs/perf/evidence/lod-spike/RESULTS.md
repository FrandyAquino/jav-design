# Spike LOD · medida frente al criterio de ULTRAREVIEW §6 (2026-12-06)

Mismo build (`release/mac-arm64`, commit e7608b8 + spike sin commit, construido tras el último cambio del spike).
`npm run perf:ultrareview -- --sizes 10000,50000 --runs 2 --skip-cold --no-trace` con `--lod-off` (`b-lod-off/`) y
`--wait-lod` (`c-lod-on/`). Fidelidad y edición: `d-fidelity/lod-fidelity.mts` (Chrome aislado, dpr 1, 60 Hz).
Ruido: durante el inicio de `b-lod-off` corría un eslint de otro proyecto (abrir 10k apagado: 369–835 ms).

| Criterio §6 | LOD apagado | LOD encendido | Veredicto |
|---|---|---|---|
| fit-pan 10k p95 ≤ 20 ms | 111,2 | 19,5 | ✅ |
| fit-zoom 10k p95 ≤ 20 ms | 192,9 | 111,4 | ❌ |
| fit-pan 50k p95 ≤ 25 ms | 219,2 | 25,7 | ❌ por 0,7 ms |
| fit-zoom 50k p95 ≤ 25 ms | 320,1 | 116,1 | ❌ |
| Abrir 50k ≤ 1 s | 1508 | 1506 | ❌ sin cambio |
| RSS renderer 50k abierto ≤ 1,2 GB | 2221 MB | 3624 MB | ❌ empeora |
| Píxeles LOD vs DOM ≤ 0,5 % | — | z 0,1: 4,7 % con Δ>16 (44,9 % con cualquier Δ, Δ medio 7); con etiquetas 25,6 % | ❌ |
| Confirmar edición ≤ 1 frame extra | — | 0 frames > 33 ms; re-rasterizado en ~1 s | ✅ |

Otros datos:
- Frames > 16,7 ms en fit-pan: 164,5 → 0 (10k), 231,5 → 0 (50k). zoom-to-fit: 479 → 69 ms (10k), 684 → 82 ms (50k).
- Rasterizado hasta cubrir todo: 10k 1,2 s de reloj (0,65 s de CPU, 9 lotes); 50k 8,9 s de reloj (3,7 s de CPU, 33 lotes).
- Interacciones a zoom de trabajo (pan, zoom, select, drag, undo…): sin cambio fuera del ruido.
- Nodos DOM vivos (contador CDP) al abrir: 61k → 143k (10k), 248k → 545k (50k), con el mismo heap JS: probablemente
  clones de rasterizado sin recolectar todavía. Sin verificar.

Causas observadas:
1. fit-zoom va de 0,05 a ~0,30 (30 × ctrl+rueda de 6 px, `ZOOM_PER_PX` 0,01) y cruza `LOD_ZOOM` 0,125: el remontado
   por tandas de 24 raíces por frame y el desmontaje al volver son el coste.
2. Abrir sigue montando todo el DOM: el rasterizado lee raíces ya montadas.
3. Las etiquetas de frame (`Overlay.tsx` mide `world.children`) desaparecen con la raíz desmontada, y con ellas el clic en la etiqueta.
4. La diferencia de píxeles restante es el remuestreo (Δ medio 7) más bordes de texto y líneas finas.
