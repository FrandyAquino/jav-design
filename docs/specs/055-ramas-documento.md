# Ramas de documento

Una rama es un documento Jav editable independiente más una base inmutable privada. Crear una rama no cambia el original ni activa otro documento. La persona puede abrirla, editarla, revisar los cambios y fusionarla en su origen. El nombre de la rama no renombra el origen.

## Contrato

- Metadatos fuera de `.jav`, en `.jav-branches` junto a los documentos: identificador aleatorio, ids de origen/rama, nombre y fecha, base completa validada. Importar o copiar un documento no crea un vínculo de rama.
- Fusión de tres vías por propiedad de nodos/páginas identificados por id. Orden de hermanos y otras listas son atómicos: cambios incompatibles se presentan como conflictos. Borrar frente a editar es conflicto. El resultado debe conservar un árbol íntegro y superar la validación de documentos; no se reparan datos silenciosamente.
- La revisión devuelve rutas de cambios y conflictos, sin fuentes ni imágenes. Un token efímero une la base privada y las revisiones de ambos documentos. Fusionar exige ese token, vuelve a comprobar las revisiones dentro de los candados compartidos, guarda una versión previa duradera y hace un único commit deshacible.
- Los conflictos se resuelven editando la rama o el origen y volviendo a revisar. No hay opción de sobrescribir conflictos. Tras fusionar, el registro deja de ofrecer fusión; el documento rama permanece disponible.
- Persistencia acotada (50 ramas, 12 MiB por base), archivos regulares sin seguir enlaces simbólicos, directorio privado. Una rama sin su documento o sin su original deja de listarse y su plaza se libera al crear otra, salvo que tenga una fusión pendiente sin resolver. Tokens de revisión caducan a los cinco minutos y no sobreviven al reinicio.
- UI diferida, petición confirmada con timeout y sin repetición automática, botones inactivos mientras trabaja, respuestas obsoletas ignoradas al cambiar de documento/cerrar. Canal WS existente del editor; no acceso público nuevo.

## Verificación

Tests puros: modificaciones independientes, misma propiedad, borrado/edición, orden y referencias rotas. Tests de servidor con DocStore real temporal: crear/reabrir/listar, revisar/fusionar, revisión antigua/replay, candados, copia previa y undo. Capturas e integración se ejecutan desde el harness común del sprint.

## Notas de implementación

El esquema se complementa con las comprobaciones de slots, variantes y propiedades, sin aceptar normalizaciones silenciosas. Guía de marca, variables `style.*` y eje Modo se tratan como un conjunto cuando ambos lados cambian. El resultado no puede superar el límite de archivo de DocStore. La revisión muestra valores breves antes/después; recursos y fuentes incorporadas se omiten. Los metadatos de revisión guardan solo el hash de la base.

La API interna `merge` admite una firma confiable para la atribución del adaptador MCP. El canal WS construye sus campos explícitamente y conserva la firma de la persona. El adaptador externo debe aplicar permisos de documentos/diseño/historial y negar contexto de grupo antes de llamar estas operaciones; ni los ids de documentos ni un token de revisión conceden permisos.

## Cierre de revisión: integridad, paginación y recuperación

La combinación de variables y temas pasa por `applyVariablesPatch` contra el original antes de emitir una revisión fusionable; un ciclo de alias entre cambios válidos por separado es un conflicto explícito. La limpieza de referencias de tema no se acepta como reparación silenciosa.

La revisión tiene páginas de 1000 entradas, recuentos completos y cursor. Cada cursor pertenece a una revisión con ambas cabezas y base fijadas; repetirlo devuelve la misma página. No se puede saltar una página aún no servida, y el token de fusión solo se devuelve en la última. El token se vuelve a comprobar bajo ambos candados antes de escribir. Cambiar cualquier cabeza invalida toda la revisión. Leer una página válida renueva los cinco minutos de inactividad, de modo que una revisión grande puede continuar sin un límite de tiempo total artificial.

Antes del commit se guarda una intención privada con huella del original, huella del resultado y versión de respaldo. Después se vacía el guardado del documento y se marca la rama como fusionada. Si falla la confirmación después de aplicar, la respuesta dice que la fusión se aplicó y quedó pendiente de confirmar: no invita a repetirla. Al listar o revisar una rama pendiente, bajo los mismos candados, se compara el original con la intención: resultado igual → finalizar; original previo igual → retirar intención sin escribir el documento; cualquier otro estado → conservar intención y bloquear nuevas fusiones con mensaje de recuperación. La recuperación nunca reaplica operaciones ni sustituye ediciones intercaladas.
