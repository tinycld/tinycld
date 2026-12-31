import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { X } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

export interface EditorPanelProps {
    isOpen: boolean
    onClose: () => void
    /** A dialog is open. A phone that turns then makes a sheet of the column, and it would open above that dialog. */
    isBehindDialog: boolean
    title: string
    children: ReactNode
}

/** Inline column beside the canvas on tablet and desktop; a bottom sheet on a phone. */
export function EditorPanel({
    isOpen,
    onClose,
    isBehindDialog,
    title,
    children,
}: EditorPanelProps) {
    const isMobile = useBreakpoint() === 'mobile'
    const muted = useThemeColor('muted-foreground')
    const finger = useFingerTarget()
    if (isMobile) {
        return (
            <Sheet
                isOpen={isOpen && !isBehindDialog}
                onClose={onClose}
                title={title}
                testID="form-panel-sheet"
            >
                <Sheet.Body>{children}</Sheet.Body>
            </Sheet>
        )
    }
    if (!isOpen) return null
    return (
        <View className="w-[400px] border-l border-border px-4" testID="form-panel">
            <View className="flex-row items-center justify-between mb-2">
                <Text className="text-base font-semibold text-foreground">{title}</Text>
                <Pressable
                    onPress={onClose}
                    accessibilityLabel="Close"
                    hitSlop={8}
                    className={finger}
                    testID="form-panel-close"
                >
                    <X size={16} color={muted} />
                </Pressable>
            </View>
            <KeyboardScrollView>{children}</KeyboardScrollView>
        </View>
    )
}
