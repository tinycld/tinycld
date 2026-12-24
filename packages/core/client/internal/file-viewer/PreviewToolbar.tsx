import type { PreviewAction, PreviewProps } from '@tinycld/core/client/file-viewer/types'
import {
    ActionButton,
    PreviewActions,
} from '@tinycld/core/client/internal/file-viewer/PreviewActions'
import { ToolbarButton } from '@tinycld/core/client/internal/file-viewer/ToolbarButton'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import { useSafeAreaPadding } from '@tinycld/core/client/lib/use-safe-area'
import { ChevronLeft, ChevronRight, Download, LoaderCircle, X } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface PreviewToolbarProps extends PreviewProps {
    actions?: PreviewAction[]
}

export function PreviewToolbar({ actions = [], ...preview }: PreviewToolbarProps) {
    const { source, onClose, onNext, onPrevious, onDownload } = preview
    // On a phone, the dialog is the full screen, so the toolbar is below the camera
    const { paddingBottom: _, ...padding } = useSafeAreaPadding({ horizontal: 16, top: 8 })
    const ownActions = actions.map(action => (
        <ActionButton key={action.id} action={action} source={source} onClose={onClose} />
    ))
    return (
        <View className="flex-row items-center gap-2 border-b border-border pb-2" style={padding}>
            <Text numberOfLines={1} className="min-w-0 flex-1 font-semibold text-foreground">
                {source.displayName}
            </Text>
            <View className="shrink-0 flex-row items-center md:gap-1">
                <NeighborButtons onPrevious={onPrevious} onNext={onNext} />
                {ownActions}
                <PreviewActions source={source} onClose={onClose} />
                <DownloadAction source={source} onDownload={onDownload} />
                <ToolbarButton icon={X} label="Close preview" tooltip="Close" onPress={onClose} />
            </View>
        </View>
    )
}

function NeighborButtons({ onPrevious, onNext }: Pick<PreviewProps, 'onPrevious' | 'onNext'>) {
    if (!onPrevious && !onNext) return null
    return (
        <>
            <ToolbarButton
                icon={ChevronLeft}
                label="Previous file"
                isDisabled={!onPrevious}
                onPress={() => onPrevious?.()}
            />
            <ToolbarButton
                icon={ChevronRight}
                label="Next file"
                isDisabled={!onNext}
                onPress={() => onNext?.()}
            />
        </>
    )
}

function DownloadAction({ source, onDownload }: Pick<PreviewProps, 'source' | 'onDownload'>) {
    const { isDownloading, download } = useDownload(source, onDownload)
    return (
        <ToolbarButton
            icon={isDownloading ? LoaderCircle : Download}
            label={isDownloading ? 'Downloading…' : 'Download'}
            isDisabled={isDownloading}
            onPress={download}
        />
    )
}
