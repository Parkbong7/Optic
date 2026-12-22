// Small array helpers.

export const sumBy = <T,>(a: T[], f: (x: T) => number): number => a.reduce((t, x) => t + f(x), 0);

/** Groups and sums, largest first. */
export function groupSum<T>(a: T[], key: (x: T) => string, value: (x: T) => number): [string, number][] {
  const m = new Map<string, number>();
  for (const x of a) m.set(key(x), (m.get(key(x)) ?? 0) + value(x));
  return [...m].sort((p, q) => q[1] - p[1]);
}
