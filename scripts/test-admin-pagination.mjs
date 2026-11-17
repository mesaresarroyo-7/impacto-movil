import test from 'node:test';
import assert from 'node:assert/strict';
import { readCursorPages, cursorFilter } from '../src/lib/pagination.ts';
import { changedFields, nextVersion } from '../src/lib/concurrency.ts';

const id = number => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`;
const order = (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
const row = number => ({ id: id(number), created_at: new Date(Date.UTC(2026, 10, 16, 10, 0, number)).toISOString() });
function mockSource(initial, mutateAfterFirst = () => {}) {
  let data = initial.toSorted(order), reads = 0;
  return async (cursor, size) => {
    reads++;
    const eligible = cursor ? data.filter(item => item.created_at < cursor.created_at || (item.created_at === cursor.created_at && item.id < cursor.id)) : data;
    const result = eligible.slice(0, size);
    if (reads === 1) data = mutateAfterFirst([...data])?.toSorted(order) ?? data;
    return result;
  };
}

test('más de 500 ventas: una nueva venta entre páginas no duplica ni desplaza las anteriores', async () => {
  const original = Array.from({ length: 1207 }, (_, i) => row(i + 1));
  const result = await readCursorPages(mockSource(original, data => [...data, row(3000)]));
  assert.deepEqual(result, original.toSorted(order));
  assert.equal(new Set(result.map(item => item.id)).size, 1207);
});

test('una baja en una página ya leída no omite la siguiente fila', async () => {
  const original = Array.from({ length: 1003 }, (_, i) => row(i + 1));
  const result = await readCursorPages(mockSource(original, data => data.slice(1)));
  assert.deepEqual(result, original.toSorted(order));
});

test('fechas idénticas en el límite de página se desambiguan por UUID', async () => {
  const original = Array.from({ length: 1001 }, (_, i) => ({ id: id(i + 1), created_at: '2026-11-16T15:00:00.123456+00:00' }));
  const result = await readCursorPages(mockSource(original));
  assert.deepEqual(result, original.toSorted(order));
});

test('cursor conserva los microsegundos y rechaza delimitadores ajenos al tipo esperado', () => {
  const value = { id: id(1), created_at: '2026-11-16T15:00:00.123456+00:00' };
  assert.match(cursorFilter(value), /123456\+00:00/);
  assert.throws(() => cursorFilter({ ...value, id: `${value.id},active.eq.true` }));
  assert.throws(() => cursorFilter({ ...value, created_at: '2026-11-16T15:00:00Z),id.gt.0' }));
});

test('una respuesta inconsistente falla antes de devolver totales duplicados', async () => {
  const repeated = [row(2), row(1)];
  await assert.rejects(readCursorPages(async () => repeated, 2), /repetidos/);
});

test('editar sólo nombre no vuelve a enviar la activación ni el rol del formulario antiguo', () => {
  const original = { full_name: 'Lucía Vega', active: true, role: 'asesor', version: 1 };
  assert.deepEqual(changedFields(original, { full_name: 'Lucía Vega Pérez', active: true, role: 'asesor' }), { full_name: 'Lucía Vega Pérez' });
  assert.deepEqual(changedFields(original, { active: false }), { active: false });
  assert.deepEqual(changedFields(original, { full_name: 'Lucía Vega', active: true, role: 'asesor' }), {});
});

test('cada edición exige la versión que leyó el editor, sin valores implícitos', () => {
  assert.equal(nextVersion(8), 9);
  for (const invalid of [undefined, null, 0, -1, 1.5, NaN, Infinity, 2147483647]) assert.throws(() => nextVersion(invalid));
});
