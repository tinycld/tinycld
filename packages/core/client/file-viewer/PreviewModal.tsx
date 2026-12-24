import type {
    FilePreviewSource,
    PreviewAction,
    PreviewProps,
} from '@tinycld/core/client/file-viewer/types'
import { useNeighborKeys } from '@tinycld/core/client/internal/file-viewer/arrow-keys'
import { PreviewBody } from '@tinycld/core/client/internal/file-viewer/PreviewBody'
import { PreviewToolbar } from '@tinycld/core/client/internal/file-viewer/PreviewToolbar'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useRef } from 'react'
import { View, type ViewInstance } from 'react-native'

export interface PreviewModalProps {
    isVisible: boolean
    source: FilePreviewSource | null
    onClose: () => void
    /** With one of the two, both buttons show, and the one with no function is disabled. */
    onNext?: () => void
    onPrevious?: () => void
    /** In the place of the download of core. The button is disabled until the promise ends. It shows its own failure. */
    onDownload?: () => void | Promise<void>
    /** Buttons for this place only. The actions that the packages give in `core.previews` show in each preview. */
    actions?: PreviewAction[]
}

/** The viewer of a file above the page, with its name, its actions and the download. */
export function PreviewModal({ isVisible, source, actions, ...handlers }: PreviewModalProps) {
    if (source === null) return null
    return (
        <Dialog
            isOpen={isVisible}
            onClose={handlers.onClose}
            title={source.displayName}
            // The content has its own toolbar
            header={null}
            size="full"
            // On a phone, the full screen and not a sheet
            presentation="dialog"
            testID="file-preview-modal"
        >
            <PreviewContent source={source} actions={actions} {...handlers} />
        </Dialog>
    )
}

function PreviewContent({ actions, ...preview }: PreviewProps & { actions?: PreviewAction[] }) {
    const viewer = useRef<ViewInstance>(null)
    useNeighborKeys(preview, viewer)
    return (
        <>
            <PreviewToolbar {...preview} actions={actions} />
            <View ref={viewer} className="flex-1 overflow-hidden">
                <PreviewBody {...preview} />
            </View>
        </>
    )
}
