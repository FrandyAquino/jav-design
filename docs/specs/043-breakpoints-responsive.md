# 043 · Breakpoints y responsive

Sprint 10.1. Cerrado localmente, sin commit. [Estado](../sprint10-responsive-status.md),
[aceptación](../sprint10-responsive-acceptance.md), [revisión](../sprint10-responsive-review.md). Base d0cd813 con Sprint 9
guardado. Solo 10.1: no publicación, code layers, shaders ni Sprint 16. Sin commits/publicación.

## Modelo y herencia

- Un frame web raíz contiene un único árbol persistido. Desktop usa propiedades base; Tablet y
  Móvil contienen únicamente overrides, sin copiar el árbol ni crear otros frames como fuente.
- Tres perfiles iniciales estables: Desktop ≥1024 px, Tablet 768–1023 px y Móvil <768 px. Preview
  por defecto 1440/768/390 px, con ancho ajustable acotado. No es un editor de breakpoints arbitrarios.
  Comparar también límites exactos/fraccionarios en CSS y Tailwind; documentar equivalencia.
- Cascada Desktop → Tablet → Móvil: un valor no definido hereda el anterior. Cambiar Desktop se
  propaga donde no haya override; cambiar Tablet llega a Móvil donde este no lo sobrescriba.
  Quitar override restaura herencia; no confundir eliminar override con escribir cero/false/valor vacío.
- Configuración opcional en frame raíz y patches por nodo/perfil (nombres finales a precisar en
  implementación). Usar whitelist de propiedades visuales existentes: geometría/layout/espaciado,
  visibilidad, tipografía y apariencia compatibles. No permite ids, type, children, ref, variantes,
  slots, bindings, motion, prototype, permisos ni JSON/JS arbitrario dentro de patches.
- Valores de patches usan esquemas actuales y límites: finitos, tamaños numéricos/hug/fill según
  propiedad, variables/temas y colores seguros. No inventar un segundo validador más permisivo.
  Propiedad no soportada se rechaza claramente; no se descarta silenciosamente.
- Texto y componentes responden al viewport del frame web. Defaults responsive del componente
  se resuelven antes de overrides explícitos de la instancia; responsive de instancia pisa su base.
  Soportar valores responsive en componentes reutilizables y estilos de texto aplicados, respetando
  referencias, props, slots y overrides de 5.2. El mismo componente puede verse en dos perfiles sin
  contaminar otra instancia. Precisión requerida sobre estilos referenciados vs props resueltas.
- Sin responsive/configuración conserva byte/semántica de caminos estáticos donde tests lo exijan.
  Copia/duplicación/pegado/librerías/import/repair/undo/redo conservan datos y guardas. Mover un nodo
  no produce referencias huérfanas; definir comportamiento de patches fuera de frame web (inertes).
- Core puro: resolver documento/subárbol a un ancho/perfil sin mutar fuente, y construir operaciones
  atómicas de editar/quitar overrides. Configurar y editar es permiso diseño y respeta zonas/read-only.

## Editor

- Habilitar responsive en un frame raíz de forma explícita. Selector Desktop/Tablet/Móvil y ancho
  visible; sin sorprender al usuario convirtiendo documentos existentes. Vista con renderer actual.
- Editar propiedades del frame y descendientes en el perfil activo; estado claro «base/heredado/
  sobrescrito» y acción para restablecer una propiedad o perfil. Cambios en Desktop editan la base;
  en Tablet/Móvil modifican solamente el patch correspondiente. No escribir dimensiones de preview
  como si fueran cambios de diseño. Una confirmación/un undo.
- Selección y edición del texto/layout/tipografía responsive deben ser posibles desde UI normal
  o panel dedicado integrado, sin depender de MCP. No basta mostrar tres previews de solo lectura.
- Preview con datos efímeros, sin ops por resize/cambiar perfil; conservar página/selección/cámara
  al salir. Mismo árbol, no guardar clones. No activar motion/prototipos al previsualizar responsive.
- Borradores fijados a documento/nodo/perfil, detectar conflictos antes y durante confirmación
  (reutilizar guardas batch); no sobrescribir cambios concurrentes de otra persona/agente.
- Controles y ancho activo accesibles por teclado, panel estrecho sin desbordar shell; widgets
  nuevos diferidos y sin aumentar límite inicial de 675840 bytes gzip (base 636774).

## Exportación y MCP

- HTML/CSS: media queries reales a los tres rangos, un árbol semántico; nada de elegir viewport
  exportado a mano como única salida. React+Tailwind y HTML+Tailwind: clases responsive v4 reales
  o reglas complementarias cuando la propiedad no tenga utilidad equivalente, avisadas/documentadas.
  Deben compilar con tsc+Vite+Tailwind y reaccionar al cambiar viewport en navegador.
- Reutilizar generadores actuales; inline base no debe ganar por especificidad a media queries.
  Restaurar CSS de propiedades ausentes al cambiar layout/visible/size evita residuos entre rangos.
  Tipografía, min/max, fill/hug, flex/wrap/gap, visibilidad y componentes conservan equivalencia visual.
- Exportar selección/página, componente con variantes y HTML completo mantienen su contrato.
  No duplicar contenido accesible por breakpoint ni perder assets/fuentes/iconos/temas. Validar
  al menos tres familias de iconos donde afecte el camino existente; no romper exportReact checks.
- PNG/PDF/PPTX/Motion/HTML de prototipo existentes mantienen comportamiento base salvo opción
  responsive explícita documentada; no ampliar este sprint a nuevos reproductores responsive.
- Agentes pueden crear/consultar/editar/quitar configuración y patches por MCP, preferentemente
  batch/get_nodes existentes; añadir herramientas solo si necesarias. Guías y skill pública al día.
  Validación desde RPC/WS/importación, sandbox export y permisos sin relajaciones.

## Verificación

1. Tests de cascada (cero/false/valores vacíos), reset, fronteras de rangos, ausencia compatible,
   estilo/componente/instancia/overrides, fuente inmutable, invalidación/repair, copy/paste/undo.
2. Guardas reales RPC/DocStore: batch atómico, conflictos, read-only/zonas/grupo y MCP parity.
3. UI aislada: configurar frame, editar Desktop/Tablet/Móvil, comprobar herencia y overrides,
   restablecer, undo/redo, resize sin ops, dos instancias del mismo componente y texto con wrap.
4. Exportar HTML/CSS, HTML/Tailwind y React/Tailwind. Compilar proyecto exportado real con
   Tailwind v4; comparar DOM/geometría y capturas a 1440/1024/1023/768/767/390 px y ancho intermedio.
   Evitar overflow no intencional y comprobar texto/layout/componentes/temas/assets/iconos.
   Incluir regresiones estáticas y `scripts/check-react-export.ts` cuando cambie exportReact.
5. Typecheck, suite completa, focused, bundle, diff --check, ui-shots --blank-docs y Preview
   independiente del integrador. Fixtures aislados: no documentos reales ni llaveros/permisos.
6. Revisión Astra y corrección de fallos reproducidos. Informar fuentes/decisiones, logs, archivos
   cambiados y límites; Electron empaquetado/Safari/Firefox no acreditados por Chromium.

## Ejecución

Contrato concretado: `responsive:{enabled:true}` en frame raíz; patches `breakpoints.tablet/mobile`
por nodo. `expectedResponsive` es snapshot visual ordenado validado contra la fuente del batch.
Estilos de texto existentes son recipes resueltas/referencias `$style.*`; se reutilizan, sin nuevo
tipo de estilo. Path/polygon/star rechazan width/height/fill/stroke/radius/shadow/backdropBlur por
perfil: conservan geometría/pintura base, con posición/visibilidad/transformación/opacidad adaptables.
Export usa `(width < 1024px)`/`(width < 768px)` y utilidades `max-[…]:[…]!` de Tailwind v4,
más CSS complementario. Se corrigieron origen de selecciones y externalización de recursos en CSS.

Rama `sprint10/breakpoints-responsive`, base d0cd813. WIP ajeno: TASKS con Sprint 8/16,
docs/sprint8-status.md, docs/sprint8-cross-browser-acceptance.md y documents/.attachments/.
Manifest/patch en `.factory/shots/sprint10-responsive/`. Sol medium implementa contrato integrado
modelo–editor–export, Astra revisa/acepta. Solo Codex; sin subdelegación del implementador.
Sin staging/commit/push/merge/publicación ni cambios globales, credenciales o permisos. El padre
actualiza TASKS/AGENTS/estado tras aceptación, preservando apartados ajenos.
