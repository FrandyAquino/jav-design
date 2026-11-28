# Fase 4 · Núcleo incremental · diseño y medición · 2026-11-28

Plan: [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). Esta fase no se implementó: este
documento fija lo medido, por qué no se hizo en esta ronda y cómo hacerlo con seguridad.

## Medición

`applyOps` con un `update` de una propiedad sobre la carga mixta (14.771 nodos), Node 24, 300 lotes: 13,6 ms por
lote. Reparto aproximado (perfil de CPU; los nombres de tsx no siempre son fiables):

| Parte | ms por lote |
|---|---|
| `cloneDocumentData` del documento entero | ≈ 3,4 |
| ~15 validadores y normalizadores de fin de lote, cada uno un recorrido completo (`dataDocumentProblem`, `checkComponentProps`, `checkSlots`, `checkVariantSets`, `responsiveProblem`, `checkThemes`, `checkOverrideTypes`, `normalizeGroups`, `normalizeMasks`, `componentCycles`, `motionProblem`, `prototypeBatchProblem`, `codeLayerProblem`, `checkCodeConnect`, `normalizeVectors`…) | 0,2–1 cada uno, ≈ 8 en total |
| Resto (localizar, aplicar, `warnRemovedStates`) | ≈ 2 |

Hacer perezoso `collectIds` no cambió nada: un lote de `update` no lo usa.

Tras las fases 1 y 3, en la página pesada real el lote completo en el servidor está en 33–35 ms (RPC) y ningún lote
pierde frames en el cliente. `applyOps` es ahora la mayor parte del coste del servidor.

## Por qué no en esta ronda

Quitar el clon completo exige copia en escritura en todos los sitios que mutan el documento dentro del lote:
`ops.ts` (cada op), los normalizadores que recorren y reparan (`normalizeGroups`, `normalizeMasks`,
`normalizeVectors`, `detachLostComments`) y los módulos de operaciones (`edit.ts`, `instanceOps.ts`,
`variantEdit.ts`, `mask.ts`, `boolean.ts`, `svgImport.ts`…). Un solo sitio olvidado mutaría el documento
confirmado y el historial sin ningún error visible. No es un cambio para hacer sin red de seguridad.

## Diseño propuesto

1. **Red de seguridad primero.** En pruebas (y con `JAV_DEV`), congelar en profundidad el documento de entrada de
   `applyOps` (`Object.freeze` recursivo): cualquier mutación de un objeto compartido lanza en modo estricto. La
   suite actual (≈ 4.300 pruebas) pasa a detectar sitios olvidados.
2. **Copia por ruta.** `applyOps` parte de `source` sin clonar. `writable(id)` copia página → antepasados → nodo
   (y los arrays de hijos de esa ruta) una sola vez por lote y devuelve el nodo propio; las ops lo usan en lugar de
   `locate` antes de mutar. Los normalizadores reciben un `writable` y solo copian lo que reparan.
3. **Índice por documento.** `id → { nodo, padre, página }` en `WeakMap` por documento inmutable (como el de
   `documentDelta.ts`), derivado al terminar el lote, para `locate`, `findResolved` y `collectIds`.
4. **Validadores incrementales**, uno a uno, cada uno con prueba diferencial contra su versión completa sobre
   lotes aleatorios: con identidad estructural, un subárbol idéntico al del documento anterior ya se validó.
   Relaciones globales (ciclos de componentes, librerías, referencias de prototipos y motion) solo se acotan si lo
   tocado no puede afectarlas; si hay duda, recorren todo.
5. **Delta gratis.** Con identidad, `createDocumentDelta` puede saltarse subárboles idénticos y el `isDeepStrictEqual`
   de no-op se reduce a lo tocado, conservando el contrato de no-op (guardas, CAS, `acknowledgeIf`).

Objetivo: `applyOps` de un `update` ≤ 3 ms a 15k nodos. Estimación: 3–5 semanas de una persona, con revisión de
`jav-security-reviewer` en los pasos 2 y 4.
