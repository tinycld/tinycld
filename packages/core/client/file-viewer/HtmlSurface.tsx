import { SilentDocument } from '@tinycld/core/client/internal/file-viewer/SilentDocument'
import { SurfaceLoader } from '@tinycld/core/client/internal/file-viewer/SurfaceLoader'
import {
    IMAGES_MISSING,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useShown } from '@tinycld/core/client/internal/file-viewer/use-shown'
import { useSilence } from '@tinycld/core/client/internal/file-viewer/use-silence'
import { useViews } from '@tinycld/core/client/internal/file-viewer/use-views'
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { View, type ViewInstance } from 'react-native'

export { SURFACE_START_HEIGHT } from '@tinycld/core/client/internal/file-viewer/use-html-surface'
export type { HtmlSurfaceState } from '@tinycld/core/client/internal/file-viewer/use-shown'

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
    const name = props.ariaLabel ?? 'Document'
    const { view, run, isFailed, isSilent, ...views } = useViews(key)
    const { isLoading, onDrawn } = useShown({ view, run, isFailed, isSilent }, props.onShown)
    const { place, isRetryFocused, onSilent, onRetry } = useKeptFocus(views)
    const surface = isSilent ? (
        <SilentDocument isRetryFocused={isRetryFocused} onRetry={onRetry} />
    ) : (
        <>
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <View>
                <DocumentFrame
                    key={view}
                    name={name}
                    page={page}
                    height={height}
                    onMessage={onMessage}
                    isBlank={isLoading}
                    onDrawn={onDrawn}
                    onSilent={onSilent}
                />
                <SurfaceLoader isVisible={isLoading} />
            </View>
        </>
    )
    return (
        <View
            ref={place}
            role="group"
            aria-label={name}
            tabIndex={-1}
            className="w-full web:outline-none"
        >
            {surface}
        </View>
    )
}

/**
 * The frame and "Try again" take the place of each other, and the one that goes away can have the focus. The focus then
 * stays in this place. It is not in the frame: a key that the user presses there does not come to the app.
 */
function useKeptFocus({
    onSilent,
    onRetry,
}: Pick<ReturnType<typeof useViews>, 'onSilent' | 'onRetry'>) {
    const place = useRef<ViewInstance>(null)
    const [isRetryFocused, setIsRetryFocused] = useState(false)
    const elementOf = () => place.current as unknown as HTMLElement | null
    return {
        place,
        isRetryFocused,
        onSilent: () => {
            setIsRetryFocused(elementOf()?.contains(document.activeElement) ?? false)
            onSilent()
        },
        onRetry: () => {
            elementOf()?.focus({ preventScroll: true })
            onRetry()
        },
    }
}

interface DocumentFrameProps
    extends Pick<ReturnType<typeof useHtmlSurface>, 'page' | 'height' | 'onMessage'> {
    name: string
    /** The loader is over the frame, so neither the keys nor a screen reader must reach it. */
    isBlank: boolean
    /** The document told its height. */
    onDrawn: () => void
    onSilent: () => void
}

function DocumentFrame(props: DocumentFrameProps) {
    const { name, page, height, isBlank, onMessage, onDrawn, onSilent } = props
    const { onHeard, onLoadEnd } = useSilence(onSilent)
    const frame = useRef<HTMLIFrameElement>(null)
    const receive = useEffectEvent(({ source, data }: MessageEvent) => {
        // The origin of the frame is `null`, as that of each other sandbox, so only its window tells who sent this
        if (source === null || source !== frame.current?.contentWindow) return
        if (!onMessage(data)) return
        onHeard()
        onDrawn()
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
            inert={isBlank}
            onLoad={onLoadEnd}
            style={{ border: 'none', width: '100%', height, display: 'block' }}
        />
    )
}
