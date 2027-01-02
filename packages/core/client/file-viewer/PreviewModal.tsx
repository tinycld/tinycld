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
import { Text, View, type ViewInstance } from 'react-native'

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
    /**
     * Says why there is no file to show. The text is then in the place of the viewer, with no action and no download.
     * The name, the close button and the buttons and keys for the other files stay.
     */
    notice?: string
}

/** The viewer of a file above the page, with its name, its actions and the download. */
export function PreviewModal({ isVisible, source, ...handlers }: PreviewModalProps) {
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
            <PreviewContent source={source} {...handlers} />
        </Dialog>
    )
}

type ContentProps = PreviewProps & Pick<PreviewModalProps, 'actions' | 'notice'>

function PreviewContent({ actions, notice, ...preview }: ContentProps) {
    const viewer = useRef<ViewInstance>(null)
    useNeighborKeys(preview, viewer)
    const body =
        notice === undefined ? <PreviewBody {...preview} /> : <PreviewNotice text={notice} />
    return (
        <>
            <PreviewToolbar {...preview} actions={actions} hasNoFile={notice !== undefined} />
            <View ref={viewer} className="flex-1 overflow-hidden">
                {body}
            </View>
        </>
    )
}

function PreviewNotice({ text }: { text: string }) {
    return (
        <View className="flex-1 items-center justify-center p-6">
            <Text role="alert" className="text-center text-base text-foreground">
                {text}
            </Text>
        </View>
    )
}
