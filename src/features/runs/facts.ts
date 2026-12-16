/**
 * "3 runs · Ghost 4–2 · 5 days ago": the parts that exist. Lines break between facts, never inside one:
 * the spaces don't break, and neither does a dash between two word joiners.
 */
export function facts(...parts: readonly (string | null | undefined)[]): string {
  return parts
    .filter((p): p is string => !!p)
    .map((p) => p.replace(/ /g, '\u00a0').replace(/–/g, '\u2060–\u2060'))
    .join('\u00a0· ');
}

/** "Sample", unless the route's name already says it. */
export function sampleTag(route: { name: string; isSample: boolean }): string | null {
  return route.isSample && !/^sample\b/i.test(route.name) ? 'Sample' : null;
}
