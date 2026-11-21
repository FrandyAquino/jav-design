# Compatibilidad de registries shadcn

Contrato consultado el 20 de noviembre de 2026 y snapshots exactos con SHA-256 en `tests/fixtures/registries/sources.json`. Conversor `jav-registry-1`. El soporte se determina por elemento y sus muestras, no por pertenecer a un proveedor.

| Entrada | Resultado |
| --- | --- |
| React 19, JSX/TSX, módulos virtuales relativos y aliases resolubles | Capas nativas: frames, textos, vectores e imágenes incorporadas |
| Tailwind v4 y CSS declarativo acotado | Geometría, flex verificable, tipografía y pinturas; propiedades omitidas se advierten |
| CVA con objeto literal y combinaciones acotadas | Conjunto de variantes editable; no evaluar configuración en Node |
| Props de texto inferibles y `children` passthrough con una marca DOM comprobada | Propiedades nativas y slots; los casos ambiguos permanecen parciales |
| Tokens CSS referenciados explícitamente | Variables con prefijo y eje claro/oscuro; no se infieren por coincidencia de color |
| SVG inline | Vectores editables según el importador SVG existente |
| PNG/JPEG/WebP/GIF externos | Descarga pública acotada e incorporación; sin cookies ni tokens del registry |
| Hooks, hover/focus/pressed, animaciones, `asChild`, transformaciones no representables | Muestra visual parcial con motivo; no se afirma comportamiento equivalente |
| Paquetes no permitidos, imports de Node/servidor, código sin componente visual | No compatible; no se instala ni ejecuta en el servidor |
| Configuración Tailwind JavaScript, scripts de instalación, docs/envVars del proveedor | No se ejecutan |

Runtime confiable fijado: React del proyecto, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 3.7.1, cn 0.5.2, radix-ui 1.8.1 y lucide-react 1.62.0. En desarrollo se preparan fuera del repositorio, sin scripts y con entorno mínimo. El empaquetado incorpora los recursos del runtime; no instala paquetes del proveedor al abrir la app.

Los catálogos actuales publican también `registry:example` y `registry:internal`, extensiones ausentes del enum oficial fijado. Se admiten como datos y no se presentan como componentes convertidos automáticamente. Los catálogos fragmentados y paginados deben completarse desde cero, sin saltos; un elemento individual no implica descubrimiento del catálogo.

## Límites y evidencia

Por grafo: 64 elementos, profundidad 16, 16 MiB descargados; catálogos de hasta 512 elementos y 16 páginas/fragmentos. Kit de hasta 5.000 capas y 8 MiB de previews. Dependencias y componentes se deduplican por identidad canónica. Un catálogo mayor que el presupuesto no se etiqueta como importación completa.

Compilador WASM en worker: heap V8 256 MiB, vigilancia heap+external 512 MiB, CPU observada 10 s y pared 20 s. Chrome por muestra: perfil/contexto propios, origen opaco, mundos distintos para ejecutar y extraer, sin red/navegación/descargas, RSS agregado observado 1,5 GiB y plazo 20 s. Trabajo total 180 s. La vigilancia mata el proceso al detectar exceso; no constituye una cuota dura del sistema operativo. La ejecución del conversor requiere macOS/Linux con Chrome y las APIs de vigilancia de Node 24 usadas por el runtime. Windows queda no compatible en esta versión por falta de ese watchdog; no se degrada silenciosamente el aislamiento.

Pruebas con JSON reales fijados y Chrome real: Button oficial (48 variantes), Kibo Announcement (tres exports compuestos) y MagicUI Shimmer producen capas nativas y se clasifican parciales por sus límites concretos. No son pruebas de proveedor IA ni equivalencia por píxeles. La aceptación integrada y sus resultados finales se registran en `sprint15-status.md`.

El código original y los manifiestos permanecen privados, separados de los documentos `.jav`. Los previews PNG solo muestran el original; no constituyen el componente instalado. Las licencias MIT de los fixtures están archivadas, pero la interfaz muestra “licencia no declarada” cuando el elemento remoto no la publica.

La repetición final produjo 241 nodos de documento/48 textos/48 variantes en Button; 15 nodos/3 textos/tres unidades en Announcement; cinco nodos/un texto en Shimmer. Estos recuentos incluyen las instancias nativas de muestra y no imágenes de referencia. Los tres resultados son parciales; Announcement advierte además recorte del viewport de referencia. Resultado completo en [provider-conversions.json](sprint15-evidence/provider-conversions.json).
