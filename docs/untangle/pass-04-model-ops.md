# Pasada 4 · Modelo y operaciones

Alcance: `src/core/model/` (`types.ts`, `schema.ts` 1214 líneas, `safe.ts`…) y `src/core/operations/` (`ops.ts`
1067 líneas, `batchReport.ts`, `edit.ts`…). Es la capa más estable y de la que depende todo: esta pasada ata listas
paralelas con comprobaciones de tipos en vez de moverlas.

Evidencia: añadir una propiedad de nodo toca su tipo, su esquema, a veces un comprobador de tipo de nodo llamado
desde 5 sitios, varias listas de claves a mano (`GROUP_KEYS`, `VECTOR_*_KEYS`, `INSTANCE_PROPS`,
`INSTANCE_ROOT_PROPS`, `PROP_NAMES`, `STRUCTURAL`…), el render, la exportación, el inspector y las guías.

## Arreglos (cada uno encima de los problemas que resuelve)

- **E1 · Una sola lista de lo que no va en un override (`NOT_OVERRIDABLE`, schema.ts)**, atada a la forma de override
  con una comprobación de tipos en los dos sentidos; `applyOps` la usa en `update` sobre `instancia/hijo` y en los
  overrides de `duplicate`/`repeat`.
  - **Error real:** `update` con `id: "inst/hijo"` solo vigilaba `slot`/`slotOf` (`ops.ts:408`). Aceptaba `export`,
    `variant`, `note`, `layoutGrid`, `componentProps`, `bind`… y los escribía en `overrides`; el documento resultante
    ya no pasaba `validateDocument` («Unrecognized key»). El esquema (`schema.ts:450-467`) excluía 12 claves; `ops.ts`, 2.
    Prueba de regresión en `tests/core/operations/ops.test.ts` (falla sin el arreglo).
- **E2 · `NodeProps` y `propsShape` atados**: misma lista de claves y mismo tipo de valor, salvo 6 excepciones
  explícitas (`fill`/`stroke`/`shadow` heredadas, `blur`/`backdropBlur`, `note`). Cubre de una vez los ~20 pares de
  enumeraciones que estaban escritos dos veces (layout, align, justify, overflow, constraints, texto, iconSet…).
  Comprobado: añadir `"grid"` a `Layout` sin tocar el esquema no compila. `NODE_TYPES` pasa a exigir todos los
  `NodeType` (antes solo comprobaba que fuera un subconjunto).
- **E3 · Nombres de ops en `operations/opNames.ts`** (`OP_NAMES`, `PAGE_OP_NAMES`), atados a la unión `Op`: los usan el
  enum del MCP (antes una copia a mano), el informe del lote (`OpEntry.op`, otra copia), las zonas (`PAGE_OPS`) y el
  mensaje de op desconocida (antes prosa a mano).
- **E4 · `RESERVED_KEYS` una vez (`core/model/safe.ts`)**: `__proto__`/`constructor`/`prototype` estaba en 6 sitios
  (`schema.ts`, `safe.ts`, `svgXml.ts`, `webTree.ts`, `figma/kiwi.ts`, `library/shared.ts`).

## Fuera de esta pasada (anotado)

- Listas de claves a mano que siguen sin atarse entre sí: `GROUP_KEYS`, `VECTOR_*_KEYS`, `INSTANCE_PROPS`,
  `INSTANCE_ROOT_PROPS`, `PROP_NAMES` (no incluye `crop`, `mask`, `rotation`…), los dos `STRUCTURAL`,
  `MODEL_KEYS`, `detachedCopy`, `SWAPPABLE_OWN`, los dos `PLACEMENT_KEYS`.
- Reglas por tipo de nodo llamadas desde 5 sitios (`parseNode`, `update`, overrides, carga, reparación) con cadenas
  `??` distintas; `withoutMask` existe porque `mask` no está en `VECTOR_COMMON_KEYS`.
- Validación repetida a mano en `repairDocument` (temas, fuentes) de lo que ya comprueba zod.
- `slot` con `max(8)` copiado de `MAX_SLOT_SUGGESTED` por un ciclo de dependencias.
- `applyOne` (292 líneas) y `validateDocument` (96) siguen grandes.
