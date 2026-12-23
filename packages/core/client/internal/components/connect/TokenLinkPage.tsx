import { LoadErrorCard } from '@tinycld/core/client/internal/components/connect/LoadErrorCard'
import { OpenServerCard } from '@tinycld/core/client/internal/components/connect/OpenServerCard'
import { StartingScreen } from '@tinycld/core/client/internal/components/workspace/sign-in/StartScreens'
import {
    keptLink,
    type LinkPage,
    useLinkNumber,
} from '@tinycld/core/client/internal/lib/link-token'
import { useLinkServer } from '@tinycld/core/client/internal/lib/use-link-server'
import { type ComponentType, useState } from 'react'

export interface TokenLinkProps {
    /** Null when no link opened the page. */
    token: string | null
    /**
     * For `finishLink`, and for the key of a query about the token: the token itself must not be in a key, because the
     * log gets keys.
     */
    linkNumber: number
}

interface TokenLinkPageProps {
    page: LinkPage
    /** The content. It mounts again for each link. */
    Content: ComponentType<TokenLinkProps>
}

/** The page of a link with a token. An app link can name another server: then the user must agree to it first. */
export function TokenLinkPage({ page, Content }: TokenLinkPageProps) {
    const linkNumber = useLinkNumber()
    return <OpenedLink key={linkNumber} page={page} linkNumber={linkNumber} Content={Content} />
}

const NOT_OPENED = 'The link did not open'

function OpenedLink({ page, linkNumber, Content }: TokenLinkPageProps & { linkNumber: number }) {
    // The page keeps the token: `finishLink` runs while it is still on the screen
    const [link] = useState(() => keptLink(page))
    const server = useLinkServer(link, linkNumber)
    switch (server.step) {
        case 'refused':
            return <LoadErrorCard title={NOT_OPENED} message={server.message} />
        case 'confirm':
            return (
                <OpenServerCard
                    origin={server.origin}
                    current={server.current}
                    onOpen={server.open}
                    onCancel={server.cancel}
                />
            )
        case 'opening':
            return <StartingScreen />
        case 'failed':
            return (
                <LoadErrorCard title={NOT_OPENED} message={server.message} onRetry={server.retry} />
            )
        case 'ready':
            return <Content token={link?.token ?? null} linkNumber={linkNumber} />
    }
}
