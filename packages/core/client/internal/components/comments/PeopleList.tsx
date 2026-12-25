import type { MentionSuggestion } from '@tinycld/core/client/internal/lib/comments/mention-edit'
import type { useRowScroll } from '@tinycld/core/client/internal/lib/use-row-scroll'
import { type MouseEvent, type Ref, useEffect, useRef } from 'react'
import {
    type LayoutChangeEvent,
    Platform,
    Pressable,
    ScrollView,
    Text,
    View,
    type ViewInstance,
} from 'react-native'

export const personOptionId = (listId: string, { userId }: MentionSuggestion) =>
    `${listId}-${userId}`

interface PeopleListProps {
    ref: Ref<ViewInstance>
    listId: string
    candidates: readonly MentionSuggestion[]
    /** In place of the rows. */
    message: string | null
    selected: number
    onSelect: (index: number) => void
    onPick: (person: MentionSuggestion) => void
    scroll: ReturnType<typeof useRowScroll>
}

// React Native has no type for this role
const LIST_ROLE = Platform.OS === 'web' ? ({ role: 'listbox' } as object) : null
/** A press on the list must not take the focus from the field. */
const KEEP_FOCUS =
    Platform.OS === 'web'
        ? ({ onMouseDown: (event: MouseEvent) => event.preventDefault() } as object)
        : null

/**
 * The people below the field. It takes a place in the page and is no overlay: an overlay takes the focus, and on a device
 * it closes the keyboard.
 */
export function PeopleList({ ref, message, ...rows }: PeopleListProps) {
    const box = useRef<ViewInstance>(null)
    // The field can be at the end of a list that scrolls, and the list of people would then be out of sight. On a phone,
    // the composer around does this: see `useKeepInView`
    useEffect(() => {
        if (Platform.OS !== 'web') return
        const element = box.current as unknown as HTMLElement | null
        element?.scrollIntoView({ block: 'nearest' })
    }, [])
    return (
        <View ref={box}>
            <View
                ref={ref}
                {...KEEP_FOCUS}
                className="overflow-hidden rounded-lg border border-border bg-surface"
            >
                <ListNote isVisible={rows.candidates.length === 0} text={message ?? ''} />
                <People {...rows} />
            </View>
        </View>
    )
}

function ListNote({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return (
        <Text role="status" className="px-3 py-3 text-sm text-muted-foreground">
            {text}
        </Text>
    )
}

function People({
    listId,
    candidates,
    selected,
    onSelect,
    onPick,
    scroll,
}: Omit<PeopleListProps, 'ref' | 'message'>) {
    if (candidates.length === 0) return null
    const rows = candidates.map((person, index) => (
        <PersonRow
            key={person.userId}
            id={personOptionId(listId, person)}
            person={person}
            isSelected={index === selected}
            onPress={() => onPick(person)}
            onPointerMove={() => onSelect(index)}
            onLayout={scroll.onRowLayout}
        />
    ))
    return (
        <ScrollView
            {...LIST_ROLE}
            id={listId}
            aria-label="People"
            ref={scroll.scrollView}
            onScroll={scroll.onScroll}
            scrollEventThrottle={16}
            onLayout={scroll.onListLayout}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            className="max-h-48 grow-0"
        >
            {rows}
        </ScrollView>
    )
}

interface PersonRowProps {
    id: string
    person: MentionSuggestion
    isSelected: boolean
    onPress: () => void
    /** Not `onHoverIn`: a pointer that rests gets that event too, when a row appears below it. */
    onPointerMove: () => void
    onLayout: (event: LayoutChangeEvent) => void
}

function PersonRow({ person, isSelected, ...events }: PersonRowProps) {
    // On web the keys move the selection and not the focus, so Tab does not stop at the rows
    const roleProps =
        Platform.OS === 'web'
            ? ({ role: 'option', 'aria-selected': isSelected, tabIndex: -1 } as const)
            : ({ accessibilityRole: 'button' } as const)
    return (
        <Pressable
            {...roleProps}
            {...events}
            className={`h-12 justify-center px-3 web:outline-none ${isSelected ? 'bg-foreground/10' : ''}`}
        >
            <Text numberOfLines={1} className="text-sm font-medium text-foreground">
                {person.displayName}
            </Text>
            <Secondary text={person.secondary} />
        </Pressable>
    )
}

function Secondary({ text }: { text: string | undefined }) {
    if (!text) return null
    return (
        <Text numberOfLines={1} className="text-xs text-muted-foreground">
            {text}
        </Text>
    )
}
