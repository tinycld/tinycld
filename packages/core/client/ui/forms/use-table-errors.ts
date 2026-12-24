import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { tableColumnsOf } from '@tinycld/core/shared/lib/forms/values'
import { useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { ownErrorOf } from './own-error'

/**
 * Checks a table again when its rows or a cell change, while the table itself has an error. react-hook-form checks only
 * the cell that changed, so the error of the table would stay after the user corrects the table.
 */
export function useTableErrors(
    { watch, trigger, getFieldState }: UseFormReturn<FormValues>,
    definition: FormDefinition | undefined,
    host: FormHostDef
) {
    // An effect, because a change of a value is an event of the form and not of a render
    useEffect(() => {
        const tables = (definition?.fields ?? []).filter(f => tableColumnsOf(host, f))
        const { unsubscribe } = watch((_values, { name }) => {
            const table = tables.find(f => name === f.key || name?.startsWith(`${f.key}.`))
            if (table && ownErrorOf(getFieldState(table.key).error)) trigger(table.key)
        })
        return unsubscribe
    }, [watch, trigger, getFieldState, definition, host])
}
