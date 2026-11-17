export function changedFields<T extends object>(original: T, current: Partial<T>): Partial<T> {
  const result: Partial<T> = {};
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (current[key] !== original[key]) result[key] = current[key];
  }
  return result;
}

export function nextVersion(expected: number): number {
  if (!Number.isSafeInteger(expected) || expected < 1 || expected >= 2147483647) {
    throw new Error('Actualiza el registro antes de guardar sus cambios.');
  }
  return expected + 1;
}
