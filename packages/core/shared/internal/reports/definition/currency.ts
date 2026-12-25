import { type BoundPath, hopsKey } from './plan'
import { Refused } from './problems'
import { fieldOf } from './sources'

// Where the currency of an amount comes from. Amounts are added only when the definition itself shows that they have one
// currency.

export interface Currency {
    /**
     * `source`: the one currency of a source. `key`: of each row, and the totals are apart for each value of it. `read`:
     * of each row, with no such key.
     */
    kind: 'source' | 'key' | 'read'
    /** Two currencies with one id are read from the same place. */
    id: string
    /** The `<source>.<field>` that holds it. Two rows of one field can differ, and the run compares them. */
    field?: string
    /** The ids of the currencies of a sum that reads them from more than one place. */
    places?: readonly string[]
}

const isSame = (a: Currency, b: Currency) =>
    a.id === b.id || (a.field !== undefined && a.field === b.field)

/** The currency of a figure that is made of these amounts. An amount from a param goes with each currency. */
export function combine(
    currencies: readonly (Currency | undefined)[],
    at: string
): Currency | undefined {
    const known = currencies.filter(currency => currency !== undefined)
    for (const [i, currency] of known.entries()) {
        const before = known[i - 1]
        if (before && !isSame(before, currency)) {
            throw new Refused(at, 'amounts in different currencies cannot be combined')
        }
    }
    const last = known.at(-1)
    if (!last?.field) return last
    // Each place is in the id one time: an id made from the ids of sums would be twice as long after each sum
    const same = known.filter(one => one.field === last.field)
    const places = [...new Set(same.flatMap(one => one.places ?? [one.id]))].sort()
    if (places.length < 2) return last
    return { kind: 'read', id: `any:${places.join()}`, field: last.field, places }
}

/** The currency of the amount at the end of a path. `place` says which row the path starts at. */
export function amountCurrency(
    { hops, field, source }: BoundPath,
    kind: 'key' | 'read',
    place = 'row'
): Currency | undefined {
    if (field.type !== 'money') return
    if (!field.currency) return { kind: 'source', id: `source:${source.key}` }
    const holder = `${source.key}.${field.currency}`
    return {
        kind,
        id: `${place}:${hopsKey(hops)}.${field.currency}`,
        field: fieldOf(source, field.currency)?.sameCurrencyAs ?? holder,
    }
}
