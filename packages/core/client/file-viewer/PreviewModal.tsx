import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type {
    FilePreviewSource,
    PreviewAction,
    PreviewProps,
    Previews,
} from '@tinycld/core/client/file-viewer/types'
import { usePreviews } from '@tinycld/core/client/file-viewer/use-previews'
import { useNeighborKeys } from '@tinycld/core/client/internal/file-viewer/arrow-keys'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { PreviewToolbar } from '@tinycld/core/client/internal/file-viewer/PreviewToolbar'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { useRef, useState } from 'react'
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
    const previews = usePreviews()
    const viewer = useRef<ViewInstance>(null)
    useNeighborKeys(preview, viewer)
    const { url, fileId, mimeType } = preview.source
    // With the type: the viewer is for it, and a file can get another type under the same id
    const file = `${plainMimeType(mimeType)} ${url ?? fileId}`
    return (
        <>
            <PreviewToolbar {...preview} actions={actions} />
            <View ref={viewer} className="flex-1 overflow-hidden">
                <PreviewBody key={file} previews={previews} {...preview} />
            </View>
        </>
    )
}

/** One file. Another file mounts it again. */
function PreviewBody({ previews, ...preview }: PreviewProps & { previews: Previews | null }) {
    const [attempt, setAttempt] = useState(0)
    if (previews === null) return <LoadingState />
    const failure = <PreviewFailure {...preview} onRetry={() => setAttempt(attempt + 1)} />
    return (
        <PartBoundary key={attempt} part={preview.source.mimeType} fallback={failure}>
            <Viewer previews={previews} {...preview} />
        </PartBoundary>
    )
}

function Viewer({ previews, ...preview }: PreviewProps & { previews: Previews }) {
    // Kept for this mount: an entry of a package that loads late must not take the place of an open viewer
    const [{ preview: Preview }] = useState(() => previews.previewFor(preview.source.mimeType))
    return <Preview {...preview} />
}
