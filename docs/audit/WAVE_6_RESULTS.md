# Sexta ola · 22 de diciembre de 2026

Se integraron S16 y S19 en el árbol local de `main` sobre `9ef0963351351f56c426b7a47a61da66b2044d74` y las cinco olas anteriores sin commit. Las dos áreas se trabajaron en paralelo con propiedad separada de archivos. Los bancos se ejecutaron por separado en copias temporales. No hubo cambios de dependencias ni de lockfile, publicación o llamadas de la aplicación a modelos reales.

**Resultado.** El primer uso de herramientas en web compilada cumple los objetivos locales de S19. La vista lejana de S16 requiere menos elementos de marcado y menos tiempo de React en los ejemplos compatibles. La verificación interactiva de S16 sigue pendiente. [Tracker](SESSION_TRACKER.md) · [Recetas](benchmarks/README.md) · [Huellas y controles](evidence/wave6/checks.json).

## S16

### Composición y tamaño

En el ejemplo de 50.000 nodos con zoom al 5 %, la base dedicó 4,77 ms de mediana a resolver las raíces y 139,85 ms a generar el marcado de sus descendientes y raíces. La consulta ya descartaba las raíces lejanas. Se mantuvo ese algoritmo y se concentró el cambio en la construcción de los descendientes.

[Resultados íntegros](evidence/wave6/canvas.json). React de producción en Node. Un calentamiento excluido y 20 repeticiones por versión y escenario. Se reconstruyó y validó cada fixture antes del tramo medido. Las series de base y candidato fueron consecutivas por versión, sin alternancia. Las cifras de tiempo usan rango más cercano y se expresan en ms. La columna de elementos incluye también los nodos de marcado auxiliares de estas escenas.

| Escena | Elementos base → candidato | SSR base p50 / p95 / peor | SSR candidato p50 / p95 / peor |
|---|---:|---:|---:|
| 50.000 nodos, 5 % | 26.000 → 5.200 | 139,85 / 183,91 / 220,74 | 17,69 / 24,46 / 26,23 |
| 50.000 nodos, 100 % | 640 → 640 | 2,62 / 5,80 / 6,15 | 2,48 / 2,85 / 3,07 |
| Frame con 10.000 rectángulos, 5 % | 10.001 → 159 | 42,51 / 51,50 / 53,34 | 1,21 / 1,68 / 2,17 |
| Frame con 100 secciones, 5 % | 10.101 → 791 | 51,07 / 75,37 / 92,59 | 4,26 / 5,74 / 6,08 |

En la vista al 5 % del primer caso se conservaron las 2.600 raíces y las 23.400 filas de texto. El número de elementos de marcado se redujo un 80 % y la mediana de generación de HTML un 87,35 %. En el ejemplo por secciones se mantuvieron individuales todas las hojas bajo auto layout, rotación, desenfoque de fondo o scroll. En la versión plana se comprobaron los 10.000 rectángulos, sus coordenadas y dimensiones, en 79 trazados.

### Cuándo se recupera el detalle

A zoom de hasta 10 %, una rama fija, libre y recortada puede representar texto regular como líneas preformateadas o rectángulos opacos de igual color como trazados SVG. Las hojas siguen en el modelo y el árbol de capas. Las filas con estilos distintos, texto variable o multilínea y los subárboles incompatibles mantienen sus elementos individuales. La primera medición de viewport evita construir toda una página grande para descartarla justo después. Si el encuadre completo se puede resolver con el modelo, se calcula antes de la primera pintura.

Las revisiones detectaron que el hover podía volver a abrir una raíz entera y que abrir un lote podía cerrar otro superpuesto. La ruta de impacto restituye el lote bajo el puntero, conserva las hojas superpuestas y vuelve a consultar la pila. El recuadro con modificador mantiene el ámbito al extenderse, retraerse y volver a extenderse. Las solicitudes de detalle, selección y edición fuerzan el árbol ordinario. Las pruebas de Canvas en SSR verificaron las rutas de selección, hover, texto, parches, presencia, montaje individual, región, página e interacción.

**Alcance pendiente.** Los tiempos de SSR no miden la mayor tarea de apertura del navegador ni la presentación de cuadros. Queda por comprobar la reducción de al menos 40 % de dicha tarea y 50 % de elementos montados, pan p95 de hasta 20 ms, carga tardía de fuentes, fidelidad de texto y recorte, hit preciso, scroll y píxeles exportados. La vista general puede tener diferencias de rasterización. Un gesto o captura que exige muchas hojas individuales puede volver a tener un coste alto. Se adaptaron los fixtures de escala y frame gigante a Node. Los controles gráficos originales y las capturas de UI no se ejecutaron.

Para comparar o revertir el nivel de detalle sin cambiar el documento, usar `localStorage["jav.overviewDetail"] = "off"` y recargar. Eliminar la clave para recuperar el comportamiento predeterminado.

## S19

### Primera herramienta

[Referencia inicial de cuatro pares](evidence/wave6/reference.json) · [Veinte pares alternados por condición](evidence/wave6/mcp.json). Cada muestra abre un proceso independiente mediante el SDK MCP, enumera las herramientas y pide una lectura de estado concisa al servidor local. Se mide desde antes de conectar hasta recibir esa lectura. Se excluye el arranque del servidor. La condición de cinco clientes tiene 100 mediciones por ruta distribuidas en 20 grupos. Los clientes de un mismo grupo comparten carga.

| Clientes | Fuente p50 / p95 / peor, ms | Compilado p50 / p95 / peor, ms | Reducción mediana |
|---|---:|---:|---:|
| 1 | 172,77 / 181,29 / 210,74 | 121,63 / 124,36 / 124,73 | 29,6 % |
| 5 | 229,71 / 250,19 / 256,67 | 151,61 / 164,86 / 169,90 | 34,0 % |

El tiempo mediano hasta el último cliente del grupo de cinco pasó de 243,67 a 161,22 ms. El p95 pasó de 254,59 a 168,61 ms. Se superó el objetivo de 25 % en la mediana por cliente y el p95 mejoró en ambas condiciones. El resultado no mide tiempo de razonamiento ni latencia de una generación real.

### Recorrido de escritura y vigencia

[Control de integración](evidence/wave6/wire.json). Un CLI de prueba recibió el comando real que el servidor entregó a cada conversación. Se verificó una escritura individual y cinco simultáneas en cuatro escenarios. En cada uno se comprobaron seis hilos, seis revisiones distintas y el contenido recibido por WS. Hubo un proceso y una firma por participante. En desarrollo se usaron fuentes. La compilación existente y la preparación durante el inicio usaron el paquete. Un directorio de salida enlazado obligó a volver a las fuentes.

Los tiempos de servidor disponible fueron 368,2 ms en DEV, 434,2 ms al verificar una compilación existente, 465,4 ms al preparar el MCP y 352,6 ms al usar la reserva. Una ejecución por modo, sin atribuir las diferencias exclusivamente a la compilación. La preparación de `npm start` genera el artefacto y fija su huella en una sola compilación. La comparación de un paquete preexistente sí requiere una compilación en memoria para verificar su origen.

La revisión incorporó comprobaciones de manifiestos y paquetes que aparecen en directorios más cercanos. Las pruebas de Node cubrieron cambios en fuentes, lockfile, resolución de módulos, bytes alterados, enlaces, permisos, catálogo y esquemas, identidad, cancelación HTTP y cierre. El registro externo mantiene el comando de fuentes. No se comparte el proceso entre turnos. El servidor sin las opciones web conserva la ruta previa.

## Verificación

Pasaron typecheck, la compilación web, la generación de los archivos de escritorio con esbuild y la suite de Node. Se usaron el precargador y el patrón de `npm test` con un límite de cuatro procesos. De 6216 pruebas, 6157 pasaron, 59 se omitieron y fallaron cero. ESLint terminó sin errores y con dos advertencias de hooks que ya existían en la base. Vite mantuvo la advertencia sobre la importación estática y dinámica del catálogo de Google Fonts. No se cambiaron las dependencias.

Apple M5 arm64, macOS 27.0.1 y Node 24.22.2. Revisiones independientes OpenAI del lienzo, del MCP web y de la integración. La web local, su proxy y el servidor respondieron HTTP 200. Las pruebas bloquearon la ejecución de aplicaciones gráficas. Compilar la entrada de escritorio con esbuild solo comprueba la generación de los archivos. No se abrió Chrome ni Electron. No se inició la séptima ola.
