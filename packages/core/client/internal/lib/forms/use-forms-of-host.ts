import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { log } from '@tinycld/core/client/lib/logger'
import schema from '@tinycld/core/schema'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { useMemo } from 'react'

/** Rows already reported, so a bad definition logs once, not on every render. */
const warnedInvalid = new Set<string>()

/** A row whose definition parsed. The stored column is untyped JSON, so the parsed type replaces it. */
export type ParsedFormRow<T> = Omit<T, 'definition'> & { definition: FormDefinition }

/** Parses each row's definition, dropping (and reporting once) the ones that do not parse. */
export function parseFormRows<T extends { id: string; definition: unknown }>(
    rows: T[]
): ParsedFormRow<T>[] {
    return rows.flatMap(row => {
        const parsed = definitionSchema.safeParse(row.definition)
        if (!parsed.success) {
            if (!warnedInvalid.has(row.id)) {
                warnedInvalid.add(row.id)
                log.warn('forms.load', 'skipping invalid definition', {
                    id: row.id,
                    issues: parsed.error.issues.slice(0, 3),
                })
            }
            return []
        }
        return [{ ...row, definition: parsed.data }]
    })
}

export function useFormsOfHost(hostKey: string | undefined) {
    const collection = usePackage('core').collection(schema.forms)
    const { data, isReady } = useLiveQuery({
        queryKey: ['forms-of-host', hostKey ?? ''],
        query: q =>
            q
                .from({ f: collection })
                .where(({ f }) => eq(f.host, hostKey ?? ''))
                .orderBy(({ f }) => f.position, 'asc'),
    })
    const forms = useMemo(() => parseFormRows(data ?? []), [data])
    return { forms, defaultForm: forms.find(f => f.is_default), isReady: Boolean(isReady) }
}

export type FormRow = ReturnType<typeof useFormsOfHost>['forms'][number]

export function useFormRow(formId: string | undefined) {
    const collection = usePackage('core').collection(schema.forms)
    const { data, isReady } = useLiveQuery({
        queryKey: ['form-row', formId ?? ''],
        query: q => q.from({ f: collection }).where(({ f }) => eq(f.id, formId ?? '')),
    })
    const row = useMemo(() => parseFormRows(data ?? [])[0], [data])
    return { row, isReady: Boolean(isReady) }
}
