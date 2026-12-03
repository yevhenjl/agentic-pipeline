export type SseFrame = { id: string | null; event: string | null; data: string | null }

export function decodeSse(buffer: string): { frames: SseFrame[]; rest: string } {
  return { frames: [], rest: buffer }
}
