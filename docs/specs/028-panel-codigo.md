# 028 · Panel Código (Sprint 4.2)

Código de la selección en tres sabores (React + Tailwind, HTML + Tailwind, HTML + CSS), con opciones, copiar
como HTML (⌘⌥C) y React de varios frames o de una página. Modo rápido de la fábrica.

## Decisiones

- **D1 · Todo en `core`, calculado en el editor.** El editor ya tiene el documento: el panel llama a
  `core/export/code.ts · exportCode(doc, target, format, options)` sin ir al servidor (sin endpoint nuevo).
  `target` = `{ ids: string[] }` (selección, uno o varios) o `{ page: string }`. Devuelve
  `{ code: string; language: "tsx" | "html"; css?: string; filename: string; warnings: string[] }`.
- **D2 · Formatos.** `react-tailwind` = `exportReact` de siempre (`css` = tema). `html-css` = el render de
  `exportHtml` (estilos en línea). `html-tailwind` = nuevo: el mismo generador de clases que React
  (`exportReact.ts`), emitiendo HTML (`class`, sin funciones de componente: las instancias se expanden en línea,
  iconos como `<i data-lucide>` como en `exportHtml`) y el tema como `<style type="text/tailwindcss">` con el
  `@theme` cuando es documento completo (con el script del CDN de Tailwind v4 browser, versión fija).
- **D3 · Opciones** (`CodeOptions`): `fullDocument` (HTML: `<!doctype>` completo con `<head>`, fuentes y
  scripts; si no, solo el fragmento · React: con o sin el `import` del tema como comentario de uso), `assets`
  (imágenes `data:` en línea; sin ella, `src` pasa a `./assets/<nombre-seguro>.<ext>` y un aviso lista los
  archivos) y `layerAttrs: "none" | "names" | "ids"` (`data-layer="Nombre"` o `data-jav-id="id"`, escapados;
  en React como atributos JSX). Por defecto: documento completo no, assets sí, `none`. Se recuerdan en
  `prefs` del editor, no en el documento.
- **D4 · Varios frames o página (React).** `exportReactMany(doc, target, options)`: un único `.tsx` con los
  componentes Jav compartidos una vez y una función exportada por raíz (nombres únicos con `uniqueName`); para
  una página, además `export function <Página>()` que las coloca en columna. HTML con varios: uno detrás de otro
  dentro del mismo documento. MCP: `jav_export_react` acepta también `ids` o `page` (en vez de `id`).
- **D5 · UI.** Cuarta pestaña «Código» del panel derecho (`Inspector.tsx`): selector de formato, opciones,
  «Página entera» como alcance, vista de solo lectura con fuente mono y botón «Copiar». Sin selección ni
  página: estado vacío. El cálculo va con `useDeferredValue` y se limita a 400 KB mostrados (lo demás se copia
  igual) para no bloquear.
- **D6 · Copiar como HTML (⌘⌥C).** Atajo y entrada del menú contextual: `html-css` fragmento de la selección al
  portapapeles como `text/html` y `text/plain` (`ClipboardItem`; si falla, `writeText`). Va en
  `ShortcutsDialog`.

## Contrato (lo implementa T1; T2 y T3 lo usan)

```ts
// core/export/code.ts
export type CodeFormat = "react-tailwind" | "html-tailwind" | "html-css";
export type LayerAttrs = "none" | "names" | "ids";
export interface CodeOptions { fullDocument: boolean; assets: boolean; layerAttrs: LayerAttrs }
export const DEFAULT_CODE_OPTIONS: CodeOptions; // { fullDocument: false, assets: true, layerAttrs: "none" }
export type CodeTarget = { ids: string[] } | { page: string };
export interface CodeResult { code: string; language: "tsx" | "html"; css?: string; filename: string; warnings: string[] }
export function exportCode(doc: JavDocument, target: CodeTarget, format: CodeFormat, options?: Partial<CodeOptions>): CodeResult;
// core/export/exportReact.ts
export function exportReactMany(doc: JavDocument, target: CodeTarget, options?: Partial<CodeOptions>): ReactExport;
```

## Tareas (archivos disjuntos)

| Tarea | Archivos |
|---|---|
| T1 core | `core/export/code.ts` (nuevo), `core/export/exportReact.ts`, `core/export/exportHtml.ts` + `tests/core/export/code.test.ts` |
| T2 editor | `editor/features/code/CodePanel.tsx` + `codeModel.ts` (nuevos), `inspector/Inspector.tsx`, `state/store.ts` (tab), `state/prefs.ts`, `state/actions.ts` (copyAsHtml), `canvas/contextMenuModel.ts`, `ContextMenu.tsx`, `app/App.tsx` (atajo), `app/ShortcutsDialog.tsx` + `tests/editor/features/code/codeModel.test.ts` |
| T3 server/MCP | `server/api/rpc.ts`, `server/mcp.ts`, `server/http/exports.ts` + `tests/server/api/exportReactMany.test.ts` |
