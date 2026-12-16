/**
 * Turn user-typed search text into a safe, literal regex source.
 * Without this, characters like ( ) . + in product names (e.g. "PIPE (3 MTR. LENGTH)")
 * are treated as regex syntax and the search finds nothing.
 */
export const escapeRegex = (value: unknown): string =>
  String(value ?? "")
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
