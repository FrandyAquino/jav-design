# Consolidación de todas las ramas y worktrees

Solicitud: concentrar todo el trabajo del repositorio en `main` (y sincronizar `master` como alias), conservando historiales y archivos locales.

Inventario inicial: 32 ramas locales, 32 referencias remotas (sin contar origin/HEAD), 13 worktrees. Todos limpios, sin archivos no ignorados pendientes ni stashes. Ningún otro trabajo de agentes estaba activo en este proyecto. Los documentos, paquetes y perfiles ignorados no se publican ni se borran; los worktrees originales se conservan.

## Integración y decisiones de conflictos

- `feat/pegar-pen` (`3757dc3`) ya contenía todas las ramas salvo `perf/p99-baseline` y `sprint6/editor-pulido`. `main` avanzó a ese commit sin reescribir historia.
- `perf/p99-baseline`: merge real de sus tres commits. Se recuperan las suites y estadísticas en `scripts/bench`, mejoras de calentamiento/p99 de los benchmarks antiguos y `rootElements` con sus pruebas. La versión actual de Overlay ya recorre raíces montadas, y LayerRow ya está memoizado con un árbol virtualizado: se conservan esas versiones posteriores, sin duplicar el árbol recursivo antiguo. `benchmark-renderer` conserva su harness posterior; el benchmark p99 del editor recuperado cubre los cuadros. Se adaptan puertos, carpeta privada, entrada al editor y argumento --out del agregador.
- `sprint6/editor-pulido`: merge real, incluidos los tres commits que faltaban. El WIP antiguo había sido preservado expresamente sin integración porque varias funciones se implementaron después por otro camino. Se reconcilia funcionalidad, no se reinstalan esquemas incompatibles.
  - Configuración privada de assets: `assets/settings.ts` y Ajustes ya cargan y guardan claves para escritorio con archivo privado, prioridad del entorno y guardas más completas. No se reactiva `assets.env` como una segunda autoridad que anule los ajustes vigentes. Su implementación histórica permanece accesible en el commit `7abc91f`.
  - Extracciones de capas/páginas/creación/inspector y cámara: se conservan `LayersTree`, `LayerRow`, `PageFloating`, `pageActions`, controladores del canvas, Inspector y persistencia actuales; no se añaden duplicados antiguos (`PageMenus`, `PageFloatingLayer`, `NodeInspector`, `canvasCreation`, `cameraPersistence`).
  - Reglas, guías, medidas Alt, espaciado, píxeles, zoom Z, columnas y contratos de guardado: se conserva la implementación completa vigente con sus validadores, deltas, undo/redo y controles de contexto. `page.guides` sigue siendo `{axis,at}` y las columnas `layoutGrid`; no se cambian a `{id,position}`/`columns`, ni se amplían límites antiguos.
  - Se recuperan las aportaciones distintas: lista accesible y edición decimal de guías, Escape del borrador y recorte de columnas por ancestros/scrollports rotados. Se adaptan al modelo y componentes vigentes, con comprobación de contexto antes de escribir.
  - Las especificaciones antiguas 036/037 se preservan en `docs/archive/sprint6-original/`, claramente históricas. La QA vigente de Sprint 6 cubre los escenarios antiguos y añade dos estados específicos para las aportaciones recuperadas; no se duplica el harness antiguo `scripts/uiShots`.

Un merge conserva todos los commits originales como antecesores; las versiones incompatibles quedan en ese historial y su comportamiento se concilia en la implementación actual. No se hace squash ni force-push.

## Ramas locales al comenzar

| Rama | Commit inventariado |
|---|---|
| `chore/agents-polish` | `a6235ac85902cddda2ee2c6dac94526e36074046` |
| `feat/asset-provider-settings` | `c8ce9401fe502bd5f324a4eb2df165a5edcd76fc` |
| `feat/paginas-e-imagenes` | `7b202c05b13a3a09da5f1f5f0cfcd05da2180818` |
| `feat/pegar-pen` | `3757dc315e782ce322cb7278b8e82968a7e0a98c` |
| `integration/sprints-10-12` | `1330a92247622c2a524c9b86bbd904cda90f3963` |
| `main` | `1cf33efdca5b6dc64814360a9e1369c43cf0eaf1` |
| `master` | `1cf33efdca5b6dc64814360a9e1369c43cf0eaf1` |
| `optimize/app-performance` | `a0e218632ecfe31fb06b23201c5e8bb6469aaca2` |
| `perf/p99-baseline` | `6c16398042d03b33e497aa6042e4f65621303dde` |
| `perf/phase0-baseline` | `c6e8e09d50031e44d0b5f305f4000d5d242cb4f9` |
| `perf/phase1-zoom` | `f7ca4c87a261bb45e3032c5162676cd48046364a` |
| `perf/phase2-culling` | `2c1dea6f15c5b7e2ba6be79b551e1f6a9277773e` |
| `perf/phase3-commit` | `514e9de5c5446239d1fe0e872eca1462e35fd9ad` |
| `perf/phase5-persistence` | `16f44140368eced0edb0d3b5a0143daac565a832` |
| `perf/rendimiento-2026-11-28` | `abb507b400951f9712a297d486aa8b5c60249549` |
| `refactor/untangle` | `4c5d3d4dced54c15b1959f87131ee44ab39fdb54` |
| `sprint10/breakpoints-responsive` | `0bced3b1060817172e0827a9561a3dbbd75a5df0` |
| `sprint11/developer-handoff` | `fb1765a9262754458e2763674e9a034461c1b419` |
| `sprint12/ai-agents` | `1e995f98fafc29106819f8a93ee3a7260e7a692e` |
| `sprint13/colaboracion` | `d80cd6d4318d929133163a5975e65d8c83957c2e` |
| `sprint15/shadcn-registries` | `603d68fc479f808cea3862f9999807e52ea430b9` |
| `sprint16/equipos-coordinados` | `05ba2e0be933eb527ec315dad5870fe879455e70` |
| `sprint5/assets-ia` | `25dda0e39c0bdd76d1191bd3d575d3c74fb74af7` |
| `sprint6/editor-pulido` | `5ba0423c4421c455bcd6e548519106424e7033e4` |
| `sprint7-cierre-validaciones` | `b4735051af8b585d3f726233dc15bf623a11c59c` |
| `sprint7-plataforma` | `0362292be40d326f92ffa1a49a73182b861e4054` |
| `sprint8/presentar` | `3940549f6deeb4965419b66ca3c0c2fd96630b73` |
| `sprint9/estados-interactivos` | `d0cd813527952590f5f3904dcaa39de30c35e5e2` |
| `sprint9/motion` | `3940549f6deeb4965419b66ca3c0c2fd96630b73` |
| `sprint9/prototipos-interactivos` | `3940549f6deeb4965419b66ca3c0c2fd96630b73` |
| `t3/arc-ui-ux-performance` | `874aa1bef1bc6f9f27c984af22a4d9c2aa85af6b` |
| `t3/sprint-14-editor-capabilities` | `d80cd6d4318d929133163a5975e65d8c83957c2e` |

## Verificación

- Commits de integración: `73ba53d` (p99), `7335071` (Sprint 6), `e4ba98d` (dos defectos de agentes), `994aae5` (barra/reglas), `a45a420` (historia de los PR remotos).
- PR #2 y después PR #1 fusionados mediante merge, sin squash. Sus commits remotos `4044f21` y `df27faa` se incorporaron a `main`; esa fusión no cambió el árbol de código ya validado.
- Dos comentarios del PR #1 se reprodujeron con pruebas rojas: Haiku recibía esfuerzo explícito no soportado, y la rúbrica JSON dividida entre bloques quedaba en el chat. Ambos corregidos con pruebas verdes. Los dos comentarios del importador Pen ya estaban corregidos en las ramas integradas.
- TypeScript y suite completa: 4783 pruebas aprobadas, sin fallos ni omisiones. Lint: cero errores, 159 advertencias (las dos adicionales de CDP provienen del benchmark histórico recuperado). Los archivos modificados al final también pasan lint focalizado.
- Bundle dentro de topes. Smoke del benchmark core (cinco iteraciones) y del servidor (dos por escenario, más su calentamiento) completos; no se presentan como nuevos percentiles de rendimiento.
- Cuatro estados visuales pasan con documentos/perfiles aislados: `s6canvas-guides-numeric`, `s6canvas-columns-clip`, `s6canvas-guides-edit`, `s6canvas-layout-grid-camera`. Capturas inspeccionadas. Incluyen escritura decimal, Escape, edición concurrente, alta/baja, undo/redo, arrastre, teclado, pan/zoom/rotación, recorte y ausencia de ayudas en la imagen exportada.
- Una corrida inicial detectó el nombre interno `clip` como lectura cruda de propiedad del modelo. Se renombró a `clipPath` (es geometría CSS derivada); la regla de arquitectura sigue intacta.
- La QA ampliada reprodujo en el build anterior una marca de guía tapada por la barra. Se desplazó la barra 20 px cuando hay reglas; el hit target y el arrastre ahora pasan. El harness antiguo además pulsaba el minimapa para deseleccionar y comparaba `renderedRevision` entre capturas: ahora pulsa lienzo vacío y compara imagen/dimensiones/MIME.
- La auditoría por `merge-base --is-ancestor` verificó las 64 referencias de ramas locales/remotas: ninguna quedó fuera de `main`. Los 13 worktrees originales se revisaron sin cambios pendientes ni stashes; sus ramas e historiales se conservan. El checkout principal queda en `main` y `master` se sincroniza por avance directo al mismo commit.

La consolidación es de fuentes e historial Git. No reconstruye ni sustituye aplicaciones empaquetadas ni modifica documentos/perfiles ignorados.
