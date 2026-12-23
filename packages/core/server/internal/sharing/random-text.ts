const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
/** The largest multiple of the alphabet in a byte. A byte above it would make the first letters more frequent. */
const FAIR_BYTES = 256 - (256 % ALPHABET.length)

/** Letters and digits that nobody can guess. */
export function randomText(length: number): string {
    let text = ''
    while (text.length < length) {
        for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
            if (byte < FAIR_BYTES) text += ALPHABET[byte % ALPHABET.length]
        }
    }
    return text.slice(0, length)
}
