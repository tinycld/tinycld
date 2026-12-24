import { schemas } from 'ferrobase:packages/schemas'
import { type CollectionHandle, ferrobaseSchema } from '@ferrobase/client/schema'

const builtins: Readonly<Record<string, CollectionHandle>> = ferrobaseSchema.collections

function handleOf(address: string): CollectionHandle | undefined {
    const [first = '', name] = address.split('/')
    return name === undefined ? builtins[first] : schemas[first]?.collections[name]
}

/**
 * How to show a value of the log: a date is a number, and a person is an id. A package that is gone, or an event that is
 * no change of a record, has no schema, and its values show as they are.
 */
export function fieldTypeOf(address: string, field: string): 'date' | 'person' | 'other' {
    const found = handleOf(address)?.compiled.fields[field]
    if (found?.type === 'date') return 'date'
    return found?.type === 'relation' && found.target === 'users' ? 'person' : 'other'
}
