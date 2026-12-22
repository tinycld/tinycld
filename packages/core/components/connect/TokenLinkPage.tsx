import { useQuery } from '@tanstack/react-query'
import { LoadErrorCard } from '@tinycld/core/components/connect/LoadErrorCard'
import { StartingScreen } from '@tinycld/core/components/workspace/sign-in/StartScreens'
import { keptLink, type LinkPage, useLinkNumber } from '@tinycld/core/lib/link-token'
import { openLinkServer } from '@tinycld/core/lib/server-handoff'
import { useServerAddress } from '@tinycld/core/lib/use-server-address'
import { type ComponentType, useState } from 'react'

export interface TokenLinkProps {
    /** Null when no link opened the page. */
    token: string | null
    /** For the key of a query about the token: the token itself must not be in a key, because the log gets keys. */
    linkNumber: number
}

interface TokenLinkPageProps {
    page: LinkPage
    /** The content. It mounts again for each link. */
    Content: ComponentType<TokenLinkProps>
}

/** The page of a link with a token. An app link can name another server, and the app goes there first. */
export function TokenLinkPage({ page, Content }: TokenLinkPageProps) {
    const linkNumber = useLinkNumber()
    return <OpenedLink key={linkNumber} page={page} linkNumber={linkNumber} Content={Content} />
}

function OpenedLink({ page, linkNumber, Content }: TokenLinkPageProps & { linkNumber: number }) {
    // The page keeps the token: `forgetLinkToken` runs while it is still on the screen
    const [link] = useState(() => keptLink(page))
    const server = useLinkServer(link?.server ?? null, linkNumber)
    if (server.error !== null) {
        return (
            <LoadErrorCard
                title="The link did not open"
                message={server.error.message}
                onRetry={server.retry}
            />
        )
    }
    if (server.isOpening) return <StartingScreen />
    return <Content token={link?.token ?? null} linkNumber={linkNumber} />
}

function useLinkServer(server: string | null, linkNumber: number) {
    const address = useServerAddress()
    const isElsewhere = server !== null && server !== address
    const { error, isFetching, refetch } = useQuery({
        queryKey: ['link-server', linkNumber],
        queryFn: async () => {
            if (server !== null) await openLinkServer(server)
            return server
        },
        enabled: isElsewhere,
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
        retry: false,
    })
    return {
        isOpening: isElsewhere,
        error: isElsewhere && !isFetching ? error : null,
        retry: () => void refetch(),
    }
}
