import { surfaceDocument } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { readSurfaceMessage } from '@tinycld/core/client/internal/file-viewer/surface-message'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { log } from '@tinycld/core/client/lib/logger'
import { useMemo, useState } from 'react'
import { Linking } from 'react-native'

export interface HtmlSurfaceProps {
    /** A fragment that the server made, with no `<html>` and no `<body>`. */
    html: string
    css: string
    /** The name of the document for a screen reader. */
    ariaLabel?: string
}

/** Until the document tells its height. */
const START_HEIGHT = 120

/** What the surface does on web and on native. The two files differ only in the frame. */
export function useHtmlSurface({ html, css }: HtmlSurfaceProps, lang?: string) {
    const origin = useServerAddress() ?? ''
    const page = useMemo(
        () => surfaceDocument({ html, css, origin, lang }),
        [html, css, origin, lang]
    )
    const [{ height, isCut }, setSize] = useState({ height: START_HEIGHT, isCut: true })
    const [blockedPage, setBlockedPage] = useState<string | null>(null)

    /** For the data of a message from the frame of this surface, and from no other one. */
    const onMessage = (data: unknown) => {
        const message = readSurfaceMessage(data)
        if (message?.type === 'height') setSize(message)
        if (message?.type === 'images-blocked') setBlockedPage(page)
        if (message?.type === 'link') openOutside(message.href)
    }
    return {
        page,
        onMessage,
        height,
        /** The frame does not show the full document, so it must scroll. */
        isCut,
        isMissingImages: blockedPage === page,
    }
}

function openOutside(href: string): void {
    // On web, this is a new tab with `noopener`. No line has the address: it is a part of the text of a user.
    Linking.openURL(href).catch(() =>
        log.info('core.html-surface', 'the device did not open a link')
    )
}
