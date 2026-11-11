import assert from "node:assert/strict";
import { test } from "node:test";
import { foldText } from "../../../../src/core/model/text.ts";
import { BUILTIN_SKILLS } from "../../../../src/core/agents/skills.ts";
import {
  applyPick,
  displayDir,
  firstActive,
  hasSendableContent,
  moveActive,
  pickable,
  slashKeyAction,
  slashStatus,
  slashToken,
  slashView,
  type SkillCatalog,
} from "../../../../src/editor/features/agent/slashModel.ts";

const catalog: SkillCatalog = {
  skills: [
    ...BUILTIN_SKILLS.map(({ name, description, source }) => ({ name, description, source })),
    { name: "marca", description: "Aplica la guía de marca Ácida", source: "user" },
    { name: "tablas", description: "Tablas densas", source: "user" },
  ],
  dir: "/Users/ana/.jav-design/skills",
  errors: [{ name: "enorme", message: "demasiado grande (máx. 32 KB)" }],
};

test("slashToken: `/` como primer carácter no blanco abre; en mitad no; modo grupo no", () => {
  assert.deepEqual(slashToken("/"), { query: "", start: 0, end: 1 });
  assert.deepEqual(slashToken("  /est"), { query: "est", start: 2, end: 6 });
  assert.equal(slashToken("haz /estados"), null);
  assert.equal(slashToken("/estados y más"), null, "con el cursor tras el espacio ya no es el token");
  assert.deepEqual(slashToken("/estados y más", 4), { query: "estados", start: 0, end: 8 });
  assert.equal(slashToken("/est", 0), null, "cursor antes de la barra");
  assert.equal(slashToken("/est", undefined, { group: true }), null);
  assert.equal(slashToken(""), null);
});

test("slashView: grupos De Jav y Tuyas, filtro sin acentos por nombre y descripción", () => {
  const all = slashView(catalog, "");
  assert.deepEqual(all.groups.map((g) => [g.title, g.options.length]), [["De Jav", 7], ["Tuyas", 3]]);
  assert.equal(all.options.at(-1)?.disabled, "demasiado grande (máx. 32 KB)");
  assert.equal(all.footer.text, "Tus skills: ~/.jav-design/skills/<nombre>/SKILL.md");
  assert.equal(all.footer.copyPath, "/Users/ana/.jav-design/skills");
  assert.equal(all.empty, null);

  assert.deepEqual(slashView(catalog, "est").options.map((o) => o.name), ["estados"]);
  assert.deepEqual(slashView(catalog, "MÓVIL").options.map((o) => o.name), ["movil"]);
  assert.deepEqual(slashView(catalog, "acida").options.map((o) => o.name), ["marca"]);
  assert.equal(slashView(catalog, "est").options[0]?.label, "/estados");

  const none = slashView(catalog, "xyz");
  assert.equal(none.options.length, 0);
  assert.equal(none.empty, "Ninguna skill coincide con «/xyz». Enter lo envía como texto.");
});

test("slashView: la skill del usuario que choca con una de Jav sale en «Tuyas» deshabilitada con su motivo", () => {
  const clash = "“estados” es una skill de Jav; usa otro nombre";
  const view = slashView({ ...catalog, errors: [...catalog.errors, { name: "estados", message: clash }] }, "");
  const jav = view.groups.find((g) => g.source === "jav")!;
  const mine = view.groups.find((g) => g.source === "user")!;
  assert.equal(jav.options.filter((o) => o.name === "estados").length, 1);
  assert.equal(jav.options.find((o) => o.name === "estados")?.disabled, undefined);
  const row = mine.options.find((o) => o.name === "estados");
  assert.equal(row?.disabled, clash);
  assert.equal(row?.label, "/estados");
  assert.notEqual(row?.id, jav.options.find((o) => o.name === "estados")?.id);
  // Filtrando, la de Jav sigue siendo la única elegible y la del usuario se lee deshabilitada.
  const est = slashView({ ...catalog, errors: [{ name: "estados", message: clash }] }, "est");
  assert.deepEqual(est.options.map((o) => [o.source, o.name, !!o.disabled]), [["jav", "estados", false], ["user", "estados", true]]);
  assert.equal(firstActive(est.options), 0);
  // Mismo error repetido: una sola fila; error con el nombre de una skill válida del usuario: no se duplica.
  const dup = slashView({ ...catalog, errors: [{ name: "estados", message: clash }, { name: "estados", message: clash }, { name: "marca", message: "x" }] }, "");
  assert.equal(dup.options.filter((o) => o.source === "user" && o.name === "estados").length, 1);
  assert.equal(dup.options.filter((o) => o.name === "marca").length, 1);
});

test("slashView: sin skills propias el pie invita a crear una; nombres raros no rompen ids", () => {
  const view = slashView({ skills: catalog.skills.filter((s) => s.source === "jav"), dir: "/home/leo/x", errors: [] }, "");
  assert.equal(view.footer.text, "Aún no tienes skills propias. Crea una en ~/x/<nombre>/SKILL.md");
  const odd = slashView({ skills: [], dir: "", errors: [{ name: "../Mal nombre", message: "nombre no válido" }] }, "");
  assert.match(odd.options[0]!.id, /^slash-error-[a-z0-9_-]+-0$/i);
  assert.equal(odd.footer.copyPath, null);
  assert.equal(displayDir("/opt/skills/"), "/opt/skills");
});

test("navegación: recorre deshabilitadas con vuelta, no las elige", () => {
  const { options } = slashView(catalog, "");
  const last = options.length - 1;
  assert.equal(firstActive(options), 0);
  assert.equal(moveActive(options, last, 1), 0);
  assert.equal(moveActive(options, 0, -1), last);
  assert.equal(moveActive(options, -1, -1), last);
  assert.equal(pickable(options, last), null, "deshabilitada");
  assert.equal(pickable(options, 0)?.name, "estados");
  assert.equal(firstActive([{ ...options[last]! }]), 0);
  assert.equal(firstActive([]), -1);
});

test("teclas: Enter/Tab eligen, Esc cierra, Enter sin coincidencias sigue su camino", () => {
  const { options } = slashView(catalog, "");
  assert.equal(slashKeyAction({ key: "ArrowDown" }, options, 0), "next");
  assert.equal(slashKeyAction({ key: "ArrowUp" }, options, 0), "prev");
  assert.equal(slashKeyAction({ key: "Enter" }, options, 0), "pick");
  assert.equal(slashKeyAction({ key: "Tab" }, options, 0), "pick");
  assert.equal(slashKeyAction({ key: "Escape" }, options, 0), "close");
  assert.equal(slashKeyAction({ key: "Enter", shiftKey: true }, options, 0), null);
  assert.equal(slashKeyAction({ key: "Enter", isComposing: true }, options, 0), null);
  assert.equal(slashKeyAction({ key: "Enter" }, options, options.length - 1), null, "deshabilitada");
  assert.equal(slashKeyAction({ key: "Enter" }, [], -1), null);
  assert.equal(slashKeyAction({ key: "ArrowDown" }, [], -1), null);
});

test("applyPick quita el token y deja el resto como encargo", () => {
  assert.deepEqual(applyPick("/esta", slashToken("/esta")!), { text: "", caret: 0 });
  assert.deepEqual(applyPick("  /esta del login", slashToken("  /esta del login", 4)!), { text: "del login", caret: 0 });
  assert.equal(hasSendableContent("", "estados"), true);
  assert.equal(hasSendableContent("  ", null), false);
  assert.equal(hasSendableContent("", "../x"), false);
});

test("estado del menú sin lista: espera, cargando a los 300 ms, sin conexión", () => {
  assert.equal(slashStatus(null, true, 100), "wait");
  assert.equal(slashStatus(null, true, 300), "loading");
  assert.equal(slashStatus(null, false, 0), "offline");
  assert.equal(slashStatus(catalog, false, 0), "ready");
  assert.equal(foldText("Ñandú ÁÉ"), "nandu ae");
});
