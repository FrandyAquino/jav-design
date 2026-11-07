# Sprint 7 · Snapshots compartidos (requisito 2)

Copia fija, de solo lectura y autocontenida de **todo el documento** (todas sus páginas visibles) en el estado de una
revisión concreta: crear, ver, descargar y revocar desde el editor. Este documento es la evidencia de la unidad y la
receta de integración para el coordinador.

## Alcance real (léase primero)

- **El enlace es solo local.** El servidor escucha en `127.0.0.1` y la política de Host rechaza cualquier otro nombre
  (túneles, IP de la LAN, DNS rebinding). `http://127.0.0.1:<puerto>/s/<token>` solo se abre **en este equipo y con
  Jav en marcha**. No se amplió el bind ni la lista de Host, no hay despliegue ni túnel. La UI y la cabecera lo dicen
  (`SHARE_LOCAL_ONLY`).
- **Para enviarlo a otra persona: «Descargar HTML».** Es un único archivo con imágenes, fuentes e iconos dentro, sin
  JavaScript, que se abre sin servidor y sin red.
- **Revocar** borra el enlace para siempre (también tras reiniciar). **No puede borrar copias ya descargadas.**
- Sin caducidad (no se pidió): la vida del snapshot es crear → revocar, con cuotas.
- Las pruebas de este documento son de **código** (handler HTTP real en loopback, Chrome headless en loopback). No
  prueban accesibilidad desde otra máquina, porque por diseño no la hay.

## Qué se incluye y qué se rechaza

| Recurso | Cómo entra | Si no se puede |
| --- | --- | --- |
| Imágenes `data:image/…;base64` (nodos, capas de relleno, máscaras, variables) | Tal cual, en `url("data:…")` de CSS (también los SVG subidos: como imagen, nunca como marcado) | — |
| Imágenes `http(s)` o rutas | **No** se descargan | Se **rechaza** el snapshot: «El documento usa N imágenes que no están guardadas dentro del archivo (por ejemplo en «Capa»)…» |
| Fuentes propias (`doc.fonts`) | `@font-face` en `data:` (`fontFaceCss`) | — |
| Google Fonts | Hoja reconstruida de `GoogleFontCache` (caché local; si falta, la caché la baja por su proxy fijo de Google, como ya hace el editor) → woff2 en `data:`; solo pesos/estilos usados (algoritmo de CSS) y subconjuntos `unicode-range` con caracteres usados | Se **rechaza**: «No se pudo incrustar la fuente «X»…» (p. ej. `JAV_FONTS_OFFLINE=1` sin caché) |
| Iconos Lucide, Material, Phosphor | `<svg>` en línea desde los datos de `core/render/iconsets` (Lucide ya no usa el CDN de `exportHtml`) | Se **rechaza** («No se pudieron cargar los trazados…») |
| Enlaces | `https`/`http` externos, `mailto:`, `tel:`, `#ancla`. Sin `target` (sandbox sin pop-ups) | Rutas `/…`, `localhost`, `127.x`, `[::1]`… se quitan del enlace (el texto queda) |
| Páginas | Todas salvo las ocultas de librería (`page.library`). Cambio de página por anclas (`:target`), sin JS | Página vacía → «Esta página está vacía.» |

No se reutilizó `exportHtml` (CDN de Lucide y `<link>` a Google). Se reutiliza `exportHtmlCode` en modo fragmento (sin
`<head>` ni scripts) y se envuelve en un documento propio. **No se cambió ningún default de exportación.**

## Seguridad

- **Tokens**: 32 bytes de `randomBytes` en base64url (43 caracteres). En disco el nombre es `sha256(token)`; el
  token se guarda en el registro (0600) para volver a enseñar el enlace. Comparación con `timingSafeEqual`.
- **Rutas**: `GET|HEAD /s/<token>` y `/s/<token>/download`, comparadas sobre la ruta **cruda**. Malformado,
  desconocido, revocado, traversal (`..`, `%2e`, `%00`), mayúsculas, barras de más y otros métodos → **el mismo 404**
  (estado, cabeceras y cuerpo).
- **Respuesta**: `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src
  data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-downloads` (sin `allow-scripts`
  ni `allow-same-origin`: origen opaco), `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `nosniff`,
  `X-Frame-Options: DENY`, `CORP/COOP same-origin`, `X-Robots-Tag: noindex`. Descarga con
  `Content-Disposition: attachment` (nombre ASCII + `filename*` UTF-8).
- **Archivo**: `<meta http-equiv="Content-Security-Policy">` con lo que vale en `<meta>` (sin `sandbox` ni
  `frame-ancestors`, que no funcionan ahí) y `<meta name="referrer" content="no-referrer">`.
- **Saneado, no solo CSP**: todo texto y atributo pasa por `escapeHtml`; enlaces por lista blanca; después
  `validateShareHtml` revisa el HTML final con listas blancas de etiquetas (`div`, `span`, `a`, `svg`, `path`…),
  atributos (ningún `on*`), ids (`jav-p-N`), `xmlns`, enlaces, `url()` (solo `data:image/…` en estilos y
  `data:font/…` en `<style>`), CSS peligroso (`\`, `expression(`, `@import`, `javascript:`, `image-set(`…) y que no
  quede `<`/`>` suelto. Si algo no encaja, no se guarda nada.
- **Sin referencias mutables**: nada a `/api`, adjuntos, caché de fuentes, editor ni documento vivo; el token no va
  dentro del archivo descargado (el botón «Descargar HTML» lo inserta el servidor solo en la vista).
- **Gestión solo desde el editor**: WS `share:request` (Host/Origin exactos del editor), nunca `POST /api/rpc` ni MCP;
  campo a campo. La vista pública **no** lleva `docId`, hash ni token salvo dentro de la URL.
- **Captura consistente**: `create` clona (`cloneDocumentData`) **dentro** del candado del documento (el mismo de los
  lotes) y toma `headRevision`; fuentes, iconos y HTML se materializan fuera del candado. Una creación a la vez.
- **Almacén privado** (`ShareStore`): carpeta 0700 (se rechaza si es enlace simbólico), archivos 0600, `O_NOFOLLOW`,
  temporal `O_EXCL` + `sync` + `rename` + `sync` de la carpeta. El registro `<id>.json` se escribe **después** del HTML
  y es el punto de confirmación: un snapshot a medias nunca se sirve y se limpia al arrancar. Revocar quita del índice
  (404 inmediato), borra el registro (duradero) y luego el HTML. Leer comprueba tamaño y SHA-256 y vuelve a mirar el
  índice tras leer (una revocación concurrente gana). Archivos ajenos en la carpeta se ignoran.
- **Cuotas**: 20 por documento, 100 en total, 40 MB por snapshot, 400 MB en total (`SHARE_LIMITS`).
- **Secretos**: no se leen ajustes, claves ni proveedores; solo el documento, su candado y la caché de fuentes.

## Archivos

| Capa | Archivo |
| --- | --- |
| core | `src/core/export/share.ts` (contrato, límites, textos), `shareHtml.ts` (documento, saneado, validador), `shareFonts.ts` (caras de Google) |
| server | `src/server/share/store.ts` (almacén), `src/server/share/snapshot.ts` (materializar), `src/server/api/shareRpc.ts` (crear/listar/revocar + `handleShareRequest` para el WS), `src/server/http/share.ts` (rutas `/s/…`) |
| editor | `src/editor/state/share.ts`, `src/editor/features/share/ShareDialog.tsx`, `ShareRow.tsx` |
| pruebas | `tests/core/export/share{Html,Fonts}.test.ts`, `tests/server/share/store.test.ts`, `tests/server/api/shareRpc.test.ts`, `tests/server/http/share.test.ts`, `tests/editor/state/share.test.ts`, `tests/helpers/shareFixtures.ts` |
| QA | `scripts/qa-share.ts` (Chrome headless aislado) |

## Receta de integración (coordinador)

**1. `src/server/main.ts`**

```ts
import { createShareRpc } from "./api/shareRpc.ts";
import { defaultSharesDir, ShareStore } from "./share/store.ts";

// Snapshots compartidos: carpeta privada propia. Con JAV_DOCS_DIR temporal (pruebas/QA) queda aislada sola.
const shares = new ShareStore({ dir: defaultSharesDir(process.env, store.dir) });
await shares.init();
// después de `docLocks` y `fonts`:
const shareRpc = createShareRpc({ store, exclusive: docLocks, shares, fonts, origin: `http://127.0.0.1:${JAV_PORT}` });
```

y pasar `shares` a `createHttpHandler({ …, shares })` y `share: shareRpc` a `createEditorMessageHandler({ …, share: shareRpc })`.
Por defecto la carpeta es `<documentos>/.jav-shares` (o `JAV_SHARES_DIR`); añadir `documents/.jav-shares/` a `.gitignore`.
Scripts y pruebas que arrancan el servidor con `JAV_DOCS_DIR` temporal ya no tocan la carpeta del usuario; si usan la
carpeta real de documentos, pasar `JAV_SHARES_DIR` temporal.

**2. `src/server/http/router.ts`** (antes del fallback del SPA, después de `securityHeaders`):

```ts
import type { ShareStore } from "../share/store.ts";
import { createShareHandler, isShareRoute } from "./share.ts";
// Deps: shares?: Pick<ShareStore, "read">;
const handleShare = createShareHandler(shares ?? { read: async () => null });
// en el handler, tras `securityHeaders(res, req.headers.host!)`:
if (isShareRoute(req, url)) return await handleShare(req, res);
```

(El handler pisa el CSP del editor con el suyo. Sin `shares`, toda `/s/…` da el 404 uniforme.)

**3. `src/server/editor/messages.ts`**

```ts
import { handleShareRequest, type ShareRpc } from "../api/shareRpc.ts";
// EditorMessage: | { type: "share:request"; ref: string; action: unknown; id: unknown; shareId?: unknown }
// Deps: share?: ShareRpc;
case "share:request": {
  const body = share
    ? await handleShareRequest(share, { action: msg.action, id: msg.id, shareId: msg.shareId })
    : { ok: false, error: SHARE_ERRORS.unavailable };
  ws.send(JSON.stringify({ type: "share:result", ref: refOf(msg.ref), ...body }));
  return;
}
```

**4. `src/editor/services/net.ts`** (igual que `requestHistory`/`settleHistory`):

```ts
import { setShareTransport, type ShareRequest } from "../state/share.ts";
// pendingShare + settleShare(ref, value) como pendingHistory; timeout 120 s (crear puede descargar fuentes).
export function requestShare(request: ShareRequest) { /* ws.send({ type: "share:request", ref, ...request }) */ }
// en la conexión: setShareTransport(requestShare);  (null al desconectar, como history)
// ServerMessage: | ({ type: "share:result"; ref: string } & Record<string, unknown>)
case "share:result": settleShare(msg.ref, msg); return;
```

**5. `src/editor/app/TopBar.tsx`**

```tsx
import { Share2 } from "lucide-react";
import { openShare } from "../state/share.ts";
import { ShareDialog } from "../features/share/ShareDialog.tsx";
<button type="button" aria-label="Compartir snapshot" data-tip="Compartir snapshot" onClick={(e) => openShare(e.currentTarget)} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"><Share2 size={14} /></button>
<ShareDialog />
```

**6. Documentación general**: entrada en `AGENTS.md` (Arquitectura: `server/share/`, `core/export/share*.ts`,
`editor/features/share`; Seguridad: resumen de arriba) y en la skill `jav-security`.

## Evidencia

Comandos ejecutados (Mac ARM, 2026-11-06):

```
npx tsx --test tests/core/export/shareHtml.test.ts tests/core/export/shareFonts.test.ts \
  tests/server/share/store.test.ts tests/server/api/shareRpc.test.ts tests/server/http/share.test.ts \
  tests/editor/state/share.test.ts                       → 45 pruebas, 0 fallos
npm run typecheck                                        → sin errores
npx tsx scripts/qa-share.ts                              → ok: true (salida 0)
```

Qué prueban:

- **HTTP real** (`tests/server/http/share.test.ts`): DocStore real en carpeta temporal, candado real, `GoogleFontCache`
  real sembrada y offline (cualquier `fetch` falla la prueba; 0 llamadas), `ShareStore` en disco y la ruta montada como
  en la receta. Crear → editar el original (texto, nombre, página nueva) → ver y descargar **byte a byte iguales** →
  revocar → 404 en ver/descargar → reiniciar el almacén → sigue 404 y no quedan archivos. Snapshot activo sobrevive a
  reiniciar. Cabeceras exactas. Archivo autocontenido: Inter (normal y cursiva), Lobster, fuente propia, PNG y SVG en
  `data:`, Lucide/Material/Phosphor en `<svg>`, sin el subconjunto griego no usado; en atributos y CSS solo
  `xmlns` y el enlace externo permitido; nada de `/api`, `localhost`, Google ni `unpkg`; sin la página de librería.
  15 rutas hostiles + 4 métodos → 404 idéntico; Host ajeno → 421; HTML manipulado o cambiado por enlace → 404.
- **Almacén**: permisos 0700/0600, cuotas, limpieza al arrancar (temporales, HTML sin registro, registros falsos, enlace
  simbólico no seguido, archivos ajenos intactos), carpeta-enlace rechazada, carreras leer/revocar y crear/revocar,
  fallo de escritura sin restos.
- **RPC**: clonado dentro del candado (espera al lote en curso; una mutación del objeto vivo durante la
  materialización no aparece), vista sin `docId`/token/hash, huérfanos revocables, una creación a la vez, imagen remota
  y fuente ausente → error accionable sin guardar nada, tope de bytes, errores internos → texto genérico.
- **Core**: validador (18 inyecciones rechazadas, CSP del meta alterada), enlaces, fuentes (`matchWeight`,
  subconjuntos, hoja hostil), nombres de archivo y `parseShareInfo` del cliente.
- **Editor (estado)**: abrir/cerrar con respuestas tardías, una petición a la vez, errores, confirmación de revocar,
  copiar enlace (y fallo del portapapeles), bloqueos y cuotas.
- **Chrome headless** (`scripts/qa-share.ts`, todo en carpetas temporales que se borran, perfil propio, DNS anulado y
  proxy sumidero salvo `127.0.0.1`): la vista corre en origen `null`, sin scripts, primera página visible, fuentes
  incrustadas cargadas (`document.fonts.check`), 4+ `<svg>`, imágenes `data:`; la pestaña solo pide la propia página;
  `#jav-p-2` cambia de página sin JS; modo oscuro; **el botón «Descargar HTML» descarga de verdad** (sandbox con
  `allow-downloads`) con el nombre sugerido y el archivo es byte a byte el guardado; ese archivo abierto desde
  `file://` con el servidor ya cerrado se pinta igual, sin botón ni token y sin ninguna petición salvo él mismo; sin
  violaciones de CSP. El sumidero sí recibe tráfico de fondo del propio Chrome (servicios del navegador, no de la
  página): se informa como dato, el gate de la página es el registro `Network` de su pestaña. Capturas en
  `.factory/shots/share/` (`share-view`, `-page2`, `-dark`, `share-file`).

## Pendiente para el coordinador (no hecho aquí)

- Cablear según la receta y añadir una prueba de router con `createHttpHandler` real (`/s/…` antes del SPA).
- QA visual del diálogo en el editor real (`ui-shots`: estados vacío, creado, confirmar revocar, error de imagen
  remota, claro/oscuro) y comprobar «Descargar HTML» y «Abrir» desde el editor; en **Electron** revisar cómo
  `desktop/main.ts` trata `target="_blank"` y las descargas (`will-download`) de `127.0.0.1`.
- `.gitignore` (`documents/.jav-shares/`), `AGENTS.md` y la skill `jav-security`.
- `npm test` completo (2026-11-06, árbol con trabajo de otras unidades en curso): 3548 pruebas, 3547 pasan, 1 falla
  **ajena a esta unidad**: `tests/core/model/overflow.test.ts` › «guardia: clip y overflow crudos solo en
  core/model/overflow.ts» por `src/editor/features/canvas/cullMeasure.ts:56: st.overflow` (unidad de virtualización).
  Todas las pruebas de snapshots pasan, incluida `tests/architecture.test.ts`.
