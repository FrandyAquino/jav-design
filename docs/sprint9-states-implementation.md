# Sprint 9.3 · Implementación y verificación local

Implementación local completa sobre `sprint9/estados-interactivos`, HEAD conservado `3940549f6deeb4965419b66ca3c0c2fd96630b73`. Solo Codex GPT 6.1 Sol medium, ejecución nativa, sin subagentes. Se aplicó ce-work en modo de retorno local; las instrucciones del usuario prevalecen sobre sus pasos de commit y sobre su tratamiento habitual de archivos sucios. No hubo staging, commits, push, merge ni publicación.

El cierre del Sprint sigue en manos del padre: **Preview independiente y revisión Astra PENDIENTES**. TASKS no se ha marcado. La evidencia de Chromium headless no acredita Electron empaquetado, Safari/Firefox, segunda pantalla, PowerPoint ni accesibilidad nativa.

## Contrato implementado

La configuración vive en `variantSet.states`, opcional y estricta. Ejemplo:

```json
{
  "axes": [
    { "id": "size", "name": "Tamaño", "values": ["sm", "lg"] },
    { "id": "state", "name": "Estado", "values": ["base", "hover", "pressed", "focus"] }
  ],
  "states": {
    "hover": { "state": "hover" },
    "pressed": { "state": "pressed" },
    "focus": { "state": "focus" }
  }
}
```

Cada mapping modifica solo los ejes declarados de la variante base de esa instancia. Se busca la combinación **exacta**, preservando los restantes; nunca se elige otra talla silenciosamente. Prioridad `pressed > hover > focus > base`; los mappings ausentes o sin combinación exacta caen al siguiente estado utilizable. El inspector y el batch avisan de combinaciones incompletas. El indicador de foco se pinta independientemente de la variante.

El inspector del conjunto ofrece selectores, quitar estados, guardar y cancelar. Desde una instancia/variante se muestra el origen y un acceso explícito al conjunto. El borrador compara la definición completa; `update.expectedVariantSet` permite repetir esa comparación bajo el candado del batch. El borrador se conserva hasta observar la confirmación del documento; una edición concurrente no se sobrescribe.

El runtime está diferido con PrototypePlayer. Proyecta árboles efímeros por ruta de instancia; reutiliza `expandInstance`, bindings y `translateInstance` de 5.2 para textos, props, overrides y slots. Conserva dimensiones propias de la instancia y permite las dimensiones heredadas de la variante. El contenido real de slots conserva un alias de su id fuente para que sus enlaces 9.1 sigan navegando. Incluye instancias suministradas dentro de slots. No cambia definiciones, documentos, revisiones ni envía ops por interacción.

Listeners delegados: hover por límites reales, sin reset entre hijos; touch no activa hover; pressed con botón principal o Enter/Espacio, liberado por up exterior, cancel, pérdida de captura, blur o invalidación. Teclado sin autorepeat ni scroll; navegación al keyup y supresión acotada del clic de compatibilidad, incluso tras abrir overlay. Tab/Shift+Tab incluyen componentes sin enlace. Los caminos semánticos conservan el host enfocado; si cambia el tipo de renderer (frame/icono), solo se restaura el host perdido. Un focusout diferido con generación distingue esa sustitución de un blur real y no actúa tras cleanup.

Overlay, navegación, volver, reiniciar y cambios de documento/revisión limpian estados y entradas pendientes. Se conservan los temporizadores y enlaces de 9.1 y el runtime Motion de 9.2. No se añadió RAF, animación, dependencia ni herramienta MCP.

## Ediciones, copias y exportación

- Renombrar un eje mantiene el id y sus mappings. Renombrar un valor remapea el valor declarado en los estados en el mismo lote.
- Quitar un eje/valor invalida el mapping completo que lo usaba y produce aviso; las restricciones existentes sobre variantes repetidas/valores en uso siguen aplicándose. Una actualización API con ejes/valores inexistentes se rechaza atómicamente: el agente debe adaptar o quitar el mapping.
- Borrar una variante puede dejar una combinación incompleta, que se conserva reparable con aviso y fallback. Repair quita mappings inválidos independientemente de los ejes válidos.
- Duplicar, pegar entre documentos y duplicar página conservan las variantes reutilizables de los conjuntos con estados. La ruta antigua de pegado/duplicación de página las degradaba a frames; se corrigió de forma acotada a conjuntos configurados. Los mappings contienen ids de ejes, no ids de nodos. Las librerías conservan configuración, prefijos, hash, actualización y bloqueos existentes.
- MCP usa `jav_batch_design`/`jav_get_nodes`, con permisos, zonas, grupos y read-only existentes. Guías actualizadas; ninguna herramienta nueva.
- HTML estático mantiene la base. HTML interactivo también mantiene la base y los enlaces; declara explícitamente en su aviso y resultado que los estados nuevos solo funcionan en Jugar. No se promete paridad HTML. Presentación y Motion no reciben interacciones del reproductor.

## Evidencia

Todo está bajo `.factory/shots/sprint9-states/implementation/`.

| Comando/check | Resultado | Evidencia |
| --- | --- | --- |
| `npm run typecheck` | PASS | `typecheck.log` |
| Pruebas focalizadas (modelo, renderer, RPC, exportación, copia y regresión) | 108/108 PASS | `focused-final.log` |
| `npm test` | 3928/3928 PASS, 11 suites, 0 omitidos | `full-tests-final.log` |
| `npx tsx scripts/check-bundle.ts --json` | PASS; inicial 636780 / 675840 bytes gzip | `bundle-final.log` |
| `git diff --check` | PASS | `diff-check.log` |
| ui-shots, ocho escenarios integrados | PASS; 0 fallos, 0 errores JS | `final-ui/report.json`, `final-ui.log` |
| ui-shots adicional para conservar capturas antes de cerrar Jugar | PASS; dos escenarios | `supplemental-ui/report.json`, `supplemental-ui.log` |
| Integridad del baseline | Sin cambios ajenos; protegidos idénticos; índice vacío; HEAD conservado | `baseline-check.json` |

Bundle: base suministrada 635026; delta +1754; margen 39060 bytes gzip. El comprobador conserva el aviso existente `INEFFECTIVE_DYNAMIC_IMPORT` de Google Fonts, sin fallos de límites.

Comando visual integrado exacto:

```sh
npx tsx scripts/ui-shots.ts --blank-docs --states states-editor-player,states-focus-replacement,states-cleanup,states-slot-links,states-draft-conflict,prototype-editor-player,prototype-invalidation,motion-editor --port 4963 --out .factory/shots/sprint9-states/implementation/final-ui
```

Se usaron exclusivamente documentos/servidores/perfiles privados temporales. No se usó Preview ni navegador manual. Un primer arranque de Chrome agotó su espera; el runner ahora conserva stderr de arranque. Las ejecuciones siguientes terminaron normalmente, sin cambiar permisos ni usar otro navegador.

### Rojo/verde observado

- `core-red.log`: el nuevo test no podía importar el módulo aún inexistente. Después, resolución y esquemas pasan en `core-green.log` y en la suite final. No se atribuye un fallo de assertion de esquema previo a implementación.
- `slots-red.log` → `slots-green.log`: las instancias proporcionadas por slots no entraban en la proyección; ahora cambian realmente de pintura y conservan el documento fuente.
- `ghost-red.log`/`ghost-red/report.json`: un clic sintético posterior al keyup cerraba el overlay recién abierto. El handler de clic se movió a bubbling y la supresión sobrevive al cambio de sesión/foco. Verde en `final-ui/report.json`.
- `focus-red.log`: cambiar frame/icono perdía el foco y la liberación del teclado. `focus-diagnostic/focus-replacement-dom.json` mostró focusout durante la sustitución. Se corrigieron identidad de teclado, restauración puntual y blur por generación. Verde y DOM en `final-ui/focus-replacement-dom.json`; captura real en `supplemental-ui/states-focus-renderer.png`.
- `lifecycle-tests.log`: el pegado eliminaba `reusable`, dejando el conjunto sin variantes utilizables. Se corrigió la conservación acotada de variantes; verde en `copy-tests.log`, `focused-final.log` y la suite final.
- `ui-red`/`ui-red.log` documentan un error inicial de quoting del selector del fixture; **no** se contabiliza como defecto del producto. Se corrigió el fixture antes de las corridas finales.

Las pruebas comprueban pintura/resolución real, no solo flags. El escenario principal mide tamaños 160/240 px, colores base/hover/pressed/focus, entrada entre hijos, liberación exterior, teclado mantenido, Tab/Shift+Tab, independencia anidada, foco DOM estable, overlay único y cero ops/documento idéntico. El escenario frame/icono verifica además sustitución real de renderer. Los slots comprueban navegación por puntero y teclado con ids efímeros. Cleanup comprueba configuración incompleta, reinicio con tecla pendiente, volver/navegar y cierre por revisión. Regresiones existentes cubren hover/delay/overlay, cambio de documento y Motion.

**Eventos reales CDP:** movimiento, botones, up exterior, Enter/Espacio/autorepeat/keyup y Tab/Shift+Tab. **Simulados explícitamente:** pointercancel, lostpointercapture, touch, blur de ventana, clic de compatibilidad y rechazo de fullscreen del escenario previo. No equivalen a hardware táctil ni fullscreen nativo. Se inspeccionaron desde disco capturas de configuración y pintura, incluido pressed final, el renderer icono enfocado y el overlay de slots, dentro del alcance local autorizado.

## QA independiente del padre

Fixture reutilizable: `.factory/shots/sprint9-states/implementation/final-ui/states-fixture.jav`. Contiene únicamente datos sintéticos. Cargarla mediante importación en una instancia con `JAV_DOCS_DIR` y `JAV_PRIVATE_DIR` privados; no copiarla a documents reales. El runner cierra sus servidores temporales al terminar.

1. Seleccionar `Botones` (`states-set`), abrir Configurar estados; confirmar ejes parciales y guardar/quitar un estado. Probar el panel de 320 px. Desde `Pequeño`/`Grande`, comprobar el acceso explícito al conjunto.
2. Seleccionar `Estados · inicio` (`states-screen`) y Jugar. Comparar base gris, hover azul, pressed rojo y focus violeta con contorno cian. Los botones tienen tamaños distintos; las dos instancias anidadas deben responder por separado.
3. Mantener un botón, salir del área y soltar. Probar Enter/Espacio mantenidos, Tab/Shift+Tab y volver al componente. El botón pequeño abre un único overlay; Enter vuelve una vez. Reiniciar y salir deben limpiar pressed.
4. Para las variantes de renderer y enlaces de slots, reutilizar los escenarios `states-focus-replacement` y `states-slot-links` de `scripts/shots/sprint9States.ts`, que describen el batch sintético exacto. Validarlos de forma independiente en Preview según las reglas del padre.
5. Verificar sin ops durante Jugar; ejecutar aceptación/revisión Astra antes de marcar TASKS o crear un commit.

Capturas útiles (los PNG con el mismo nombre que el escenario son capturas finales del runner y pueden mostrar el editor tras Salir):

- `final-ui/states-inspector-draft.png`: configuración en 320 px.
- `final-ui/states-base.png`, `states-hover.png`, `states-pressed.png`, `states-focus.png`, `states-nested.png`, `states-overlay.png`: reproducción real.
- `final-ui/states-incomplete.png`, `states-draft-conflict.png`: combinaciones ausentes y borrador concurrente.
- `supplemental-ui/states-focus-renderer.png`: renderer icono enfocado tras soltar teclado.
- `supplemental-ui/states-slot-overlay.png`: overlay abierto desde contenido de slot.
- `final-ui/prototype-overlay.png`, `motion-middle.png`, `motion-conflict.png`: regresión 9.1/9.2.

## Archivos bajo responsabilidad de esta implementación

La lista no atribuye al subagente todo el diff contra HEAD: varios archivos ya contenían WIP 9.1/9.2. El manifest/patch original permanece intacto. Lista completa también en `implementation/owned-files.json`:

- Modelo: `src/core/model/interactiveStates.ts`, `types.ts`, `schema.ts`, `componentVariants.ts`.
- Operaciones/resolución: `src/core/operations/variantEdit.ts`, `ops.ts`, `edit.ts`; `src/core/render/resolve.ts`.
- Exportación: `src/core/export/prototypeHtml.ts`.
- Inspector: `src/editor/features/inspector/InteractiveStatesSection.tsx`, `Inspector.tsx`.
- Reproductor: `src/editor/features/prototype/interactiveRender.ts`, `interactiveEvents.ts`, `PrototypePlayer.tsx`.
- Guías: `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`.
- Capturas: `scripts/shots/sprint9States.ts`, `scripts/ui-shots.ts` (registro y diagnóstico de Chrome).
- Pruebas: `tests/fixtures/interactiveStates.ts`, `tests/core/model/interactiveStates.test.ts`, `tests/editor/features/prototype/interactiveRender.test.ts`, `tests/server/api/interactiveStatesRpc.test.ts`, `tests/core/export/prototypeHtml.test.ts`.
- Entrega: este informe y `docs/sprint9-states-implementation-result.json`.

No se editaron AGENTS, TASKS, informes previos protegidos, documents/adjuntos reales, configuraciones globales, credenciales ni permisos. No se añadieron dependencias ni cambios de Sprint 10/16. No hay bloqueos de implementación pendientes; quedan las puertas independientes de aceptación indicadas al principio.
