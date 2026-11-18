# Code Connect · Sprint 11.3

`codeConnect` es metadato opcional de un frame reutilizable o un conjunto de variantes. Una variante individual configura la conexión en su conjunto. Es compatible con documentos anteriores y se cambia por un lote deshacible, con comparación de `expectedCodeConnect` bajo el mismo candado.

```json
{
  "module": "@/components/button",
  "export": "Button",
  "props": { "label": "title", "size": "variant" },
  "slots": { "Acciones": "footer" }
}
```

`export: "default"` elige el export predeterminado. Los módulos son identificadores relativos, de paquete o alias del repo; no URLs, rutas absolutas ni expresiones. Los mapeos contienen únicamente nombres. No se ejecuta ni se lee el repositorio desde el editor.

La exportación React crea un adaptador con los defaults y tipos de Jav que importa el componente externo. Pasa propiedades de texto y booleanas, ejes, componentes de intercambio, slots y `className`. Sin mapeo conserva el nombre generado. Los slots se identifican por nombre y comparten prop entre variantes. HTML sigue usando el diseño del canvas.

Un override visual o tema que el API del componente no puede representar conserva el diseño expandido e informa un aviso. Un mapeo que queda obsoleto (se elimina una prop o slot) también conserva el componente generado y avisa. No se modifica el documento durante la exportación. La apariencia final del componente externo depende de su implementación real en el repo.

El panel mantiene borradores y los errores al fallar el guardado, bloquea envíos duplicados y espera confirmación del servidor. Cambiar de documento o componente desmonta el borrador anterior.
