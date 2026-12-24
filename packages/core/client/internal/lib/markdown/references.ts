/** The character references of Markdown, such as `&#116;` and `&amp;`. `marked` leaves them in the text. */

/** The references that the parser of the editor does not know. */
export const CHARACTER_REFERENCE = /&(?:#(\d{1,7})|nbsp);/

/** The character of a reference. A number of no character stays as it is. */
export function readReference(reference: string): string {
    if (reference === '&nbsp;') return '\u00A0'
    const code = Number(CHARACTER_REFERENCE.exec(reference)?.[1])
    const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
    return isCharacter ? String.fromCodePoint(code) : reference
}

const NAMED: Record<string, string> = {
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&amp;': '&',
}
const ALL = new RegExp(`${CHARACTER_REFERENCE.source}|${Object.keys(NAMED).join('|')}`, 'g')

/** The text with a character in place of each reference that the editor writes. */
export const readReferences = (text: string) =>
    text.replace(ALL, reference => NAMED[reference] ?? readReference(reference))
