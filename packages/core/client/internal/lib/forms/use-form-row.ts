import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useFormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { formRowsOf } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import schema from '@tinycld/core/schema'
import { useMemo } from 'react'

export function useFormRow(formId: string | undefined) {
    const collection = usePackage('core').collection(schema.forms)
    const { data, isReady } = useLiveQuery({
        queryKey: ['form-row', formId ?? ''],
        query: q => q.from({ f: collection }).where(({ f }) => eq(f.id, formId ?? '')),
    })
    const host = useFormHost(data?.[0]?.host)
    const row = useMemo(() => formRowsOf(data ?? [], host)[0], [data, host])
    // `isStored` is true also while the host of the row is not there, and `row` then is undefined
    return { row, isStored: Boolean(data?.length), isReady: Boolean(isReady) }
}
