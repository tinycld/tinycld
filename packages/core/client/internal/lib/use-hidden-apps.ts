import { newId } from '@ferrobase/client'
import { useFerrobaseCollection } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { hasCode, isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import schema from '@tinycld/core/schema'
import { useMemo } from 'react'

const HIDDEN_APPS = { package: 'core', collection: schema.hidden_apps }

/** The row is there already: another owner hid the same app. */
const isTaken = hasCode('conflict')

/**
 * The names of the apps that the owner turned off, live. Also names of packages that are not installed. To leave closed
 * packages out of a list, use `useOpenPackages`, which also knows how long to wait for this read. Above `DataProvider`,
 * such as in the help of the setup of a new server, no app is hidden and nothing waits.
 */
export function useHiddenNames() {
    const rows = useDb()?.context.collection(HIDDEN_APPS)
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['hidden-apps', rows !== undefined],
        query: q => rows && q.from({ row: rows }),
    })
    const hidden: ReadonlySet<string> = useMemo(
        () => new Set(data?.map(row => row.package)),
        [data]
    )
    const isError = isLoadingError || isCrashed

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        if (!rows) return
        try {
            await reloadQuery(rows, query)
        } catch (error) {
            logFailure('core.hidden-apps', error)
        }
    }
    const isReady = rows === undefined || (isSettled && !isError)
    return { hidden, isReady, isError, retry }
}

/** The hidden apps, and the change of one. The server takes a change only from the owner. */
export function useHiddenApps() {
    const rows = useFerrobaseCollection(HIDDEN_APPS)
    const { hidden, isReady, isError, retry } = useHiddenNames()
    const { mutate } = useMutation({
        mutationKey: ['core', 'hidden-apps'],
        mutationFn: async ({ name, isHidden }: { name: string; isHidden: boolean }) => {
            // Read here and not in the render: a second change can come before the next render
            const row = rows.toArray.find(candidate => candidate.package === name)
            if (isHidden) {
                if (!row) await saved(rows.insert({ id: newId(), package: name }), isTaken)
                return
            }
            if (row) await saved(rows.delete(row.id), isGone)
        },
    })
    const setHidden = (name: string, isHidden: boolean): void => {
        // Before that, no row in the store does not mean that there is none
        if (isReady) mutate({ name, isHidden })
    }
    return { hidden, isReady, isError, retry, setHidden }
}
