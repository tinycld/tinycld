import { QueryCache, QueryClient } from '@tanstack/react-query'
import { reportQueryError } from '@tinycld/core/client/lib/query-errors'

/** A React Query client with the defaults of the app. Each `Db` has its own, so no answer goes to another user. */
export const createQueryClient = () =>
    new QueryClient({
        queryCache: new QueryCache({
            onError: (error, query) => reportQueryError(error, query.queryKey),
        }),
        defaultOptions: {
            // The default holds a mutation back while the browser says that it is offline, with no error for the user.
            // The connection has its own wait for a write, which ends with an error.
            // The variables of a finished mutation can hold a password or a record, and the default keeps them 5 minutes.
            // Not 0: a mutation that runs with no mounted component sets this timer again until it ends.
            mutations: { networkMode: 'always', gcTime: 500 },
        },
    })
