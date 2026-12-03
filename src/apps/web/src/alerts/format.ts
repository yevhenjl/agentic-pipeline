type Clock = Date | number

function partsOf(date: Date, zone: string | undefined): Record<string, string> {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    ...(zone !== undefined ? { timeZone: zone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts: Record<string, string> = {}
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value
  return parts
}

/**
 * `HH:mm:ss` in `zone` (the browser's when omitted), with `YYYY-MM-DD ` in front
 * when the time is not on the same calendar day as `now` in that zone (FR-045).
 */
export function formatTime(iso: string, now: Clock, zone?: string): string {
  const at = partsOf(new Date(iso), zone)
  const current = partsOf(new Date(now), zone)
  const clock = `${at['hour'] ?? ''}:${at['minute'] ?? ''}:${at['second'] ?? ''}`
  const sameDay = at['year'] === current['year'] && at['month'] === current['month'] && at['day'] === current['day']
  return sameDay ? clock : `${at['year'] ?? ''}-${at['month'] ?? ''}-${at['day'] ?? ''} ${clock}`
}
