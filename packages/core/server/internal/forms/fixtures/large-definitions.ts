// Valid definitions of many small parts, each form of them a different load for the checks.
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Row = Record<string, Json>

const field = { page: 'main', label: 'a', width: 'full', required: false, hidden: false }
const select = { ...field, kind: 'select', display: 'dropdown', multiple: false }
const when = [{ field: 'a', op: 'is_true' }]
const list = <T>(count: number, item: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => item(i))

const VARIANTS = {
    /** Fields with up to 1,000 options each. */
    options: (n: number) => ({
        fields: list(Math.ceil(n / 1000), s => ({
            ...select,
            key: `s${s}`,
            options: list(Math.min(1000, n - s * 1000), i => ({ value: `${i}`, label: 'a' })),
        })),
        rules: [],
    }),
    fields: (n: number) => ({
        fields: list(n, i => ({ ...field, key: `f${i}`, kind: 'toggle' })),
        rules: [],
    }),
    rules: (n: number) => ({
        fields: ['a', 'b'].map(key => ({ ...field, key, kind: 'toggle' })),
        rules: list(n, i => ({
            key: `r${i}`,
            match: 'all',
            when,
            actions: [{ action: 'require', field: 'b' }],
        })),
    }),
    /** Rules that set a value, which has a check of its own. */
    values: (n: number) => ({
        fields: [
            { ...field, key: 'a', kind: 'toggle' },
            { ...field, key: 'b', kind: 'date', time: false },
        ],
        rules: list(n, i => ({
            key: `r${i}`,
            match: 'all',
            when,
            actions: [{ action: 'set_value', field: 'b', value: { today: [] } }],
        })),
    }),
    /** A rule for each choice field, which gives it an option. */
    choices: (n: number) => ({
        fields: list(n, i => ({ ...select, key: `s${i}`, options: [{ value: 'x', label: 'a' }] })),
        rules: list(n, i => ({
            key: `r${i}`,
            match: 'all',
            when: [{ field: 's0', op: 'is_empty' }],
            actions: [
                { action: 'set_options', field: `s${i}`, options: [{ value: 'y', label: 'a' }] },
            ],
        })),
    }),
}

export type Variant = keyof typeof VARIANTS
export const VARIANT_NAMES = Object.keys(VARIANTS) as Variant[]

function build(variant: Variant, n: number) {
    return {
        version: 1,
        pages: [{ key: 'main', title: 'Order' }],
        ...(VARIANTS[variant](n) as { fields: Row[]; rules: Row[] }),
        defaults: {},
        submit: { required: [] },
    }
}

const sizeOf = (value: unknown) => utf8Size(JSON.stringify(value))

/** The largest definition of `variant` with at most `bytes` bytes. */
export function largeDefinition(variant: Variant, bytes: number) {
    let low = 1
    let high = Math.ceil(bytes / 20)
    while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (sizeOf(build(variant, mid)) <= bytes) low = mid
        else high = mid - 1
    }
    return build(variant, low)
}
