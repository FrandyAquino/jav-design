# Sprint 13 · Colaboración

**Actualización:** integrado con el otro sprint; el cierre conjunto y la sincronización de ramas están en [sprints-13-14-integration.md](sprints-13-14-integration.md). Lo que sigue conserva la evidencia del cierre individual previo.

Implementación local `e43c57f` en `sprint13/colaboracion`, desde `1330a92`, aislada de Sprint 14. Specs 054–057; QA 4930–4934 y 4955, con los puertos auxiliares comprobados por los scripts. Solo modelos OpenAI participaron en implementación y revisión.

## Funciones

- **Personas:** identidades efímeras por conexión, nombre/color, cursor y selección remotos; página/cámara/selección personales sobre el documento activo compartido. Los lotes existentes siguen siendo atómicos y ordenados: sobre un mismo campo prevalece el último aceptado. Historial/deshacer compartidos, indicados en el panel.
- **Ramas:** copia editable con base privada persistente; revisión por campo, conflictos explícitos, token ligado a ambas revisiones, respaldo duradero y una fusión deshacible. No resuelve conflictos en silencio. Las listas de orden se fusionan como valores atómicos.
- **Plugins:** API pública v1 documentada en `docs/plugins/README.md`, paquete JSON local, permisos y aprobación por versión/ejecución. Chrome separado y contexto opaco, sin Node ni red; lectura saneada, propuesta de operaciones por batch, revisión fija, cancelación y deadline. Instalar y aprobar permisos son acciones del editor.
- **Analíticas:** opt-in al crear el enlace y consentimiento antes de contar; aperturas y tiempo visible aproximado por frame, agregados privados. El HTML descargado y la vista original siguen inertes. Revocar detiene sesiones y retira estadísticas.

Ramas y gestión de compartir usan el WebSocket del editor, como el historial existente; no se amplía el MCP del chat con instalación de plugins ni aprobación de permisos. Los agentes continúan editando documentos de rama mediante las herramientas de diseño existentes.

## Evidencia

- `npm run typecheck`: aprobado. Suite completa: **4128/4128** con `npx tsx --test --test-concurrency=4 --test-timeout=60000 'tests/**/*.test.ts'`. `npm test` también pasó 4113 pruebas antes de añadir la regresión de detalle; una repetición sin límite se detuvo en el fixture preexistente de Chrome bajo carga, que pasó aislado. La ejecución acotada final no omitió pruebas (91,7 s). Una expectativa antigua del mensaje `page` se actualizó para verificar también el `docId` fijado; sus once regresiones pasaron antes de repetir la suite completa.
- Bundle inicial: **649813/675840 bytes gzip**, `scripts/check-bundle.ts --json` aprobado sin cambiar límites.
- Pruebas focalizadas de ramas: 24/24; las regresiones de presencia, contexto, cola y transporte también pasaron. Las pruebas nuevas reprodujeron antes del arreglo el detalle `Ausente → Ausente`, el cursor final perdido, el límite tardío de selección y los casos de integridad de ramas.
- `scripts/ui-shots.ts --states s13-people,s13-branches,s13-plugins,s13-share --port 4930 --blank-docs`: cuatro estados aprobados, sin errores JS después de las correcciones. Evidencia final en `.factory/shots/20261118-203249/`: presencia y desconexión (incluye panel de Personas); rama creada, abierta, revisada y fusionada; plugin instalado/aprobado/ejecutado; panel móvil; enlace con estadísticas y cero aperturas.
- `scripts/check-human-collaboration.ts`: **dos editores reales** en Chrome con páginas/selecciones independientes, renombrado por UI sincronizado en ambos sentidos, cursor final con error 0 px y desconexión. Capturas y `result.json` en `.factory/shots/sprint13-two-editors/`.
- Estado `s13-branch-pages`: 1001 cambios; fusión deshabilitada en la primera página, habilitada al revisar la segunda. `.factory/shots/20261118-203356/`.
- `scripts/check-share-analytics.ts`: Chrome real, consentimiento antes de registrar, dos frames con tiempo medido, imagen incorporada de 96 px y WOFF2 realmente cargados, iframe opaco y script hostil bloqueado, iframe oculto/pestaña congelada sin tiempo acumulado y revocación. Evidencia en `.factory/shots/sprint13-analytics/`.
- Plugins: pruebas con Chrome real para aislamiento, timeout, abort y liberación; pruebas de DocStore para permisos, revisión obsoleta, propietario de cancelación y deshacer.
- Simplificación: revisión independiente OpenAI, tres mejoras aplicadas (constante común de claves reservadas, serialización de presencia por emisión y reutilización del buffer de frames). Pruebas de comportamiento conservadas.
- Revisión `ce-code-review` completada: siete hallazgos confirmados, todos corregidos y cubiertos por regresiones. Recibo inicial `sprint13-20261118`; resolución y pruebas en [sprint13-review.md](sprint13-review.md). También se corrigieron el detalle vacío de revisión, la herencia de CSP de assets y el cierre de conexión obsoleto.

## Alcance de la aceptación

El servidor sigue escuchando solo en `127.0.0.1` y exige Host/Origin exactos. Multijugador y enlaces funcionan en el mismo equipo; no hay hosting, acceso LAN/Internet ni autenticación de personas. Los nombres no verifican identidad. Las métricas no son personas únicas y pueden perder el último pulso al cerrar.

Se verificó navegador Chrome local y runtime de plugins real. No se acredita Electron empaquetado, Safari, Firefox, Windows/Linux/Intel, segunda máquina ni proveedor de IA real. La suite conserva fixtures de protocolos de proveedores; no invoca esos modelos. Sin push, PR ni integración en `master`.
