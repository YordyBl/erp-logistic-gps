/**
 * Free-text search shared by the list pages: case- and accent-insensitive, so
 * "atica" finds "Ática" and "rios" finds "Ríos".
 *
 * PostgreSQL folds accents with the `unaccent` extension (migration
 * `UnaccentSearch`); the in-memory adapters fold them with `foldForSearch`, so
 * both return the same rows.
 */

/** `ILIKE` condition on `column` against the `:q` parameter built by `likePattern`. */
export function unaccentLike(column: string): string {
  return `unaccent(${column}) ILIKE unaccent(:q) ESCAPE '\\'`;
}

/** Escapes `ILIKE` wildcards so the search text matches literally. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/** Lower case without diacritics, the in-memory counterpart of `unaccent(...) ILIKE`. */
export function foldForSearch(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}
