import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { LucideIcon } from 'lucide-react-native'
import type { ReactNode, RefObject } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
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
    onActionPress,
}: {
    actions: SwipeAction[]
    onActionPress: (action: SwipeAction) => void
}) {
    const buttons = actions.map(action => (
        <ActionButton key={action.label} action={action} onPress={() => onActionPress(action)} />
    ))
    return <View className="flex-row">{buttons}</View>
}

function NativeSwipeableRow({
    actions,
    children,
    enabled = true,
}: {
    actions: SwipeAction[]
    children: ReactNode
    enabled?: boolean
}) {
    const swipeableRef = useRef<SwipeableMethods | null>(null)
    const ctx = useContext(SwipeableRowContext)

    useEffect(() => {
        ctx?.register(swipeableRef)
        return () => ctx?.unregister(swipeableRef)
    }, [ctx])

    const handleOpen = useCallback(() => {
        ctx?.closeOthers(swipeableRef)
    }, [ctx])

    const handleActionPress = useCallback((action: SwipeAction) => {
        swipeableRef.current?.close()
        action.onPress()
    }, [])

    const renderRightActions = useCallback(
        () => <RightActions actions={actions} onActionPress={handleActionPress} />,
        [actions, handleActionPress]
    )

    return (
        <ReanimatedSwipeable
            ref={swipeableRef}
            renderRightActions={renderRightActions}
            onSwipeableOpen={handleOpen}
            rightThreshold={40}
            overshootRight={false}
            enabled={enabled}
            containerStyle={swipeContainerStyle}
        >
            {/* iOS otherwise collapses the swipeable's subtree into a single
                opaque accessibility element, hiding the individual row controls
                from VoiceOver/XCUITest. `accessible={false}` on this wrapper
                tells iOS to descend into the children instead.
                The actions are drawn behind the row at all times, so the row
                must be opaque: a row without its own background showed them. */}
            <View accessible={false} className="bg-background">
                {children}
            </View>
        </ReanimatedSwipeable>
    )
}

export function SwipeableRow({
    actions,
    children,
    enabled = true,
}: {
    actions: SwipeAction[]
    children: ReactNode
    enabled?: boolean
}) {
    if (Platform.OS === 'web') return <>{children}</>

    return (
        <NativeSwipeableRow actions={actions} enabled={enabled}>
            {children}
        </NativeSwipeableRow>
    )
}

const swipeContainerStyle = { overflow: 'hidden' as const }
