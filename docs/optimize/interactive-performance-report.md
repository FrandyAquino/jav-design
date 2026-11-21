# Rendimiento interactivo, conversaciones y agentes

Base de esta ampliación: `3b5dc8b`, posterior a las mejoras de carga inicial. Código: `717fce5` (transporte/equipos) y `5352dfd` (renderer/interfaz/aceptación). Siete subagentes de ingeniería y revisión, exclusivamente OpenAI, con trabajo paralelo y mediciones pesadas serializadas. El usuario confirmó lentitud en navegador y escritorio.

## Alcance real

Se midieron los flujos indicados: crear y editar con agentes, muchas capas/frames/componentes, conversaciones largas, escritura de prompts y agentes simultáneos. Una inspección de solo lectura encontró un documento local de 8,74 MiB con 14.771 nodos, 425 componentes, 496 instancias, 18 raíces y dos páginas. No se copiaron su texto ni sus diseños a proveedores: la carga representativa es sintética, con los mismos recuentos de tipos, 5.752 auto-layouts, sombras/blur y raíz máxima de 1.931 nodos. Los documentos originales y sus adjuntos no se modificaron.

## Causas encontradas y correcciones

| Ruta | Coste anterior | Corrección |
|---|---|---|
| Edición | Cada NodeView observaba todo el documento; una edición ajena despertaba miles de nodos | Recursos de estilo tipados, dependencias de instancias y una suscripción compartida que ignora cámara/chat |
| Frames | Los hijos se reconciliaban al mover el padre; las etiquetas cambiaban miles de estilos por pan | Identidad de hijos preservada tras validar deltas, elementos hijos memoizados y traslación compartida de etiquetas |
| Componentes | Toda instancia se expandía ante cualquier revisión | Índice inmutable del editor y dependencias de componentes, swaps/defaults/overrides/slots; caso anidado detectado por revisión y corregido |
| Panel de página | Deduplicación cuadrática de colores; perfil atribuía ~53 ms a una rutina | Set lineal y dependencias limitadas de paletas |
| Fuentes | Cada edición reexpandía cientos de instancias; ~42 ms de búsquedas en la carga mixta | Lectura compartida por dependencias tipográficas, aliases y modos; geometría/color ajenos no vuelven a expandir fuentes |
| Conversaciones | Historial completo retransmitido en cada fragmento, objetos de mensajes siempre nuevos | Deltas negociados con revisiones, cabeceras parciales/eliminaciones y recuperación completa; identidades estables |
| Chat/teclado | Actualizaciones de fondo repintaban conversación/compositor; scrollHeight forzado por tecla | Suscripción al hilo activo, mensajes/grupos/compositor memoizados, selección estable y field-sizing nativo con fallback JS |
| Presencia/equipos | Se abortaban y rematerializaban marcas por cada actualización de chat | Descriptores semánticos estables; la presencia pasa de 1/60 a 60/60 frames visibles en todas las muestras |
| Estado del equipo | Cada evento clonaba/publicaba todo el estado | Publicación al cambiar datos o heartbeat de 1 s, manteniendo todos los controles de presupuesto |
| Confirmación de envío | Un texto igual en otra conversación/ventana podía confirmar el envío equivocado | Solo recibos del servidor con el ref correcto; rechazo recupera borrador, skill y adjunto |

## Documento mixto representativo

Medianas de CPU del renderer en milisegundos, cinco ediciones por caso y versión. Son recursos consumidos, no latencia completa ni tiempo de pensamiento del modelo. La comprobación espera recepción real del documento y comprueba la pintura resultante. Browser y Electron se comparan por separado.

| Acción | Navegador antes | Navegador después | Electron antes | Electron después |
|---|---:|---:|---:|---:|
| Editar una capa | 304.9 | 21.8 | 387.0 | 25.6 |
| Mover un frame | 264.2 | 27.1 | 351.2 | 31.8 |
| Editar otra página | 260.8 | 11.2 | 346.8 | 13.8 |
| Editar un componente | 261.0 | 15.2 | 364.8 | 17.3 |
| Cambiar variables globales | 275.8 | 106.2 | 360.3 | 119.4 |
| Cambiar el tema del frame | 285.9 | 96.6 | 364.0 | 114.0 |

En la prueba de 10.000 descendientes ordinarios, los renders NodeView pasaron de 10.001 a 2 para una edición local y a 0 para una edición ajena. Las matrices de instancias y conjuntos de variantes también verifican cambios de componente, variables y tema. El contador de fibras se ejecuta por separado: no se mezclan sus tiempos con la medición CPU.

## Conversaciones y trabajo simultáneo

Seis hilos de 400 mensajes, canvas de 10.000 nodos, 60 actualizaciones por caso. Los snapshots completos se inyectan en el manejador del cliente conectado para aislar la interfaz y compararla con el editor antiguo; este benchmark no mide publicación ni tráfico de red. Los deltas reales tienen pruebas independientes y aceptación con Codex.

| Carga | Navegador antes | Navegador después | Electron antes | Electron después |
|---|---:|---:|---:|---:|
| Un agente en otra conversación | 453.3 | 259.8 | 483.7 | 214.6 |
| Streaming de la conversación visible | 607.1 | 435.7 | 723.0 | 453.4 |
| Seis hilos intercalados | 442.2 | 246.1 | 475.6 | 227.3 |
| 60 entradas sobre un prompt de ~12k caracteres | 568.1 | 400.3 | 715.0 | 427.7 |
| 60 actualizaciones de seis hilos + 10 ediciones | 3529.8 | 1012.0 | 3962.0 | 1018.3 |

En navegador y Electron, la presencia se mantuvo en 60/60 frames después del cambio, frente a 1/60 antes, en todas las muestras. El campo conservó texto, límites de altura y borrador al cambiar de hilo; las lecturas JS de scrollHeight durante 60 entradas bajaron de 60 a 0. La reserva JS de autogrow también fue comprobada.

## Muchos frames

1.000 frames / 10.000 nodos, 30 movimientos reales de cámara, tres sesiones por versión. Se verifican desplazamiento, contenido y geometría.

CPU mediana: navegador **1253.9 → 596.2 ms**; Electron **740.6 → 381.0 ms**.

La prueba de atribución sustituyó solo Overlay por la versión anterior dentro del mismo árbol: la mediana bajó 42%, con una primera pareja neutral y dos favorables. Las mutaciones de estilos de etiquetas bajaron de 58.470 a 802 (incluido el contenedor compartido). No se reintrodujo la caché geométrica descartada en la ronda anterior: siguen midiendo el DOM real. Doce estados comparan geometría, nombres, colores, tipografía e interacción; cero píxeles distintos dentro de las regiones de etiquetas.

## Transporte y límites

Siete pares alternados, seis agentes, 400 mensajes por hilo y 120 actualizaciones, preservando exactamente el resultado:

- Sin cola larga: CPU de snapshot/serialización/parse/aplicación **87,10 → 15,23 ms**; bytes acumulados **114.782.318 → 314.340**.
- Con cinco prompts de 105.000 caracteres y un plan: **130,79 → 14,14 ms**; **190.527.398 → 314.340 bytes**.
- 1.200 eventos de equipo: **1.201 → 73 publicaciones**, **51,24 → 3,26 ms** de clonación/serialización, manteniendo **1.200 controles de presupuesto** y el mismo estado final.

Clientes antiguos siguen recibiendo snapshots; conexiones nuevas, revisiones perdidas, reconexión y backpressure recuperan el estado autoritativo. No se recortó el historial ni el texto. Hay pruebas de respuesta completa de 150k caracteres y dos WebSockets reales.

## Validación final

- Typecheck y **4.250 pruebas**, cero fallos/omitidas, con concurrencia 4. Se conservan límites de arquitectura, permisos y bundle.
- Bundle inicial final: **466.932 bytes gzip**, bajo 675.840; la reducción de kits de la ronda anterior se conserva.
- 23 escenarios UI cubren temas/instancias, fuentes/texto, máscaras, variantes/slots, responsive, prototipos/estados, motion, tablas/gráficos/dibujo/minimapa, grupos/colas/checkpoints/equipos.
- El escenario antiguo agent-group-canvas fallaba también en la base: esperaba cursores, pero Sprint 16 ya emitía presencia por frame. Se corrigió el fixture para abrir el documento fijo del grupo y comprobar tanto la presencia actual como la heredada. Se repitió después de s14-data; no se debilitó la guarda de zonas. Las otras 22 pruebas habían pasado.
- **50/50 controles** de virtualización, materialización, fuentes, componentes, scroll y exportaciones por píxeles. **12 escenarios** de geometría/píxeles de etiquetas.
- **15 controles de envío** en la app empaquetada: igualdad de prompts entre hilos/ventanas, orden de recibos/snapshots, rechazo/restauración, misma imagen en el reintento, errores tardíos y ausencia de duplicados. No ejecutan modelos.
- Electron **44.10.0**, Chromium **152**, macOS **arm64**, artefacto real con servidor embebido y entorno temporal. Se verifican puerto y binario propietarios, HTML servido desde el paquete, sandbox, cierre de app/servidor y limpieza.
- **Codex real en la app empaquetada**, gpt-6.1-sol medium: llamada MCP, respuesta visible, seis frames incrementales recibidos, persistencia/reapertura y cero procesos huérfanos.
- **Equipo Codex real**, iniciado por UI: dos trabajadores solapados ~61 s, propuestas aplicadas, revisión completada y controles launch/status/message/stop/revert comprobados. Esta ejecución no ejercitó resume ni archive satisfactorios. Todos los modelos ejecutados fueron OpenAI; fixtures de otros proveedores no ejecutaron esos modelos.
- Revisión independiente de protocolo/recuperación, invalidación de renderer/fuentes y memoización/UI/procesos nativos. Los hallazgos concretos se reprodujeron y corrigieron.

## Alcance de las cifras y entrega

Los diseños de carga son sintéticos, aunque la mezcla grande deriva de recuentos locales reales. Roboto trabaja offline como fallback para no medir Internet; no es aceptación de fidelidad de esa fuente. Las cifras conservan muestras y rangos en evidence; hubo variación del host y no se suman porcentajes de escenarios distintos. No equivalen a una mejora porcentual del tiempo del modelo ni garantizan 60 FPS con cualquier documento.

Las operaciones globales de tema/variables aún recorren/pintan muchos nodos (sus costes figuran arriba). El renderer sigue siendo DOM y el culling sigue por raíces; no se implantó un motor GPU ni virtualización arbitraria de descendientes. No se certificaron Windows/Linux/Intel, segunda pantalla ni todos los navegadores.

App recompilada: `release/mac-arm64/Jav Design.app`. No se reemplazó una instalación en /Applications ni se publicó ningún despliegue. Para probar los cambios, abrir esta compilación y recargar/reiniciar el editor web que use el código actualizado. Referencias completas, mapas de fuentes y perfiles quedan en `.context/performance-round2/`; esta carpeta evidence guarda los resultados seleccionados. Los arrays extensos de geometría de frames se sustituyen aquí por su hash; los originales permanecen en el registro local.
