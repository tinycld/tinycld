import type { PickerSource } from '@tinycld/core/client/file-viewer/use-pick-files'
import {
    dismissPickerSheet,
    usePickerSheetStore,
} from '@tinycld/core/client/internal/file-viewer/picker-sheet-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Camera, FileIcon, ImageIcon, type LucideIcon } from 'lucide-react-native'
import { Platform, Pressable, Text, View } from 'react-native'

/**
 * The sheet that offers the sources of a file on native (see `picker-sheet-store`). Web opens a file input.
 *
 * It is in the root layout and not in the frame: a request on a page with no frame would never end. `Sheet` draws into
 * the `sheet` host of the frame from any place, so on a phone it rests on the tab bar. With no frame it takes the root
 * host.
 */
export function FilePickerSheetHost() {
    const request = usePickerSheetStore(s => s.request)

    if (Platform.OS === 'web') return null
    const sources = request?.sources ?? []
    const choose = (source: PickerSource) => request?.choose(source)
    return (
        <Sheet isOpen={request !== null} onClose={dismissPickerSheet}>
            <View className="px-2 pb-4">
                <SourceRow
                    isVisible={sources.includes('photoLibrary')}
                    icon={ImageIcon}
                    label="Photo library"
                    onPress={() => choose('photoLibrary')}
                />
                <SourceRow
                    isVisible={sources.includes('camera')}
                    icon={Camera}
                    label="Take a photo"
                    onPress={() => choose('camera')}
                />
                <SourceRow
                    isVisible={sources.includes('documents')}
                    icon={FileIcon}
                    label="Documents"
                    onPress={() => choose('documents')}
                />
            </View>
        </Sheet>
    )
}

function SourceRow({
    isVisible,
    icon: Icon,
    label,
    onPress,
}: {
    isVisible: boolean
    icon: LucideIcon
    label: string
    onPress: () => void
}) {
    const foreground = useThemeColor('foreground')
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            onPress={onPress}
            className="flex-row items-center gap-3 px-3 py-3.5 rounded-md hover:bg-accent"
        >
            <Icon size={20} color={foreground} />
            <Text className="text-foreground text-base">{label}</Text>
        </Pressable>
    )
}
