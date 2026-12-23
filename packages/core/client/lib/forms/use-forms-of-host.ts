import type { Connection } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useQuery } from '@tanstack/react-query'
import { useFormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { log } from '@tinycld/core/client/lib/logger'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import schema from '@tinycld/core/schema'
import { reconcileDefinition } from '@tinycld/core/shared/internal/lib/forms/reconcile'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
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

/** The rows with the built-ins that their host has now, so a new built-in shows before the next save. */
export function formRowsOf<T extends { id: string; definition: unknown }>(
    rows: T[],
    host: FormHostDef | undefined
): ParsedFormRow<T>[] {
    const parsed = parseFormRows(rows)
    if (host === undefined) return parsed
    return parsed.map(row => ({ ...row, definition: reconcileDefinition(row.definition, host) }))
}

// The server makes a default form when a client first needs it. One call for each host of the app: the answer stays in
// the cache, and the live query brings the form.
function useDefaultForm(hostKey: string | undefined, isMissing: boolean) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    useQuery({
        queryKey: ['forms', 'default', hostKey],
        queryFn: () => connection.call('core.ensureDefaultForm', { host: hostKey ?? '' }),
        enabled: isMissing && hostKey !== undefined,
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
    })
}

export function useFormsOfHost(hostKey: string | undefined) {
    const collection = usePackage('core').collection(schema.forms)
    const host = useFormHost(hostKey)
    const { data, isReady } = useLiveQuery({
        queryKey: ['forms-of-host', hostKey ?? ''],
        query: q =>
            q
                .from({ f: collection })
                .where(({ f }) => eq(f.host, hostKey ?? ''))
                .orderBy(({ f }) => f.position, 'asc'),
    })
    const forms = useMemo(() => formRowsOf(data ?? [], host), [data, host])
    const defaultForm = forms.find(f => f.is_default)
    useDefaultForm(host?.key, Boolean(isReady) && !(data ?? []).some(f => f.is_default))
    return { forms, defaultForm, isReady: Boolean(isReady) }
}

export type FormRow = ReturnType<typeof useFormsOfHost>['forms'][number]
