// A screen before the sign-in names the server that gets the password. The server writes the names and the messages on
// the same screen, so none of them may look like that line, push it away, or turn its letters around.

const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
    // Control characters, with the line breaks
    [0x00, 0x1f],
    [0x7f, 0x9f],
    [0xad, 0xad],
    // Marks with no width, and the marks that change the direction of the letters
    [0x61c, 0x61c],
    [0x200b, 0x200b],
    [0x200e, 0x200f],
    [0x2028, 0x202e],
    [0x2060, 0x206f],
    [0xfeff, 0xfeff],
]

function isHidden(letter: string): boolean {
    const code = letter.codePointAt(0) ?? 0
    return HIDDEN_RANGES.some(([first, last]) => code >= first && code <= last)
}

/** A text of a server as one line of at most `maxLength` letters, with no hidden characters. */
export function singleLine(text: string, maxLength = 100): string {
    const visible = Array.from(text, letter => (isHidden(letter) ? ' ' : letter)).join('')
    const letters = Array.from(visible.replace(/\s+/g, ' ').trim())
    if (letters.length <= maxLength) return letters.join('')
    return `${letters.slice(0, maxLength - 1).join('')}…`
}

/** The name of a user, for a text before the sign-in. */
export const shownName = ({ name, email }: { name: string; email: string | null }): string =>
    singleLine(name, 40) || singleLine(email ?? '', 40) || 'another user'
