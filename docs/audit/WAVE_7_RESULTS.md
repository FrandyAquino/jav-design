# Séptima ola · 24 de diciembre de 2026

**S17 y S18 quedan en revisión.** Integración local sobre `main` en `0e8d2310a5d8ab0221e04918fdfe85066887d05f`, con las seis olas previas. El trabajo de capas existente se conservó en las copias de prueba. No se tocaron documentos del usuario ni dependencias. Sin commit, despliegue, navegador, Electron ni llamadas de la aplicación a proveedores reales.

[Tracker](SESSION_TRACKER.md) · [Reproducción](benchmarks/README.md#ola-7--solo-node) · [Controles y huellas](evidence/wave7/checks.json)

## S17

**Se conserva la medición directa del producto.** El banco atribuye las lecturas de cajas a la ubicación del código, el cuadro, el mundo y una revisión observada. Separa cambios de DOM, scroll, fuentes, carga y tamaño. Las escrituras pendientes se comprueban también antes de leer. Una coincidencia no garantiza que el resultado pueda reutilizarse. Animaciones y cambios en CSSOM pueden alterar la geometría sin que medie una notificación.

[Datos de geometría](evidence/wave7/geometry.json). Node 24.22.2, Apple M5, macOS 27.0.1 arm64. Control A/A de dos recorridos sin cambio de algoritmo. Un calentamiento excluido y 20 pares alternos. Tiempos de pared en ms, mediana / p95 / máximo por rango más cercano. La pasada de atribución se hizo aparte. Las cantidades son por versión y coinciden en ambas.

| Recorrido | Base | Candidato | Lecturas repetidas / total |
|---|---|---|---|
| Medir una raíz invalidada por texto | 0,143 / 0,233 / 0,514 | 0,152 / 0,248 / 0,782 | 20 / 38.120 (0,052 %) en 20 raíces medidas |
| Lazo de 24 movimientos y 400 raíces | 0,739 / 0,924 / 1,045 | 0,738 / 0,931 / 1,365 | 24 / 9.648 (0,249 %) en un gesto |

El primer recorrido invalida dependencias con `applyOps` y cronometra `measureRoot` sobre 1.905 elementos sintéticos. Las lecturas coincidentes corresponden a la raíz en `cullMeasure.ts`. El segundo ejecuta `canvasPointerMove` con un cuadro por movimiento y confirma 400 seleccionados. Se repite la medida del viewport. La atribución fue del 100 % en esas rutas. El coste de layout, los efectos concurrentes de los overlays y las lecturas durante el resto del cuadro quedan fuera. El p95 de texto varió más del 5 % aun con el mismo algoritmo. Esta serie no acredita estabilidad de latencia ni ahorro de CPU.

Se añadió `--geometry` a los dos bancos interactivos. La revisión independiente llevó a exigir cobertura ≥90 %, comprobar la llegada del texto de cada operación, separar la salida del informe de latencias y medir el desplazamiento acumulado respecto de la primera caja. Antes de considerar una caché, verificar en navegador ≥25 % menos lecturas y ≥10 % menos CPU en 20 pares, desfase ≤1 px y regresión p95 ≤5 %. La sonda modifica los tiempos y debe permanecer fuera de la corrida de latencia.

## S18

**El cambio de destinos conserva las reservas comunes.** La base ya agrupaba los ids, conservaba la etiqueta de React y elegía el color del lector. Persistía una liberación de todo el lote al cambiar el conjunto. La nueva reserva sustituye los ids en una publicación, mantiene un observador por ámbito activo y no afecta a la confirmación de capturas.

[Componente montado](evidence/wave7/lifecycle.json). React DOM en producción, árbol XML en memoria, cajas y cuadros controlados. Un ciclo de 24 estados alternando uno y cinco destinos en cada versión.

| Observación | Base | Candidato |
|---|---:|---:|
| Publicaciones del registro de montaje | 47 | 24 |
| Publicaciones intermedias sin f0 | 23 | 0 |
| Instancias de ResizeObserver de presencia | 24 | 1 |
| Etiqueta de f0 conservada | Sí | Sí |
| Coordenada superior con el frame en y=120 | 120 px | 72 px |

No se observó desmontaje de la etiqueta de la base en este control. Los huecos se reprodujeron en el registro de reservas. El candidato conservó el mismo polígono, retiró la animación al reducir movimiento, siguió un desplazamiento de 20 px, apagó el escaneo al terminar y liberó las reservas al desconectar y al caducar. Al recuperar una capa ausente, retiró el aviso accesible. Esto no demuestra que hubiera 23 parpadeos visibles ni acredita la pintura actual.

[Ensayo de reservas y marcado](evidence/wave7/scan.json). En 30 pares con un calentamiento excluido, el ciclo sintético de 24 estados reprodujo las mismas cantidades de publicaciones y huecos. Mediana / p95 / máximo en ms para la secuencia completa, incluida la comprobación de los ids, 0,084 / 0,337 / 1,121 en la base y 0,015 / 0,049 / 0,052 en el candidato. Sin Canvas adjunto ni espera de montaje.

| Destinos | Procesar inicio y cierre y producir ambos marcados en el candidato, ms p50 / p95 / máximo |
|---|---|
| 1 | 0,038 / 0,212 / 0,263 |
| 5 | 0,053 / 0,089 / 0,148 |
| 12 | 0,096 / 0,321 / 0,852 |

Son 30 repeticiones por tamaño con cajas conocidas y React SSR de producción. No incluyen WebSocket, planificación de cuadros, cálculo de estilos, rasterización ni pantalla.

El borde fino deja el contenido sin sombreado. La actividad real de lectura modula la opacidad cuando se permite movimiento. Una etiqueta exterior resume el grupo y prioriza al lector. Si no cabe, se conserva el texto para tecnologías de asistencia. El integrador trasladó el montaje diferido a `Overlay` para reutilizar las cajas de las raíces con etiqueta, incluidas las vecinas sin actividad. Se amplió la limpieza en `net.ts` tras detectar que un destello podía sobrevivir a una desconexión. Se probaron cinco escrituras en una raíz, instancias, cambio de página y cierre del transporte. La posición se decide con rectángulos conservadores. La última revisión añadió las cajas de textos y notas raíz a las zonas de exclusión mientras hay presencia, sin darles título. Esto añade lecturas de los elementos montados de esos tipos durante la actividad. En zonas densas pueden ocultarse etiquetas y no se comprueba cada control flotante.

### Coste de colocar las etiquetas

[Medición del algoritmo de colocación](evidence/wave7/labels.json). Se colocaron las 12 etiquetas en cada una de 30 repeticiones por tamaño, tras tres calentamientos. Los obstáculos se distribuyeron dentro de los frames para que hubiera hueco arriba y el algoritmo tuviera que comprobar cada vecino. Las cajas ya estaban calculadas. Este ensayo aislado excluye la consulta del DOM y no equivale a abrir un documento de ese tamaño.

| Cajas vecinas | p50 ms | p95 ms | Máximo ms |
|---:|---:|---:|---:|
| 100 | 0,016 | 0,286 | 0,299 |
| 1.000 | 0,063 | 0,115 | 0,208 |
| 5.000 | 0,313 | 0,538 | 0,564 |
| 10.000 | 0,581 | 0,676 | 0,677 |
| 50.000 | 2,995 | 3,735 | 4,075 |

El coste depende de las cajas visibles y las posiciones que se prueban. En una escena densa con varios huecos ocupados puede ser mayor. El perfil de navegador deberá separar este coste del de medir textos y notas.

## Verificación local

Pasaron el control de tipos y la compilación web y MCP. La suite del proyecto en Node con cuatro procesos concurrentes registró 6.407 pruebas, 6.348 aprobadas, 59 omitidas, cero fallidas y cero canceladas. Se restringieron explícitamente navegador, escritorio y acceso al llavero. ESLint sobre el código de la ola y los diagnósticos terminó sin errores. Reproduje en la base el aviso de dependencia de `useMemo` en `Canvas.tsx`. Vite informó de una importación dinámica ineficaz de `googleFonts.ts`. El editor local y las rutas de salud del proxy y del servidor devolvieron HTTP 200. Las huellas de las 16 rutas de código y pruebas coinciden con la copia de verificación. Los seis cambios locales previos conservaron sus bytes.

Se revisaron por separado S17, S18 y la integración con modelos OpenAI. El [estado de las 19 sesiones](SESSION_TRACKER.md) recoge 6 verificadas y 13 en revisión. La séptima ola es la última del plan.

## Verificación pendiente

La matriz preparada para un navegador comprueba continuidad del polígono, tiempos por llamada, movimiento reducido, captura limpia, agrupación de cambios y reconexión. Sigue sin ejecutarse. Falta verificar p95 desde la recepción hasta el DOM ≤40 ms para 1–5 destinos y <100 ms para 12, continuidad visible, igualdad de capturas, DPR 1/2, viewport pequeño, rotación, scroll anidado y lectura con tecnología de asistencia. Una llamada puede completarse antes de la primera pintura. El editor no debe prolongarla para simular actividad.

Para revertir la señal animada basta con retirar la modulación de opacidad manteniendo el polígono y la fase real. Las pruebas de geometría se pueden retirar sin migración de datos. Los cambios de reserva, etiquetas y limpieza no alteran el protocolo ni el historial de los documentos.
