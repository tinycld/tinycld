import { SilentDocument } from '@tinycld/core/client/internal/file-viewer/SilentDocument'
import {
    IMAGES_MISSING,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useSilence } from '@tinycld/core/client/internal/file-viewer/use-silence'
import { useViews } from '@tinycld/core/client/internal/file-viewer/use-views'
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
    const { page, key, height, isMissingImages, onMessage } = useHtmlSurface(
        props,
        document.documentElement.lang
    )
    const { view, isSilent, onSilent, onRetry } = useViews(key)
    if (isSilent) return <SilentDocument onRetry={onRetry} />
    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <DocumentFrame
                key={view}
                name={props.ariaLabel ?? 'Document'}
                page={page}
                height={height}
                onMessage={onMessage}
                onSilent={onSilent}
            />
        </View>
    )
}

interface DocumentFrameProps
    extends Pick<ReturnType<typeof useHtmlSurface>, 'page' | 'height' | 'onMessage'> {
    name: string
    onSilent: () => void
}

function DocumentFrame({ name, page, height, onMessage, onSilent }: DocumentFrameProps) {
    const { onHeard, onLoadEnd } = useSilence(onSilent)
    const frame = useRef<HTMLIFrameElement>(null)
    const receive = useEffectEvent(({ source, data }: MessageEvent) => {
        // The origin of the frame is `null`, as that of each other sandbox, so only its window tells who sent this
        if (source === null || source !== frame.current?.contentWindow) return
        if (onMessage(data)) onHeard()
    })

    // Before the frame can load, so that no message is lost
    useLayoutEffect(() => {
        window.addEventListener('message', receive)
        return () => window.removeEventListener('message', receive)
    }, [])

    return (
        <iframe
            ref={frame}
            title={name}
            srcDoc={page}
            sandbox="allow-scripts"
            onLoad={onLoadEnd}
            style={{ border: 'none', width: '100%', height, display: 'block' }}
        />
    )
}
