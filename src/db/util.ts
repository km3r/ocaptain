/** Row `i` of a result, or throw. For `.returning()` and single-row lookups. */
export function row<T>(rows: readonly T[], i = 0): T {
  const r = rows[i];
  if (r === undefined) throw new Error(`Expected a row at index ${i}, got ${rows.length} rows`);
  return r;
}
