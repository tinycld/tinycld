import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { LucideIcon } from 'lucide-react-native'
import type { ReactNode, RefObject } from 'react'
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react'
import { AccessibilityInfo, Platform, Pressable, Text, View } from 'react-native'
import ReanimatedSwipeable, {
    type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable'

export interface SwipeAction {
    icon: LucideIcon
    label: string
    onPress: () => void
    /** The fill of the button. The component picks the text color that goes with it. */
    tone: keyof typeof TONES
}

interface SwipeableRowContextValue {
    register: (ref: RefObject<SwipeableMethods | null>) => void
    unregister: (ref: RefObject<SwipeableMethods | null>) => void
    closeOthers: (ref: RefObject<SwipeableMethods | null>) => void
}

const SwipeableRowContext = createContext<SwipeableRowContextValue | null>(null)

export function SwipeableRowProvider({ children }: { children: ReactNode }) {
    const openRefs = useRef(new Set<RefObject<SwipeableMethods | null>>())

    const register = useCallback((ref: RefObject<SwipeableMethods | null>) => {
        openRefs.current.add(ref)
    }, [])

    const unregister = useCallback((ref: RefObject<SwipeableMethods | null>) => {
        openRefs.current.delete(ref)
    }, [])

    const closeOthers = useCallback((ref: RefObject<SwipeableMethods | null>) => {
        for (const r of openRefs.current) {
            if (r !== ref) r.current?.close()
        }
    }, [])

    // The effect of each row depends on it
    const value = useMemo(
        () => ({ register, unregister, closeOthers }),
        [register, unregister, closeOthers]
    )

    return <SwipeableRowContext.Provider value={value}>{children}</SwipeableRowContext.Provider>
}

// Each fill has its own text color: one color for all is not readable on each of them
const TONES = {
    primary: { fill: 'bg-primary', text: 'text-primary-foreground', icon: 'primary-foreground' },
    danger: { fill: 'bg-danger', text: 'text-danger-foreground', icon: 'danger-foreground' },
    success: { fill: 'bg-success', text: 'text-success-foreground', icon: 'success-foreground' },
    warning: { fill: 'bg-warning', text: 'text-warning-foreground', icon: 'warning-foreground' },
    info: { fill: 'bg-info', text: 'text-info-foreground', icon: 'info-foreground' },
} as const

/** The width of one `ActionButton`, which its class gives too. */
const ACTION_WIDTH = 72

let isScreenReaderOn = false

function subscribeToScreenReader(onChange: () => void) {
    const set = (isOn: boolean) => {
        isScreenReaderOn = isOn
        onChange()
    }
    AccessibilityInfo.isScreenReaderEnabled().then(set)
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', set)
    return () => subscription.remove()
}

const useScreenReader = () => useSyncExternalStore(subscribeToScreenReader, () => isScreenReaderOn)

/**
 * A list that recycles its rows gives a row to another record. An open swipe and a press must not reach that record.
 *
 * So a row that was swiped mounts its swipe again for another record: it is closed from its first frame, and no gesture
 * or animation of the record before goes on. A row that was never swiped keeps its swipe.
 *
 * `isSwiped` is also why the buttons are drawn: they cost much memory on Android, and few rows are ever swiped.
 */
function useRecordOfSwipe(rowId: string) {
    const [swipedId, setSwipedId] = useState<string | null>(null)
    const [generation, setGeneration] = useState(0)
    // In the render, so that no frame shows the open swipe with the new record
    if (swipedId !== null && swipedId !== rowId) {
        setSwipedId(null)
        setGeneration(generation + 1)
    }
    const shownId = useRef(rowId)
    useLayoutEffect(() => {
        shownId.current = rowId
    }, [rowId])

    // The start of a drag reaches JavaScript late, when the row can already have another record. The touch of the drag
    // comes before it, so the drag belongs to the record of the touch. A screen reader sends no touch
    const touchedId = useRef<string | null>(null)
    const touch = useCallback(() => {
        touchedId.current = rowId
    }, [rowId])
    const startSwipe = useCallback(() => setSwipedId(touchedId.current ?? rowId), [rowId])
    const isShown = useCallback((id: string) => id === shownId.current, [])

    return { generation, isSwiped: swipedId === rowId, touch, startSwipe, isShown }
}

function ActionButton({ action, onPress }: { action: SwipeAction; onPress: () => void }) {
    const { fill, text, icon } = TONES[action.tone]
    const iconColor = useThemeColor(icon)
    return (
        <Pressable
            className={`w-[72px] justify-center items-center gap-1 ${fill}`}
            accessibilityRole="button"
            onPress={onPress}
        >
            <action.icon size={20} color={iconColor} />
            <Text className={`text-[10px] font-semibold ${text}`}>{action.label}</Text>
        </Pressable>
    )
}

function RightActions({
    actions,
    isDrawn,
    onActionPress,
}: {
    actions: SwipeAction[]
    isDrawn: boolean
    onActionPress: (action: SwipeAction) => void
}) {
    // The swipe measures this width when it starts, so a row with no buttons has their width
    if (!isDrawn) return <View style={{ width: actions.length * ACTION_WIDTH }} />
    const buttons = actions.map(action => (
        <ActionButton key={action.label} action={action} onPress={() => onActionPress(action)} />
    ))
    return <View className="flex-row">{buttons}</View>
}

function NativeSwipeableRow({
    rowId,
    actions,
    children,
    enabled = true,
}: {
    rowId: string
    actions: SwipeAction[]
    children: ReactNode
    enabled?: boolean
}) {
    const swipeableRef = useRef<SwipeableMethods | null>(null)
    const ctx = useContext(SwipeableRowContext)
    const { generation, isSwiped, touch, startSwipe, isShown } = useRecordOfSwipe(rowId)
    // A screen reader finds the buttons behind the row with no swipe, so with one they are always there
    const isDrawn = useScreenReader() || isSwiped

    useEffect(() => {
        ctx?.register(swipeableRef)
        return () => ctx?.unregister(swipeableRef)
    }, [ctx])

    const handleOpen = useCallback(() => {
        ctx?.closeOthers(swipeableRef)
    }, [ctx])

    // `rowId` is the record of the buttons that the render drew, which can be the record before by the time of a press
    const renderRightActions = useCallback(() => {
        const press = (action: SwipeAction) => {
            if (!isShown(rowId)) return
            swipeableRef.current?.close()
            action.onPress()
        }
        return <RightActions actions={actions} isDrawn={isDrawn} onActionPress={press} />
    }, [rowId, actions, isDrawn, isShown])

    return (
        <ReanimatedSwipeable
            key={generation}
            ref={swipeableRef}
            renderRightActions={renderRightActions}
            onSwipeableOpen={handleOpen}
            onSwipeableOpenStartDrag={startSwipe}
            rightThreshold={40}
            overshootRight={false}
            enabled={enabled}
            containerStyle={swipeContainerStyle}
        >
            {/* iOS otherwise collapses the swipeable's subtree into a single
                opaque accessibility element, hiding the individual row controls
                from VoiceOver/XCUITest. `accessible={false}` on this wrapper
                tells iOS to descend into the children instead.
                The actions are drawn behind the row, so the row
                must be opaque: a row without its own background showed them. */}
            <View accessible={false} className="bg-background" onTouchStart={touch}>
                {children}
            </View>
        </ReanimatedSwipeable>
    )
}

export function SwipeableRow({
    rowId,
    actions,
    children,
    enabled = true,
}: {
    /** The record of the row. A list that recycles its rows changes it. */
    rowId: string
    actions: SwipeAction[]
    children: ReactNode
    enabled?: boolean
}) {
    if (Platform.OS === 'web') return <>{children}</>

    return (
        <NativeSwipeableRow rowId={rowId} actions={actions} enabled={enabled}>
            {children}
        </NativeSwipeableRow>
    )
}

const swipeContainerStyle = { overflow: 'hidden' as const }
