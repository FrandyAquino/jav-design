# Sprint 15 · Registries de shadcn como kits sincronizados

## Alcance

Implementar íntegramente Sprint 15 de TASKS.md sobre ab4c9f9. Sprint 16 ya está integrado. Se mantienen las capas core/server/editor, el clonado independiente mutable de applyOps, CAS, undo, materialización y las optimizaciones existentes. No se modifican diseños reales ni se publica. Solo modelos OpenAI.

No existe spec previa del sprint: 032 define librerías, 033 kits, 025 conversión DOM y 045 aislamiento React. Esta spec añade el origen remoto, conversión y sincronización; el kit es un documento Jav publicado mediante LibraryInfo/LibraryIndex. No crear un catálogo de componentes incompatible.

## Compatibilidad fijada

Contrato shadcn consultado el 20-11-2026: registry.json SHA-256 e716ebe595bbc189db2627cb75f0484cd765a09eb397a89b1f1c49074220d4bb; registry-item.json cdf0fba75a26ebf594018264eff2d55407ec14deb3071d0fce0e2b20848e5d44. Guardar fixtures de ambos y contrastarlos. Catálogos admiten include y pagination. Nombres simples siempre resuelven al registry oficial; namespaces requieren origen registrado y plantilla explícita. Una URL individual no promete descubrir catálogo.

React 19, TSX/JSX virtual y Tailwind v4, con imports cerrados. Soporte se clasifica por conversión observada: compatible, parcial o no compatible con motivos. Hooks/animación/servidor no se convierten en comportamiento. No inventar primitivas ni presentar adapters aproximados como soporte completo. Dependencias desconocidas se rechazan por elemento sin perder los convertidos. Inferencia de CVA literal, propiedades y children solo mediante estructura verificable y muestras reproducibles; casos ambiguos conservan capas y advertencia.

## Contratos

`core/registries/types.ts` fija el intercambio entre resolver, conversor y sincronización. Los originales, hashes SHA-256, dependencias, revisión del proveedor si existe, fecha y versión del conversor viven en almacenamiento privado; .jav solo conserva nodos nativos y metadatos de librería existentes. Procedencia, autor/licencia y advertencias se consultan por registry.

Red pública con DNS fijado y rechazo de SSRF, esquemas/puertos/rutas hostiles. Credenciales Bearer opcionales por origen exacto, guardadas 0600, editables solo por UI; nunca en agentes, logs, documentos o errores. Sin ejecutar docs, envVars, scripts, configuración Tailwind ni instalar paquetes remotos en el repositorio. Paths/targets solo identifican módulos virtuales.

Compilación desechable y cancelable, imports virtuales y paquetes de runtime explícitos. Chrome separado, perfil efímero, entorno mínimo, sandbox opaco, sin red/descargas/navegación. Ejecución y extracción usan mundos distintos. Extraer DOM validado con parseWebTree/webTreeToNode; PNG únicamente para comparación. Acotar archivos, bytes, nodos, dependencias, profundidad, muestras, memoria y tiempo; documentar vigilancia frente a cuotas duras. Recursos externos solo por cliente seguro y presupuesto, nunca red del renderer.

Preparar no modifica documentos: devuelve vista previa, candidatos y huella. Instalar exige revisión/huella vigente y aceptación explícita de parciales. IDs deterministas por origen/export/variante; cambios estructurales ambiguos bloquean autoaplicación. Repetir mismo hash no duplica kit, componentes ni variables.

Sincronizar usa base remota instalada, kit local y nuevo remoto. Fusiona cambios independientes y pide local/origen/ambas ante conflicto. Ambas conserva IDs locales y remapea cierre remoto. Eliminaciones usadas, variantes/slots retirados y dependencias nuevas no se autoaplican. Las instancias y sus overrides permanecen; tokens locales se comparan contra base. Cada consumidor se confirma atómicamente con CAS, con resultado propio. No-op no crea historial ni borra redo. Undo/reinicio se reconcilian por contenido, nunca replay desconocido. Rollback pasa por la misma fusión. Desconectar conserva kit y consumidores.

Políticas por origen: avisar, automático seguro, pausado/fijado. Comprobación al abrir y periódica acotada con caché/ETag, backoff y cancelación. Fallo remoto conserva última versión usable.

UX diferida desde Librerías: URL/namespaces, búsqueda, selección, miniaturas, dependencias/estimación, original junto a capas, compatibilidad, cancelar/reintentar; estado de revisión/conflictos y sincronizar/rollback/desconectar. Ajustes privados accesibles desde Ajustes. MCP comparte servicio/guardas; no ofrece claves. Usar jav_library para consumir/insertar.

## Unidades y propiedad

1. Resolución: core/registries/schema.ts, server/registries/{http,resolver,settings}.ts y pruebas. Contrato tipos compartido propiedad del coordinador.
2. Conversión: server/registries/{compiler,runtime,converter,...}.ts, core/registries/conversion.ts y pruebas; sin cambios en renderer/applyOps.
3. Fusión: core/registries/sync.ts, server/registries/store.ts y pruebas. Servicio/RPC de integración del coordinador.
4. Integración: servicio de instalación/sync/polling, RPC/WS/MCP, UI diferida y ajustes. Repartir archivos antes de ejecutar esta capa.
5. Aceptación: fixtures oficial/MagicUI/Kibo con atribución; seguridad, cancelación, reinicio, editabilidad, exportación, conflictos y CAS. Rebuild explícito, UI/MCP E2E, typecheck, suite, bundle y revisión OpenAI.

## Cierre

Los checkboxes de TASKS solo se cierran con evidencia y commits. Registrar por separado fixtures, proveedores reales y ejecución nativa. No cerrar con descargas o raster. No ampliar a los pendientes de rendimiento globales. Conservar tope 675840 gzip y registrar nueva medición sin reutilizar evidencia histórica.
