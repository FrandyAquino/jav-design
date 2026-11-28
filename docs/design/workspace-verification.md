# Inicio principal y cabecera mínima · verificación local

Fecha: 2026-11-28. QA con documentos, servidor y perfil Chrome aislados. No se modificaron documentos del usuario ni se lanzaron proveedores.

## Inicio y contratos reales

`scripts/check-workspace-home.ts` navega a la **raíz sin parámetros**; no utiliza la entrada de editor del harness. Resultado final: **42 assertions aprobadas, 0 errores JavaScript**. Recibo: `.factory/workspace-redesign/home-final/report.json`.

Cobertura ejecutada:

- Inicio aparece por defecto y el editor de detrás es inerte. La precarga de su documento activo no se registra como una visita reciente ficticia.
- Proyectos lista tres documentos reales de la carpeta temporal; búsqueda por nombre y estado vacío. La apertura espera identidad autoritativa y Recientes pone primero el último proyecto visitado.
- Una apertura retenida mantiene Inicio; una respuesta de error conserva el documento y no reenvía automáticamente.
- Sistemas de diseño muestra una librería realmente publicada mediante RPC con un componente reutilizable. Abrirla activa Librerías. Crear desde Jav Kit añade exactamente un documento real con nodos y entra en el flujo de Librerías.
- Crear proyecto bloquea envío duplicado, Escape y clic fuera mientras espera. Un rechazo conserva el nombre; reintento explícito confirmado abre el documento correcto. Pérdida de respuesta deja estado incierto, bloquea replay y permite cerrar el formulario para revisar Proyectos.
- Cabecera con exactamente cinco botones visibles y sin solapamiento a 960 px, con/sin reserva macOS. Todas las acciones reubicadas aparecen en sus cinco categorías; Escape anidado vuelve al disparador estable.
- Ida/vuelta a Inicio conserva el borrador del chat y datos del proyecto, sin ops. Recargar la raíz vuelve a Inicio; `?view=editor` entra directamente al editor.
- La consulta `NATIVE_EDIT_SCOPE` se ejecutó sobre DOM real: botón de Inicio → blocked; búsqueda → text; canvas del editor → document; Cancelar del diálogo nuevo → blocked; botón del diálogo nativo Personas abierto → blocked. **Esto comprueba la consulta y su DOM, no el gesto del menú Editar del sistema operativo.**

Se inspeccionaron visualmente `startup-home.png` y `design-systems.png`: jerarquía, datos reales, acciones visibles y composición sin controles recortados en el tamaño capturado.

## Regresiones del editor

`.factory/workspace-redesign/regression/report.json` contiene 13 estados ejecutados, sin errores JS. Solo fallaron dos assertions de `s6-regression-new`: el selector histórico exigía `aria-label`, mientras el diálogo compartido usa `aria-labelledby`. Se corrigió el selector al marcador estable/rol/estado y se añadió comprobación explícita del título accesible, conservando nombre, plantillas y Crear. El retest `.factory/workspace-redesign/new-project-retest/report.json` pasa sin errores. El informe original con los fallos permanece intacto.

Estados efectivos aprobados: shell, menús, temas, movimiento, Inicio, edición; ajustes abierto/claro/reduced motion; nuevo documento por menú y paleta; historial; compartir; atajos.

Los recorridos del editor y benchmarks existentes ahora navegan explícitamente a `?view=editor`; en Electron macOS conservan `desktop=mac`. Es una separación del propósito de los ensayos, no un bypass de Inicio en el nuevo checker.

## Límites

No acredita VoiceOver humano, todas las acciones de cada módulo, providers remotos, gestos físicos de ventana ni otras plataformas. El padre conserva typecheck, suite completa, bundle y empaquetado. La prueba de pérdida de respuesta usa un error de transporte sintético y la apertura rechazada usa WS controlado; los flujos de creación/publicación y persistencia de documentos sí usan el servidor real aislado.


## Integración y escritorio

- Typecheck y **4362/4362 pruebas** pasan, sin omisiones; logs en `.factory/workspace-redesign/`.
- Bundle inicial **567752/675840 bytes gzip**, sin elevar el límite. Inicio carga metadata de kits bajo demanda.
- Paquete macOS arm64 reconstruido/firma ad hoc: smoke aprobado con 0 huérfanos. Un archivo explícito entra al editor; abrir un segundo archivo con Inicio visible lo cierra y muestra el archivo; reabrir sin archivos muestra Inicio. La consulta nativa de edición devuelve `blocked` sobre Inicio. Persistencia, exportaciones, snapshot y descarga siguen pasando. No acredita el gesto físico del menú nativo ni otras plataformas.
- Auditoría independiente de entradas: extensión ya usa iframe `?ide=1`, audiencia `about:blank`, capturas clonan nodos sin chrome. CLI ahora declara `?view=editor`; sus **36 pruebas enfocadas** pasan tras ese ajuste. No se atribuye un fallo raster inexistente al cambio.
- Revisión independiente de fuente sin hallazgos P1/P2 pendientes. El deshacer nativo sobre el documento oculto fue detectado y corregido; la query incluye modales ARIA y `dialog[open]`.
- Dev se reinició en 5173/backend 4574 con su carpeta previa, pues los procesos estaban detenidos tras la interrupción. Se inspeccionaron Inicio y Sistemas sobre los datos reales de esa instancia: cinco proyectos y catálogo de kits; no se crearon proyectos de prueba allí.

La build nativa y el control de bundle preceden únicamente al ajuste de URL del CLI (probado aparte); el frontend no cambió después de sus recibos. No commits ni despliegues. Las pruebas integradas usan archivos aislados.
