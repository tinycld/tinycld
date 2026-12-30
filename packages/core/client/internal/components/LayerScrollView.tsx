import {
    BELOW_PX,
    useRevealInLayer,
} from '@tinycld/core/client/internal/components/reveal-below-field'
import { useShowsField } from '@tinycld/core/client/internal/components/show-field'
import {
    ShowInScrollContext,
    useShowInScroll,
} from '@tinycld/core/client/internal/lib/show-in-scroll'
import type { ComponentProps } from 'react'
import {
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    Platform,
    ScrollView,
} from 'react-native'

export interface LayerScrollViewProps
    extends Pick<
        ComponentProps<typeof ScrollView>,
        'children' | 'testID' | 'contentContainerClassName' | 'contentContainerStyle'
    > {
    /** The space below a field that must show above the keyboard of a phone too. The default has room for a button. */
    spaceBelowField?: number
}

/** The body of a sheet and of a dialog. It is as high as its content, until the layer has no more room. */
export function LayerScrollView({ spaceBelowField = BELOW_PX, ...props }: LayerScrollViewProps) {
    // The browser does this itself
    if (Platform.OS === 'web') return <Body {...props} />
    return <PhoneBody spaceBelowField={spaceBelowField} {...props} />
}

const Body = (props: ComponentProps<typeof ScrollView>) => (
    <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        className="grow-0 shrink"
        {...props}
    />
)

function PhoneBody({
    spaceBelowField,
    ...props
}: LayerScrollViewProps & { spaceBelowField: number }) {
    const { ref, offset, onScroll, onLayout, onFocus } = useRevealInLayer(spaceBelowField)
    useShowsField(ref)
    const shown = useShowInScroll({ scrollRef: ref, offset })
    const noteScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        onScroll(event)
        shown.onScrolled()
    }
    return (
        <ShowInScrollContext value={shown.show}>
            <Body
                {...props}
                ref={ref}
                scrollEventThrottle={16}
                onScroll={noteScroll}
                onScrollBeginDrag={shown.onDrag}
                onLayout={onLayout}
                onFocus={onFocus}
            />
        </ShowInScrollContext>
    )
}
