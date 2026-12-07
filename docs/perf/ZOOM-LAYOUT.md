# Lecturas de layout forzadas durante el zoom — medida

Rama `perf/zoom-layout` (sobre `perf/s1-capture`, 174c81f). Fecha: 2026-12-07. Origen: `docs/perf/LOD-SPIKE.md`
atribuyó 217 ms de `getBoundingClientRect` forzados a `observeCanvas.ts:13` y `CanvasAids.tsx:32` durante el zoom.

**Veredicto: no hay nada que arreglar aquí.** En la rama principal esas lecturas no añaden trabajo: solo adelantan al
`requestAnimationFrame` el estilo y el layout que el frame haría igual, y suman ≈ 0,2–0,3 ms por frame. No se cambia
código de producto.

## Método

App empaquetada del build de S1 (`npm run desktop:build`), arnés `scripts/perf/ultrareview.ts`, 10k y 50k, solo
pan/zoom (encajado y de trabajo). Perfiles de CPU atribuidos con sourcemaps del mismo build; `scripts/perf/attribute.ts`
tiene ahora la sección «Lecturas de layout», que lleva el tiempo de cada API de geometría (`getBoundingClientRect`,
`offsetWidth`, `getComputedStyle`…) a su primer llamador de `src/`. Traza de 10k con eventos `UpdateLayoutTree`/`Layout`
del hilo principal del renderer. Carga media 7–16 (otra sesión de agente compilaba): las latencias absolutas suben, las
proporciones no cambian.

## Resultados

Latencia evento → frame (ms, p50 / p95), `evidence/zoom-layout/summary-pan-zoom.md`:

| nodos | pan encajado | zoom encajado | pan de trabajo | zoom de trabajo |
|---|---|---|---|---|
| 10000 | 87 / 122 | 152 / 210 | 18,8 / 34,9 | 18,7 / 21,9 |
| 50000 | 211 / 353 | 183 / 350 | 21,3 / 30,2 | 21,6 / 31,6 |

Lecturas de geometría en los perfiles (`evidence/zoom-layout/attr-*.txt`):

| perfil | muestras en lecturas de layout | casi todo en |
|---|---|---|
| 10k pan encajado | 43 ms de 3,3 s (1,3 %) | `ColumnGrids` (`CanvasAids.tsx:32`, `vp.getBoundingClientRect()`) |
| 10k zoom encajado | 59 ms de 1,7 s (3,6 %) | ídem |
| 50k pan encajado | 68 ms de 3,3 s (2,0 %) | ídem |
| 50k zoom encajado | 105 ms de 1,8 s (5,8 %) | ídem |

`ColumnGrids` es solo el primer lector del frame: quien lea primero se lleva el estilo y el layout pendientes. Lo que
cuenta es si se hace trabajo de más. La traza de 10k (`evidence/zoom-layout/trace-10000-*-main.txt`) dice que no:

- Zoom encajado: 197 frames; todo el recálculo de estilo suma 49 ms (177 pasadas de 2–23 elementos) y el layout 11 ms.
  Menos de una pasada por frame: no hay lectura → escritura → segunda pasada.
- Pan encajado: 386 frames; estilo 46 ms y layout 23 ms (≈ 0,18 ms por frame). Layerize 154 ms y paint 142 ms pesan más.
- El hilo principal del renderer está ocupado ~20 % del gesto (326 ms de 1,65 s en el zoom).

¿De dónde salen entonces 64–152 ms por evento con todo encajado? De la cola de entrada: en la corrida de la traza,
cola p50 40 ms (pan) y 66 ms (zoom), manejador ≈ 1 ms, frames p50 16,3–16,7 ms (a 120 Hz se cae a 60) y p95 26–58 ms.
El frame espera al ráster y a la GPU de miles de elementos montados (F4), no al JS ni al layout. A zoom de trabajo
el mismo gesto va a ~19–22 ms, en el suelo de F5.

Los 217 ms de `LOD-SPIKE.md` eran del propio spike: montaba raíces por tandas mientras hacía zoom, y cada tanda
ensuciaba el layout de verdad. Eso no ocurre en la rama principal.

## Qué sí movería el zoom encajado

Menos elementos montados o pintados con todo encajado (F4): LOD desde el modelo sin DOM (decisión de arquitectura
pendiente, ver `LOD-SPIKE.md`) o simplificar lo que se pinta por debajo de un umbral de zoom (p. ej. ocultar texto y
sombras de las raíces a zoom < 0,1). Quitar las lecturas de layout no lo moverá.
