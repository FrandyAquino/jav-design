import assert from "node:assert/strict";
import { test } from "node:test";
import { parallelIntent } from "../../../../src/editor/features/agent/parallelIntent.ts";

const of = (text: string) => {
  const r = parallelIntent(text);
  return r && `${r.kind}:${r.count}:${r.axis}`;
};

test("pide propuestas: verbo, número y nombre; el eje sale del texto", () => {
  assert.equal(of("Haz 3 variantes de este hero"), "variants:3:creative");
  assert.equal(of("créame cuatro propuestas de estilo"), "variants:4:style");
  assert.equal(of("Dame 2 versiones de layout"), "variants:2:layout");
  assert.equal(of("quiero 9 variaciones"), "variants:6:creative");
  assert.equal(of("Haz tres nuevas versiones"), "variants:3:creative");
  assert.equal(of("give me 3 variations"), "variants:3:creative");
});

test("pide varios agentes: repartir, o propuestas si las nombra", () => {
  assert.equal(of("Diseña la landing con 6 agentes"), "split:6:creative");
  assert.equal(of("Quiero que seis agentes se repartan las partes de la app"), "split:6:creative");
  assert.equal(of("Invoca a 6 agentes para que me creen variantes"), "variants:6:creative");
  assert.equal(of("usa 4 agentes y que se dividan las variantes del menú"), "split:4:creative");
});

test("lo que es contenido o no lleva número no cambia el modo", () => {
  for (const text of [
    "", "Diseña una landing", "Una tarjeta de producto con 3 variantes de color", "Haz 3 versiones de precio", "Haz una variante",
    "Panel para 6 agentes inmobiliarios", "Un panel con 5 agentes activos", "Un chat con 3 agentes de soporte", "Diseña un panel con 1 agente", "Lista de agentes", "Haz 3 tarjetas",
  ]) assert.equal(of(text), null, text);
});

test("un solo agente manda sobre el número de propuestas, salvo uno por propuesta", () => {
  for (const text of ["Haz 3 variantes, todas con un solo agente", "Haz 3 variantes con el mismo agente", "make 3 variations with one agent", "usa un agente y haz 3 variantes", "Haz 3 variantes con un solo agente y pon una foto en cada tarjeta"]) assert.equal(of(text), null, text);
  assert.equal(of("Haz 3 variantes, un agente por variante"), "variants:3:creative");
  assert.equal(of("Haz 3 variantes, cada una con un agente"), "variants:3:creative");
  assert.equal(of("Haz 3 variantes con un agente para cada propuesta"), "variants:3:creative");
});

test("lo dudoso se ofrece, no se aplica; lo citado es contenido", () => {
  const sure = (text: string) => parallelIntent(text)?.certain;
  assert.equal(sure("Haz 3 variantes de este hero"), true);
  assert.equal(sure("No me convence. Haz 3 variantes"), true);
  assert.equal(sure("No me convence\nHaz 3 variantes"), true);
  assert.equal(sure("Do not use 3 agents"), false);
  assert.equal(sure("don’t use 3 agents"), false);
  assert.equal(sure("Hazlo tú, sin lanzar 3 agentes, no lo hagas con 3 agentes"), false);
  assert.equal(sure("Pon 3 agentes en el organigrama"), false);
  for (const quoted of ["Pon el texto «haz 3 variantes» en el botón", 'Botón "usa 3 agentes"', "título “crea 4 versiones”", "escribe `launch 3 agents`", "pon 'haz 3 variantes' ahí"]) assert.equal(sure(quoted), undefined, quoted);
});

test("un agente distinto por variante sigue siendo una petición de variantes", () => {
  for (const text of ["Haz 3 variantes con un agente distinto por variante", "Haz 3 variantes con un agente diferente para cada variante"]) {
    assert.equal(parallelIntent(text)?.kind, "variants", text);
    assert.equal(parallelIntent(text)?.count, 3, text);
  }
  assert.equal(parallelIntent("Haz 3 variantes con un solo agente"), null);
});
