import type { CompiledSchema } from '@ferrobase/client/schema'

/** What the check of the sources reads of a field. `target` is an address. */
export interface FieldInfo {
    readonly type: string
    readonly values?: readonly string[]
    readonly target?: string
    /** The field has a read rule of its own. */
    readonly isMasked?: boolean
}

/** The fields of collections, by the address of the collection. */
export type SchemaInfo = Readonly<
    Record<string, { readonly fields: Readonly<Record<string, FieldInfo>> }>
>

/** The collections of the schema of a package, or of the built-in schema when `pkg` is null. */
export function schemaInfoOf(pkg: string | null, { collections }: CompiledSchema): SchemaInfo {
    // In its own schema, a collection has no name of the package
    const addressOf = (name: string) =>
        pkg !== null && Object.hasOwn(collections, name) ? `${pkg}/${name}` : name
    return Object.fromEntries(
        Object.entries(collections).map(([name, { fields }]) => [
            addressOf(name),
            {
                fields: Object.fromEntries(
                    Object.entries(fields).map(([key, field]): [string, FieldInfo] => [
                        key,
                        {
                            type: field.type,
                            ...('read' in field && { isMasked: true }),
                            ...(field.type === 'enum' && { values: field.values }),
                            ...(field.type === 'relation' && { target: addressOf(field.target) }),
                        },
                    ])
                ),
            },
        ])
    )
}
