# Lectura de frames y señales de progreso

## Tres operaciones diferentes

1. **Estructura.** getNodes de src/server/api/rpc.ts:825–863 resuelve ids, nodos o instancias, detalle conciso, profundidad y lecturas de datos. Sin ids devuelve raíces. searchNodes:864–879 recorre páginas, acumula coincidencias y recorta la respuesta. No se rasteriza para conocer nombre, jerarquía, variables o texto. La presencia añade otra búsqueda de página y un recorrido recursivo del documento para localizar frames exteriores, incluso cuando ya encontró los ids. El límite de 12 afecta a la salida, no detiene ese recorrido. No se aisló su CPU.
2. **Captura pedida por una herramienta.** El puente de server/editor/hub.ts:127–155 usa el último editor conectado y limita solicitudes pendientes. El timeout por defecto es 15 s, con overrides posibles. editor/services/net.ts:1511–1520 llama captureRequest y envía result. screenshot.ts:545–617 prepara nodo, contexto o página. Una captura sin id puede marcar los primeros 12 frames raíz de la página aunque no quepan en el viewport. El overlay recorta a la región visible. Un `screenshot` fallido no llega al onRpc exitoso.
3. **Adjunto automático de selección.** Corre localmente antes del envío si corresponde. Tiene su propio estado ocupado, plazo común con la subida y control de destino. No equivale a una lectura MCP. Ver [pipeline](AI_PIPELINE_AUDIT.md). En equipo, reading se asigna al turno, no a cada captura.

## Evidencia visual y temporal

![Lectura de dos frames. Las etiquetas cubren la cabecera](evidence/reading.png)

La [prueba de escaneo](evidence/qa-scan.json) verificó la animación de banda, sustitución por edición y tres marcas de página. El harness admite error de screenshot en el código de prueba, por lo que se comprobó aparte la devolución de imágenes. En [la primera serie](evidence/capture.json) seis RPC de cinco raíces complejas a 0,25× duraron 290,8–361,3 ms, mediana 312,3 ms. En [la repetición](evidence/capture-repeat.json) 270,2–351,3 ms, mediana 296,5 ms. El intervalo desde recibir screenshot en el renderer hasta recibir presence en el mismo reloj fue 242,9–284,9 ms en la repetición. Tras esperar 150 ms adicionales no se detectó la primera marca en ninguna de las dos corridas. La segunda observación sí detectó dos. Esta ausencia puntual no prueba pérdida del mensaje ni identifica por sí sola la causa del retraso de montaje.

En contraste, una vez recibido el mensaje, los casos pequeños con el módulo activo llegaron al DOM en 10,2 ms de mediana. La mayor parte de la espera medida para capturas precede a la señal. El reportero lee ids, id o cambios, omite results y nodes. Por eso una búsqueda con coincidencias puede carecer de destino. presence.ts:56–87 recorre el árbol completo para encontrar el frame más externo. Las hojas de instancia expandidas y los resultados multipágina merecen tests específicos.

## Experiencia de uso

TeamPresenceOverlay.tsx:16–72 pone marks a vacío, vuelve a materializar cada frame con await en serie y tras ello crea un observador. El aborto libera montajes. El catch vacío oculta un error de materialización. El efecto de barrido tarda 6400 ms en ida y vuelta, tiene flujo de 2600 y respiración de 5200. Movimiento reducido suprime las animaciones y conserva el sombreado. El TTL de lectura ordinaria es 8000 ms. Una onda puede seguir mucho después de haber terminado la lectura y un trabajador puede parecer lector durante una espera. Las marcas vacías de live.json prueban transiciones DOM, no necesariamente destellos físicamente visibles.

## Especificación propuesta para evaluar

|Estado real|Señal y tiempo objetivo|Salida|
|---|---|---|
|Solicitud admitida sin destino conocido|Estado discreto en la lista en menos de 100 ms, con herramienta y agente.|Sin señalar frames hasta resolver destino.|
|Destino conocido y lectura en curso|Borde de 1 px de pantalla, nombre fuera del título. Una transición corta de opacidad y sin onda continua. Activar solo si la lectura sigue viva.|Una marca por raíz, conservar las que no cambian. Lectura rápida terminada se muestra en el historial.|
|Resultado confirmado|Cambiar texto a lectura realizada o N coincidencias. Atenuar la marca de pasada unos 200 ms.|No prolongar estado activo para completar animación.|
|Error, cancelación o desconexión|Retirar señal activa, indicar razón por participante y ofrecer acción de recuperación solo si es segura.|No repetir escrituras dudosas. Evitar anuncios por cada nodo.|
|Movimiento reducido, zoom lejano o superposición|Borde fijo con texto en lista y contador real. Si se solapan las etiquetas, agrupar por marco.|No alterar puntero, selección, foco ni exportación.|

Usar metadatos de escena para búsquedas, distribución de tareas y cambios deterministas. Reservar píxeles para validación visual, clipping, texto medido, composición y ambigüedad. Un índice id → página y ancestro por snapshot puede reutilizar la estructura de treeIndex si mantiene paridad. Claves de captura deben incluir revisión, recursos/decodificación, fuentes, tema, escala, región y vecinos. No reutilizar si no se prueba equivalencia. Un caché de guías no autoriza reutilizar evidencia de diseño. Probar cancelación en cada await, ráfagas de 25, múltiples paneles y pantalla pequeña. [SCAN-001](issues/SCAN-001.md) · [SCAN-002](issues/SCAN-002.md).
