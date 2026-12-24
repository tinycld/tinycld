import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { HelpCircle } from 'lucide-react-native'
import { Platform, Pressable } from 'react-native'

// An editor would lose its selection with the focus
const KEEP_FOCUS =
    Platform.OS === 'web'
        ? { onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() }
        : null

/** Opens the search of the help. For the toolbar of a package. */
export function HelpSearchButton() {
    const color = useThemeColor('muted-foreground')
    const padding = useCoarsePointer() ? 'p-3.5' : 'p-1.5'
    return (
        <Pressable
            {...KEEP_FOCUS}
            accessibilityRole="button"
            accessibilityLabel="Search help"
            onPress={() => useHelpSearchStore.getState().toggle()}
            className={`rounded-md ${padding} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <HelpCircle size={16} color={color} />
        </Pressable>
    )
}
