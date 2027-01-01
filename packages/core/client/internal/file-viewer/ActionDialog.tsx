import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import type { OpenDialog } from '@tinycld/core/client/internal/file-viewer/use-action-dialog'
import { Suspense } from 'react'

interface ActionDialogProps {
    opened: OpenDialog | null
    file: FilePreviewSource
    onClose: () => void
}

/** The dialog of the action that was pressed. A part of a package, which can throw or load late. */
export function ActionDialog({ opened, file, onClose }: ActionDialogProps) {
    if (opened === null) return null
    const { key, number, Part } = opened
    return (
        // The number: a dialog that threw must not keep the next press empty
        <PartBoundary key={`${key} ${number}`} part={key} fallback={null}>
            <Suspense fallback={null}>
                {/* As an element and not as a call: the hooks of the part are then its own */}
                <Part file={file} onClose={onClose} />
            </Suspense>
        </PartBoundary>
    )
}
