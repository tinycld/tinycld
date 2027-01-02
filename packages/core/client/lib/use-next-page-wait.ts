import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'

export const NEXT_PAGE_WAIT = 'Waiting for the server. The next items come when it is back.'

/**
 * The text for the end of a live list whose next page waits for the server, else null. A live query has no time limit: a
 * page that was asked while the server is away stays pending with no error, and arrives by itself after the reconnect. So
 * the list shows this text in place of its spinner or button, or above its button, and no "Try again".
 */
export function useNextPageWait(isLoadingNext: boolean): string | null {
    const { available } = useWritesAvailable()
    return isLoadingNext && !available ? NEXT_PAGE_WAIT : null
}
