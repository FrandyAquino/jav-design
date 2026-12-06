import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { labelKey } from "../../../../src/editor/ui/arc/button/labelKey.ts";

// docs/perf/ULTRAREVIEW.md · F7: el botón «Agentes» cambiaba de clave cada vez que un commit externo encendía o apagaba
// el punto de estado, y Button animaba el cambio (fundido + muelle de anchura) ~250 ms tras cada edición.
test("F7: un hijo que solo cambia de props (oculto o con etiqueta) no cambia la clave de la etiqueta", () => {
  const icon = createElement("svg", null);
  const idle = labelKey([icon, createElement("span", { hidden: true })]);
  const busy = labelKey([icon, createElement("span", { "aria-label": "Persona trabajando" })]);
  assert.equal(idle, busy);
  // Montar y desmontar el hijo sí cambia la clave: por eso el punto de la barra queda siempre montado.
  assert.notEqual(labelKey([icon, false]), busy);
});
