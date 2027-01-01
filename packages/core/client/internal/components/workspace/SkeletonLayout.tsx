import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useEffect, useRef } from 'react'
import { Animated, type DimensionValue, Platform, View } from 'react-native'

interface BlockProps {
    width: DimensionValue
    height: number
    className?: string
}

// The pulse is a CSS animation on web. React Native Web has no native animation driver, so an `Animated.loop` there sends
// a React update to each block on each frame, and those updates interrupt the render of the app that the skeleton waits
// for.
const PULSE = 'tinycld-skeleton-pulse'

if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const sheet = document.createElement('style')
    sheet.textContent = `@keyframes ${PULSE} { 0%, 100% { opacity: 0.3; } 50% { opacity: 0.7; } }`
    document.head.appendChild(sheet)
}

const WEB_PULSE_STYLE = {
    animationName: PULSE,
    animationDuration: '1.6s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
} as object

function WebBlock({ width, height, className = '' }: BlockProps) {
    return (
        <View
            className={`rounded-lg bg-border ${className}`}
            style={[{ width, height }, WEB_PULSE_STYLE]}
        />
    )
}

function NativeBlock({ width, height, className = '' }: BlockProps) {
    const opacity = useRef(new Animated.Value(0.3)).current
    useEffect(() => {
        const animation = Animated.loop(
            Animated.sequence([
                Animated.timing(opacity, { toValue: 0.7, duration: 800, useNativeDriver: true }),
                Animated.timing(opacity, { toValue: 0.3, duration: 800, useNativeDriver: true }),
            ])
        )
        animation.start()
        return () => animation.stop()
    }, [opacity])
    return (
        <Animated.View style={{ width, opacity }}>
            <View className={`rounded-lg bg-border ${className}`} style={{ height }} />
        </Animated.View>
    )
}

const Block = Platform.OS === 'web' ? WebBlock : NativeBlock

/** The empty frame of the app, while the app does not know yet who the user is. */
export function SkeletonLayout() {
    const isMobile = useBreakpoint() === 'mobile'
    const { top, bottom } = useDeviceInsets()
    return (
        <View
            className={isMobile ? 'flex-1 bg-background' : 'flex-1 flex-row bg-background'}
            style={{ paddingTop: top }}
        >
            <SkeletonRail isVisible={!isMobile} />
            <View className="flex-1 gap-3 p-6">
                <Block width={200} height={24} className="mb-3" />
                <Block width="100%" height={48} />
                <Block width="100%" height={48} />
                <Block width="60%" height={48} />
            </View>
            <SkeletonTabBar isVisible={isMobile} bottom={bottom} />
        </View>
    )
}

function SkeletonRail({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="w-16 items-center gap-3 bg-rail-background py-3">
            <RailBlock />
            <RailBlock />
            <RailBlock />
        </View>
    )
}

function SkeletonTabBar({ isVisible, bottom }: { isVisible: boolean; bottom: number }) {
    if (!isVisible) return null
    return (
        <View
            className="flex-row items-center justify-around border-t border-border bg-rail-background px-4 pt-2"
            style={{ paddingBottom: Math.max(8, bottom) }}
        >
            <RailBlock />
            <RailBlock />
            <RailBlock />
        </View>
    )
}

function RailBlock() {
    return <View className="h-9 w-9 rounded-xl bg-rail-text opacity-20" />
}
