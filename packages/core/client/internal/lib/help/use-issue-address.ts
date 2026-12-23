import { slot } from 'ferrobase:packages'
import { skipToken, useQuery } from '@tanstack/react-query'
import { CORE_ISSUE_ADDRESS } from '@tinycld/core/client/internal/lib/help/report-issue'
import type { IssueAddress } from '@tinycld/core/client/lib/help/types'
import { log } from '@tinycld/core/client/lib/logger'
import { isChunkLoadError } from 'one'

const CONTEXT = 'core.help.issue-address'

function isHttps(url: string): boolean {
    try {
        return new URL(url).protocol === 'https:'
    } catch {
        return false
    }
}

async function loadAddress(
    entry: ReturnType<typeof slot<'core.issueAddress'>>[number]
): Promise<IssueAddress | null> {
    const extra = { package: entry.package }
    try {
        const address = (await entry.load()).default
        if (isHttps(address.url)) return address
        throw new Error(`The address of the issues is not an https URL: ${address.url}`)
    } catch (error) {
        // As `reportQueryError`, whose line does not tell the package
        if (isChunkLoadError(error)) log.warn(CONTEXT, String(error), extra)
        else log.error(CONTEXT, error, extra)
        return null
    }
}

/** Where to report an issue of the package `name`: the repository of core until its own address is there. */
export function useIssueAddress(name: string): IssueAddress {
    const entry = slot('core.issueAddress').find(({ package: giver }) => giver === name)
    const { data } = useQuery({
        queryKey: [CONTEXT, name],
        queryFn: entry ? () => loadAddress(entry) : skipToken,
        // As for the body of a topic
        networkMode: 'always',
        refetchOnReconnect: true,
    })
    return data ?? CORE_ISSUE_ADDRESS
}
