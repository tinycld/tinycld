import { slot } from 'ferrobase:packages'
import { skipToken, useQuery } from '@tanstack/react-query'
import { CORE_ISSUE_ADDRESS } from '@tinycld/core/client/internal/lib/help/report-issue'
import type { IssueAddress } from '@tinycld/core/client/lib/help/types'
import { log } from '@tinycld/core/client/lib/logger'

async function loadAddress(
    entry: ReturnType<typeof slot<'core.issueAddress'>>[number]
): Promise<IssueAddress | null> {
    try {
        return (await entry.load()).default
    } catch (error) {
        log.error('core.help.issue-address', error, { package: entry.package })
        return null
    }
}

/** Where to report an issue of the package `name`: the repository of core until its own address is there. */
export function useIssueAddress(name: string): IssueAddress {
    const entry = slot('core.issueAddress').find(({ package: giver }) => giver === name)
    const { data } = useQuery({
        queryKey: ['core.help.issue-address', name],
        queryFn: entry ? () => loadAddress(entry) : skipToken,
        // The native bundle and the cache of a browser have it with no network
        networkMode: 'always',
    })
    return data ?? CORE_ISSUE_ADDRESS
}
