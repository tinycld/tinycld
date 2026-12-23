import { hapticImpactLight } from '@tinycld/core/client/lib/haptics'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { GripVertical } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { useRef } from 'react'
import { ScrollView, type ScrollViewInstance, View } from 'react-native'
import { DraxHandle, SortableContainer, SortableItem, useSortableList } from 'react-native-drax'

interface SortableListProps<T> {
    data: T[]
    keyExtractor: (item: T, index: number) => string
    /** The name of a row, for a screen reader. */
    labelOf: (item: T) => string
    /** Committed on drop with the reordered array. */
    onReorder: (data: T[]) => void
    /**
     * Renders a row. Place a <SortableDragHandle/> somewhere in the row to
     * start a drag — activation is handle-only, so interactive controls
     * elsewhere in the row stay tappable. While a row is being dragged Drax
     * hides it and shows a floating hover copy, so the row itself never needs
     * to render an "active" state of its own.
     */
    renderItem: (params: { item: T; index: number }) => ReactNode
    /** Rows for which this returns false stay pinned (cannot be dragged). */
    isDraggable?: (item: T, index: number) => boolean
}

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
}: SortableListProps<T>) {
    const scrollRef = useRef<ScrollViewInstance>(null)
    const sortable = useSortableList<T>({
        data,
        keyExtractor,
        onReorder: event => onReorder(event.data),
        longPressDelay: 1,
        onDragStart: () => hapticImpactLight(),
    })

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
                        fixed={isDraggable ? !isDraggable(item, index) : false}
                        // Drax makes each row a slider ("Item 1 of 3") that a long press moves.
                        // It has no such action, so a screen reader would offer a false one.
                        accessibilityRole={undefined}
                        accessibilityHint={undefined}
                        role="group"
                        accessibilityLabel={labelOf(item)}
                    >
                        {renderItem({ item, index })}
                    </SortableItem>
                ))}
            </ScrollView>
        </SortableContainer>
    )
}

interface SortableDragHandleProps {
    /** The name of the row that it moves. */
    label: string
    disabled?: boolean
    color?: string
    size?: number
    testID?: string
}

/**
 * The grip that starts a drag inside a SortableList row. Must be rendered
 * within a row produced by SortableList's renderItem. When disabled it renders
 * a greyed-out grip and does not attach the drag gesture.
 */
export function SortableDragHandle({
    label,
    disabled,
    color,
    size = 18,
    testID,
}: SortableDragHandleProps) {
    const mutedColor = useThemeColor('muted-foreground')
    const iconColor = color ?? mutedColor
    // An image and not a button: a press or a key does nothing
    const a11y = {
        accessible: true,
        accessibilityRole: 'image',
        accessibilityLabel: `Drag to move ${label}`,
    } as const

    if (disabled) {
        return (
            <View testID={testID} {...a11y} className="pr-3" style={{ opacity: 0.4 }}>
                <GripVertical size={size} color={iconColor} />
            </View>
        )
    }

    return (
        <View testID={testID} {...a11y}>
            <DraxHandle style={{ paddingRight: 12 }}>
                <GripVertical size={size} color={iconColor} />
            </DraxHandle>
        </View>
    )
}
