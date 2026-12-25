/** The characters of a text as a reader counts them: an emoji of two code units is one. */
export function characters(text: string): number {
    return [...text].length
}

export function isTrimmed(text: string): boolean {
    return text.trim() === text
}
