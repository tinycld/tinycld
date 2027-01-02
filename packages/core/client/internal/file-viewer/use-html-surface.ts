import { surfaceDocument } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { readSurfaceMessage } from '@tinycld/core/client/internal/file-viewer/surface-message'
import type { HtmlSurfaceState } from '@tinycld/core/client/internal/file-viewer/use-shown'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { log } from '@tinycld/core/client/lib/logger'
import { useMemo, useRef, useState } from 'react'
import { Linking } from 'react-native'

export interface HtmlSurfaceProps {
    /** A fragment that the server made, with no `<html>` and no `<body>`. */
    html: string
    css: string
    /** The name of the document for a screen reader. */
    ariaLabel?: string
    /**
     * For a document with many pictures from one route: the frame loads the pictures that have their address in
     * `data-surface-src`, at most this number at one time. With no number, that attribute does nothing.
     */
    imagesAtOnce?: number
    /**
     * The frame loaded the same document again, as a web view does after the system stopped its process. For a document
     * with addresses that end after some time: give a new `html` then.
     */
    onLoadAgain?: () => void
    /**
     * Called when the loader of the surface ends: with 'document' when the document shows, else with the state that shows
     * in its place. That is one call for each document and each "Try again", while its view stays. The system can stop a
     * web view: then it is called with 'loading' when the loader comes back, and again with what comes next. The loader
     * of a new document and the one after "Try again" give no call.
     */
    onShown?: (state: HtmlSurfaceState) => void
}

/** The height of the surface, and of its loader, until the document tells its own. */
export const SURFACE_START_HEIGHT = 120

const START_SIZE = { height: SURFACE_START_HEIGHT, isCut: true }

/** One press opens one link. No document can open many tabs, also when it finds a way to send more messages. */
const LINK_PAUSE_MS = 1000

/** What the surface does on web and on native. The two files differ only in the frame. */
export function useHtmlSurface(props: HtmlSurfaceProps, lang?: string) {
    const { html, css, imagesAtOnce, onLoadAgain } = props
    const loadedPage = useRef<string | null>(null)
    const origin = useServerAddress() ?? ''
    const { page, key } = useMemo(
        () => surfaceDocument({ html, css, origin, lang, imagesAtOnce }),
        [html, css, origin, lang, imagesAtOnce]
    )
    const [size, setSize] = useState({ page, ...START_SIZE })
    // Not the size of the last document: one that follows the height of the frame would start from it
    const { height, isCut } = size.page === page ? size : START_SIZE
    const [blockedPage, setBlockedPage] = useState<string | null>(null)
    const lastOpened = useRef(Number.NEGATIVE_INFINITY)

    /**
     * For the data of a message from the frame of this surface, and from no other one. True when the document told its
     * height: its script runs, and its messages come to the app.
     */
    const onMessage = (data: unknown) => {
        const message = readSurfaceMessage(data, key)
        if (message?.type === 'height') {
            const { height, isCut } = message
            setSize(old =>
                old.page === page && old.height === height && old.isCut === isCut
                    ? old
                    : { page, height, isCut }
            )
        }
        if (message?.type === 'loaded') {
            if (loadedPage.current === page) onLoadAgain?.()
            loadedPage.current = page
        }
        if (message?.type === 'images-blocked') setBlockedPage(page)
        if (message?.type === 'link') {
            const now = performance.now()
            if (now - lastOpened.current >= LINK_PAUSE_MS) {
                lastOpened.current = now
                openOutside(message.href)
            }
        }
        return message?.type === 'height'
    }
    return {
        page,
        /** `surfaceShell` permits the script with this nonce, and the images of this server. */
        key,
        origin,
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
