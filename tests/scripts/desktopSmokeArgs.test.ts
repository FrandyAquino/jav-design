import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nativeSmokeArgs } from "../../scripts/desktop-smoke-args.ts";

describe("nativeSmokeArgs", () => {
  it("en macOS aísla el llavero (el diálogo de «Safe Storage» bloquearía el arranque tras cada firma ad hoc)", () => {
    assert.deepEqual(nativeSmokeArgs("mac", 9222, ["/tmp/a.jav"]), ["--remote-debugging-port=9222", "--use-mock-keychain", "/tmp/a.jav"]);
  });

  it("los archivos van después de los interruptores y en Windows/Linux no se añade nada más", () => {
    assert.deepEqual(nativeSmokeArgs("win", 1, ["C:\\a.jav"]), ["--remote-debugging-port=1", "C:\\a.jav"]);
    assert.deepEqual(nativeSmokeArgs("linux", 2), ["--remote-debugging-port=2"]);
  });
});
