import { FerrobaseError } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { refreshPublicConfig } from '@tinycld/core/client/internal/lib/use-public-config'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { performMutations } from '@tinycld/core/client/lib/mutations'
import schema from '@tinycld/core/schema'
import type { BrandingRow } from '@tinycld/core/shared/internal/lib/branding'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'

const isTaken = (error: unknown) => error instanceof FerrobaseError && error.code === 'conflict'

/**
 * The branding of the organization, live, for the settings. `branding` is null when nobody saved one, and while
 * `isReady` is false. A screen that only shows the name or the logo uses `useOrgInfo`.
 */
export function useOrgBranding() {
    const { connection } = useFerrobase()
    const rows = usePackage('core').collection(schema.org_branding)
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['org-branding'],
        query: q =>
            q
                .from({ row: rows })
                .where(({ row }) => eq(row.id, ORG_ROW_ID))
                .findOne(),
    })
    const isError = isLoadingError || isCrashed

    /**
     * Saves only the values of `patch`, so a change of another manager stays. Use it as the function of a mutation. It
     * also works when the screen is gone, for the end of an upload.
     */
    const save = async (patch: BrandingRow): Promise<void> => {
        const isStored = rows.has(ORG_ROW_ID)
        // The server gives no thumbnail of a new file before the row has it, and the screen would ask too early
        const options = { optimistic: !patch.logo }
        try {
            await performMutations(function* () {
                yield isStored
                    ? rows.update(ORG_ROW_ID, options, draft => {
                          Object.assign(draft, patch)
                      })
                    : rows.insert({ id: ORG_ROW_ID, ...patch }, options)
            })
        } catch (error) {
            if (isStored || !isTaken(error)) throw error
            // Another manager made the row first, or no live query holds it. Not `rows.update`: it needs the row, which can still be on its way.
            await connection.write([
                {
                    op: 'update',
                    collection: 'core/org_branding',
                    id: ORG_ROW_ID,
                    set: { ...patch },
                },
            ])
        }
        void refreshPublicConfig()
    }

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(rows, query)
        } catch (error) {
            logFailure('core.branding', error)
        }
    }

    return { branding: data ?? null, isReady: isSettled && !isError, isError, retry, save }
}
