export function equalJSON(before: unknown, after: unknown): boolean {
  if (before === after) return true;
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return false;
  if (Array.isArray(before) || Array.isArray(after)) {
    return Array.isArray(before) && Array.isArray(after) && before.length === after.length
      && before.every((value, i) => equalJSON(value, after[i]));
  }
  const first = before as Record<string, unknown>;
  const second = after as Record<string, unknown>;
  const keys = Object.keys(first).filter(key => first[key] !== undefined);
  return keys.length === Object.keys(second).filter(key => second[key] !== undefined).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(second, key) && equalJSON(first[key], second[key]));
}
