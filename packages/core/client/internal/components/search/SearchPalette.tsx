import { useQuery } from '@tanstack/react-query'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { SearchBar } from '@tinycld/core/client/internal/components/search/SearchBar'
import { useOpenSearchPackages } from '@tinycld/core/client/internal/lib/search/use-open-search'
import { useSearchShortcut } from '@tinycld/core/client/internal/lib/search/use-search-shortcut'
import { useSearchPaletteStore } from '@tinycld/core/client/internal/lib/stores/search-palette-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import type { SearchPackage } from '@tinycld/core/shared/internal/lib/search/build-sections'
import { useEffect } from 'react'
import { Platform, Text, View } from 'react-native'

/** The search over the packages, with its shortcut. The frame of the app mounts it one time. */
export function SearchPalette() {
    const packages = useOpenSearchPackages()
    if (packages.length === 0) return null
    return <Palette packages={packages} />
}

function Palette({ packages }: { packages: SearchPackage[] }) {
    useSearchShortcut()
    // Loads the content before the first opening
    usePaletteContent()
    const isOpen = useSearchPaletteStore(state => state.isOpen)
    const close = useSearchPaletteStore(state => state.close)
    // When the owner hides the last app with a search, the search must not come back open with the app
    useEffect(() => close, [close])
    const isFull = useBreakpoint() === 'mobile' || Platform.OS !== 'web'
    const frame = isFull
        ? ({ size: 'full', placement: 'center' } as const)
        : ({ size: 'xl', placement: 'top' } as const)
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Search"
            header={null}
            presentation="dialog"
            testID="search-palette"
            {...frame}
        >
            <Content packages={packages} isFull={isFull} />
        </Dialog>
    )
}

/**
 * The content is not in the start of the app. A failed load runs again at the next opening, because a new observer of a
 * failed query asks again.
 */
const usePaletteContent = () =>
    useQuery({
        queryKey: ['core.search.content'],
        queryFn: () => import('@tinycld/core/client/internal/components/search/PaletteContent'),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        structuralSharing: false,
        networkMode: 'always',
    })

function Content(props: { packages: SearchPackage[]; isFull: boolean }) {
    const { data, isError } = usePaletteContent()
    if (data === undefined) return <EarlyContent hasFailed={isError} />
    return <data.PaletteContent {...props} />
}

/**
 * Takes the keys until the content is there, as plain text: `gizmos: ` is a chip after that. The field of the content takes
 * the text from the store and the focus in one commit, so no key gets lost.
 */
function EarlyContent({ hasFailed }: { hasFailed: boolean }) {
    const text = useSearchPaletteStore(state => state.text)
    const setText = useSearchPaletteStore(state => state.setText)
    const close = useSearchPaletteStore(state => state.close)
    return (
        <>
            <SearchBar value={text} onChangeText={setText} isBusy={!hasFailed} onClose={close} />
            <LoadFailure isVisible={hasFailed} />
        </>
    )
}

function LoadFailure({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="px-4">
            <Text
                accessibilityRole="alert"
                className="py-6 text-center text-base text-muted-foreground"
            >
                The search did not load. Close it and try again.
            </Text>
        </View>
    )
}
