import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chainIsLocal, familiesOf, parseUnicodeRange, type CoverageProbes } from '../../../../src/editor/features/responsive/fontCoverage.ts';

const LATIN: [number, number] = [0, 0xff], GREEK: [number, number] = [0x370, 0x3ff];
/** Inter Variable con latín cargado y griego sin cargar; Arial local con latín; Lobster web sin cargar. */
function probes(over: Partial<CoverageProbes> = {}): CoverageProbes {
  return {
    declaredRanges: (f) => (f === 'Inter Variable' ? [LATIN, GREEK] : f === 'Lobster' ? [LATIN] : null),
    loaded: (f, c) => f === 'Inter Variable' && c.codePointAt(0)! <= 0xff,
    localHas: (f, c) => (f === 'Arial' && c.codePointAt(0)! <= 0xff) || (f === 'Inter Variable' && c.codePointAt(0)! <= 0xff),
    ...over,
  };
}
const chain = (f: string) => `"${f}", "Inter Variable", system-ui, sans-serif`;

test('rangos y familias', () => {
  assert.deepEqual(parseUnicodeRange('U+0000-00FF, U+0131, U+4??'), [[0, 255], [0x131, 0x131], [0x400, 0x4ff]]);
  assert.deepEqual(parseUnicodeRange(''), [[0, 0x10ffff]]);
  assert.deepEqual(familiesOf(chain('Roboto')), ['Roboto', 'Inter Variable', 'system-ui', 'sans-serif']);
});

test('familia local que cubre los glifos no depende de la reserva web sin cargar', () => {
  assert.equal(chainIsLocal(chain('Arial'), 'Hola', probes({ loaded: () => false })), true);
});

test('familia inexistente con un glifo de un subconjunto web sin cargar: se pediría', () => {
  assert.equal(chainIsLocal(chain('NoExiste'), 'Ωmega', probes()), false);
  // El latín sí está cargado en Inter: sin glifos griegos no hay petición.
  assert.equal(chainIsLocal(chain('NoExiste'), 'mega', probes()), true);
  // Arial no tiene Ω: cae a Inter griego sin cargar.
  assert.equal(chainIsLocal(chain('Arial'), 'Ω', probes()), false);
});

test('una familia web sin cargar que cubre el carácter se pediría; cargada sin glifo pasa a la siguiente', () => {
  assert.equal(chainIsLocal(chain('Lobster'), 'Hola', probes()), false);
  const loadedNoGlyph = probes({ loaded: (f, c) => f === 'Lobster' || (f === 'Inter Variable' && c.codePointAt(0)! <= 0xff), localHas: (f) => f === 'Inter Variable' });
  assert.equal(chainIsLocal(chain('Lobster'), 'Hola', loadedNoGlyph), true);
});

test('una genérica cierra la cadena y demasiados caracteres no se pueden asegurar', () => {
  assert.equal(chainIsLocal('"NoExiste", sans-serif', 'Ω', probes()), true);
  assert.equal(chainIsLocal(chain('Arial'), Array.from({ length: 600 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(''), probes()), false);
});
