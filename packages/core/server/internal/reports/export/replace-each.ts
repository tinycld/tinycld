/**
 * `text.replace(pattern, change)` with one match in memory at a time. `replace` makes a list of all matches first, and a text
 * with thousands of them then takes hundreds of times its own memory. `pattern` has the flag `g`.
 */
export function replaceEach(
    text: string,
    pattern: RegExp,
    change: (found: string) => string
): string {
    let out = ''
    let at = 0
    for (const { 0: found, index } of text.matchAll(pattern)) {
        out += text.slice(at, index) + change(found)
        at = index + found.length
    }
    return at === 0 ? text : out + text.slice(at)
}
