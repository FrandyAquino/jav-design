import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileCode } from '../../../src/server/code/compiler.ts';
test('compiler accepts real React TSX and rejects filesystem, packages and reexports', async () => {
  assert.match(await compileCode('import React, {useState} from "react"; export default () => <button>{useState(0)[0]}</button>'), /__JAV_REACT__/);
  for (const source of ['import fs from "node:fs";export default fs', 'export {default} from "./secret"', 'export default require("child_process")', 'export default import("https://example.com/a.js")'])
    await assert.rejects(compileCode(source), /importación no permitida/);
});
