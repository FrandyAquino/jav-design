# Sprint 11 · Handoff para desarrolladores

Implementación local en `sprint11/developer-handoff`, partiendo de `d0cd813` (cierre Sprint 9). Worktree separado del Sprint 10 y del Sprint 12. Coordinación explícita con ambos hilos; ningún cambio, merge ni cherry-pick sobre sus checkouts. Solo modelos OpenAI durante implementación, simplificación y revisión.

Implementación guardada en `0da66a5`. Contrato inicial: `4a600f9`. Sprint 11 cerrado localmente con revisión completa y sin hallazgos abiertos.

## Funcionalidad

- **Dev** en el panel derecho: medidas reales, CSS y React/Tailwind al pasar el cursor, selección fija para editar anotaciones y estado Listo para dev. Las anotaciones se mueven con su capa y se ocultan por debajo del 50% de zoom. Persistencia por batch, deshacer, guardado confirmado y detección de conflictos; no se incluyen en el código exportado.
- **Historial → Comparar versiones**: dos versiones guardadas o una guardada y el estado actual. Vistas visuales antes/después, código resaltado y lista de capas/páginas/propiedades cambiadas. Para comparar un encargo, guardar versiones antes y después. No restaura ni modifica el documento.
- **Dev → Sincronizar tokens con el repo**: importar archivo/texto, revisar valores antes/después, confirmar reemplazos y aplicar un lote. Exportación de globals.css, Style Dictionary y W3C/DTCG. La CLI `scripts/sync-tokens.ts` permite intercambio con archivos explícitos fuera del editor.
- **Dev → Code Connect** al seleccionar un componente: módulo/export y mapeos declarativos de propiedades/ejes/slots. React importa el componente del repo; HTML conserva el diseño. Exportación tipada compilada contra un componente de prueba real; Jav no ejecuta los módulos externos.

## Verificación

- `npm run typecheck`: aprobado.
- `npm test -- --test-concurrency=4`: 3975 pruebas aprobadas, 0 fallos, 0 omitidas, tras todas las correcciones.
- La primera suite sin límite de concurrencia detectó el rechazo de lotes que solo cambiaban variables; corregido en RPC conservando validación, candado y commit único. También agotó tiempos de espera en stdin, transporte y MCP assets bajo carga. Todos esos casos pasaron por separado y la suite completa posterior pasó con concurrencia 4.
- `npx tsx scripts/check-bundle.ts --json`: aprobado; JavaScript inicial 645088 / 675840 bytes gzip, sin elevar el límite. La compilación del medidor ocurre en memoria, no actualiza `dist`.
- Pruebas de tokens: ida/vuelta de tres formatos, alias/modos, colores DTCG, cambios externos, conflictos, entradas hostiles y CLI en carpeta temporal. Code Connect: compilación TypeScript contra un repo temporal, variantes, props, slots y fallback con avisos. Historial: lecturas privadas acotadas, comparación y respuestas obsoletas.
- Simplificación: reutilización de validadores existentes; pruebas de evidencia preservadas. La revisión detectó que Dev necesitaba pasar un resolutor de glifos al exportador; se incorporó precarga Material/Phosphor antes de generar código.
- `npx tsx scripts/check-react-export.ts`: aprobado, compilación real TypeScript + Vite + Tailwind v4 de variantes, propiedades, tres familias de iconos y kits Folio/Pulso/Brote.
- `ui-shots --states variants-export`: aprobado, React compilado contra `jav_screenshot`, 10 cajas con tolerancia de 1 px y 20 muestras de color; ambas capturas inspeccionadas. Informe en `.factory/shots/sprint11-react-export/report.json`.
- Correcciones de revisión: la selección ahora fija medidas/código y anotación; un botón explícito vuelve al hover. El CLI devuelve avisos de normalización y de imports ignorados al validar y al escribir. Regresión del CLI observada primero en rojo y luego aprobada; QA cubre que cambiar el hover no cambia la selección fijada.
- Correcciones adicionales: identidad real de archivos evita sobrescritura vía alias de directorio; salida nueva del CLI se publica completa y exclusivamente desde temporal. Colores CSS con nombre conservan tipo y conversión DTCG. Parser CSS lineal y límite temprano de alias evitan bloqueo por cola larga. Avisos Code Connect llegan por MCP y dentro del TSX descargado, con comentarios seguros. La vista visual es `inert`; el overlay reutiliza observación de layout, fuentes, imágenes y scroll. Las regresiones enfocadas de correcciones suman 27 pruebas aprobadas y la suite final contiene todas.
- `npx tsx scripts/ui-shots.ts --states handoff-dev,handoff-versions --blank-docs --port 5071 --out .factory/shots/sprint11-final`: aprobado, sin errores JavaScript ni comprobaciones fallidas. Ocho capturas, inspeccionadas las de hover, tokens y comparación; incluye comprobación de glifos Material/Phosphor, panel compacto de 1100 px, guardado, movimiento/zoom, tokens y Code Connect, comparación visual y código sin restaurar. Informe en `.factory/shots/sprint11-final/report.json`.
- Revisión `ce-code-review`, run `20261118-101547-57ef9212`: status complete, once revisores OpenAI y validador independiente. Nueve hallazgos originales corregidos y revalidados, cero abiertos y cero sin resolver. Recibos conservados en [review.json](reviews/sprint11/review.json) y [validator-verdicts.json](reviews/sprint11/validator-verdicts.json). La revisión incluyó archivos nuevos y el árbol completo sin commit; `0da66a5` guarda ese árbol revisado. No se usó otro proveedor para revisión cruzada, por la restricción del usuario.

## Límites de aceptación

Estas comprobaciones acreditan el checkout local y Chrome aislado. No acreditan Electron empaquetado, Safari, Firefox, otras plataformas ni integración con los cambios pendientes de Sprint 10/12. La base no contiene responsive ni code layers del Sprint 10.

La comparación visual es estática: no reproduce prototipos, motion ni estados interactivos; no solicita imágenes ni fuentes remotas. Cada snapshot privado está limitado a 12 MiB. La sincronización de tokens es explícita y aditiva, sin vigilancia automática del repo; conserva variables ausentes en el archivo importado. CSS con unidades relativas necesita conversión explícita; los formatos no representables fallan con explicación (spec 048). La CLI se usa con documentos cerrados; no participa en el candado del servidor. El aspecto final de un componente Code Connect depende de su implementación real; overrides o temas no representables conservan el renderer generado y producen avisos (spec 049).

## Integración futura

Los cambios compartidos están concentrados en tipos/esquema/ops, Canvas/Inspector/store, net/messages/RPC, exportReact/exportCode, historial, `ui-shots`, AGENTS y TASKS. Los módulos de handoff y parsers son nuevos. Los metadatos `devAnnotation`/`devReady` no son los comentarios conversacionales de Sprint 12. Integrar las ramas después de sus cierres independientes y repetir validación sobre el resultado combinado.
