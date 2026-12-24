import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'

const isHolder = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

function withNullAt(holder: unknown, [key, ...rest]: string[]): unknown {
    if (!isHolder(holder)) return holder
    const value = holder[key]
    // A name can be of a row that is gone: no list gets longer
    if (rest.length === 0 && (value !== undefined || Array.isArray(holder))) return holder
    const next = rest.length === 0 ? null : withNullAt(value, rest)
    if (next === value) return holder
    const copy = Array.isArray(holder) ? [...holder] : { ...holder }
    return Object.assign(copy, { [key]: next })
}

/**
 * `values` for a form whose inputs are on the screen, with null at each of `names` that has no value. Use it for each
 * `reset` and `setValues` with values that can lack a key.
 *
 * A mounted input of react-hook-form remembers the first value that it had. For a missing one it shows that value again,
 * and puts it back in the form: a text of one record then comes into the next one, or a cleared text comes back.
 *
 * Who reads the form must take that null for a missing value, as `withoutFilled` does.
 */
export const fillMissing = <T extends object>(values: T, names: Iterable<string>): T =>
    // The type keeps saying that the value can be missing, which is what the null means
    [...names].reduce((filled, name) => withNullAt(filled, name.split('.')) as T, values)

/**
 * The values of a form without the nulls of `fillMissing`. `from` has the values that the form was filled from: a null
 * that the user made over a value stays.
 */
export const withoutFilled = (values: FormValues, from: FormValues): FormValues =>
    Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            value === null && from[key] === undefined ? undefined : value,
        ])
    )
