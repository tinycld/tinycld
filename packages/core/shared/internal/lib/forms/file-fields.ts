// The file fields of a form of a host, and their values. The value of a field is the id of a row of the files of the
// host, or a list of them.
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import { resolveKind } from '@tinycld/core/shared/lib/forms/values'

export interface FileFieldDef {
    key: string
    label: string
    /** A built-in has its value in a column of the record, a custom field in the JSON column. */
    isColumn: boolean
    multiple: boolean
    accept: string[]
}

export function fileFieldsOf(host: FormHostDef, definition: FormDefinition): FileFieldDef[] {
    return definition.fields.flatMap(field => {
        const { kind, builtin, custom } = resolveKind(host, field)
        if (kind !== 'file') return []
        const isColumn = builtin !== undefined
        if (isColumn && builtin.storage !== 'column') return []
        const own = custom?.kind === 'file' ? custom : undefined
        return {
            key: field.key,
            label: field.label,
            isColumn,
            multiple: own?.multiple ?? builtin?.multiple ?? false,
            accept: own?.accept ?? [],
        }
    })
}

export function fileIdsOf(value: unknown): string[] {
    const list = Array.isArray(value) ? value : [value]
    return list.filter((id): id is string => typeof id === 'string' && id !== '')
}

/** What the field holds for these rows: the id or the list, and null for none. */
export function fileValueOf(ids: string[], multiple: boolean): string | string[] | null {
    if (multiple) return ids.length > 0 ? ids : null
    return ids.at(-1) ?? null
}
