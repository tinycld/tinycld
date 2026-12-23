const KNOWN = [RangeError, TypeError, SyntaxError, ReferenceError, DOMException]

/**
 * What the host may log about an error of the page. An error of the editor library can have a part of the text in its
 * message, and code can also give any text as its name. So the name comes from a list.
 */
export function pageErrorOf(doing: string, error: unknown): { doing: string; name: string } {
    const type = KNOWN.find(known => error instanceof known)
    return { doing, name: type?.name ?? 'Error' }
}
