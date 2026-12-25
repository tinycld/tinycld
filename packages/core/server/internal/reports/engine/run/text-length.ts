/** The length of the texts of a row. A long text, and not the number of the rows, can fill the memory of a call. */
export function textLength(values: Readonly<Record<string, unknown>>): number {
    let length = 0
    for (const value of Object.values(values)) if (typeof value === 'string') length += value.length
    return length
}
