import { fieldInUse, useShowContent } from '@tinycld/core/client/internal/lib/page-focus'
import { ShowInScrollContext } from '@tinycld/core/client/internal/lib/show-in-scroll'
import { useIsInLayer, useLayerActive } from '@tinycld/core/client/ui/overlay/escape'
import { autoFocusFieldCount } from '@tinycld/core/client/ui/overlay/user-field'
import { type RefObject, use, useEffect, useInsertionEffect, useRef } from 'react'
import { Text, type TextInstance, type TextProps } from 'react-native'

interface ContentHeadingProps extends Omit<TextProps, 'ref' | 'role' | 'accessibilityRole'> {
    /** With another value, the same heading takes the focus again. */
    step?: string | number
    /** False for the first content of a page that must not take the focus at its load, as a form in a frame of another site. */
    takesFocusOnMount?: boolean
}

/**
 * The heading of new content on the same page: the next step of a form, or the text that takes the place of a form. It
 * takes the focus, so a screen reader says it and the next Tab goes on from it. A field that took the focus in the same
 * change (`autoFocus`) keeps it. Below an open layer, the heading waits for its end. The name of a page is a `PageHeading`.
 *
 *     <ContentHeading step={index} takesFocusOnMount={false} aria-level={2}>{title}</ContentHeading>
 */
export function ContentHeading({ step, takesFocusOnMount = true, ...props }: ContentHeadingProps) {
    const ref = useRef<TextInstance>(null)
    useFocusOfStep(ref, step, takesFocusOnMount)
    return <Text {...props} ref={ref} accessibilityRole="header" />
}

function useFocusOfStep(
    ref: RefObject<TextInstance | null>,
    step: string | number | undefined,
    takesFocusOnMount: boolean
) {
    const shown = useRef(takesFocusOnMount ? null : { step })
    // On web React focuses an `autoFocus` field as it puts it on the page, and only an insertion effect runs before that.
    // On native the field gets the focus later, so the count of such fields is read here too
    const start = useRef({ step, field: null as ReturnType<typeof fieldInUse>, asked: 0 })
    const show = useShowContent(ref)
    // A sheet keeps its content while it slides out
    const isLayerActive = useLayerActive()
    const isInLayer = useIsInLayer()
    const showInScroll = use(ShowInScrollContext)
    useInsertionEffect(() => {
        start.current = { step, field: fieldInUse(), asked: autoFocusFieldCount(isInLayer) }
    }, [step, isInLayer])
    useEffect(() => {
        if (shown.current !== null && shown.current.step === step) return
        shown.current = { step }
        if (!isLayerActive) return
        // Before the cursor: Android gives none to a heading that is not in sight
        if (ref.current) showInScroll?.(ref.current)
        show(start.current.field, start.current.asked)
    }, [ref, step, show, showInScroll, isLayerActive])
}
