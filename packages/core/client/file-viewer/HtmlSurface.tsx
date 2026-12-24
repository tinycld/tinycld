import {
    IMAGES_MISSING,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { View } from 'react-native'

/**
 * Shows a fragment of HTML that the server made of a file. It is as high as the document, so the parent must scroll. A
 * pressed link opens outside the app. Images come only from our server and from the document itself.
 *
 * The fragment has the text of other users, so it is in a frame that has no origin: it cannot reach the app, its cookies
 * or its storage. Never add `allow-same-origin`: with `allow-scripts`, a script of the frame could remove the sandbox.
 */
export function HtmlSurface(props: HtmlSurfaceProps) {
    const { page, height, isMissingImages, onMessage } = useHtmlSurface(
        props,
        document.documentElement.lang
    )
    const frame = useRef<HTMLIFrameElement>(null)
    const receive = useEffectEvent(({ source, data }: MessageEvent) => {
        // The origin of the frame is `null`, as that of each other sandbox, so only its window tells who sent this
        if (source !== null && source === frame.current?.contentWindow) onMessage(data)
    })

    // Before the frame can load, so that no message is lost
    useLayoutEffect(() => {
        window.addEventListener('message', receive)
        return () => window.removeEventListener('message', receive)
    }, [])

    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <iframe
                ref={frame}
                title={props.ariaLabel ?? 'Document'}
                srcDoc={page}
                sandbox="allow-scripts"
                style={{ border: 'none', width: '100%', height, display: 'block' }}
            />
        </View>
    )
}
