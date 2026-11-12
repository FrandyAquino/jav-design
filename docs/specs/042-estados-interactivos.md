# 042 · Estados interactivos de componentes

Sprint 9.3. Cerrado localmente, implementación guardada en 9b0bfc3. [Estado](../sprint9-states-status.md),
[aceptación](../sprint9-states-acceptance.md) y [revisión](../sprint9-states-review.md). Continúa sobre 9.1/9.2 locales
sin commit. Solo hover, pressed y focus en modo Jugar, reutilizando variantes de spec 031. Sin nuevos
eventos de negocio, estados persistentes de formularios, timeline adicional ni trabajo de Sprint 10/16.

## Contrato

- Configuración declarativa opcional en el conjunto de variantes: mapa `hover`, `pressed`, `focus`
  a valores parciales de ejes del mismo conjunto. Ausencia conserva comportamiento estático.
  Sin código, selectores, HTML, URLs ni referencias a otro documento/conjunto. Esquema estricto;
  ejes/valores existentes, topes de variantes actuales y nombres/claves seguras.
- UI de configuración en el inspector del conjunto, con etiquetas claras, selectores y posibilidad
  de quitar cada estado. Mostrar desde una instancia el origen de la configuración o acceso al
  componente; no escribir inadvertidamente en una definición fuera de la zona del agente.
- La instancia parte de su variante actual y cambia solo los ejes configurados: Tamaño/Tema/etc.
  se conservan. Resolver por las reglas de 5.2, sin elegir silenciosamente una combinación distinta.
  Si no existe la combinación exacta aplicable a esa instancia, conservar la base/fallback válido
  y señalar configuración incompleta en el inspector. Nunca desaparecer ni lanzar una excepción.
- Prioridad explícita: pressed > hover > focus > base; un estado sin mapping utilizable cae al
  siguiente. Focus mantiene un indicador accesible independiente de la variante elegida.
- Mantener geometría/ubicación de la instancia y sus props, textos, slots y overrides por el
  mecanismo de matching de 5.2. Cambios de tamaño/layout definidos por la variante se respetan
  dentro de las reglas existentes de dimensiones de instancia. No modificar el componente fuente.
- Las definiciones válidas sobreviven guardar/importar/repair/undo/redo/duplicar/pegar/librerías.
  Quitar o renombrar un eje/valor/variante no deja un documento imposible de editar: normalización
  o invalidación explícita con avisos; probar la política elegida. Las copias no apuntan a IDs ajenos.

## Reproducción y eventos

- Solo en la capa activa del reproductor de prototipos 9.1. Editor estático, capturas, presentación
  y exportaciones Motion no activan estados por hover accidental. Estado local por instancia:
  dos instancias del mismo componente no se contaminan. Instancias anidadas se identifican por
  ruta de instancia resuelta; no reutilizar únicamente el ID del componente.
- Hover con entrada/salida real del puntero, sin reset al moverse entre hijos. Touch no queda
  pegado en hover. Pressed comienza con botón principal/puntero o Enter/Espacio de teclado, termina
  con up/cancel/blur/salida de sesión o pérdida de captura. Arrastrar fuera y soltar fuera no lo atasca.
- Focus por teclado y puntero; focusout restaura el estado correcto. Tab/Shift+Tab alcanzan la
  instancia interactiva aunque no tenga enlace de navegación. Enter/Espacio no desplazan la página;
  no repiten navegación por autorepeat y no generan dos clics al soltar.
- Click/hover/temporizador de navegación 9.1 mantienen su contrato. Un gesto produce como máximo
  una navegación. Al abrir overlay/cambiar frame/reiniciar/volver/cambiar doc o revisión se limpian
  los estados anteriores, pressed y eventos. Mantener foco estable durante el cambio de variante;
  no enfocarlo de nuevo en cada render ni provocar bucles hover↔variante.
- Renderizar con NodeView/resolución existentes sobre snapshots/props efímeros; cero ops/revisiones
  durante hover/pressed/focus. Registrar listeners con cleanup. Sin RAF/motor de animación adicional;
  movimiento reducido no requiere animación para mostrar estado.

## API y exportación

- Edición atómica mediante operaciones existentes (un undo por confirmación), permisos diseño,
  read-only/grupos/zonas en servidor. Paridad MCP usando batch/get_nodes y guías actualizadas;
  herramienta específica solo si añade un contrato necesario, no duplicar APIs por estética.
- Core puro con configuración, validación, selección efectiva y normalización. Editor contiene
  eventos/foco; lógica del reproductor diferida. No dependencias nuevas ni aumento del tope bundle.
- Exportación estática conserva la variante base. El HTML interactivo de 9.1 debe conservar sus
  enlaces; si no incorpora estos estados nuevos, declarar esa limitación de forma explícita en
  su advertencia/documentación. No prometer paridad HTML sin implementarla y probarla. El criterio
  de cierre 9.3 es el modo Jugar del editor, como establece TASKS (`core`, `editor`).

## Aceptación

1. Tests de esquema y resolución: mapas válidos/hostiles, prioridad, combinación ausente, otro eje
   intacto, props/overrides/slots, independencia, rutas anidadas, datos fuente sin mutación.
2. Tests batch/import/repair/undo/copia/librería y permisos. Cambiar/borrar variante/eje con mappings
   no corrompe ni bloquea indefinidamente el documento. Guardar borrador detecta edición concurrente.
3. Navegador aislado: crear configuración en UI y jugar fixture con al menos dos instancias y dos
   tamaños. Capturas y DOM de base/hover/pressed/focus y restauración. Puntero en hijos, salida,
   cancel y teclado mantenido/keyup, Tab/Shift+Tab; instancia anidada y overlay/cambio frame.
   Exigir cero ops durante reproducción, foco sin saltos y una navegación por activación.
4. `ui-shots --blank-docs`, Preview independiente según reglas del host, typecheck, suite completa,
   bundle y diff --check. Regresiones 9.1/9.2 relevantes. No aumentar 675840 bytes gzip iniciales
   (base 9.2: 635026). Pruebas simuladas distinguidas de eventos reales y plataformas no ejecutadas.
5. Revisión final Astra y cierre de TASKS solo tras evidencia. No repetir bloqueos Sprint 8;
   Electron empaquetado/Safari/Firefox no acreditados por Chromium.

## Ejecución

Contrato concreto: configuración en `variantSet.states`, guardado vía update con `expectedVariantSet`;
paridad MCP mediante batch/get_nodes. Renombrar valores remapea mappings; retirar ejes/valores quita
el mapping afectado con aviso; combinaciones incompletas permanecen reparables y caen al siguiente
estado utilizable. Instancias anidadas se distinguen por ruta semántica. Foco inicial/restaurado se
sincroniza explícitamente, además de focusin/out. HTML conserva base y declara limitación de estados.
Revisión encontró y corrigió el foco inicial sin pintura; regresiones de inicio y reinicio aprobadas.

Rama `sprint9/estados-interactivos`, HEAD 3940549 y WIP 9.1/9.2 preservados. Baseline en
`.factory/shots/sprint9-states/`. Solo Codex: Sol medium implementación; Astra planificación,
revisión y aceptación independiente. No subdelegación. Sin staging/commit/push/merge/publicación,
documentos reales, adjuntos, credenciales/configuración global ni permisos del sistema.
