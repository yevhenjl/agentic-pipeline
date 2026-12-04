/** One server-sent frame: the `id:`, `event:` and `data:` fields of a blank-line-terminated block (R11). */
export type SseFrame = { id: string | null; event: string | null; data: string | null }

function parseBlock(block: string): SseFrame | null {
  let id: string | null = null
  let event: string | null = null
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') data.push(value)
    // `retry:` and unknown fields are ignored.
  }
  if (id === null && event === null && data.length === 0) return null
  return { id, event, data: data.length === 0 ? null : data.join('\n') }
}

/**
 * Splits the text received so far into complete frames and the unfinished tail (`rest`),
 * which the caller prepends to the next chunk. CRLF is read as LF; comments (`: hb`) are not frames.
 */
export function decodeSse(buffer: string): { frames: SseFrame[]; rest: string } {
  let text = buffer.replaceAll('\r\n', '\n')
  const frames: SseFrame[] = []
  for (;;) {
    // Blank lines between frames carry nothing.
    text = text.replace(/^\n+/, '')
    const end = text.indexOf('\n\n')
    if (end === -1) break
    const frame = parseBlock(text.slice(0, end))
    if (frame !== null) frames.push(frame)
    text = text.slice(end + 2)
  }
  return { frames, rest: text }
}
