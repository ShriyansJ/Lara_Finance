/** Percentage change from `previous` to `current`; null when there's no baseline. */
export function pctChange(current: number, previous: number): number | null {
  if (!previous) return null
  return ((current - previous) / Math.abs(previous)) * 100
}
