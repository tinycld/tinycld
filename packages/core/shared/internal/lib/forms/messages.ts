// A definition can come from a client that writes the JSON, so a message never grows with the input

const MAX_VALUE_LENGTH = 60
const MAX_NAMES = 20

/** A value of the input, for a message. */
export function shown(value: unknown): string {
    const text =
        JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? `${v}n` : v)) ?? String(value)
    return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text
}

/** The name of a field, for a message. By characters, so that none is cut in two. */
export function shortName(name: string): string {
    const characters = [...name]
    if (characters.length <= MAX_VALUE_LENGTH) return name
    return `${characters.slice(0, MAX_VALUE_LENGTH).join('')}…`
}

/** The reason of a refusal of `notInFormText`. Its field is `<fieldsColumn>.<key>`. */
export const NOT_IN_FORM = 'field_not_in_form'

/** It must be true for a new record too, for a form that saves by itself, and after the form of the person is new. */
export const notInFormText = (name: string) =>
    `"${shortName(name)}" is not a field of the form of this record now, so these changes were not saved.`

/** About this field only: it must stay true when the next save has the other changes. */
export const lostChangeText = (name: string) =>
    `"${shortName(name)}" is not a field of the form of this record now, so your change to it was not saved.`

/** 10000 as `10,000`. The engine of the server has no `Intl`. */
export const grouped = (count: number) => String(count).replace(/\B(?=(\d{3})+$)/g, ',')

export function listNames(names: string[]): string {
    if (names.length === 0) return 'none'
    const listed = names.slice(0, MAX_NAMES).join(', ')
    const others = names.length - MAX_NAMES
    return others > 0 ? `${listed} and ${others} more` : listed
}
