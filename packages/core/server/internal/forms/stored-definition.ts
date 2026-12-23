import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A stored definition, or null when the checks cannot read it. The hook of `core/forms` checked it at the save, and a
 * second parse takes most of the time that a hook has, so this looks only at the lists that the checks walk.
 */
export function storedDefinition(value: unknown): FormDefinition | null {
    if (!isObject(value)) return null
    const { pages, fields, rules, submit, defaults } = value
    const isReadable =
        [pages, fields, rules].every(Array.isArray) &&
        isObject(defaults) &&
        isObject(submit) &&
        Array.isArray(submit.required)
    return isReadable ? (value as unknown as FormDefinition) : null
}
