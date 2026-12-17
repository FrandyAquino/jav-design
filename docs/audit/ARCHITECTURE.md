# Arquitectura observada · 485ce76b

El producto combina un editor local y un servidor con autoridad sobre el documento. Los agentes externos y los del chat emplean herramientas similares, pero tienen ciclos de vida y permisos diferentes. El coste de una operación depende tanto de la forma del árbol como del número de nodos. La visibilidad depende del protocolo que originó el cambio.

```mermaid
flowchart LR
 H[Inicio y App] --> Z[Zustand y stores de render]
 Z --> R[Canvas DOM y SVG]
 R --> B[Puente de captura]
 H -->|WS agent send| E[EditorHub y mensajes]
 E --> A[AgentRunner]
 E --> T[TeamRuntime]
 T --> A
 A --> C[CLI o API limitada]
 C --> M[MCP stdio]
 M -->|HTTP local| P[RPC]
 T -->|Resultado validado| P
 E -->|ops| P
 P --> D[Operaciones y DocStore]
 D -->|change| E
 E -->|snapshot o delta| Z
 D --> S[Historial y disco]
 P --> B
 B -->|WS result| E
 P -. presencia HTTP .-> E
 T -. estado de equipo .-> E
```

## Mapa comprobado

El inventario de Git contiene 406 archivos de core, 534 de editor, 187 de servidor, 17 de escritorio, 13 de extensión, 212 de scripts y 772 de pruebas. [Inventario reproducible](evidence/inventory.json). Los conteos incluyen archivos auxiliares. El examen manual siguió flujos y puntos de decisión, no cada línea. Las ubicaciones del informe son relativas a la raíz de esa revisión.

| Superficie | Rutas y decisiones reales | Límite |
|---|---|---|
| Arranque | package.json scripts, vite.config.ts:5–17 y src/editor/main.tsx:13–19. connect antes de createRoot. App.tsx:62–131 usa Inicio salvo IDE o ?view=editor. Vite 5173 proxifica hacia Node 4573. | DEV incluye StrictMode y transformación de módulos. Producción web sirve dist desde Node. |
| Servidor | src/server/main.ts:78–150 crea settings, DocStore, adjuntos, fuentes, skills, checkpoints y runner. 178–197 compone RPC y equipos. 395–475 conecta eventos y escucha loopback. | Inicialización de equipos bloqueante. La comprobación de salud no prueba que un frame sea editable. |
| Modelo | src/core/model/types.ts, schema.ts, tree.ts y render/resolve.ts. Páginas, raíces, hijos y referencias de instancia. operations/ops.ts y cowDocument.ts:47–102 comparten raíces inmutables para operaciones compatibles. | El índice de identidad no da coordenadas. Las instancias expanden nodos y una edición global puede afectar muchas. |
| Entrada | canvasPointerDown.ts, canvasPointerMove.ts:135–139, canvasPointerUp.ts y state/canvasGesture.ts:9–36. Previsualización local, token y confirmación por WS. | El usuario ve parches antes de confirmación. Otra revisión puede invalidar el gesto. |
| Servir cambios | server/api/rpc.ts:882–944 recibe lote bajo docLocks.ts:7–17, compara, valida guardas y confirma condicionalmente. storage/documents.ts:691–713. | Un commit es atómico en memoria. El ACK no certifica disco ni render. |
| Colaboración | server/editor/hub.ts:190–270 y threadPublisher.ts:5–49 mantienen revisiones distintas por documento e hilo. services/net.ts:1190–1298 y 1540–1605 reciben, resincronizan y reconectan. | La presencia ordinaria no tiene la misma garantía que los contenidos. |
| Render | editor/features/canvas/Canvas.tsx:151–173 transforma un mundo CSS. NodeView.tsx:26–44 materializa subárboles y recursos selectivos. Overlay y TeamPresenceOverlay están fuera del mundo exportado. | El navegador calcula texto, flex, pintura, composición y hit testing. |
| IA | server/agents/runner.ts:263–407,460–470,770–832,892–950. CLI JSON por líneas o runtime de API con SSE y MCP. main.ts:401 publica hilos. | Herramienta observada, resultado JSON, entrega aprobada y primer píxel son eventos diferentes. |
| Distribución | desktop/main.ts:54–102,171–230,260–294. Electron coordina proceso hijo o instancia compatible, identidad y puente de navegador. scripts/build-desktop.ts:16–57 empaqueta servidor, MCP y worker con esbuild y genera manifiesto. | La app instalada puede tener otra revisión. Reutilizar 4573 sin confirmar identidad invalida el diagnóstico. |
| Persistencia | storage/docSerializer.ts:141–212, historyFiles.ts y documents.ts:842–897. Serialización compacta, trabajo pesado en hilo dedicado para documentos grandes y respaldo síncrono. | Se siguen pagando copia compacta y escrituras. Los equipos tienen otra cola con sync de archivo y directorio. |

## Dependencias y trabajo fuera del hilo principal

React y React DOM 19.3.1, Zustand 5.0.16, Vite 8.3.5, Tailwind 4, Zod 4, ws 8, SDK MCP 1 y Electron 44 son piezas de la ruta principal o su empaquetado. Versiones exactas instaladas en el inventario. No se actualizó ninguna. El bundle principal de Vite es de 1.287.520 bytes aproximados, 410.590 gzip estimado. El build advierte que googleFonts.ts tiene imports estáticos además del dinámico de services/fonts.ts. Eso impide aislarlo por esa ruta. No demuestra que sea el principal coste de inicio. static.ts:37–65 transmite archivos y cachea nombres con hash. El coste transferido se midió aparte.

- editor/services/figClient.ts:31,59 crea y termina un Worker para importar Figma. assetClient.ts:272 y assetWorker.ts:47–130 aíslan procesado de imágenes/ONNX y validan tamaños. El modelo local requiere instalación explícita. No se descargó.
- server/web/decoderPool.ts:154–223 gestiona workers de DOMSnapshot. desktop/captureBridge.ts y captureView.ts conectan la vista nativa con la sesión. Esto es importación web, distinta de leer el frame .jav. Los tests de Chrome cubren extracción y cancelación, no tiempos de captura nativa de una web autenticada.
- El servidor usa worker_threads para serializar. La composición visual de la selección sigue en el renderer. Exportación de imagen depende del puente. HTML, React y sitios pasan por core/export y materialización en servidor. Las dependencias de medios, ONNX y generación de presentaciones no se cuentan como bytes de entrada solo por figurar en package.json.
- Seguridad funcional que limita optimizaciones: Host y Origin exactos, proveedores y herramientas autorizados por rol, claves y binarios privados, restricciones de edición por zona y documento, sandbox de exportación. El scope visual nunca sustituye estas guardas.

## Límites de cobertura

El árbol se inventarió por completo en las rutas indicadas. Se examinaron directamente entrada, editor, render, comunicación, agentes, almacenamiento, escritorio y harnesses. Prototipos, slides, motion, responsive, comentarios, compartir, handoff, kits, plugins, código generado, importadores, assets, CLI y extensión recibieron cobertura de arquitectura, suite o inspección puntual, sin recorrido manual completo de cada formato. No hay medición de facturación, autenticación de terceros, memoria de GPU, Windows, Linux, instancia instalada ni aceptación de diseño por usuarios. Las pruebas de carga usan datos sintéticos. No se leyeron diseños personales ni conversaciones guardadas para estimar consumo.

## Dirección propuesta

Conservar comandos puros y documento autoritativo. Separar explícitamente tres flujos con garantías diferentes. El de contenido requiere orden y revisión. El de actividad admite agrupación y un historial reciente acotado. El visual consume solo la última geometría válida por frame. Una identidad opaca de actividad y referencias a revisiones permiten enlazarlos sin convertir eventos de presencia en ops. Aplicar optimización incremental en carga inicial, capturas y escenas densas antes de valorar otro motor.
