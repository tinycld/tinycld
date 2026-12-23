// A definition can come from a client that writes the JSON, so a message never grows with the input

const MAX_VALUE_LENGTH = 60
const MAX_NAMES = 20

/** A value of the input, for a message. */
export function shown(value: unknown): string {
    const text =
        JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? `${v}n` : v)) ?? String(value)
    return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text
}

export function listNames(names: string[]): string {
    if (names.length === 0) return 'none'
    const listed = names.slice(0, MAX_NAMES).join(', ')
    const others = names.length - MAX_NAMES
    return others > 0 ? `${listed} and ${others} more` : listed
}
