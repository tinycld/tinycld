import { RowAction, type RowActionProps } from '@tinycld/core/client/internal/components/RowAction'
import type { Direction } from '@tinycld/core/client/internal/lib/row-order'
import {
    type RowControl,
    type RowControls,
    useRowFocus,
} from '@tinycld/core/client/internal/lib/use-row-focus'
import { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import { hapticImpactLight } from '@tinycld/core/client/lib/haptics'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react-native'
import { createContext, type ReactNode, use, useRef } from 'react'
import {
    type AccessibilityActionEvent,
    Platform,
    ScrollView,
    type ScrollViewInstance,
    Text,
    View,
    type ViewInstance,
} from 'react-native'
import { DraxHandle, SortableContainer, SortableItem, useSortableList } from 'react-native-drax'

interface SortableListProps<T> {
    data: T[]
    keyExtractor: (item: T, index: number) => string
    /** The name of a row, for a screen reader: of the row, of its handle and buttons, and after a move. */
    labelOf: (item: T) => string
    /**
     * Committed with the reordered array, on drop and after each step with a
     * button. The next step starts from this array, so the list must learn what
     * became of it. Do one of these: change `data` at once, and change it back
     * when the save fails; or return the promise of the save, and the list
     * drops the order when it rejects. The list shows no error.
     */
    onReorder: (data: T[]) => unknown
    /**
     * Renders a row. Place a <SortableDragHandle/> at the start of the row to
     * start a drag — activation is handle-only, so interactive controls
     * elsewhere in the row stay tappable. At the end of the row it does not
     * work: Drax takes the place of the press in the handle as the place in the
     * row, and the hover copy is then beside the list. The handle brings the
     * buttons that move the row with a keyboard or a screen reader. While a row
     * is being dragged Drax hides it and shows a floating hover copy, so the
     * row itself never needs to render an "active" state of its own.
     */
    renderItem: (params: { item: T; index: number }) => ReactNode
    /**
     * Rows for which this returns false stay pinned: they cannot be dragged and
     * have no buttons. Another row can go across one, by a drag and by a step.
     */
    isDraggable?: (item: T, index: number) => boolean
    /**
     * The rows show as they are, at the same size, with no drag and no steps, and the list sets up no gesture. For the
     * moment before a move to another screen that also changes the rows: the library sets up the gesture of a changed
     * row one frame later, and fails when the screen dropped it before that.
     */
    isFrozen?: boolean
}

/** What the handle of a row gets from the list. */
interface SortableRow {
    label: string
    isFrozen?: boolean
    isFixed: boolean
    place: number
    canMove: Record<Direction, boolean>
    /** False when the row did not move. */
    step: (direction: Direction, onRefused: () => void) => boolean
}

const SortableRowContext = createContext<SortableRow | null>(null)

/**
 * Handle-activated, single-list reorder built on react-native-drax's sortable
 * primitives, for the app's short, non-scrolling reorder editors (package
 * order, nav order). The list never scrolls itself — it sizes to its content
 * inside a scrollEnabled={false} ScrollView. It works only below a
 * `DraxProvider`.
 */
export function SortableList<T>({
    data,
    keyExtractor,
    labelOf,
    onReorder,
    renderItem,
    isDraggable,
    isFrozen = false,
}: SortableListProps<T>) {
    const scrollRef = useRef<ScrollViewInstance>(null)
    const moves = useRowMoves({ data, keyExtractor, labelOf, onReorder, isDraggable })
    const sortable = useSortableList<T>({
        data,
        keyExtractor,
        onReorder: event => moves.commit(event.data, event.fromItem),
        longPressDelay: 1,
        onDragStart: () => hapticImpactLight(),
    })

    const rowOf = (item: T, index: number): SortableRow => {
        const key = keyExtractor(item, index)
        return {
            label: labelOf(item),
            isFixed: moves.isFixed(item, index),
            place: moves.placeOf(key),
            canMove: { up: moves.canStep(key, 'up'), down: moves.canStep(key, 'down') },
            step: (direction, onRefused) => moves.step(key, direction, onRefused),
        }
    }

    if (isFrozen) {
        // `data`, not `sortable.data`: the hook of Drax follows `data` one render later
        return data.map((item, index) => (
            <View key={keyExtractor(item, index)}>
                <SortableRowContext value={{ ...rowOf(item, index), isFrozen }}>
                    {renderItem({ item, index })}
                </SortableRowContext>
            </View>
        ))
    }

    return (
        <SortableContainer sortable={sortable} scrollRef={scrollRef}>
            <ScrollView ref={scrollRef} scrollEnabled={false}>
                {sortable.data.map((item, index) => (
                    <SortableItem
                        // Not drax's stableKeyExtractor (`__drax_${index}`): an index key
                        // hands a row's state, such as an open menu, to the next item.
                        key={keyExtractor(item, index)}
                        sortable={sortable}
                        index={index}
                        dragHandle
                        fixed={moves.isFixed(item, index)}
                        // Drax makes each row a slider ("Item 1 of 3") that a long press moves.
                        // It has no such action, so a screen reader would offer a false one.
                        accessibilityRole={undefined}
                        accessibilityHint={undefined}
                        role="group"
                        accessibilityLabel={labelOf(item)}
                        // The events of the row: `onDragEnd` of the list does not come after a
                        // release outside the list
                        onDragStart={() => moves.startDrag(keyExtractor(item, index))}
                        onSnapEnd={moves.endDrag}
                    >
                        {/* Inside the item: the hover copy has only the children of the item */}
                        <SortableRowContext value={rowOf(item, index)}>
                            {renderItem({ item, index })}
                        </SortableRowContext>
                    </SortableItem>
                ))}
            </ScrollView>
            <Announcement {...moves.announcement} />
        </SortableContainer>
    )
}

/** Also with no text: a screen reader can miss a live region that comes with its text in it. */
function Announcement({ count, text }: { count: number; text: string }) {
    // On native, `useRowMoves` gives the text to the screen reader itself
    if (Platform.OS !== 'web') return null
    return (
        <Text accessibilityLiveRegion="polite" className="sr-only">
            {/* A new element for each move: the same text again is no change, and a screen reader is silent */}
            <Text key={count}>{text}</Text>
        </Text>
    )
}

const ACTIONS: { name: Direction; label: string }[] = [
    { name: 'up', label: 'Move up' },
    { name: 'down', label: 'Move down' },
]

interface SortableDragHandleProps {
    disabled?: boolean
    color?: string
    size?: number
    testID?: string
}

/**
 * The grip that starts a drag inside a SortableList row, with the two buttons
 * that move the row by one place. Must be rendered within a row produced by
 * SortableList's renderItem, which gives it the name of the row. When disabled
 * it renders a greyed-out grip, does not attach the drag gesture, and disables
 * the buttons. In a pinned row it has no buttons.
 */
export function SortableDragHandle({
    disabled = false,
    color,
    size = 18,
    testID,
}: SortableDragHandleProps) {
    const row = use(SortableRowContext)
    if (row === null) throw new Error('SortableDragHandle works only in a row of SortableList')
    const mutedColor = useThemeColor('muted-foreground')
    const controls: RowControls = {
        handle: useRef<ViewInstance>(null),
        up: useRef<ViewInstance>(null),
        down: useRef<ViewInstance>(null),
    }
    const isDisabled = disabled || row.isFixed || row.isFrozen === true
    const canMove = {
        up: !isDisabled && row.canMove.up,
        down: !isDisabled && row.canMove.down,
    }
    const focus = useRowFocus({ place: row.place, canMove, controls })
    const move = (direction: Direction, used: RowControl) => {
        if (row.step(direction, focus.dropStep)) focus.noteStep(used)
    }
    const actions = ACTIONS.filter(({ name }) => canMove[name])
    const runAction = ({ nativeEvent }: AccessibilityActionEvent) => {
        const action = actions.find(({ name }) => name === nativeEvent.actionName)
        if (action) move(action.name, 'handle')
    }
    const buttonProps = (direction: Direction) => ({
        ref: controls[direction],
        label: `Move ${row.label} ${direction}`,
        isDisabled: !canMove[direction],
        onPress: () => move(direction, direction),
        onFocus: () => focus.noteFocus(direction),
        onBlur: () => focus.noteBlur(direction),
    })
    return (
        <View className="flex-row items-center">
            <View
                ref={controls.handle}
                testID={testID}
                // An image and not a button: a press or a key does nothing
                accessible
                accessibilityRole="image"
                accessibilityLabel={`Drag to move ${row.label}`}
                // Only on native. Not on the row: an action needs an element of the screen reader, and as one element
                // the row would hide the controls in it.
                accessibilityActions={actions}
                onAccessibilityAction={runAction}
            >
                <Grip isDisabled={isDisabled} color={color ?? mutedColor} size={size} />
            </View>
            <MoveButtons
                isVisible={!row.isFixed}
                up={buttonProps('up')}
                down={buttonProps('down')}
            />
        </View>
    )
}

interface GripProps {
    isDisabled: boolean
    color: string
    size: number
}

function Grip({ isDisabled, color, size }: GripProps) {
    if (isDisabled) {
        return (
            <View className="pr-3" style={{ opacity: 0.4 }}>
                <GripVertical size={size} color={color} />
            </View>
        )
    }
    return (
        <DraxHandle style={{ paddingRight: 12 }}>
            <GripVertical size={size} color={color} />
        </DraxHandle>
    )
}

type ButtonProps = Omit<RowActionProps, 'icon'>

interface MoveButtonsProps {
    isVisible: boolean
    up: ButtonProps
    down: ButtonProps
}

function MoveButtons({ isVisible, up, down }: MoveButtonsProps) {
    if (!isVisible) return null
    return (
        <>
            <RowAction icon={ArrowUp} {...up} />
            <RowAction icon={ArrowDown} {...down} />
        </>
    )
}
