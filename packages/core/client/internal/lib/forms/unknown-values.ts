import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'

/**
 * The default value of a field when nobody knows what the server has. No value of a form is equal to it. With a function
 * in it, react-hook-form compares it as one value. Else it goes into it, and an empty list would not be dirty.
 */
class Unknown {
    constructor(readonly shown: () => unknown) {}
}

/** `values` as default values that make each field of `fields` dirty, whatever the user has there. */
export const withUnknown = (values: FormValues, fields: ReadonlySet<string>): FormValues =>
    Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            fields.has(key) ? new Unknown(() => value) : value,
        ])
    )

/** Default values with the values that the store shows, for who reads them. */
export const withoutUnknown = (values: Readonly<FormValues>): FormValues =>
    Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            value instanceof Unknown ? value.shown() : value,
        ])
    )
