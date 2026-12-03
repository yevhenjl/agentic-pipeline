const EPOCH_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
const EPOCH_LENGTH = 8

/** The process epoch of event ids (D24, R13): 8 characters of `[0-9a-z]` from an injected random source. */
export function newEpoch(random: () => number): string {
  let epoch = ''
  for (let i = 0; i < EPOCH_LENGTH; i += 1) {
    const index = Math.min(EPOCH_ALPHABET.length - 1, Math.floor(random() * EPOCH_ALPHABET.length))
    epoch += EPOCH_ALPHABET.charAt(index)
  }
  return epoch
}
