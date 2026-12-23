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
    backgroundColor: string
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

function RightActions({
    actions,
    onActionPress,
}: {
    actions: SwipeAction[]
    onActionPress: (action: SwipeAction) => void
}) {
    const iconColor = useThemeColor('primary-foreground')
    return (
        <View className="flex-row">
            {actions.map(action => (
                <Pressable
                    key={action.label}
                    className="w-[72px] justify-center items-center gap-1"
                    style={{ backgroundColor: action.backgroundColor }}
                    accessibilityRole="button"
                    onPress={() => onActionPress(action)}
                >
                    <action.icon size={20} color={iconColor} />
                    <Text className="text-primary-foreground text-[10px] font-semibold">
                        {action.label}
                    </Text>
                </Pressable>
            ))}
        </View>
    )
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
