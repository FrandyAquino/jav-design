# Selección múltiple: diagnóstico y corrección

Base `72decbd`. Tres agentes investigaron entrada, geometría y suscripciones; una revisión independiente verificó la solución. La persona confirmó lentitud durante el recuadro y después de seleccionar, incluso con cinco frames.

## Causas verificadas

- Inspector, contornos y detalle de exportación resolvían cada seleccionado mediante recorridos globales repetidos. El perfil de 800 raíces mostró ~119 ms propios en DFS; `multiState`, `transformableIds` y `alignBlocker` eran consumidores principales. El índice nuevo es exclusivo de snapshots inmutables del editor.
- En la copia real, el inspector volvía a expandir las instancias al cambiar la selección. El perfil del primer candidato aún atribuía ~58 ms a `multiState/findResolved` durante el recuadro. Se conservó la expansión canónica y se cacheó por documento e ID, sin tocar límites.
- Seleccionar un componente activaba `ComponentPropsSection → addPropBlockers → firstSwapCandidate → swapCandidates`: cada candidato reconstruía su comprobador de ciclos. Ahora comparten uno durante esa consulta, descartado antes de cualquier consulta posterior. Un test sobre el mismo documento mutable protege esta frontera.

Se conservan la geometría DOM, el montaje de raíces seleccionadas, la confirmación del contorno antes de paint y el ciclo de borradores del inspector. Las acciones siguen revalidando con las consultas canónicas.

## Comparación final

Copia privada fija de un documento real, 35 raíces en la página activa y 7901 nodos montados contando expansión de instancias. Se conserva el orden original de páginas. Chrome headless, producción, mismo servidor, viewport y fuentes offline; cuatro sesiones independientes en orden B/C/C/B. La copia del documento no se incluye en git.

| Trabajo JavaScript acumulado por gesto | B1 | C1 | C2 | B2 |
|---|---:|---:|---:|---:|
| Seleccionar cinco frames mediante etiquetas | 120 ms | 74 ms | 65 ms | 116 ms |
| Mover el puntero con esos cinco seleccionados | 37 ms | 20 ms | 19 ms | 34 ms |
| Seleccionar las 35 raíces con recuadro | 272 ms | 61 ms | 74 ms | 286 ms |

Promedios: seleccionar cinco 118 → 69,5 ms; hover 35,5 → 19,5 ms; recuadro 279 → 67,5 ms. El coste total de CPU también incluye pintura, navegador y otros trabajos: seleccionar cinco 290 → 239 ms y recuadro 556,5 → 386 ms. No son porcentajes globales de velocidad de la app.

El recuadro pasó de cuatro cuadros >33 ms por corrida a ninguno; máximos 52/59 ms frente a 20/31 ms. La selección inicial aún produjo un cuadro >33 ms: 64–68 ms en base, 43–55 ms en candidato. El montaje de contenido fuera de vista y la pintura de documentos complejos siguen siendo candidatos futuros, sin promesa de 60 FPS universal. No se presenta Chrome como aceptación nativa.

Datos: [multi-selection-evidence](multi-selection-evidence/). Reproducción: `npx tsx scripts/benchmark-multi-selection.ts --doc <copia-privada> --page 1 --selected 5 --dist <bundle> --out <reporte.json>`. `--dev --profile` sirve para atribución, nunca para comparar tiempos con producción.

## Controles de la medición

- Se exige la selección esperada antes de aceptar una fase; no se cuentan gestos que no seleccionaron.
- Se descartó un primer recuadro que empezaba sobre la barra de herramientas.
- Un intento de 20 etiquetas se rechazó porque una estaba tapada; no se acredita como una prueba completada de 20 selecciones individuales.
- La revisión detectó un rAF residual entre fases. Se corrigió con estado local por fase y cancelación explícita y se repitió toda la comparación final anterior.
- El documento activo se consultó en lectura y se copió a una carpeta privada. Ninguna medición editó el documento ni el perfil habitual de la persona.

## Verificación y paquete

Typecheck, 4758 pruebas, lint sin errores (157 advertencias previas), bundle, tres capturas y regresiones Chrome de contorno (13/13) y cancelación/contexto (12/12) pasan. La revisión independiente no encontró defectos de producto; corrigió y revalidó el muestreador rAF antes de las corridas publicadas.

Se generó un paquete separado en `release/multi-selection/mac-arm64/Jav Design.app`, con firma ad hoc, hashes de recursos y recibo `release/multi-selection/receipt.json`, para conservar la instancia habitual abierta. En Electron empaquetado se completaron las fases de selección de cinco, reposo, hover y recuadro, pero hubo una pausa inicial de 219 ms. Sus tiempos no se mezclan con los de Chrome.

La repetición nativa del arrastre no queda certificada: llegaron eventos de puntero ajenos a la secuencia CDP (movimientos con botones a cero mientras el gesto sintético seguía pulsado) y se perdió la captura. El control con una copia del paquete anterior también recibió esos eventos y falló. Se conserva la cancelación al perder captura; no se relajó el producto ni la aserción para obtener un pase. Hace falta repetir esa aceptación sin interferencia de entrada física.
