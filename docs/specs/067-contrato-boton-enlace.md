# 067 · Contrato de botón y enlace (U12)

Estado: **contrato, sin control en la interfaz.** El inspector de semántica (U12) expone solo encabezados,
regiones, listas, párrafo y texto alternativo con los campos existentes `semantic` y `alt`. Botón y enlace
no se ofrecen hasta que este contrato tenga campos, validación y exportación propios. Nada de este documento
se deduce del nombre de una capa.

## Por qué va aparte

Un botón o un enlace prometen comportamiento: foco, activación con teclado y un efecto. Un `<div>` con
`role="button"` sin manejador ni foco es un control falso, peor que un contenedor neutro. Jav exporta
representaciones visuales; por eso la primera versión no emite controles.

## Enlace (lo que ya existe)

- Campo: `href` en `text` y `frame` (Apariencia › Enlace), validado por `core/model/safe.ts`.
- Nombre accesible: el texto visible del contenido. Si el frame no tiene texto, el enlace no tiene nombre:
  el inspector debe advertirlo, no rellenarlo con el nombre de la capa.
- Destino: URL `http(s)`, `mailto:` o ancla validadas; las externas llevan `target="_blank"` y
  `rel="noopener noreferrer"`. Un `<a>` dentro de otro se omite con un comentario.
- Prioridad: `href` gana a `semantic` y a `alt` en HTML; el contenedor se exporta como `<a>`.
- Exportaciones: HTML estático, React visual, paquete React ejecutable y sitio estático. El canvas no navega.

## Botón (pendiente)

Para ofrecerlo harían falta, todos a la vez:

1. Campo explícito (p. ej. `control: { kind: "button", type: "button" | "submit" | "reset" }`), opcional,
   validado con zod y documentado como compatible.
2. Nombre accesible: texto visible o etiqueta explícita no vacía; nunca el nombre de la capa.
3. Comportamiento soportado: en React, una prop `onClick` opcional sin implementación inventada; en HTML
   estático, `<button type="button">` sin efecto, advertido en el catálogo de capacidades de exportación.
4. Validación de anidación: sin contenido interactivo dentro (enlaces, otros botones), ni dentro de un `<a>`.
5. Prototipos: una interacción de prototipo no convierte una capa en botón.

Hasta entonces: no hay campo `control`, el inspector no muestra «Botón» y los exportadores no emiten
`role="button"` ni `<button>` desde capas.
