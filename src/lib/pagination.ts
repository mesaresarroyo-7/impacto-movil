export interface CursorRow { id: string; created_at: string; }
export type Cursor = Pick<CursorRow, 'id' | 'created_at'>;

// Preserve PostgreSQL microseconds: converting the cursor to Date would round them.
export function cursorFilter(cursor: Cursor): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(cursor.created_at) ||
      !Number.isFinite(Date.parse(cursor.created_at))) {
    throw new Error('No se pudo continuar la consulta. Actualiza la información.');
  }
  return `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`;
}

export async function readCursorPages<T extends CursorRow>(fetchPage: (cursor: Cursor | null, size: number) => Promise<T[]>, size = 500): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor: Cursor | null = null;
  for (;;) {
    const page = await fetchPage(cursor, size);
    for (const row of page) {
      if (seen.has(row.id)) throw new Error('La consulta recibió registros repetidos. Actualiza la información.');
      seen.add(row.id);
      rows.push(row);
    }
    if (page.length < size) return rows;
    const last = page[page.length - 1];
    cursor = { id: last.id, created_at: last.created_at };
    cursorFilter(cursor);
  }
}
