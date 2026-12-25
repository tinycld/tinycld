import { create } from '@tinycld/core/client/lib/store'

/** The servers that go out of the list now. A server that does not answer takes up to 10 s, and the list shows it. */
export const useLeavingServers = create<{ origins: string[] }>()(() => ({ origins: [] }))

export const isLeaving = (origin: string) => useLeavingServers.getState().origins.includes(origin)

/** Ends at once for a server that is not leaving. */
export function removalEnd(origin: string): Promise<void> {
    if (!isLeaving(origin)) return Promise.resolve()
    return new Promise(resolve => {
        const stop = useLeavingServers.subscribe(() => {
            if (isLeaving(origin)) return
            stop()
            resolve()
        })
    })
}
