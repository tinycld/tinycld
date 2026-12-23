import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'

/** The month as the server counts it, in UTC. */
const currentMonth = () => new Date().toISOString().slice(0, 7)

/** The spend of this month, live. Only an owner or an admin can read it. */
export function useClassifierUsage() {
    const usage = usePackage('core').collection(schema.classifier_usage)
    const month = currentMonth()
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['classifier-usage', month],
        query: q =>
            q
                .from({ row: usage })
                .where(({ row }) => eq(row.month, month))
                .findOne(),
    })
    const isError = isLoadingError || isCrashed

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(usage, query)
        } catch (error) {
            logFailure('core.classifier-usage', error)
        }
    }

    return {
        costUsd: data?.cost_usd ?? 0,
        calls: data?.calls ?? 0,
        // No row is a month with no call, but only after an answer
        isKnown: isReady && !isError,
        isError,
        retry,
    }
}
