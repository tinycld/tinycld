import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import schema from '@tinycld/core/schema'

/** The month as the server counts it, in UTC. */
const currentMonth = () => new Date().toISOString().slice(0, 7)

/** The spend of this month, live. Only an owner or an admin can read it. */
export function useClassifierUsage() {
    const usage = usePackage('core').collection(schema.classifier_usage)
    const month = currentMonth()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['classifier-usage', month],
        query: q =>
            q
                .from({ row: usage })
                .where(({ row }) => eq(row.month, month))
                .findOne(),
    })
    return {
        costUsd: data?.cost_usd ?? 0,
        calls: data?.calls ?? 0,
        // No row is a month with no call, but only after an answer
        isKnown: isReady && !isLoadingError && !isCrashed,
    }
}
