# Adopción de diálogos Arc · 2026-11-28

## Cambio implementado

`src/editor/ui/EditorDialog.tsx` adapta los componentes Arc instalados `Dialog` y `DialogContent`. La modalidad, captura y retorno de foco, pila de Escape y animación quedan en Arc/Radix/Motion. Se retiraron las trampas Tab y listeners globales de Escape repetidos de las superficies migradas.

La extensión `header={false}` de Arc conserva los encabezados propios de Jav, sus IDs accesibles, botones y políticas de cierre, sin duplicar títulos visibles. Se registra un título Radix oculto y excluido del árbol de encabezados accesibles; `aria-labelledby` sigue apuntando al título visible. No se copió el cuerpo de Arc a otra implementación.

El adaptador establece `aria-modal=true` explícitamente. La versión instalada de Radix no lo añadía: cinco assertions de la primera prueba detectaron la omisión y se corrigió antes de aceptar el cambio.

## Contratos conservados

| Superficie | Contrato |
| --- | --- |
| Documento: renombrar/borrar | Campo seleccionado o Cancelar como foco inicial; pending impide cerrar o repetir; `alertdialog` para borrar; IDs, validación y borrador conservados. |
| Historial | Escape cancela confirmación o renombrado antes de cerrar; pending bloquea cierre; actualización y cambio de documento mantienen su lógica; comparación conserva anchura expandida. |
| Compartir | Escape cancela revocación antes de cerrar; pending bloquea cierre; advertencia local/IDE, consentimiento, cuotas y errores siguen presentes. |
| Importar web | Escape cancela la operación y conserva el diálogo; fuera no cancela durante ejecución; X conserva cancelar+cierre; error vuelve a Dirección y retiene URL/selector. |
| Conflicto al pegar | Escape/fuera cancelan; radios conservan flechas y Enter; confirmar usa la acción existente y no se introduce otra mutación. |
| Atajos | Escape y `?` cierran; foco inicial en Cerrar; lista enfocable/scrollable y retorno al disparador. |
| Assets | Generar, stock, iconos y proveedores comparten el adaptador; foco inicial y cambio entre diálogos conservados, nunca restaurar al fondo al abrir otro modal. |
| Subir fuente | Conserva su nivel dentro del selector/Popover Arc; el campo Familia reutiliza Arc Input. No se añadió otra trampa modal que rompiera Escape en Peso. |

Los handlers de negocio no se reemplazaron. El adaptador acepta políticas `onDismiss`, `onEscape` y `dismissOutside`, y no reproduce solicitudes. El retorno de foco ocurre en `onCloseAutoFocus`, después de liberar la trampa; se evita robar el foco a otro modal abierto. El clic fuera se deja pasar a la política Arc para conservar su protección contra presses anteriores a una reapertura; los callers solo lo previenen cuando está bloqueado.

## Verificación realizada

Typecheck y `git diff --check` aprobados. Se construyó un editor privado en `.factory/arc-research/dialogs/dist`; no se escribió `dist` compartido.

16 estados reales de `ui-shots` aprobaron sin errores JavaScript: `s6-doc-rename`, `s6-doc-delete-cancel`, `s6-doc-offline`, `s7-history-open`, `s7-history-confirm`, `s7-share-open`, `s7-share-revoke`, `web-import-dialog`, `web-import-errors`, `font-upload`, `font-upload-error`, `shortcuts`, `assets-dialog-empty`, `assets-settings-empty`, `assets-stock-nokey`, `assets-icon-dialog`. Informe y PNG en `.factory/arc-research/dialogs/verified/`. Se inspeccionaron visualmente Historial y Nueva fuente.

58 pruebas existentes de modelos/estado de assets, documentos, historial, compartir, importar web y pegar pasaron. Cubren límites que una prueba de foco no puede acreditar.

`scripts/check-dialog-contracts.ts` añade trece contratos de navegador sobre documento aislado: foco inicial; Escape/fuera durante pending; doble envío; rechazo conservando borrador; desconexión real del socket conservando borrador; reconexión sin replay; retorno de foco tras cerrar; documento del servidor intacto; superficie de assets retenida durante su salida; reapertura interrumpida del mismo tipo; callback anterior incapaz de desmontar la nueva sesión; cambio de tipo sin formulario activo obsoleto; cleanup y retorno de foco con reduced motion. Solo la escritura fixture de renombrar se retiene en el transporte del navegador; no se sustituyen las guardas de producción. Resultado aprobado en `.factory/arc-research/dialogs/contracts-final/report.json`.

La prueba de interrupción invoca los handlers públicos mediante clic DOM dentro de RAF para garantizar una reapertura durante la salida. El cierre ordinario, clic fuera, acciones de formulario y cambio de tipo usan entrada CDP de ratón real. No se presenta el caso imperativo como una medición física de trackpad.

Dos assertions históricas se ajustaron al mecanismo nuevo sin debilitar intención: el campo Familia se encuentra mediante `label.control` porque Arc usa `htmlFor`; la entrada del modal se verifica muestreando opacidad/transformación reales por RAF y comprobando asentamiento, en lugar de exigir un nombre fijo de keyframe CSS.

## Límites

La conversión de FontUpload no altera su lectura/carga/envío de fuentes ni su lifecycle dentro del Popover. Los tests de este cambio no certifican proveedores reales, lector de pantalla nativo, una distribución empaquetada o todas las combinaciones de estado. API providers y galería del chat se migran por otro propietario del trabajo paralelo y necesitan su propia evidencia.

`InsertImageMenu` retiene únicamente tipo y secuencia de la sesión modal hasta `onExitComplete` real de Arc, sin un temporizador supuesto ni snapshots de formularios o claves. Reabrir el mismo tipo reutiliza la instancia y redirige la animación; un callback antiguo comprueba tipo/secuencia y estado actual antes de liberar. Cambiar a otro tipo reemplaza el formulario para evitar dos trampas activas. Vectorizar conserva su comportamiento de popover aparte. El foco inicial no se vuelve a aplicar a un formulario que está saliendo. Los borradores secretos siguen borrándose de inmediato por la política existente de `closeAssetDialog`.
