import {
    type HelpValues,
    type HelpValuesLoader,
    helpValuesLoader,
} from '@ferrobase/client/packages'
import { skipToken, useQuery } from '@tanstack/react-query'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { log } from '@tinycld/core/client/lib/logger'
import { reportQueryError } from '@tinycld/core/client/lib/query-errors'
import { isUnreachedStatus } from '@tinycld/core/client/lib/server-fetch'

const NO_VALUES: HelpValues = { tokens: {}, conditions: {} }
const VALUES_KEY = ['core.help.values']

// One for each user of each server, as `Db`. It keeps an answer for the session.
const loaders = new WeakMap<Db, HelpValuesLoader>()

function loaderOf(db: Db): HelpValuesLoader {
    const known = loaders.get(db)
    if (known) return known
    // `db.fetch` takes a path, and puts the token of its own user in the request. So it needs no token from here.
    const made = helpValuesLoader(
        '',
        () => '',
        async path => {
            // After a failure the loader gives empty values, so only the log can tell it
            const response = await db.fetch(String(path)).catch(error => {
                reportQueryError(error, VALUES_KEY)
                throw error
            })
            if (!response.ok && !isUnreachedStatus(response.status)) {
                const { status } = response
                log.warn('core.help.values', 'the server gave no help values', { status })
            }
            return response
        }
    )
    loaders.set(db, made)
    return made
}

/**
 * The values that this server gives for the help: a text for each token, and the conditions that hide a topic. They are
 * empty until the answer is there, and after a failure: a topic then shows, and a token has a general text.
 */
export function useHelpValues(): HelpValues {
    const db = useDb()
    const { data } = useQuery({
        queryKey: [...VALUES_KEY, db?.url, db?.userId],
        queryFn: db
            ? () => {
                  // The loader never rejects, so the query does not know of a failure. It runs again for each new reader:
                  // this asks the server only after a failure, and else gives the kept answer.
                  const loader = loaderOf(db)
                  loader.retry()
                  return loader.load()
              }
            : skipToken,
    })
    return data ?? NO_VALUES
}
