# Sprint 10 · Breakpoints, sitio estático y código en el canvas (specs 043–045)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 10.1 · Breakpoints (spec 043)

- Frame raíz web habilitado con `responsive:{enabled:true}`; patches `breakpoints.tablet/mobile` por nodo. Desktop ≥1024, Tablet ≥768, Móvil <768; cascada base→tablet→mobile. Quitar una clave restaura herencia; 0/false no la eliminan.
- `core/model/responsive.ts`/`responsiveProps.ts`: whitelist visual y resolver puro; componentes antes de overrides explícitos de instancia. `expectedResponsive` compara la fuente bajo batch. MCP usa batch/get_nodes y permisos existentes.
- Panel diferido `features/responsive/ResponsiveSection.tsx`; preview efímero en `state/responsive.ts`, ancho distinto del de diseño. `sendOps` enruta ediciones visuales al perfil activo; estructura se edita al salir. No ops por resize/perfil.
- `core/export/responsive.ts`: un árbol, snapshots CSS completos, media queries y utilidades Tailwind v4 con CSS complementario. Las selecciones exportadas normalizan su origen; los generadores comparten fuente externalizada con `assets:false`. Fuentes incluyen todos los perfiles.
- `path/polygon/star` mantienen geometría/pintura base y rechazan overrides no soportados; adaptar contenedores/posición/visibilidad/transformación. PNG/PDF/PPTX/Motion/prototipos conservan base. Evidencia en `docs/sprint10-responsive-status.md`; bundle 637994/675840 bytes gzip, sin elevar cap.

### Sprint 10.2 · Sitio estático local (spec 044)

- `core/export/site.ts` selecciona un frame raíz visible y genera HTML sin scripts. `server/export/site.ts` incorpora fuentes e iconos, valida la salida y limita a 16 MiB. Comparte fuentes con snapshots mediante `server/export/embeddedFonts.ts`.
- `exportSite` fija documento/revisión bajo el candado; solo lectura del diseño. `jav_export_site` exige Exportación y rechaza grupos/críticos. Crea una carpeta nueva mediante `storage/siteExport.ts`, respetando exportTarget y rechazando enlaces simbólicos y carpetas existentes.
- Código → Descargar sitio estático entrega `index.html` mediante HTTP con documento, frame y revisión explícitos. El WS del editor espera las escrituras directas enviadas por ese socket, incluidos lotes, restauraciones, importaciones, inserciones desde librería, trabajos de assets hasta su resultado y elección o reversión de variantes. Las consultas de historial, búsquedas de assets y vistas previas de código permiten seguir descargando. La petición `doc:confirm` publica el documento confirmado y devuelve su secuencia visible y revisión. Un rechazo, cambio de selección/documento o edición durante la descarga impide guardar una copia obsoleta. El GET comprueba la revisión al fijar el snapshot y al terminar de materializarlo y devuelve `X-Jav-Revision`. No hosting, rutas multipágina, prototipos, motion ni estados interactivos. Las imágenes remotas se rechazan; las fuentes se incorporan antes de descargar.
- Spec y validación: `docs/specs/044-publicar-sitio-local.md`, estado `site-export` de `ui-shots`. Conservar el límite del bundle y las fronteras existentes.

### Sprint 10.3 · Código en el canvas (spec 045)

- `core/model/codeLayer.ts`: configuración `code` opcional, inerte, en frame raíz visible no nota/reusable/librería; `expectedCodeLayer` se compara con la fuente original antes del batch. Límites, repair y viewport fijo se comparten con UI/RPC. No nuevo tipo de nodo.
- `server/code/`: compilación virtual con `esbuild-wasm`, imports React cerrados y runtime en Chrome separado. Contexto privado + iframe sandbox opaco. El OOPIF se identifica por el contexto privado y el padre directo: Chrome 143 informa `parentFrameId`; cuando también informa `parentId`, ambos deben coincidir. Código, plugins y registros comparten esta comprobación en `server/web/cdp.ts`. Red/navegación/descargas bloqueadas, CDP por pipe, cleanup de perfil/proceso y deadlines (arranque20s, código8s, sesión120s).
- La ventana de Chrome para código mide al menos 800 × 600 para que el compositor entregue fotogramas. El viewport emulado, el iframe y el PNG conservan las dimensiones de la capa, incluso a 1 × 1.
- `api/codeRpc.ts`: doc/revisión/propietario fijados; resultados por batch atómico. `runCode` default guarda; keepAlive:true solo preview. `codeSession` input/capture/save/stop. CODE_ABORT solo servidor enlaza desconexión de WS/HTTP. MCP devuelve imágenes reales + metadata, sin PNG base64 dentro del texto.
- Inspector y superficie diferidos en `features/codeLayers/`; `services/codeClient.ts` serializa entradas, conserva cierre pendiente, no descarta Guardar vista y revalida identidad. Campo bloqueado mientras guarda configuración; borradores concurrentes se conservan. Canvas pasa codeSurface a NodeView; otras vistas no. Capturas eliminan la superficie efímera y exportan el resultado guardado.
- Resultados: React PNG, generadores nodos ordinarios; HTML/React/PDF/PPTX/sitio no ejecutan ni exportan el source. `scripts/package-code-runtime.ts` incluye React precompilado y WASM portable en escritorio/CLI/VSIX. Native esbuild solo en build/fallback de desarrollo, nunca dependencia del paquete distribuido.
- Validación y límites en `docs/sprint10-code-status.md`; estados UI `code-layers` y `code-async`, con documentos y runtime aislados. No inferir aceptación nativa de otras plataformas.
